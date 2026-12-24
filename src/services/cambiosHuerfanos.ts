/**
 * Ventas de cambio huérfanas (P1-2, revisión oleada 7.6.0).
 *
 * Un cambio crea dos filas: la venta original con la devolución
 * embebida y la venta nueva `v-cambio-<devId>`. Si dos teléfonos
 * hacen gestos DIVERGENTES sobre la misma venta (uno cambia, otro
 * devuelve simple o cambia por otra cosa), el LWW por fila deja una
 * sola versión de la venta original —la ganadora— pero la venta de
 * cambio del gesto perdedor es una fila nueva que nadie pisa: queda
 * huérfana, sin devolución viva que la justifique, e inventa caja,
 * ganancia y deuda (su total cuenta como venta normal y su stock
 * salió del lote). El espejo de reembolso huérfano ya se reconciliaba
 * (`reconciliarEspejosDevolucion`); la venta de cambio no.
 *
 * Reconciliación contra las devoluciones vivas, al cargar ventas y
 * tras aplicar filas remotas (sync): una `v-cambio-…` que ninguna
 * devolución viva referencia se ANULA con motivo visible —nunca se
 * borra en silencio—, su stock vuelve a sus lotes y su fiado (si era
 * fiada) deja de deber. Quien llama avisa (toast al cargar, aviso en
 * el resultado de sync) solo en la transición, no en cada pasada.
 *
 * Reversible a propósito: si la devolución viva aparece después
 * (sync parcial: llegó la venta de cambio antes que la original
 * actualizada, o el LWW vuelve a la versión con el cambio), la
 * anulada POR ESTA reconciliación —motivo exacto— revive con su
 * stock y su fiado. Una anulada por el jefe (otro motivo) no se
 * toca jamás.
 */
import type Dexie from 'dexie';
import type { Table } from 'dexie';
import type { Fiado, Lote, Venta } from '../types';
import { devolucionesVenta, itemsVenta } from '../types';
import { n, m, q } from '../utils/numero';
import { P } from '../utils/persistencia';

/** Motivo exacto de la anulación automática: marca y rastro a la vez. */
export const MOTIVO_CAMBIO_HUERFANO =
  'Cambio sin devolución: dos teléfonos registraron gestos distintos y este cambio quedó sin la devolución que lo justificaba';

export interface ResultadoCambiosHuerfanos {
  /** Ventas de cambio anuladas en esta pasada (para avisar). */
  anuladas: Venta[];
  /** Anuladas por esta reconciliación que revivieron en esta pasada. */
  revividas: Venta[];
}

/** Frase del aviso visible para una pasada con cambios. */
export function avisoCambiosHuerfanos(r: ResultadoCambiosHuerfanos): string | null {
  const partes: string[] = [];
  if (r.anuladas.length > 0) {
    partes.push(
      r.anuladas.length === 1
        ? 'Se anuló 1 venta de cambio que quedó sin su devolución (dos teléfonos registraron gestos distintos): no cuenta en caja ni en ganancia y quedó en el historial con su motivo. Si el cliente ya había pagado la diferencia, hay que devolvérsela.'
        : `Se anularon ${r.anuladas.length} ventas de cambio que quedaron sin su devolución (dos teléfonos registraron gestos distintos): no cuentan en caja ni en ganancia y quedaron en el historial con su motivo. Si el cliente ya había pagado la diferencia, hay que devolvérsela.`
    );
  }
  if (r.revividas.length > 0) {
    partes.push(
      r.revividas.length === 1
        ? 'La devolución de 1 venta de cambio apareció: la venta volvió a contar.'
        : `La devolución de ${r.revividas.length} ventas de cambio apareció: volvieron a contar.`
    );
  }
  return partes.length ? partes.join(' ') : null;
}

/**
 * Ajusta `cantidadVendida` de los lotes de una venta (signo −1 al
 * anular: el stock vuelve; +1 al revivir: sale otra vez). Tolerante
 * con el lote que ya no existe (borrado en otro teléfono): la venta
 * se anula igual para que deje de inventar dinero, y el stock de un
 * lote ausente no se puede restaurar. Nunca deja el contador
 * negativo ni por encima de lo inicial.
 */
