/**
 * Devoluciones y cambios de venta (parcial o total), con rastro.
 *
 * Modelo (ver DevolucionVenta en types/ventas.ts): la venta original
 * no se reescribe — total/ganancia quedan como se cobraron — y la
 * devolución es una corrección fechada hoy embebida en la venta. Así
 * una venta de un período cerrado se devuelve igual que una de hoy:
 * la foto del cierre no se toca y el efecto (caja, fiado, ganancia,
 * libro) cae en el período actual. Sin tabla nueva ni migración: el
 * rastro viaja con la venta por sync y respaldo, y un respaldo viejo
 * sin devoluciones importa como siempre.
 *
 * Todo en UNA transacción Dexie (ventas + lotes + fiados + movCaja +
 * productos + cambios): stock a sus lotes FIFO, dinero según el pago
 * original y, en el cambio, la venta nueva del producto que se lleva.
 * Id determinista: doble toque, reintento o el mismo gesto en dos
 * teléfonos escriben la misma devolución y no duplican.
 */
import type { Venta, ItemVenta, DevolucionVenta, LineaDevolucion, LoteUsado, MovCaja, Fiado } from '../../types';
import { itemsVenta, devolucionesVenta, metodoPagoDeVenta, reconciliarFiado, saldoPendienteDe } from '../../types';
import { n, m, q, nDinero } from '../../utils/numero';
import { normalizarCantidadVenta, esCantidadFraccionaria } from '../../utils/cantidadVenta';
import { EPSILON_DINERO } from '../../utils/dinero';
import { fmt } from '../../utils/formato';
import { P } from '../../utils/persistencia';
import { db } from '../../db';
import { aplicarLotesEnBD, calcFIFO, simularLotes } from '../../services/fifo';
import { programarRegeneracionAsientos } from '../../services/libroDiario';
import { useLotesStore } from '../useLotesStore';
import { useConfigStore } from '../useConfigStore';
import { fechaEnPeriodoCerrado } from '../../utils/periodo';

/** Línea a devolver: ítem de la venta y cantidad (puede ser parcial). */
export interface LineaDevolver {
  itemIndex: number;
  cantidad: number;
}

/** Producto que se lleva el cliente en un cambio. */
export interface CambioDevolucion {
  productoId: string;
  cantidad: number;
  /** Precio unitario a cobrar; sin él, el de catálogo fresco. */
  precio?: number;
}

export interface ResultadoDevolucion {
  devolucion: DevolucionVenta;
  /** true si ya estaba registrada (doble toque / reintento / otro teléfono). */
  sinCambio: boolean;
}

export interface DepsDevoluciones {
  buscarVenta: (id: string) => Venta | undefined;
  recargarVentasTrasCambio: () => Promise<void>;
  // Inyectadas por useVentasStore (que ya importa ambas): importarlas
  // aquí cerraba dos ciclos (devoluciones → recarga/useFiadosStore →
  // … → useVentasStore → devoluciones) y dependency-cruiser lo
  // rechazaba en CI (oleada 7.6.0).
  crearFiado: (venta: Venta, cliente: string, fechaVencimiento: string | null, clienteId: string | null) => Fiado;
  recargarFiadosMovCaja: () => Promise<void>;
}

