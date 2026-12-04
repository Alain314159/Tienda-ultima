/**
 * Validación KDF y límite de intentos de contraseña del respaldo cifrado.
 *
 * Extraído de `useBackupStore.ts` (oleada P2-D): lógica pura, sin Pinia ni
 * UI. El store sigue re-exportando estos símbolos para que los tests y el
 * resto del código no cambien de import.
 */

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
    return { ok: false, error: 'El respaldo no declara iteraciones PBKDF2 válidas' };
  }
  if (iter < MIN_ITERACIONES_RESPALDO) {
    return {
      ok: false,
      error: `Respaldo con parámetros de cifrado débiles (${iter} iteraciones; mínimo ${MIN_ITERACIONES_RESPALDO})`,
    };
  }
  if (iter > MAX_ITERACIONES_RESPALDO) {
    return { ok: false, error: `Respaldo con iteraciones PBKDF2 excesivas (${iter})` };
  }
  return { ok: true };
}

// --- Límite de intentos de contraseña del respaldo cifrado ---
// Vive en el módulo (no en el store): el archivo se vuelve a elegir con
// cada reintento y el contador debe sobrevivir entre elecciones. Tras 5
// contraseñas fallidas hay que esperar 1 minuto antes de probar otra vez.
export const MAX_INTENTOS_CLAVE_RESPALDO = 5;
const ESPERA_CLAVE_RESPALDO_MS = 60_000;
let _intentosClave = 0;
let _bloqueoClaveHasta = 0;

/** ¿Se puede probar otra contraseña ahora mismo? */
export function puedeIntentarClave(): { ok: boolean; esperaMs: number } {
  const esperaMs = Math.max(0, _bloqueoClaveHasta - Date.now());
  return { ok: esperaMs === 0, esperaMs };
}

/** Registra una contraseña fallida; al 5.º fallo activa la espera. */
export function registrarClaveFallida(): void {
  _intentosClave += 1;
  if (_intentosClave >= MAX_INTENTOS_CLAVE_RESPALDO) {
    _bloqueoClaveHasta = Date.now() + ESPERA_CLAVE_RESPALDO_MS;
  }
}

/** Un descifrado correcto (o un archivo nuevo) resetea el contador. */
export function reiniciarIntentosClave(): void {
  _intentosClave = 0;
  _bloqueoClaveHasta = 0;
}

/** Intentos de contraseña que quedan antes de la espera. */
export function intentosClaveRestantes(): number {
  return Math.max(0, MAX_INTENTOS_CLAVE_RESPALDO - _intentosClave);
}
