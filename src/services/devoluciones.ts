/**
 * Servicio de devoluciones de cliente (#1, segundo informe de mercado).
 *
 * Una devolución es un hecho posterior a la venta: el cliente trae el
 * producto de vuelta días después y se le devuelve el dinero. NO es
 * una anulación (ver Devolucion en types/index.ts): la venta queda con
 * su total y su ganancia, marcada `estadoDevolucion` ('parcial' o
 * 'total'), y la devolución deja su propio rastro:
 *   - stock de vuelta a los lotes (lo contrario del FIFO de la venta),
 *   - movCaja de salida (el dinero sale de la caja),
 *   - asientos en el Libro Diario (revierten el ingreso y el costo).
 *
 * DECISIÓN (2026-12-07, lote N3): por defecto SOLO EL JEFE puede hacer
 * devoluciones. El guard del router ya bloquea la ruta en modo empleado
 * y la vista pide PIN si hay uno configurado. Si Alain dice otra cosa,
 * se cambia en un solo sitio (DevolucionesView + este comentario).
 *
 * ATÓMICO: todo va en UNA transacción Dexie (devoluciones + ventas +
 * lotes + movCaja + cambios). Un apagón a mitad no deja la devolución
 * sin su salida de caja ni el stock a medias: la operación se puede
 * reintentar tal cual. El libro diario se regenera por refs al final
 * (la devolución es tabla fuente del libro, como la venta).
 */
import { db } from '../db';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { n, m, q } from '../utils/numero';
import { ordenarPorFecha } from '../utils/fecha';
import { fmt } from '../utils/formato';
import {
  metodoPagoDeVenta,
  type Devolucion,
  type ItemDevolucion,
  type ItemVenta,
  type Lote,
  type LoteUsado,
  type Venta,
} from '../types';
import { aplicarLotesEnBD } from './fifo';
import { recargarStoresRefs } from '../stores/recarga';
import { useVentasStore } from '../stores/useVentasStore';

/** Prefijo del concepto del movCaja espejo (el libro lo reconoce como espejo, como 'Gasto: '). */
export const CONCEPTO_DEVOLUCION = 'Devolución: ';

/** Motivos habituales (la vista los ofrece como atajos; el campo es libre). */
export const MOTIVOS_DEVOLUCION = [
  'Producto defectuoso',
  'No era lo que buscaba',
  'Talla equivocada',
  'Se arrepintió',
  'Otro',
] as const;

/** Una línea a devolver: índice del ítem en la venta y cuántas unidades. */
export interface LineaADevolver {
  itemIndex: number;
  cantidad: number;
}

export interface RegistrarDevolucionInput {
  ventaId: string;
  items: LineaADevolver[];
  motivo: string;
  /** Quién registra la devolución ('jefe' por defecto; ver DECISIÓN arriba). */
  realizadoPor?: string;
}

/** Unidades de un ítem que aún se pueden devolver (sin contar anulados). */
export function devolvibleDe(item: ItemVenta): number {
  if (item.anulado) return 0;
  return Math.max(0, q(n(item.cantidad) - n(item.cantidadDevuelta || 0)));
}

/**
 * Estado de devolución de una venta a partir de sus ítems (puro, para
 * tests y para el store): 'total' si todo lo vendible ya volvió,
 * 'parcial' si algo volvió pero falta algo, undefined si nada volvió.
 * Los ítems anulados no cuentan: su stock ya se restauró al anular y
 * no hay nada que devolver de ellos.
 */
export function estadoDevolucionDe(venta: Venta): 'parcial' | 'total' | undefined {
  const vendibles = venta.items.filter((it) => !it.anulado && n(it.cantidad) > 0);
  if (vendibles.length === 0) return undefined;
  const devuelto = vendibles.reduce((s, it) => s + n(it.cantidadDevuelta || 0), 0);
  const total = vendibles.reduce((s, it) => s + n(it.cantidad), 0);
  if (devuelto <= 0) return undefined;
  return devuelto >= total - 1e-9 ? 'total' : 'parcial';
}

/** Costo unitario de un ítem de venta (su costo total repartido). */
export function costoUnitarioItem(item: ItemVenta): number {
  const cant = n(item.cantidad);
  if (cant <= 0) return 0;
  return m(n(item.costo) / cant);
}