/** Hash FNV-1a corto y estable entre teléfonos (para el id determinista). */
function huella(texto: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** Concepto del movCaja espejo del reembolso. */
export function conceptoMovDevolucion(d: DevolucionVenta): string {
  const nombres = d.lineas.map((l) => l.nombre).join(', ');
  return (d.tipo === 'cambio' ? 'Cambio: ' : 'Devolución: ') + nombres + ' · ' + d.motivo;
}

/**
 * Reconcilia los movCaja espejo de devoluciones contra el rastro de
 * las ventas (la fuente de verdad): crea el que falta, corrige el que
 * difiere y borra el huérfano (dos teléfonos devolvieron lo mismo de
 * forma divergente y el rastro perdedor no sobrevivió al LWW: su
 * reembolso no debe quedarse en caja). Ids deterministas `mc-dev-…`.
 * Solo con la tabla de ventas completa cargada: con ventana, un
 * espejo de una venta fuera de la ventana parecería huérfano.
 */
export async function reconciliarEspejosDevolucion(ventas: Venta[]): Promise<boolean> {
  const esperados = new Map<string, MovCaja>();
  for (const v of ventas) {
    if (v.anulada) continue;
    for (const d of devolucionesVenta(v)) {
      if (n(d.reembolsoCaja) > EPSILON_DINERO && d.movId) {
        esperados.set(d.movId, {
          id: d.movId,
          fecha: d.fecha,
          registradaEn: d.fecha,
          tipo: 'egreso',
          monto: m(n(d.reembolsoCaja)),
          concepto: conceptoMovDevolucion(d),
          metodoPago: 'efectivo',
        });
      }
    }
  }
  const existentes = await db.movCaja.where('id').startsWith('mc-dev-').toArray();
  if (esperados.size === 0 && existentes.length === 0) return false;
  let cambio = false;
  await db.transaction('rw', db.movCaja, db.cambios, async () => {
    const porId = new Map(existentes.map((x) => [x.id, x]));
    for (const [id, esperado] of esperados) {
      const actual = porId.get(id);
      if (!actual || actual.tipo !== 'egreso' || Math.abs(n(actual.monto) - esperado.monto) > EPSILON_DINERO) {
        await P(db.movCaja, esperado);
        cambio = true;
      }
    }
    for (const actual of existentes) {
      if (!esperados.has(actual.id)) {
        await db.movCaja.delete(actual.id);
        cambio = true;
      }
    }
  });
  return cambio;
}

export function crearAccionDevolver(deps: DepsDevoluciones) {
  // Doble toque en el mismo teléfono: la segunda llamada con la misma
  // huella espera a la primera y devuelve su resultado, sin relanzar.
  const enCurso = new Map<string, Promise<ResultadoDevolucion>>();

  /**
   * Devuelve líneas de una venta (parcial o total: `lineas` vacío =
   * todo lo que queda vendido) o las cambia por otro producto.
   * El motivo es obligatorio y queda en el rastro. La UI pide PIN
   * antes si está activo (como anular).
   */
  function devolverVenta(
    ventaId: string,
    lineas: LineaDevolver[],
    motivo?: string,
    opciones?: { cambio?: CambioDevolucion | null; fecha?: string }
  ): Promise<ResultadoDevolucion> {
    const clave = ventaId + '|' + JSON.stringify(lineas) + '|' + JSON.stringify(opciones?.cambio ?? null);
    const previa = enCurso.get(clave);
    if (previa) return previa;
    const promesa = ejecutar(ventaId, lineas, motivo, opciones).finally(() => enCurso.delete(clave));
    enCurso.set(clave, promesa);
    return promesa;
  }

  async function ejecutar(
    ventaId: string,
    lineasPedidas: LineaDevolver[],
    motivo?: string,
    opciones?: { cambio?: CambioDevolucion | null; fecha?: string }
  ): Promise<ResultadoDevolucion> {
    const motivoLimpio = (motivo || '').trim();
    if (!motivoLimpio) throw new Error('Escribe el motivo de la devolución');
    if (motivoLimpio.length > 200) throw new Error('El motivo es demasiado largo (máx. 200 caracteres)');
    if (!deps.buscarVenta(ventaId)) throw new Error('La venta ya no existe');
    const fecha = opciones?.fecha || new Date().toISOString();
    // La corrección se fecha hoy y cuenta en el período actual: si
    // «hoy» cae antes del inicio del período (reloj atrasado o cierre
    // adelantado), registrarla la dejaría fuera de la ganancia del
    // período con la caja ya movida.
    if (fechaEnPeriodoCerrado(fecha, useConfigStore().periodoInicio)) {
      throw new Error('La fecha de hoy cae en un período cerrado: revisa la fecha del teléfono');
    }
    const cambio = opciones?.cambio ?? null;
    if (cambio && (!(n(cambio.cantidad) > 0) || !cambio.productoId)) {
      throw new Error('Elige el producto del cambio y su cantidad');
    }

    let resultado: ResultadoDevolucion | null = null;
    await db.transaction('rw', [db.ventas, db.lotes, db.fiados, db.movCaja, db.productos, db.cambios], async () => {
      // Lectura FRESCA: otra pestaña/teléfono pudo devolver, anular
      // o abonar entre el diálogo y este toque.
      const vDB = await db.ventas.get(ventaId);
      if (!vDB) throw new Error('La venta ya no existe');
      if (vDB.anulada) throw new Error('La venta está anulada: no hay nada que devolver');
      if (vDB.estadoConflicto) {
        throw new Error('La venta está en conflicto: resuélvelo primero en «Ventas en conflicto»');
      }
      const items = itemsVenta(vDB);
      const previas = devolucionesVenta(vDB);

      // Líneas efectivas: vacío = todo lo que queda; duplicados se suman.
      const porIndice = new Map<number, number>();
      if (lineasPedidas.length === 0) {
        items.forEach((it, idx) => {
          if (!it.anulado && n(it.cantidad) > 0) porIndice.set(idx, q(n(it.cantidad)));
        });
      } else {
        for (const l of lineasPedidas) {
          porIndice.set(l.itemIndex, q((porIndice.get(l.itemIndex) ?? 0) + n(l.cantidad)));
        }
      }
      if (porIndice.size === 0) throw new Error('No queda nada por devolver en esta venta');

      // Plan por línea: validar, restaurar lotes desde el final del
      // consumo original (lo que queda conserva las capas FIFO más
      // viejas) y valorar a precio/costo de la venta, no de hoy.
      const lineas: LineaDevolucion[] = [];
      const itemsActualizados: ItemVenta[] = items.map((it) => ({ ...it }));
      const restaurados: LoteUsado[] = [];
      for (const [itemIndex, cantidadPedida] of [...porIndice.entries()].sort((a, b) => a[0] - b[0])) {
        const it = items[itemIndex];
        if (!it) throw new Error('El producto ya no está en la venta');
        if (it.anulado) throw new Error('«' + it.nombre + '» ya está anulado en esta venta');
        const restante = q(n(it.cantidad));
        // Fracción solo si se vendió por peso (o venta rápida, o la
        // venta original ya era fraccionaria y el producto ya no está
        // en el catálogo): devolver media unidad de un producto por
        // unidades partiría el stock y el dinero sin marca que lo
        // justifique. La cantidad queda en la malla FIFO (q()).
        const productoLinea = it.ventaRapida ? undefined : await db.productos.get(it.productoId);
        const permiteFraccion =
          !!it.ventaRapida ||
          productoLinea?.porPeso === true ||
          esCantidadFraccionaria(q(n(it.cantidad) + n(it.cantidadDevuelta ?? 0))) ||
          // Resto fraccionario: se vendió entero por peso (2 lb), ya
          // se devolvió una fracción (1.5) y quedan 0.5; si el
          // producto dejó de marcarse por peso, ese resto tiene que
          // poder devolverse igual, no quedar atrapado.
          esCantidadFraccionaria(restante) ||
          esCantidadFraccionaria(n(it.cantidadDevuelta ?? 0));
        const rCantidad = normalizarCantidadVenta(cantidadPedida, permiteFraccion);
        if (!rCantidad.ok) {
          throw new Error(
            rCantidad.codigo === 'entera'
              ? '«' + it.nombre + '» se vende por unidades enteras: devuelve una cantidad entera'
              : 'Escribe cuánto devuelve de «' + it.nombre + '»'
          );
        }
        const cantidad = rCantidad.cantidad;
        if (cantidad > restante + 1e-9) {
          throw new Error('De «' + it.nombre + '» quedan ' + restante + ' vendidos: no se pueden devolver ' + cantidad);
        }
        let costo: number;
        const lotesRestaurados: LoteUsado[] = [];
        let lotesQuedan: LoteUsado[] | undefined = it.lotesUsados;
        if (it.ventaRapida) {
          // Sin stock ni lotes: costo proporcional al de la línea.
          costo = restante > 0 ? m((n(it.costo) * cantidad) / restante) : 0;
          lotesQuedan = [];
        } else {
          const usos = Array.isArray(it.lotesUsados) ? it.lotesUsados : [];
          const sumaUsos = q(usos.reduce((s, u) => s + n(u.cantidad), 0));
          if (usos.length === 0 || sumaUsos < cantidad - 1e-9) {
            throw new Error(
              '«' +
                it.nombre +
                '» es de una venta vieja sin registro de lotes: no se puede devolver a su lote. Ajusta el stock en Inventario y el dinero en Caja.'
            );
          }
          let falta = cantidad;
          const quedanReves: LoteUsado[] = [];
          for (let i = usos.length - 1; i >= 0; i--) {
            const u = usos[i];
            if (!u) continue;
            const toma = q(Math.min(n(u.cantidad), falta));
            if (toma > 0) {
              lotesRestaurados.unshift({ loteId: u.loteId, cantidad: toma, costo: n(u.costo) });
              falta = q(falta - toma);
            }
            const queda = q(n(u.cantidad) - toma);
            if (queda > 0) quedanReves.unshift({ loteId: u.loteId, cantidad: queda, costo: n(u.costo) });
          }
          lotesQuedan = quedanReves;
          costo = m(lotesRestaurados.reduce((s, u) => s + n(u.costo) * n(u.cantidad), 0));
        }
        const precio = n(it.precio);
        lineas.push({
          itemIndex,
          productoId: it.productoId,
          nombre: it.nombre,
          cantidad,
          precio,
          costo,
          ganancia: m(precio * cantidad - costo),
          ...(lotesRestaurados.length ? { lotesRestaurados } : {}),
        });
        restaurados.push(...lotesRestaurados);
        const cantidadQueda = q(restante - cantidad);
        const costoQueda = m(n(it.costo) - costo);
        itemsActualizados[itemIndex] = {
          ...it,
          cantidad: cantidadQueda,
          costo: costoQueda,
          ganancia: m(precio * cantidadQueda - costoQueda),
          lotesUsados: lotesQuedan,
          cantidadDevuelta: q(n(it.cantidadDevuelta ?? 0) + cantidad),
        };
      }

      const totalDevuelto = m(lineas.reduce((s, l) => s + l.precio * l.cantidad, 0));
      const costoDevuelto = m(lineas.reduce((s, l) => s + l.costo, 0));
      const gananciaRevertida = m(totalDevuelto - costoDevuelto);
      const metodoPago = metodoPagoDeVenta(vDB);

      // Dinero según el pago original.
      let reembolsoCaja = 0;
      let reduccionFiado = 0;
      let diferenciaExtinguida = 0;
      const fiado = metodoPago === 'fiado' ? await db.fiados.where('ventaId').equals(ventaId).first() : undefined;
      if (metodoPago === 'efectivo') {
        // Solo vuelve el efectivo que entró: si se recibió menos que
        // el total, la devolución primero extingue esa diferencia.
        const devueltoPrevio = m(previas.reduce((s, d) => s + n(d.totalDevuelto), 0));
        const vigenteAntes = m(n(vDB.total) - devueltoPrevio);
        const vigenteDespues = m(vigenteAntes - totalDevuelto);
        const recibido = n(vDB.recibido);
        const cajaAntes = recibido > 0 ? Math.min(recibido, vigenteAntes) : vigenteAntes;
        const cajaDespues = recibido > 0 ? Math.min(recibido, Math.max(vigenteDespues, 0)) : vigenteDespues;
        reembolsoCaja = m(Math.max(0, cajaAntes - cajaDespues));
        diferenciaExtinguida = m(totalDevuelto - reembolsoCaja);
      } else if (metodoPago === 'fiado') {
        if (!fiado) throw new Error('Esta venta fiada no tiene su fiado registrado: revísala en Fiados');
        const saldo = saldoPendienteDe(fiado);
        reduccionFiado = m(Math.min(totalDevuelto, saldo));
        // Lo ya abonado por encima de lo que queda vuelve en efectivo.
        reembolsoCaja = m(totalDevuelto - reduccionFiado);
      }
      // transferencia/tarjeta (ventas viejas): reembolso por el mismo
      // canal, sin tocar caja; el libro acredita Banco/Tarjeta.

      // Cambio: venta nueva hoy con el producto que se lleva, FIFO
      // contra el stock ya restaurado (puede llevarse lo devuelto).
      let ventaNueva: Venta | null = null;
      let diferencia: number | undefined;
      let usadosNuevo: LoteUsado[] = [];
      let precioNuevo = 0;
      let cantidadCambio = 0;
      if (cambio) {
        const producto = await db.productos.get(cambio.productoId);
        if (!producto || producto.archivado) throw new Error('El producto del cambio ya no está en el catálogo');
        // Lo que se lleva sigue la misma regla que una venta: fracción
        // solo si el producto del cambio se vende por peso.
        const rCambio = normalizarCantidadVenta(cambio.cantidad, producto.porPeso === true);
        if (!rCambio.ok) {
          throw new Error(
            rCambio.codigo === 'entera'
              ? '«' + producto.nombre + '» se vende por unidades enteras: elige una cantidad entera para el cambio'
              : 'Elige el producto del cambio y su cantidad'
          );
        }
        cantidadCambio = rCambio.cantidad;
        precioNuevo = cambio.precio != null ? nDinero(cambio.precio) : nDinero(producto.precio);
        if (!(precioNuevo >= 0)) throw new Error('El precio del producto del cambio no es válido');
        const lotesProducto = await db.lotes.where('productoId').equals(cambio.productoId).toArray();
        const simulados = simularLotes(lotesProducto);
        for (const u of restaurados) {
          const lote = simulados.find((l) => l.id === u.loteId);
          if (lote) lote.cantidadVendida = q(Math.max(0, n(lote.cantidadVendida) - n(u.cantidad)));
        }
        const f = calcFIFO(cambio.productoId, cantidadCambio, simulados);
        if (f.error) throw new Error('«' + producto.nombre + '»: ' + f.error);
        usadosNuevo = f.lotesUsados;
        const totalNuevo = m(precioNuevo * cantidadCambio);
        diferencia = m(totalNuevo - totalDevuelto);
        ventaNueva = {
          id: '', // se fija con el id determinista de la devolución
          fecha,
          items: [
            {
              productoId: producto.id,
              nombre: producto.nombre,
              cantidad: cantidadCambio,
              ...(producto.unidad ? { unidad: producto.unidad } : {}),
              precio: precioNuevo,
              costo: f.costoTotal,
              ganancia: m(totalNuevo - f.costoTotal),
              lotesUsados: usadosNuevo,
            },
          ],
          total: totalNuevo,
          ganancia: m(totalNuevo - f.costoTotal),
          anulada: false,
          metodoPago,
          ...(vDB.vendedor ? { vendedor: vDB.vendedor } : {}),
          ...(vDB.dispositivo ? { dispositivo: vDB.dispositivo } : {}),
        };
      }

      // Id determinista: mismo estado previo + mismas líneas + mismo
      // cambio = misma devolución en cualquier teléfono.
      const estadoPrevio = lineas.map((l) => [
        l.itemIndex,
        l.cantidad,
        q(n(items[l.itemIndex]?.cantidadDevuelta ?? 0)),
      ]);
      const devId =
        'dev-' +
        ventaId +
        '-' +
        huella(
          JSON.stringify([estadoPrevio, cambio ? [cambio.productoId, cantidadCambio, precioNuevo] : null, metodoPago])
        );
      const yaRegistrada = previas.find((d) => d.id === devId);
      if (yaRegistrada) {
        resultado = { devolucion: yaRegistrada, sinCambio: true };
        return;
      }

      const movId = reembolsoCaja > EPSILON_DINERO ? 'mc-' + devId : null;
      const devolucion: DevolucionVenta = {
        id: devId,
        fecha,
        motivo: motivoLimpio,
        tipo: cambio ? 'cambio' : 'devolucion',
        lineas,
        totalDevuelto,
        costoDevuelto,
        gananciaRevertida,
        metodoPago,
        reembolsoCaja,
        reduccionFiado,
        diferenciaExtinguida,
        movId,
        ...(ventaNueva ? { ventaNuevaId: 'v-cambio-' + devId, diferencia } : {}),
      };

      await P(db.ventas, { ...vDB, items: itemsActualizados, devoluciones: [...previas, devolucion] });
      if (restaurados.length) await aplicarLotesEnBD(restaurados, -1);
      if (movId) {
        await db.movCaja.put({
          id: movId,
          fecha,
          registradaEn: fecha,
          tipo: 'egreso',
          monto: reembolsoCaja,
          concepto: conceptoMovDevolucion(devolucion),
          metodoPago: 'efectivo',
        } satisfies MovCaja);
      }
      if (fiado && reduccionFiado > 0) {
        const totalFiado = m(n(fiado.total) - reduccionFiado);
        // Copias reconciliadas desde la fuente con el total nuevo
        // (antes podía quedar pagado con saldo sub-centavo guardado).
        await db.fiados.put({
          ...reconciliarFiado(fiado, { total: totalFiado }),
          actualizadoEn: Date.now(),
        });
      }
      if (ventaNueva) {
        ventaNueva.id = 'v-cambio-' + devId;
        await P(db.ventas, ventaNueva);
        if (usadosNuevo.length) await aplicarLotesEnBD(usadosNuevo, 1);
        if (metodoPago === 'fiado' && fiado) {
          await db.fiados.put(
            deps.crearFiado(ventaNueva, fiado.cliente, fiado.fechaVencimiento ?? null, fiado.clienteId ?? null)
          );
        }
      }
      resultado = { devolucion, sinCambio: false };
    });

    if (!resultado) throw new Error('No se pudo registrar la devolución');
    const r: ResultadoDevolucion = resultado;
    if (!r.sinCambio) {
      await deps.recargarVentasTrasCambio();
      await useLotesStore().cargarLotes();
      await deps.recargarFiadosMovCaja().catch((e) => console.warn('recargar tras devolución', e));
      const refs = [
        { tabla: 'ventas' as const, id: ventaId },
        ...(r.devolucion.ventaNuevaId ? [{ tabla: 'ventas' as const, id: r.devolucion.ventaNuevaId }] : []),
        ...(r.devolucion.movId ? [{ tabla: 'movCaja' as const, id: r.devolucion.movId }] : []),
      ];
      programarRegeneracionAsientos(250, refs).catch((e) => console.warn('regenerar asientos', e));
    }
    return r;
  }

  return { devolverVenta };
}

/** Frase corta y exacta del dinero para el toast/diálogo. */
export function fraseDineroDevolucion(d: DevolucionVenta): string {
  if (d.tipo === 'cambio' && d.diferencia != null) {
    // Neto real: la venta nueva entra por su método y el reembolso
    // sale de caja; con diferencia de cobro extinguida o exceso
    // abonado el neto no es solo `diferencia`.
    const partes: string[] = [];
    if (d.metodoPago === 'fiado') {
      const deudaNeta = m(n(d.diferencia) + n(d.reembolsoCaja));
      if (Math.abs(deudaNeta) > EPSILON_DINERO) {
        partes.push(deudaNeta > 0 ? 'la deuda sube ' + fmt(deudaNeta) : 'la deuda baja ' + fmt(-deudaNeta));
      }
      if (n(d.reembolsoCaja) > EPSILON_DINERO) partes.push('devuelve ' + fmt(n(d.reembolsoCaja)) + ' de caja');
    } else if (d.metodoPago === 'efectivo') {
      const cajaNeta = m(n(d.diferencia) + n(d.diferenciaExtinguida));
      if (Math.abs(cajaNeta) > EPSILON_DINERO) {
        partes.push(cajaNeta > 0 ? 'el cliente paga ' + fmt(cajaNeta) + ' más' : 'se le devuelven ' + fmt(-cajaNeta));
      }
    } else if (Math.abs(n(d.diferencia)) > EPSILON_DINERO) {
      partes.push('diferencia de ' + fmt(Math.abs(n(d.diferencia))) + ' por ' + d.metodoPago);
    }
    return partes.join(' · ') || 'sin diferencia de precio';
  }
  const partes: string[] = [];
  if (n(d.reembolsoCaja) > EPSILON_DINERO) partes.push('devuelve ' + fmt(n(d.reembolsoCaja)) + ' de caja');
  if (n(d.reduccionFiado) > EPSILON_DINERO) partes.push('baja la deuda en ' + fmt(n(d.reduccionFiado)));
  if (n(d.diferenciaExtinguida) > EPSILON_DINERO) {
    partes.push(fmt(n(d.diferenciaExtinguida)) + ' era diferencia de cobro (no entró a caja)');
  }
  return partes.join(' · ') || 'sin movimiento de caja';
}
