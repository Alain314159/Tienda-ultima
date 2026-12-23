/**
 * «Copia fuera del teléfono»: el estado que de verdad salva si se pierde,
 * se rompe o roban el teléfono.
 *
 * Hay dos vías, y cuentan las dos (sin obligar a elegir una):
 *  1. Sincronización reciente con la nube (`ultimaSyncNube`, la marca que
 *     deja cada vuelta correcta de sync).
 *  2. Export compartido fuera del teléfono (hoja de compartir del sistema:
 *     WhatsApp/correo/Drive a uno mismo). Que la hoja se complete NO
 *     prueba que el archivo quedara guardado fuera (pudo ir a una app
 *     del mismo teléfono o no guardarse): al compartir se registra
 *     solo como PENDIENTE (`registrarExportCompartidoPendiente`) y la
 *     copia fuera se registra cuando el usuario confirma que lo
 *     guardó fuera (`confirmarExportCompartidoPendiente`). Mientras
 *     tanto el recordatorio sigue activo: afirmar la salida sin
 *     saberla era falsa seguridad.
 *
 * Lo que NO cuenta como copia fuera (a propósito):
 *  - El snapshot local `backupAuto` ni el autosave a carpeta: viven en el
 *    mismo teléfono. Antes el recordatorio de 7 días se apagaba con ellos
 *    y no saltaba nunca (el snapshot corre cada 2 h): falsa seguridad.
 *  - `cfg.ultimoExport`: el export actual escribe en `Documents/` (o
 *    descarga en web), es decir, sigue en el teléfono. Solo cuenta cuando
 *    el archivo sale de verdad y se registra con el gancho de arriba.
 *
 * Contrato para la zona UI (Ajustes): mostrar «copia en este teléfono»
 * (store de backup, `ultimoRespaldo`) y «copia fuera» (este módulo, vía
 * `useBackupStore.estadoCopiaFuera`) como dos cosas distintas; tras
 * compartir, mostrar «compartido, pendiente de guardar fuera» y solo
 * registrar la copia fuera con la confirmación del usuario.
 */
import { db } from '../db';
import { P } from '../utils/persistencia';

/** Clave en `db.config` de la última sync correcta (la escribe el store de nube). */
export const CLAVE_ULTIMA_SYNC_NUBE = 'ultimaSyncNube';
/** Clave en `db.config` del último export compartido fuera del teléfono. */
export const CLAVE_ULTIMO_EXPORT_COMPARTIDO = 'ultimoExportCompartido';
/** Clave del export compartido aún sin confirmar que quedó guardado fuera. */
export const CLAVE_EXPORT_COMPARTIDO_PENDIENTE = 'exportCompartidoPendiente';
/** Umbral por defecto del recordatorio (días), el mismo de `cfg.umbralBackupDias`. */
export const UMBRAL_COPIA_FUERA_DIAS = 7;

export type ViaCopiaFuera = 'sync' | 'export-compartido';

export interface EstadoCopiaFuera {
  /** Fecha ISO de la última copia fuera, o null si nunca hubo. */
  ultimaCopiaFuera: string | null;
  /** Por qué vía fue la última copia fuera, o null si nunca hubo. */
  via: ViaCopiaFuera | null;
  /** Fecha ISO de la última sync correcta, o null. */
  ultimaSync: string | null;
  /** Fecha ISO del último export compartido CONFIRMADO fuera, o null. */
  ultimoExportCompartido: string | null;
  /**
   * Fecha ISO de un export compartido pendiente de confirmar que
   * quedó guardado fuera, o null. No cuenta como copia fuera ni
   * apaga el recordatorio hasta que el usuario lo confirma.
   */
  exportCompartidoPendiente: string | null;
  /** Días enteros desde la última copia fuera; null si nunca hubo. */
  diasSinCopiaFuera: number | null;
  /** True si toca recordar: nunca hubo copia fuera o pasaron más días que el umbral. */
  recordatorioVencido: boolean;
}

function fechaValida(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null;
  return Number.isNaN(new Date(v).getTime()) ? null : v;
}

/**
 * Estado puro a partir de las dos fechas. `ahora` y `umbralDias` se pueden
 * inyectar para probar sin reloj real. El recordatorio vence cuando los
 * días sin copia fuera SUPERAN el umbral (mismo criterio que el aviso
 * anterior: con umbral 7, avisa el día 8).
 */
