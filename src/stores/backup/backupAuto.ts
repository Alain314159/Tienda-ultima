/**
 * Respaldo automático local: guarda el respaldo en IndexedDB CIFRADO
 * (sobre v2), lo resuelve al restaurar (clave de dispositivo en silencio,
 * PIN con prompt si aplica) y programa el intervalo de 2 h.
 *
 * Extraído de `useBackupStore.ts` (oleada P2-D). El store sigue exponiendo
 * `backupAuto`, `iniciarBackupInterval`, `detenerBackupInterval` y
 * `resolverDatosBackupAuto` como métodos.
 */
import { db } from '../../db';
import { mostrarError } from '../../utils/errorClaro';
import { P } from '../../utils/persistencia';
import { toastMsg } from '../../utils/toast';
import { TOAST } from '../../constants';
import { datosDeStores } from '../exportar';
import { useUIStore } from '../useUIStore';
import { Log } from '../../services/logger';
import {
  cifrarRespaldo,
  descifrarSobre,
  esSobreCifrado,
  ErrorClaveRespaldo,
  type SobreCifradoAutosave,
} from '../../services/claveRespaldo';
import type { Respaldo } from '../../types';
import { hashRespaldoEstable } from '../../services/hash';
import { snapshotVacioPeligroso } from '../../services/respaldoVacio';
import { estaBorrandoTodo } from '../../services/borradoTotal';

// La guarda anti-vacío vive en services/respaldoVacio (la comparte el
// autosave a carpeta); se re-exporta para no romper importadores.
export { TABLAS_DATOS_RESPALDO, respaldoSinDatos, tiendaConfigurada } from '../../services/respaldoVacio';

let _backupFallos = 0;
let _backupIntervalTimer: ReturnType<typeof setInterval> | null = null;

/**
 * REN-M2: métricas del último tick del backup automático. El tick
 * serializa toda la BD (`JSON.stringify` en el hilo principal) y cifra
 * con PBKDF2; el coste crece con el historial. Se mide el tamaño del
 * JSON (n.º de caracteres) y la duración total del tick, y si supera
 * el umbral el siguiente tick se difiere a idle (ver
 * `iniciarBackupInterval`). Hacerlo en tandas exigiría trocear
 * `datosDeStores()`/exportar, fuera del alcance de este hallazgo.
 */
export const UMBRAL_BACKUP_JSON_CHARS = 2 * 1024 * 1024;
export const UMBRAL_BACKUP_TICK_MS = 1000;

let _ultimoJsonChars = 0;
let _ultimaDuracionMs = 0;

/** Métricas del último tick completado (0 si aún no hubo ninguno). */
export function metricasBackupAuto(): { jsonChars: number; duracionMs: number } {
  return { jsonChars: _ultimoJsonChars, duracionMs: _ultimaDuracionMs };
}

/** True si el último tick superó el umbral de tamaño o de duración. */
export function backupSuperaUmbral(): boolean {
  return _ultimoJsonChars > UMBRAL_BACKUP_JSON_CHARS || _ultimaDuracionMs > UMBRAL_BACKUP_TICK_MS;
}

/**
 * Descifra el valor guardado de `backupAuto` (o de un `ultimoBackup`):
 * - Sobre cifrado v2 → lo descifra (clave del dispositivo en silencio;
 *   sobre `pin` sin clave de sesión → pide el PIN con un prompt).
 * - Valor viejo en claro (de antes de P2-C) → se usa tal cual.
 * Devuelve null si el usuario cancela o el descifrado falla: el
 * respaldo NO se borra ni se modifica nunca por fallar al abrirlo.
 */
export async function resolverDatosBackupAuto(valor: unknown): Promise<Respaldo | null> {
  const ui = useUIStore();
  if (!esSobreCifrado(valor)) return valor as Respaldo;
  try {
    return JSON.parse(await descifrarSobre(valor as SobreCifradoAutosave)) as Respaldo;
  } catch (e) {
    if (e instanceof ErrorClaveRespaldo && e.codigo === 'PIN_REQUERIDO') {
      const pin = await ui.preguntar({
        titulo: 'Copia protegida con PIN',
        msg: 'Esta copia automática se protegió con tu PIN. Ingrésalo para restaurarla.',
        placeholder: 'PIN',
        type: 'password',
        modo: 'pin',
      });
      if (!pin) {
        toastMsg('Cancelado', TOAST.WARN);
        return null;
      }
      try {
        return JSON.parse(await descifrarSobre(valor as SobreCifradoAutosave, pin)) as Respaldo;
      } catch (e2) {
        mostrarError(e2, { contexto: 'No se pudo abrir la copia de este teléfono' });
        return null;
      }
    }
    mostrarError(e, { contexto: 'No se pudo abrir la copia de este teléfono' });
    return null;
  }
}