/**
 * Lotes a los que vuelve el stock al devolver `cantidad` unidades de
 * un ítem (lo contrario del FIFO de la venta).
 *
 * La venta consumió los lotes en orden FIFO (el más viejo primero);
 * la devolución restaura en orden INVERSO (el último consumido
 * primero): así una devolución parcial deshace primero lo último que
 * se consumió y una devolución total deja cada lote exactamente como
 * estaba. `aplicarLotesEnBD(usos, -1)` hace el resto (y jamás deja un
 * lote negativo).
 *
 * Ventas viejas sin `lotesUsados` (o líneas de venta rápida, que no
 * tienen lotes): el stock vuelve a los lotes más viejos del producto
 * que tengan algo vendido, en orden FIFO. Si el producto ya no tiene
 * lotes, no hay nada que restaurar (el dinero se devuelve igual y
 * queda nota en el registro).
 */
export function lotesADevolver(item: ItemVenta, cantidad: number, lotesDelProducto: Lote[]): LoteUsado[] {
  let restante = q(n(cantidad));
  if (restante <= 0) return [];
  const usos: LoteUsado[] = [];

  const usados = (item.lotesUsados || []).filter((u) => n(u.cantidad) > 0);
  if (usados.length > 0) {
    // Inverso al FIFO: del último lote consumido al primero.
    for (let i = usados.length - 1; i >= 0 && restante > 0; i--) {
      const u = usados[i];
      const cant = Math.min(n(u.cantidad), restante);
      if (cant > 0) {
        usos.push({ loteId: u.loteId, cantidad: q(cant), costo: n(u.costo) });
        restante = q(restante - cant);
      }
    }
    return usos;
  }

  // Sin rastro de lotes (venta vieja o venta rápida): a los lotes más
  // viejos con algo vendido. La venta rápida no tiene lotes: devuelve [].
  if (item.ventaRapida) return [];
  const conVenta = ordenarPorFecha(
    lotesDelProducto.filter((l) => l.productoId === item.productoId && n(l.cantidadVendida) > 0),
    (l) => l.fecha,
    false,
    (a, b) => (a.id < b.id ? -1 : 1)
  );
  for (const l of conVenta) {
    if (restante <= 0) break;
    const cant = Math.min(n(l.cantidadVendida), restante);
    if (cant > 0) {
      usos.push({ loteId: l.id, cantidad: q(cant), costo: n(l.costo) });
      restante = q(restante - cant);
    }
  }
  return usos;
}

/** Valida una devolución contra la venta FRESCA (dentro de la transacción). */
function validarDevolucion(
  venta: Venta | undefined,
  input: RegistrarDevolucionInput
): { items: ItemDevolucion[]; monto: number; costoDevuelto: number } {
  if (!venta) throw new Error('La venta ya no existe');
  if (venta.anulada) throw new Error('No se puede devolver una venta anulada: la venta ya no existe');
  if (metodoPagoDeVenta(venta) !== 'efectivo') {
    throw new Error(
      'Solo se pueden devolver ventas en efectivo: esta venta se cobró por ' +
        metodoPagoDeVenta(venta) +
        ' y su dinero no está en la caja'
    );
  }
  if (venta.estadoDevolucion === 'total') throw new Error('Esta venta ya está devuelta por completo');
  const motivo = (input.motivo || '').trim();
  if (!motivo) throw new Error('Escribe el motivo de la devolución');
  if (motivo.length > 120) throw new Error('El motivo es demasiado largo (máx. 120 caracteres)');
  if (!input.items || input.items.length === 0) throw new Error('Elige al menos un producto a devolver');

  // Sin duplicados por ítem (dos líneas del mismo producto se sumarían dos veces).
  const vistos = new Set<number>();
  for (const l of input.items) {
    if (vistos.has(l.itemIndex)) throw new Error('Hay un producto repetido en la devolución');
    vistos.add(l.itemIndex);
  }

  const items: ItemDevolucion[] = [];
  let monto = 0;
  let costoDevuelto = 0;
  for (const linea of input.items) {
    const item = venta.items[linea.itemIndex];
    if (!item) throw new Error('El producto ya no está en la venta');
    if (item.anulado)
      throw new Error('"' + (item.nombre || 'El producto') + '" ya estaba anulado: no hay nada que devolver');
    const cant = n(linea.cantidad);
    if (!isFinite(cant) || cant <= 0)
      throw new Error('La cantidad a devolver de "' + (item.nombre || 'un producto') + '" no es válida');
    const max = devolvibleDe(item);
    if (cant > max + 1e-9) {
      throw new Error(
        '"' +
          (item.nombre || 'El producto') +
          '": solo quedan ' +
          max +
          ' por devolver (ya se devolvieron ' +
          n(item.cantidadDevuelta || 0) +
          ')'
      );
    }
    const costoUnit = costoUnitarioItem(item);
    items.push({
      itemIndex: linea.itemIndex,
      productoId: item.productoId,
      nombre: item.nombre,
      cantidad: q(cant),
      precio: n(item.precio),
      costo: m(costoUnit),
    });
    monto = m(monto + n(item.precio) * cant);
    costoDevuelto = m(costoDevuelto + costoUnit * cant);
  }
  if (monto <= 0) throw new Error('El monto a devolver debe ser mayor que 0');
  return { items, monto, costoDevuelto };
}