export function estadoCopiaFueraDe(
  ultimaSync: string | null,
  ultimoExportCompartido: string | null,
  opciones: { ahora?: number; umbralDias?: number; exportCompartidoPendiente?: string | null } = {}
): EstadoCopiaFuera {
  const ahora = opciones.ahora ?? Date.now();
  const umbral = opciones.umbralDias ?? UMBRAL_COPIA_FUERA_DIAS;
  const sync = fechaValida(ultimaSync);
  const compartido = fechaValida(ultimoExportCompartido);
  let ultima: string | null = null;
  let via: ViaCopiaFuera | null = null;
  if (sync && compartido) {
    if (new Date(sync).getTime() >= new Date(compartido).getTime()) {
      ultima = sync;
      via = 'sync';
    } else {
      ultima = compartido;
      via = 'export-compartido';
    }
  } else if (sync) {
    ultima = sync;
    via = 'sync';
  } else if (compartido) {
    ultima = compartido;
    via = 'export-compartido';
  }
  const dias = ultima === null ? null : Math.max(0, Math.floor((ahora - new Date(ultima).getTime()) / 86400000));
  return {
    ultimaCopiaFuera: ultima,
    via,
    ultimaSync: sync,
    ultimoExportCompartido: compartido,
    exportCompartidoPendiente: fechaValida(opciones.exportCompartidoPendiente ?? null),
    diasSinCopiaFuera: dias,
    recordatorioVencido: dias === null || dias > umbral,
  };
}

/** Lee el estado persistido (sync + export compartido) de `db.config`. */
export async function leerEstadoCopiaFuera(
  opciones: { ahora?: number; umbralDias?: number } = {}
): Promise<EstadoCopiaFuera> {
  const [recSync, recCompartido, recPendiente] = await Promise.all([
    db.config.get(CLAVE_ULTIMA_SYNC_NUBE),
    db.config.get(CLAVE_ULTIMO_EXPORT_COMPARTIDO),
    db.config.get(CLAVE_EXPORT_COMPARTIDO_PENDIENTE),
  ]);
  return estadoCopiaFueraDe(
    typeof recSync?.value === 'string' ? recSync.value : null,
    typeof recCompartido?.value === 'string' ? recCompartido.value : null,
    {
      ...opciones,
      exportCompartidoPendiente: typeof recPendiente?.value === 'string' ? recPendiente.value : null,
    }
  );
}

/**
 * Gancho para la zona UI: registrar que un export quedó guardado fuera
 * del teléfono. Llamarlo SOLO con la confirmación explícita del
 * usuario de que lo guardó fuera; que la hoja de compartir se
 * completara no basta, y guardar en `Documents/` o descargar en el
 * mismo teléfono NO es copia fuera. Limpia el pendiente si lo había.
 * Devuelve la fecha registrada.
 */
export async function registrarExportCompartido(fechaISO: string = new Date().toISOString()): Promise<string> {
  await P(db.config, { key: CLAVE_ULTIMO_EXPORT_COMPARTIDO, value: fechaISO });
  await db.config.delete(CLAVE_EXPORT_COMPARTIDO_PENDIENTE).catch(() => undefined);
  return fechaISO;
}

/**
 * La hoja de compartir se completó: queda «compartido, pendiente de
 * guardar fuera». No es copia fuera todavía y no apaga el
 * recordatorio; solo deja la marca para pedir la confirmación (al
 * momento o después desde Ajustes). Devuelve la fecha registrada.
 */
export async function registrarExportCompartidoPendiente(fechaISO: string = new Date().toISOString()): Promise<string> {
  await P(db.config, { key: CLAVE_EXPORT_COMPARTIDO_PENDIENTE, value: fechaISO });
  return fechaISO;
}

/**
 * El usuario confirma que el export compartido quedó guardado fuera:
 * pasa a copia fuera con la fecha en que se compartió (no la de la
 * confirmación: la edad de la copia es la del archivo). Sin pendiente
 * registrado se registra ahora, porque la confirmación es del usuario.
 */
export async function confirmarExportCompartidoPendiente(): Promise<string> {
  const rec = await db.config.get(CLAVE_EXPORT_COMPARTIDO_PENDIENTE);
  const fecha = fechaValida(typeof rec?.value === 'string' ? rec.value : null) ?? new Date().toISOString();
  return registrarExportCompartido(fecha);
}

/** El usuario dice que no quedó fuera: se descarta el pendiente. */
export async function descartarExportCompartidoPendiente(): Promise<void> {
  await db.config.delete(CLAVE_EXPORT_COMPARTIDO_PENDIENTE);
}