/**
 * Guarda el respaldo automático en IndexedDB, CIFRADO (sobre v2, ver
 * `src/services/claveRespaldo.ts`). Si el cifrado falla, NO se guarda
 * en claro: se registra el fallo como antes y el próximo disparo lo
 * reintenta. Los registros viejos en claro se siguen leyendo al
 * restaurar (`resolverDatosBackupAuto`).
 */
export async function backupAuto() {
  // Pieza 13: borrando todo no se crea una copia nueva de lo borrado.
  if (estaBorrandoTodo()) return;
  const t0 = performance.now();
  try {
    const data = await datosDeStores();
    // Guarda anti-vacío: NO sobrescribir un buen respaldo con un snapshot
    // vacío si la tienda está configurada: las tablas de datos vacías con
    // `config` superviviente son el síntoma de pérdida de datos del
    // H-E1, y el respaldo automático es la última copia buena. La guarda
    // mira el nombre REAL (`cfg.nombre`): antes miraba el legacy
    // `cfg.nombreTienda`, siempre vacío, y nunca disparaba. Se deja
    // constancia y el próximo tick lo reintenta.
    if (snapshotVacioPeligroso(data)) {
      Log.warn('backupAuto: snapshot vacío con tienda configurada; no se sobrescribe el respaldo anterior');
      return;
    }
    const tJson = performance.now();
    const json = JSON.stringify(data);
    const jsonMs = Math.round(performance.now() - tJson);
    // Dedup por hash estable (excluye `fecha` y `cfg.ultimoBackupAuto`):
    // sin cambios desde el último snapshot no se vuelve a cifrar ni a
    // escribir cada 2 h, y la `fecha` guardada sigue siendo la del
    // snapshot real que hay dentro.
    const hash = await hashRespaldoEstable(data as unknown as Record<string, unknown>);
    const previo = await db.config.get('backupAuto');
    if (previo?.hash === hash && previo.value) {
      _ultimoJsonChars = json.length;
      _ultimaDuracionMs = Math.round(performance.now() - t0);
      Log.info('backupAuto: sin cambios desde el último snapshot; no se reescribe');
      return;
    }
    const sobre = await cifrarRespaldo(json);
    await P(db.config, { key: 'backupAuto', value: sobre, fecha: new Date().toISOString(), hash });
    const duracionMs = Math.round(performance.now() - t0);
    _ultimoJsonChars = json.length;
    _ultimaDuracionMs = duracionMs;
    const msg =
      'backupAuto: JSON ' + json.length + ' caracteres, stringify ' + jsonMs + ' ms, tick ' + duracionMs + ' ms';
    // REN-M2: se registra con Log, no con console.*: el build de
    // producción usa terser con `drop_console: true`
    // (vite.config.ts), así que un console.info/warn desaparecería
    // del bundle y la medición no quedaría registrada en la app real.
    // Log persiste en los archivos de log de la app (7 días).
    if (backupSuperaUmbral()) {
      Log.warn(msg + ' — supera el umbral, el próximo tick se hará tras idle');
    } else {
      Log.info(msg);
    }
  } catch (e) {
    _backupFallos++;
    console.error('backupAuto fallo (intento ' + _backupFallos + ')', e);
  }
}

/** Programa el backup automático cada 2h mientras la app esté abierta. */
export function iniciarBackupInterval() {
  if (_backupIntervalTimer) clearInterval(_backupIntervalTimer);
  _backupIntervalTimer = setInterval(
    () => {
      // REN-M2: si el tick anterior superó el umbral, no bloquear el
      // hilo principal en el momento del disparo: esperar a idle.
      if (backupSuperaUmbral()) {
        const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 200));
        idle(() => {
          backupAuto().catch((e) => console.warn('backup interval', e));
        });
        return;
      }
      backupAuto().catch((e) => console.warn('backup interval', e));
    },
    2 * 60 * 60 * 1000
  );
}

export function detenerBackupInterval() {
  if (_backupIntervalTimer) clearInterval(_backupIntervalTimer);
  _backupIntervalTimer = null;
}
