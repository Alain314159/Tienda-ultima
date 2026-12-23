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
 * FALSO POSITIVO (2026-12-09, hallazgo 2 de la prueba en dos pestañas):
 * el cierre avanza `periodoInicio` al instante del cierre, así que TODA
 * venta de ese día (hecha ANTES del cierre) queda con fecha anterior al
 * nuevo `periodoInicio`. El resolutor las marcaba 'fuera-periodo' aunque
 * el cierre acababa de contarlas — y el cierre siguiente las volvía a
 * contar (doble conteo). Una venta DENTRO de un período cerrado NO es
 * conflicto: solo lo es la que LLEGÓ TARDE (su período ya estaba cerrado
 * cuando se conoció aquí). La distinción se hace así, en orden:
 *   1. Marca directa: el cierre estampa `contadaEnCierre` en TODAS las
 *      ventas que cuenta (ver `cerrarPeriodo` en useCierresStore).
 *   2. Reconciliación del cierre: si las candidatas no anuladas con fecha
 *      dentro del rango del cierre son EXACTAMENTE las que contó (mismo
 *      nº y mismo total), todas estaban en la BD al cerrar.
 *   3. Marca de agua de `cambios`: la primera entrada de la venta es
 *      anterior a la del cierre (la venta ya se conocía aquí al cerrar).
 * Sin ninguna evidencia, una venta con fecha anterior al período actual
 * se sigue marcando 'fuera-periodo' (su dinero no se contó en ningún
 * período: mejor verla en la lista que perderla en silencio).
 *
 * El resolutor corre tras aplicar filas remotas (motor), al abrir la
 * vista de conflictos y antes de cerrar un período. Escribe solo con
 * `P()` (cambios registrados, así las marcas se sincronizan).
 */
import type Dexie from 'dexie';
import { EPSILON_DINERO } from '../utils/dinero';
import type { Table } from 'dexie';
import type { Ajuste, Cierre, Lote, Venta } from '../types';
import { rejugarStock } from './fifo';
import { fechaMs } from '../utils/fecha';
import { fechaEnPeriodoCerrado } from '../utils/periodo';
import { crearEnPeriodo } from '../utils/fecha';
import { P } from '../utils/persistencia';
import type { Cambio } from '../sync/tipos';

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
  if (v.anulada || !periodoInicio || v.tardiaContadaEnCierre || v.contadaEnCierre) return false;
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
 * Un cierre como rango de instantes, para decidir si una venta cae
 * dentro del período que cerró (2026-12-09, hallazgo 2).
 */
export interface RangoCierre {
  id: string;
  iniMs: number;
  finMs: number;
  /** Nº de ventas (sin anular) que contó el cierre, si se guardó. */
  numVentas: number | null;
  /** Total de ventas que contó el cierre, si se guardó. */
  ventasTotal: number | null;
}

/** Rango de un cierre, o null si no trae los instantes que lo delimitan. */
export function rangoCierre(c: Cierre): RangoCierre | null {
  const ini = fechaMs(c.periodoInicio || '');
  const fin = fechaMs(c.periodoFin || c.fecha || '');
  if (!ini || !fin) return null;
  return {
    id: c.id,
    iniMs: ini,
    finMs: fin,
    numVentas: c.numVentas ?? null,
    ventasTotal: c.ventas ?? null,
  };
}

/** ¿La fecha cae dentro del rango de algún cierre? (puro, testeable). */
export function cierreQueCubreFecha(fecha: string, rangos: RangoCierre[]): RangoCierre | undefined {
  const f = fechaMs(fecha);
  if (!f) return undefined;
  return rangos.find((r) => f >= r.iniMs && f <= r.finMs);
}

/**
 * ¿Las candidatas (no anuladas, fecha dentro del rango del cierre) son
 * EXACTAMENTE las que contó el cierre? Si el nº y el total coinciden,
 * todas estaban en la BD al cerrar: ninguna llegó tarde (puro,
 * testeable). Con numVentas/ventasTotal ausentes (cierres viejos) no se
 * puede afirmar nada: false. Límite residual: una venta tardía que
 * llegue después del cierre Y una venta del rango anulada después con el
 * mismo total cuadrarían igual los números; es el caso que cubre la
 * marca de agua de `cambios` cuando sobrevive.
 */
export function cierreReconciliaConVentas(rango: RangoCierre, candidatas: Venta[]): boolean {
  if (rango.numVentas === null || rango.ventasTotal === null) return false;
  if (candidatas.length !== rango.numVentas) return false;
  const suma = candidatas.reduce((s, v) => s + (Number(v.total) || 0), 0);
  return Math.abs(suma - rango.ventasTotal) < EPSILON_DINERO;
}

/**
 * Marca de agua de llegada (2026-12-09): el id de la PRIMERA entrada en
 * `cambios` de una fila es el momento en que ESTE teléfono la conoció
 * (creación local o aplicación de una fila remota por el motor). null si
 * no queda ninguna entrada (compactación o fila sembrada directa): sin
 * evidencia, no «tarde».
 */
async function primeraEntradaCambios(db: Dexie, tabla: string, registroId: string): Promise<number | null> {
  let filas: Cambio[];
  try {
    filas = (await db.table('cambios').where('[tabla+registroId]').equals([tabla, registroId]).toArray()) as Cambio[];
  } catch {
    return null;
  }
  let min: number | null = null;
  for (const f of filas) {
    if (typeof f.id === 'number' && (min === null || f.id < min)) min = f.id;
  }
  return min;
}

