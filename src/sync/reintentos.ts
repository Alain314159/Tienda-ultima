/**
 * Reintento con backoff y clasificación de errores (C-M3, lote r16).
 *
 * Parte del viejo `sync/nube.ts`: política de reintento genérica
 * (`reintentarConBackoff`) y clasificación de errores de red/sesión.
 * No sabe nada de Supabase: `nube.ts` lo importa y lo re-exporta para
 * que los consumidores no cambien.
 */

// ============================================================
// Reintento con backoff (3.4)
// ============================================================

export interface OpcionesReintento {
  /** Intentos totales (incluido el primero). Por defecto 3. */
  intentos?: number;
  /** Espera base en ms; se duplica en cada reintento. Por defecto 1000. */
  esperaBaseMs?: number;
  /** Si se pasa, solo se reintenta cuando devuelve true para el error. */
  soloSi?: (e: unknown) => boolean;
  /** Espera inyectable (tests). Por defecto setTimeout. */
  esperar?: ((ms: number) => Promise<void>) | undefined;
  /** Tope por intento en ms (H-E5, solo lo usa quien envuelve su llamada con `conTimeout`). */
  timeoutMs?: number;
}

const esperarReal = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Reintenta `fn` con espera creciente. Lanza el último error si se agotan los intentos. */
export async function reintentarConBackoff<T>(fn: () => Promise<T>, opciones: OpcionesReintento = {}): Promise<T> {
  const intentos = Math.max(1, opciones.intentos ?? 3);
  const base = opciones.esperaBaseMs ?? 1000;
  const esperar = opciones.esperar ?? esperarReal;
  let ultimoError: unknown;
  for (let i = 0; i < intentos; i++) {
    try {
      return await fn();
    } catch (e) {
      ultimoError = e;
      if (opciones.soloSi && !opciones.soloSi(e)) throw e;
      if (i === intentos - 1) throw e;
      await esperar(base * 2 ** i);
    }
  }
  throw ultimoError;
}

export function mensajeDe(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object') {
    const o = e as Record<string, unknown>;
    return [o.message, o.code, o.error_description].filter((x) => typeof x === 'string').join(' ');
  }
  return String(e);
}

/**
 * ¿El error es de red/transitorio y merece reintento? Sí: fallos de fetch,
 * timeouts y 5xx del servidor. No: errores 4xx ni de autenticación (reintentar
 * un 401 no arregla nada y solo gasta datos).
 */
export function esErrorTransitorio(e: unknown): boolean {
  if (e instanceof TypeError) return true; // «Failed to fetch» y familia
  // H-E5: un timeout (de `conTimeout` o de `AbortSignal.timeout`, nombre
  // 'TimeoutError'/'AbortError') es transitorio: entra en el backoff.
  const nombre = (e as { name?: unknown } | null | undefined)?.name;
  if (nombre === 'TimeoutError' || nombre === 'AbortError') return true;
  const o = (e ?? {}) as Record<string, unknown>;
  const status = typeof o.status === 'number' ? o.status : typeof o.code === 'number' ? o.code : undefined;
  // status 0 = sin respuesta HTTP (red caída, túnel/proxy roto): es un
  // fallo de red, no un 4xx. Sin este caso, el `AuthRetryableFetchError`
  // de supabase-js (status 0, «Failed to fetch») caía en el genérico y
  // el login decía «No se pudo entrar» en vez de «Sin conexión».
  if (status !== undefined) return status === 0 || status >= 500;
  return /network|fetch|timeout|timed out|temporal|econn|eai_again|503|502|504|500/i.test(mensajeDe(e));
}

/**
 * ¿El error dice que la sesión es inválida (refresh token revocado, caducado
 * o desconocido)? Solo en ese caso la sesión se cierra: un fallo de red al
 * refrescar NO es una sesión inválida y no debe desconectar al usuario.
 */
export function esSesionInvalida(e: unknown): boolean {
  const o = (e ?? {}) as Record<string, unknown>;
  if (o.code === 'refresh_token_not_found' || o.error_code === 'refresh_token_not_found') return true;
  return /refresh_token_not_found|invalid refresh token|invalid_grant|refresh token (not found|expired|invalid)/i.test(
    mensajeDe(e)
  );
}