/**
 * Registra una devolución: stock de vuelta a los lotes, dinero de
 * vuelta al cliente (movCaja de salida), venta marcada devuelta
 * total/parcial y asientos en el libro diario. Todo en una transacción.
 */
export async function registrarDevolucion(input: RegistrarDevolucionInput): Promise<Devolucion> {
  const motivo = (input.motivo || '').trim();
  const realizadoPor = (input.realizadoPor || 'jefe').trim() || 'jefe';

  // La transacción devuelve la devolución creada (así el tipo no se
  // pierde: asignarla a una variable externa dentro del callback la
  // estrechaba a `never` en el typecheck).
  const devolucion = await db.transaction(
    'rw',
    [db.devoluciones, db.ventas, db.lotes, db.movCaja, db.cambios],
    async () => {
      const venta = await db.ventas.get(input.ventaId);
      const { items, monto, costoDevuelto } = validarDevolucion(venta, { ...input, motivo });
      const vDB = venta as Venta;

      // Lotes a restaurar (lectura FRESCA de la BD, dentro de la
      // transacción: otro teléfono o pestaña pudo vender mientras tanto).
      const productoIds = [...new Set(items.map((i) => i.productoId))];
      const lotes = productoIds.length > 0 ? await db.lotes.where('productoId').anyOf(productoIds).toArray() : [];
      const usos: LoteUsado[] = [];
      for (const it of items) {
        const itemVenta = vDB.items[it.itemIndex];
        usos.push(...lotesADevolver(itemVenta, it.cantidad, lotes));
      }

      const ahora = new Date().toISOString();
      const movId = genId('mc');
      const dev: Devolucion = {
        id: genId('dev'),
        ventaId: vDB.id,
        fecha: ahora,
        items,
        monto,
        costoDevuelto,
        motivo,
        realizadoPor,
        movId,
      };

      // 1) El dinero sale de la caja (espejo: el libro lo reconoce por
      //    movId y NO lo cuenta dos veces como ajuste de caja).
      await P(db.movCaja, {
        id: movId,
        fecha: ahora,
        tipo: 'egreso',
        monto,
        concepto:
          CONCEPTO_DEVOLUCION +
          'venta del ' +
          new Date(vDB.fecha).toLocaleDateString('es-ES') +
          ' (' +
          fmt(monto) +
          ')',
        metodoPago: 'efectivo',
      });
      // 2) El registro de la devolución (quién, qué, cuánto y por qué).
      await P(db.devoluciones, dev);
      // 3) El stock vuelve a los lotes (FIFO al revés).
      await aplicarLotesEnBD(usos, -1);
      // 4) La venta queda marcada devuelta total/parcial (única función
      //    que toca useVentasStore: ver marcarVentaDevuelta).
      await useVentasStore().marcarVentaDevuelta(
        vDB.id,
        items.map((it) => ({ indice: it.itemIndex, cantidad: it.cantidad }))
      );
      return dev;
    }
  );

  // Recargas + libro diario (solo los refs afectados; la incremental
  // crea los asientos de la devolución y salta su espejo de caja).
  const refs = [
    { tabla: 'ventas' as const, id: devolucion.ventaId },
    { tabla: 'movCaja' as const, id: devolucion.movId as string },
    { tabla: 'devoluciones' as const, id: devolucion.id },
  ];
  await recargarStoresRefs(refs, 'ventas', 'lotes', 'movCaja', 'devoluciones', 'asientos').catch((e) =>
    console.warn('recargar tras devolución', e)
  );

  return devolucion;
}

export default { registrarDevolucion, lotesADevolver, estadoDevolucionDe, devolvibleDe, costoUnitarioItem };
