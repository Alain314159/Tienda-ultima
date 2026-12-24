/**
 * Deshacer durable de «Saldar» (oleada 1, frentes 20/43).
 *
 * Saldar es 1 toque sin diálogo; la vuelta atrás es esta barra, no el
 * toast de 5 s: el pendiente se persiste en `db.config` (clave local
 * `deshacerPendiente`, no viaja en sync ni en respaldo: el export solo
 * lleva la fila `cfg`) y sobrevive a navegar, a que Android mate la
 * app y a un apagón corto. Ventana: 10 minutos desde el saldar, con
 * hora límite visible en la barra. Deshacer NO es un borrado nuevo:
 * es la corrección de abono ya existente (corregir a 0 con motivo
 * «Toque sin querer»), con su rastro, su espejo de caja y su sync.
 *
 * Una sola acción pendiente: un saldar nuevo reemplaza al anterior
 * (el anterior sigue corregible en Fiados → Ver abonos → Corregir).
 */
import { db } from '../db';
import { P } from '../utils/persistencia';
import { m, n } from '../utils/numero';
import { EPSILON_DINERO } from '../utils/dinero';
import type { AbonoFiado, Fiado } from '../types';
import { estadoFiadoDe, saldoPendienteDe } from '../types';

export const CLAVE_DESHACER_PENDIENTE = 'deshacerPendiente';
/** Ventana para deshacer desde la barra: 10 minutos (constante única). */
export const VENTANA_DESHACER_MS = 10 * 60 * 1000;
/** La barra se ve 30 s; después se esconde pero el pendiente vive
 *  hasta que caduca (reabrir la app lo reofrece con su contexto). */
export const VISIBLE_DESHACER_MS = 30 * 1000;

export interface DeshacerPendiente {
  v: 1;
  tipo: 'saldar';
  fiadoId: string;
  abonoId: string;
  cliente: string;
  clienteId: string | null;
  monto: number;
  /** Deuda total que le quedaba al cliente tras saldar (otros fiados). */
  deudaRestante: number;
  creadoEn: number;
  expiraEn: number;
  periodoInicio: string | null;
}

// Aviso en memoria para la barra global: guardar/borrar el pendiente
// desde cualquier vista la refresca sin recargar la app.
const oyentes = new Set<() => void>();
export function alCambiarDeshacerPendiente(cb: () => void): () => void {
  oyentes.add(cb);
  return () => oyentes.delete(cb);
}
function avisarCambio() {
  for (const cb of [...oyentes]) {
    try {
      cb();
    } catch {
      /* un oyente roto no tumba el cobro */
    }
  }
}

/** Guarda el pendiente tras un saldar con éxito (reemplaza al anterior). */
export async function guardarDeshacerSaldar(datos: {
  fiado: Fiado;
  abono: AbonoFiado;
  deudaRestante: number;
  periodoInicio?: string | null;
  ahora?: number;
}): Promise<DeshacerPendiente> {
  const ahora = datos.ahora ?? Date.now();
  const pendiente: DeshacerPendiente = {
    v: 1,
    tipo: 'saldar',
    fiadoId: datos.fiado.id,
    abonoId: datos.abono.id,
    cliente: datos.fiado.cliente,
    clienteId: datos.fiado.clienteId ?? null,
    monto: m(n(datos.abono.monto)),
    deudaRestante: m(Math.max(n(datos.deudaRestante), 0)),
    creadoEn: ahora,
    expiraEn: ahora + VENTANA_DESHACER_MS,
    periodoInicio: datos.periodoInicio ?? null,
  };
  await P(db.config, { key: CLAVE_DESHACER_PENDIENTE, value: pendiente });
  avisarCambio();
  return pendiente;
}

/** Lee el pendiente guardado (null si no hay o está corrupto). */
export async function leerDeshacerPendiente(): Promise<DeshacerPendiente | null> {
  try {
    const rec = await db.config.get(CLAVE_DESHACER_PENDIENTE);
    const v = rec?.value as Partial<DeshacerPendiente> | undefined;
    if (
      !v ||
      v.v !== 1 ||
      v.tipo !== 'saldar' ||
      typeof v.fiadoId !== 'string' ||
      typeof v.abonoId !== 'string' ||
      typeof v.monto !== 'number' ||
      typeof v.creadoEn !== 'number' ||
      typeof v.expiraEn !== 'number'
    ) {
      return null;
    }
    return v as DeshacerPendiente;
  } catch {
    return null;
  }
}

/** Borra el pendiente (reclamado, descartado, caducado o importado). */
export async function borrarDeshacerPendiente(): Promise<void> {
  try {
    await db.config.delete(CLAVE_DESHACER_PENDIENTE);
  } catch {
    /* sin BD no hay pendiente que borrar */
  }
  avisarCambio();
}

export type ValidacionDeshacer = { ok: true } | { ok: false; motivo: string };

/**
 * ¿Sigue siendo seguro deshacer este saldar? Se comprueba al reofrecer
 * la barra y otra vez al tocar Deshacer, contra el fiado fresco de la
 * BD. Cualquier cambio entretanto (cierre de período, abono posterior,
 * corrección, sync remota que movió el fiado, reloj hacia atrás)
 * invalida: nunca se deshace un pago legítimo a ciegas.
 */
export function validarDeshacerPendiente(
  p: DeshacerPendiente,
  fiado: Fiado | null | undefined,
  periodoInicioActual: string | null | undefined,
  ahora: number = Date.now()
): ValidacionDeshacer {
  if (ahora >= p.expiraEn) return { ok: false, motivo: 'caducado' };
  // Reloj movido hacia atrás más allá de la ventana: el pendiente es
  // de «el futuro» y no se puede saber cuánto hace del saldar.
  if (p.creadoEn > ahora + VENTANA_DESHACER_MS) return { ok: false, motivo: 'reloj' };
  if (p.periodoInicio && periodoInicioActual && p.periodoInicio !== periodoInicioActual) {
    return { ok: false, motivo: 'periodo-cerrado' };
  }
  if (!fiado) return { ok: false, motivo: 'fiado-no-existe' };
  if (estadoFiadoDe(fiado) !== 'pagado' || saldoPendienteDe(fiado) > EPSILON_DINERO)
    return { ok: false, motivo: 'fiado-no-pagado' };
  const abonos = fiado.abonos || [];
  const indice = abonos.findIndex((a) => a.id === p.abonoId);
  if (indice < 0) return { ok: false, motivo: 'abono-no-existe' };
  const abono = abonos[indice];
  if (!abono) return { ok: false, motivo: 'abono-no-existe' };
  if (abono.anulado || m(n(abono.monto)) !== m(n(p.monto))) return { ok: false, motivo: 'abono-cambiado' };
  // Un abono vivo posterior sobre el mismo fiado: deshacer el saldar
  // ya no es la inversa exacta de lo último que pasó.
  if (abonos.slice(indice + 1).some((a) => !a.anulado && n(a.monto) > 0)) {
    return { ok: false, motivo: 'abono-posterior' };
  }
  return { ok: true };
}