/**
 * Re-juega el stock y marca/limpia los conflictos de las ventas.
 * - 'fuera-periodo' manda sobre 'sin-stock': una venta tardía se cuenta
 *   en el período siguiente y solo el cierre limpia su marca.
 * - Una venta con resolución del jefe nunca vuelve a marcarse: la
 *   resolución es definitiva (si quedó una marca, se limpia).
 * - 'sin-stock' se pone cuando el re-juego no la cubre y se quita cuando
 *   vuelve a caber (llegó una compra después).
 * - Una venta YA CONTADA en un cierre (marca `contadaEnCierre` /
 *   `tardiaContadaEnCierre`, o evidencia de que estaba en la BD al
 *   cerrar: reconciliación de totales o marca de agua) NUNCA se marca
 *   'fuera-periodo': su fecha es anterior al período actual porque el
 *   cierre avanzó `periodoInicio` por encima de ella, no porque llegara
 *   tarde. Si trae una marca vieja de antes del arreglo, se limpia y se
 *   estampa `contadaEnCierre` para que las pasadas siguientes no tengan
 *   que deducirlo otra vez.
 * - Las ventas anuladas no se tocan.
 */
export async function resolverConflictosStock(db: Dexie): Promise<ResumenConflictos> {
  const periodoInicio = await leerPeriodoInicio(db);
  const ventas = (await db.table('ventas').toArray()) as Venta[];
  const lotes = (await db.table('lotes').toArray()) as Lote[];
  const ajustes = (await db.table('ajustes').toArray()) as Ajuste[];
  const cierres = (await db.table('cierres').toArray()) as Cierre[];
  // Oleada 2: un cierre deshecho o descartado por solape no es
  // evidencia de que una venta ya se contó: su período se reabrió o
  // lo representa el cierre elegido. Solo los vigentes dan rango.
  const rangos = cierres
    .filter((c) => !c.deshechoEn && !c.descartadoPorSolape)
    .map(rangoCierre)
    .filter((r): r is RangoCierre => r !== null);
  // `db.table()` devuelve la clave como IndexableType; las ventas usan
  // id string: el cast es para `P()`, que exige `Table<T, string>`.
  const tablaVentas = db.table('ventas') as unknown as Table<Venta, string>;
  const sinStock = rejugarStock(ventas, lotes, ajustes);
  const resumen: ResumenConflictos = { sinStock: 0, fueraPeriodo: 0, limpiadas: 0 };

  // Candidatas por cierre (no anuladas, fecha dentro de su rango): la
  // reconciliación de totales se calcula una sola vez por rango.
  const candidatasPorRango = new Map<string, Venta[]>();
  for (const v of ventas) {
    if (v.anulada) continue;
    const r = cierreQueCubreFecha(v.fecha, rangos);
    if (!r) continue;
    const arr = candidatasPorRango.get(r.id) ?? [];
    arr.push(v);
    candidatasPorRango.set(r.id, arr);
  }
  const reconciliaPorRango = new Map<string, boolean>();
  for (const [id, cands] of candidatasPorRango) {
    const r = rangos.find((x) => x.id === id);
    if (r) reconciliaPorRango.set(id, cierreReconciliaConVentas(r, cands));
  }
  // Marca de agua de cada cierre, perezosa (solo se consulta el cierre
  // que cubre una venta sin marca directa ni reconciliación).
  const marcaAguaCierre = new Map<string, number | null>();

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
    // Venta YA CONTADA en un cierre: nunca es conflicto de período.
    // Marca directa (la pone el cierre al contar) o evidencia de que
    // estaba en la BD al cerrar. Si traía una marca 'fuera-periodo'
    // vieja (falso positivo de antes del arreglo), se limpia y se
    // estampa la marca para las pasadas siguientes.
    const contadaDirecta = Boolean(v.contadaEnCierre || v.tardiaContadaEnCierre);
    let contadaPorEvidencia: string | null = null;
    if (!contadaDirecta && periodoInicio && fechaEnPeriodoCerrado(v.fecha, periodoInicio)) {
      const rango = cierreQueCubreFecha(v.fecha, rangos);
      if (rango) {
        if (reconciliaPorRango.get(rango.id)) {
          contadaPorEvidencia = rango.id;
        } else {
          let marcaCierre = marcaAguaCierre.get(rango.id);
          if (marcaCierre === undefined) {
            marcaCierre = await primeraEntradaCambios(db, 'cierres', rango.id);
            marcaAguaCierre.set(rango.id, marcaCierre);
          }
          const marcaVenta = await primeraEntradaCambios(db, 'ventas', v.id);
          if (marcaCierre !== null && marcaVenta !== null && marcaVenta < marcaCierre) {
            contadaPorEvidencia = rango.id;
          }
        }
      }
    }
    if (contadaDirecta || contadaPorEvidencia) {
      if (v.estadoConflicto === 'fuera-periodo') {
        await P(tablaVentas, {
          ...v,
          estadoConflicto: null,
          contadaEnCierre: v.contadaEnCierre ?? contadaPorEvidencia ?? v.tardiaContadaEnCierre ?? null,
        });
        resumen.limpiadas++;
      } else if (contadaPorEvidencia && !v.contadaEnCierre) {
        // Sin marca que limpiar, pero la evidencia es nueva: estamparla
        // para que las pasadas siguientes no tengan que deducirla.
        await P(tablaVentas, { ...v, contadaEnCierre: contadaPorEvidencia });
      }
      // Una venta contada puede seguir sin stock (dos teléfonos
      // vendieron la última unidad): el re-juego de abajo la marca.
    } else if (periodoInicio && fechaEnPeriodoCerrado(v.fecha, periodoInicio)) {
      // Venta tardía de verdad: fuera de período; solo el cierre
      // limpia la marca. FIX-A (R2 E1) ya no aplica aquí: las contadas
      // se filtraron arriba por marca o evidencia.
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