async function ajustarLotes(
  tablaLotes: Table<Lote, string>,
  venta: Venta,
  signo: 1 | -1,
  cache: Map<string, Lote>
): Promise<void> {
  const delta = new Map<string, number>();
  for (const it of itemsVenta(venta)) {
    if (it.anulado) continue;
    for (const u of it.lotesUsados || []) {
      delta.set(u.loteId, q((delta.get(u.loteId) || 0) + signo * n(u.cantidad)));
    }
  }
  for (const [loteId, d] of delta) {
    if (d === 0) continue;
    let lote = cache.get(loteId);
    if (!lote) {
      lote = await tablaLotes.get(loteId);
      if (!lote) continue;
    }
    const nueva = Math.min(Math.max(q(n(lote.cantidadVendida) + d), 0), n(lote.cantidadInicial));
    const actualizado = { ...lote, cantidadVendida: nueva };
    cache.set(loteId, actualizado);
    await P(tablaLotes, actualizado);
  }
}

/**
 * Neutraliza o revive el fiado de una venta de cambio. No se borra:
 * al anular, el total baja a lo ya abonado (saldo 0, pagado) y el
 * rastro de abonos queda; al revivir, el total vuelve al de la
 * venta y el saldo se recalcula. Sin fiado no hay nada que hacer.
 */
async function ajustarFiado(tablaFiados: Table<Fiado, string>, venta: Venta, anulando: boolean): Promise<void> {
  const fiado = await tablaFiados.where('ventaId').equals(venta.id).first();
  if (!fiado) return;
  const abonado = m(n(fiado.abonado));
  const total = anulando ? abonado : m(n(venta.total));
  const saldo = m(Math.max(0, total - abonado));
  await P(tablaFiados, {
    ...fiado,
    total,
    saldoPendiente: saldo,
    estado: saldo <= 0.01 ? ('pagado' as const) : ('pendiente' as const),
    actualizadoEn: Date.now(),
  });
}

/**
 * Reconcilia las ventas de cambio contra las devoluciones vivas de
 * la BD dada (la global al cargar, la del motor al sincronizar).
 * Todo en una transacción: o se anula/revive entero o nada. Escribe
 * con `P()` para que la anulación viaje por sync al otro teléfono.
 */
export async function reconciliarVentasCambioHuerfanas(db: Dexie): Promise<ResultadoCambiosHuerfanos> {
  const tablaVentas = db.table<Venta, string>('ventas');
  const tablaLotes = db.table<Lote, string>('lotes');
  const tablaFiados = db.table<Fiado, string>('fiados');
  const resultado: ResultadoCambiosHuerfanos = { anuladas: [], revividas: [] };

  // Sin ventas de cambio no hay nada que juzgar (caso normal): una
  // sola lectura indexada por prefijo y fuera.
  const candidatasPrevias = await tablaVentas.where('id').startsWith('v-cambio-').toArray();
  if (candidatasPrevias.length === 0) return resultado;

  let tablaCambios: Table<unknown, number> | null = null;
  try {
    tablaCambios = db.table<unknown, number>('cambios');
  } catch {
    // BD sin cambios (tests mínimos): P() ya degrada a put directo.
  }
  const tablas = [tablaVentas, tablaLotes, tablaFiados, ...(tablaCambios ? [tablaCambios] : [])];
  await db.transaction('rw', tablas, async () => {
    // Lectura fresca dentro de la transacción: la venta original
    // pudo actualizarse (sync/pestaña) entre el vistazo y aquí.
    const ventas = await tablaVentas.toArray();
    const vivas = new Set<string>();
    for (const v of ventas) {
      if (v.anulada) continue;
      for (const d of devolucionesVenta(v)) {
        if (d.ventaNuevaId) vivas.add(d.ventaNuevaId);
      }
    }
    const cacheLotes = new Map<string, Lote>();
    for (const v of ventas) {
      if (!v.id.startsWith('v-cambio-')) continue;
      const viva = vivas.has(v.id);
      if (!viva && !v.anulada) {
        const anulada: Venta = {
          ...v,
          anulada: true,
          fechaAnulacion: new Date().toISOString(),
          motivoAnulacion: MOTIVO_CAMBIO_HUERFANO,
          estadoConflicto: null,
        };
        await P(tablaVentas, anulada);
        await ajustarLotes(tablaLotes, v, -1, cacheLotes);
        await ajustarFiado(tablaFiados, v, true);
        resultado.anuladas.push(anulada);
      } else if (viva && v.anulada && v.motivoAnulacion === MOTIVO_CAMBIO_HUERFANO) {
        const revivida: Venta = { ...v, anulada: false };
        delete revivida.fechaAnulacion;
        delete revivida.motivoAnulacion;
        await P(tablaVentas, revivida);
        await ajustarLotes(tablaLotes, v, 1, cacheLotes);
        await ajustarFiado(tablaFiados, v, false);
        resultado.revividas.push(revivida);
      }
    }
  });
  return resultado;
}
