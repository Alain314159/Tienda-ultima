/**
 * Watchdog para operaciones asíncronas: rechaza si una promesa
 * tarda más de `timeoutMs` en resolverse.
 */
export function conWatchdog<T>(nombre: string, promesa: Promise<T>, timeoutMs = 15000) {
  const t0 = performance.now();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(
        new Error('Operacion "' + nombre + '" tardo mas de ' + timeoutMs / 1000 + 's. Puede haber quedado a medias.')
      );
    }, timeoutMs);
  });
  return Promise.race([promesa, timeout]).finally(() => {
    clearTimeout(timeoutId);
    const ms = Number((performance.now() - t0).toFixed(0));
    if (ms > 3000) console.warn('Watchdog: ' + nombre + ' tardo ' + ms + 'ms');
  });
}

/**
 * Watchdog con verificación posterior: como el `Promise.race` de
 * `conWatchdog`, pero al expirar el timeout NO da la operación por
 * perdida sin más: primero llama a `verificarGuardado()` (por ejemplo,
 * buscar la venta por su id en la BD). Si la operación sí se guardó,
 * resuelve como éxito para que el usuario no vuelva a cobrarla; si no
 * se guardó, rechaza con el error de timeout habitual.
 *
 * La transacción Dexie sigue corriendo tras el timeout y puede terminar
 * guardándose: sin esta comprobación el usuario veía «puede haber quedado
 * a medias» y cobraba la misma venta dos veces (MEJORAS 1.3).
 *
 * La verificación NO es una sola lectura (corrección P0-2+3): si Dexie
 * sigue en vuelo, la primera lectura devuelve null aunque la venta se
 * esté guardando. Por eso se reintenta con backoff corto unos segundos
 * (`intentosVerificacion` intentos extra separados por
 * `intervaloVerificacionMs`); un fallo transitorio de la verificación
 * (excepción) NO se trata como «no guardado», solo se reintenta, y
 * solo se rechaza cuando se agotan los intentos. Mientras se verifica,
 * si la promesa original resuelve, se devuelve su valor; si rechaza
 * y la verificación no confirmó el guardado, se propaga su error real
 * (más honesto que el genérico de timeout).
 *
 * Resuelve `undefined` cuando la operación se confirmó por verificación
 * (no hay valor que devolver: la promesa original nunca resolvió a
 * tiempo). Un rechazo tardío de la promesa original se traga aquí para
 * no dejar un rechazo sin manejar.
 */
export interface OpcionesWatchdogVerificado {
  /** Intentos EXTRA de verificación tras el primero (por defecto 6). */
  intentosVerificacion?: number;
  /** Espera entre intentos de verificación, en ms (por defecto 400). */
  intervaloVerificacionMs?: number;
}

export async function conWatchdogVerificado<T>(
  nombre: string,
  promesa: Promise<T>,
  verificarGuardado: () => Promise<boolean>,
  timeoutMs = 15000,
  opciones: OpcionesWatchdogVerificado = {}
): Promise<T | undefined> {
  const intentos = opciones.intentosVerificacion ?? 6;
  const intervalo = opciones.intervaloVerificacionMs ?? 400;
  promesa.catch(() => {});

  // Seguir el desenlace tardío de la promesa original mientras se verifica.
  let resuelta = false;
  let valorResuelto: T | undefined;
  let errorResuelto: unknown;
  promesa.then(
    (v) => {
      resuelta = true;
      valorResuelto = v;
    },
    (e) => {
      resuelta = true;
      errorResuelto = e;
    }
  );

  const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const errorTimeout = () =>
    new Error('Operacion "' + nombre + '" tardo mas de ' + timeoutMs / 1000 + 's. Puede haber quedado a medias.');

  const carrera = await Promise.race([
    promesa.then(
      (v) => ({ tipo: 'ok' as const, valor: v }),
      (e) => ({ tipo: 'error' as const, error: e })
    ),
    esperar(timeoutMs).then(() => ({ tipo: 'timeout' as const })),
  ]);
  if (carrera.tipo === 'ok') return carrera.valor;
  if (carrera.tipo === 'error') throw carrera.error;

  // Timeout expirado: verificar con reintentos antes de darla por perdida.
  for (let i = 0; i <= intentos; i++) {
    let guardado = false;
    try {
      guardado = await verificarGuardado();
    } catch (e) {
      // Fallo transitorio de la verificación (BD ocupada, etc.): no es
      // «no guardado», se reintenta en el siguiente intento.
      console.warn('Watchdog: verificar ' + nombre + ' falló (intento ' + (i + 1) + '), se reintenta.', e);
    }
    if (guardado) {
      console.warn('Watchdog: ' + nombre + ' tardo mas de ' + timeoutMs / 1000 + 's pero se confirmó guardada.');
      return undefined;
    }
    if (resuelta) {
      if (errorResuelto !== undefined) throw errorResuelto;
      return valorResuelto;
    }
    if (i < intentos) await esperar(intervalo);
  }
  throw errorTimeout();
}
