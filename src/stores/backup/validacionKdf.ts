/**
 * Validación KDF y límite de intentos de contraseña del respaldo cifrado.
 *
 * Extraído de `useBackupStore.ts` (oleada P2-D): lógica pura, sin Pinia ni
 * UI. El store sigue re-exportando estos símbolos para que los tests y el
 * resto del código no cambien de import.
 */
import { claveLocal } from '../../services/registroTiendas';

/**
 * Iteraciones PBKDF2 mínimas y máximas aceptadas al importar un respaldo
 * cifrado. Las controla el archivo: con `iter: 1` la fuerza bruta sería
 * trivial, y con un valor absurdo el teléfono se quedaría colgado
 * derivando la clave. Los respaldos propios usan 600k (v2) o 100k (v1).
 */
export const MIN_ITERACIONES_RESPALDO = 100000;
export const MAX_ITERACIONES_RESPALDO = 2_000_000;

/** ¿Son aceptables las iteraciones PBKDF2 que declara el archivo? */
export function validarIteracionesKdf(iter: unknown): { ok: true } | { ok: false; error: string } {
  if (typeof iter !== 'number' || !Number.isFinite(iter) || !Number.isInteger(iter)) {
    return { ok: false, error: 'Ese archivo trae una protección que la app no acepta. Prueba con otra copia.' };
  }
  if (iter < MIN_ITERACIONES_RESPALDO) {
    return {
      ok: false,
      error: 'Ese archivo trae una protección demasiado débil y la app no lo acepta. Prueba con otra copia.',
    };
  }
  if (iter > MAX_ITERACIONES_RESPALDO) {
    return { ok: false, error: 'Ese archivo trae una protección que la app no acepta. Prueba con otra copia.' };
  }
  return { ok: true };
}

// --- Límite de intentos de contraseña del respaldo cifrado ---
// El contador y el bloqueo viven en localStorage (como el bloqueo del PIN
// en `src/services/pin.ts`), no solo en memoria: sobreviven a cerrar la
// app y a recargarla, así que el tope no se burla reabriendo (SEG-P3).
// Tras 5 contraseñas fallidas hay que esperar antes de probar otra vez,
// con backoff creciente (1, 2, 4… min, tope 15 min) como el PIN: cada
// fallo posterior al 5.º duplica la espera. Un descifrado correcto (o un
// archivo nuevo) resetea el contador. Sin almacenamiento, el bloqueo solo
// vive en memoria de esta sesión (fail-open parcial documentado: el
// cifrado del archivo en sí no depende de este límite).
export const MAX_INTENTOS_CLAVE_RESPALDO = 5;
const ESPERA_CLAVE_RESPALDO_BASE_MS = 60_000;
const ESPERA_CLAVE_RESPALDO_TOPE_MS = 15 * 60_000;
// Por tienda, como el bloqueo del PIN (histórica en la principal).
const CLAVE_BLOQUEO_CLAVE_RESPALDO = claveLocal('tp_clave_respaldo_bloqueo');

interface EstadoBloqueoClave {
  /** Fallos acumulados desde el último acierto. */
  fallos: number;
  /** Epoch ms hasta el que la contraseña está bloqueada (0 = sin bloqueo). */
  bloqueoHasta: number;
}

function leerBloqueoClave(): EstadoBloqueoClave {
  try {
    const crudo = localStorage.getItem(CLAVE_BLOQUEO_CLAVE_RESPALDO);
    if (!crudo) return { fallos: 0, bloqueoHasta: 0 };
    const parsed = JSON.parse(crudo) as Partial<EstadoBloqueoClave>;
    return {
      fallos: typeof parsed.fallos === 'number' && parsed.fallos > 0 ? Math.floor(parsed.fallos) : 0,
      bloqueoHasta: typeof parsed.bloqueoHasta === 'number' && parsed.bloqueoHasta > 0 ? parsed.bloqueoHasta : 0,
    };
  } catch {
    return { fallos: 0, bloqueoHasta: 0 };
  }
}

function guardarBloqueoClave(estado: EstadoBloqueoClave): void {
  try {
    localStorage.setItem(CLAVE_BLOQUEO_CLAVE_RESPALDO, JSON.stringify(estado));
  } catch {
    // Sin almacenamiento: el bloqueo solo vive en memoria de esta sesión.
  }
}

/** ¿Se puede probar otra contraseña ahora mismo? */
export function puedeIntentarClave(): { ok: boolean; esperaMs: number } {
  const esperaMs = Math.max(0, leerBloqueoClave().bloqueoHasta - Date.now());
  return { ok: esperaMs === 0, esperaMs };
}

/** Registra una contraseña fallida; a partir del 5.º fallo activa la espera (creciente). */
export function registrarClaveFallida(): void {
  const estado = leerBloqueoClave();
  estado.fallos += 1;
  if (estado.fallos >= MAX_INTENTOS_CLAVE_RESPALDO) {
    const pasos = estado.fallos - MAX_INTENTOS_CLAVE_RESPALDO;
    const duracion = Math.min(ESPERA_CLAVE_RESPALDO_BASE_MS * 2 ** pasos, ESPERA_CLAVE_RESPALDO_TOPE_MS);
    estado.bloqueoHasta = Date.now() + duracion;
  }
  guardarBloqueoClave(estado);
}

/** Un descifrado correcto (o un archivo nuevo) resetea el contador. */
export function reiniciarIntentosClave(): void {
  try {
    localStorage.removeItem(CLAVE_BLOQUEO_CLAVE_RESPALDO);
  } catch {
    // Sin almacenamiento: nada que limpiar.
  }
}

/** Intentos de contraseña que quedan antes de la espera. */
export function intentosClaveRestantes(): number {
  const estado = leerBloqueoClave();
  if (estado.bloqueoHasta > Date.now()) return 0;
  return Math.max(0, MAX_INTENTOS_CLAVE_RESPALDO - estado.fallos);
}
