/**
 * Conflictos de sincronización entre teléfonos (lote A8, diseño §4).
 *
 * Regla de oro: una venta que ya cobró dinero NUNCA se borra en silencio.
 * Cuando dos teléfonos venden la última unidad, el re-juego FIFO
 * (`rejugarStock` en fifo.ts) marca la segunda como 'sin-stock' y queda
 * en la lista «Ventas en conflicto» que solo ve el jefe; el jefe la
 * confirma como fiado/encargo o la anula con devolución. Una venta que
 * llega cuando su período ya está cerrado no reabre el cierre: cae en el
 * período siguiente marcada 'fuera-periodo'.
 *
 * El resolutor corre tras aplicar filas remotas (motor), al abrir la
 * vista de conflictos y antes de cerrar un período. Escribe solo con
 * `P()` (cambios registrados, así las marcas se sincronizan).
 */
import type Dexie from 'dexie';
import type { Table } from 'dexie';
import type { Ajuste, Lote, Venta } from '../types';
import { rejugarStock } from './fifo';
import { fechaMs } from '../utils/fecha';
import { fechaEnPeriodoCerrado } from '../utils/periodo';
import { crearEnPeriodo } from '../utils/fecha';
import { P } from '../utils/persistencia';

/** Resumen de lo que hizo una pasada del resolutor. */
export interface ResumenConflictos {
  /** Ventas marcadas 'sin-stock' en esta pasada. */
  sinStock: number;
  /** Ventas marcadas 'fuera-periodo' en esta pasada. */
  fueraPeriodo: number;
  /** Marcas limpiadas (stock que llegó después, o conflicto resuelto). */
  limpiadas: number;
}

/** Lee `periodoInicio` de la config (fila 'cfg'); null si no hay. */
export async function leerPeriodoInicio(db: Dexie): Promise<string | null> {
  const fila = (await db.table('config').get('cfg')) as { value?: unknown } | undefined;
  const valor = fila?.value as { periodoInicio?: unknown } | undefined;
  return typeof valor?.periodoInicio === 'string' && valor.periodoInicio ? valor.periodoInicio : null;
}

/**
 * ¿La venta llegó tarde y su dinero aún no se contó en ningún período?
 * Su fecha es anterior al inicio del período actual y está marcada
 * 'fuera-periodo' o ya la resolvió el jefe (su marca se limpió al
 * resolver, pero el dinero sigue sin contarse).
 * FIX-A (R2 E1): una venta YA CONTADA en un cierre (tardiaContadaEnCierre)
 * no vuelve a contar nunca: sin esta marca el cierre limpiaba solo
 * `estadoConflicto`, el resolutor la volvía a marcar 'fuera-periodo'
 * (su fecha sigue siendo anterior al período actual) y cada cierre
 * siguiente la contaba otra vez, para siempre.
 */
export function esVentaTardiaSinContar(v: Venta, periodoInicio: string | null): boolean {
  if (v.anulada || !periodoInicio || v.tardiaContadaEnCierre) return false;
  return (
    fechaEnPeriodoCerrado(v.fecha, periodoInicio) &&
    (v.estadoConflicto === 'fuera-periodo' || v.resolucionConflicto != null)
  );
}

/**
 * ¿La venta cuenta en el período actual (vivo o al cerrar)? Está en el
 * período por fecha, o llegó tarde y aún no se contó: marcada
 * 'fuera-periodo', o ya resuelta por el jefe (su marca se limpió al
 * resolver, pero el dinero sigue sin contarse en ningún período).
 * Misma base que `crearEnPeriodo(periodoInicio)` más la regla tardía.
 */
export function cuentaEnPeriodoActual(v: Venta, periodoInicio: string | null): boolean {
  if (v.anulada) return false;
  if (!periodoInicio) return true;
  const f = fechaMs(v.fecha);
  const ini = fechaMs(periodoInicio);
  if (!f || !ini) return false;
  if (f >= ini) return true;
  return esVentaTardiaSinContar(v, periodoInicio);
}

/** Ventas del período actual (no anuladas), para cifras vivas y cierres. */
export function ventasDelPeriodoActual(ventas: Venta[], periodoInicio: string | null): Venta[] {
  return ventas.filter((v) => cuentaEnPeriodoActual(v, periodoInicio));
}

/**
 * ¿Cuántas ventas del período actual se cobraron con un precio anterior
 * al cambio de catálogo? (lote A8, diseño §4.2: el precio del carrito
 * queda congelado; el jefe ve el aviso discreto en Ventas).
 */
export function contarVentasPrecioAnterior(ventas: Venta[], periodoInicio: string | null): number {
  const enPeriodo = crearEnPeriodo(periodoInicio ?? 0);
  return ventas.filter((v) => !v.anulada && v.precioAnterior && enPeriodo(v.fecha)).length;
}

/**
 * Re-juega el stock y marca/limpia los conflictos de las ventas.
 * - 'fuera-periodo' manda sobre 'sin-stock': una venta tardía se cuenta
 *   en el período siguiente y solo el cierre limpia su marca.
 * - Una venta con resolución del jefe nunca vuelve a marcarse: la
 *   resolución es definitiva (si quedó una marca, se limpia).
 * - 'sin-stock' se pone cuando el re-juego no la cubre y se quita cuando
 *   vuelve a caber (llegó una compra después).
 * - Las ventas anuladas no se tocan.
 */
export async function resolverConflictosStock(db: Dexie): Promise<ResumenConflictos> {
  const periodoInicio = await leerPeriodoInicio(db);
  const ventas = (await db.table('ventas').toArray()) as Venta[];
  const lotes = (await db.table('lotes').toArray()) as Lote[];
  const ajustes = (await db.table('ajustes').toArray()) as Ajuste[];
  // `db.table()` devuelve la clave como IndexableType; las ventas usan
  // id string: el cast es para `P()`, que exige `Table<T, string>`.
  const tablaVentas = db.table('ventas') as unknown as Table<Venta, string>;
  const sinStock = rejugarStock(ventas, lotes, ajustes);
  const resumen: ResumenConflictos = { sinStock: 0, fueraPeriodo: 0, limpiadas: 0 };

  for (const v of ventas) {
    if (v.anulada) continue;
    // La resolución del jefe es definitiva: la venta no vuelve a
    // marcarse (ni siquiera como fuera de período) y su marca se limpia.
    if (v.resolucionConflicto) {
      if (v.estadoConflicto) {
        await P(tablaVentas, { ...v, estadoConflicto: null });
        resumen.limpiadas++;
      }
      continue;
    }
    // Venta tardía: fuera de período; solo el cierre limpia la marca.
    // FIX-A (R2 E1): una venta YA CONTADA en un cierre no se vuelve a
    // marcar: su fecha sigue siendo anterior al período actual y sin
    // este guard el resolutor la re-marcaba 'fuera-periodo' tras cada
    // cierre y el cierre siguiente la contaba otra vez.
    if (periodoInicio && !v.tardiaContadaEnCierre && fechaEnPeriodoCerrado(v.fecha, periodoInicio)) {
      if (v.estadoConflicto !== 'fuera-periodo') {
        await P(tablaVentas, { ...v, estadoConflicto: 'fuera-periodo' });
        resumen.fueraPeriodo++;
      }
      continue;
    }
    const enConflicto = sinStock.has(v.id);
    if (enConflicto && v.estadoConflicto !== 'sin-stock') {
      await P(tablaVentas, { ...v, estadoConflicto: 'sin-stock' });
      resumen.sinStock++;
    } else if (!enConflicto && v.estadoConflicto === 'sin-stock') {
      await P(tablaVentas, { ...v, estadoConflicto: null });
      resumen.limpiadas++;
    }
  }

  return resumen;
}
