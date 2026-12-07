/**
 * Aplicar una actualización de la PWA (W-P5).
 *
 * Antes `App.vue` hacía `SKIP_WAITING` y recargaba a los 500 ms fijos: con
 * CPU lenta o WebView fría el service worker nuevo aún no había tomado el
 * control y la recarga servía la versión vieja (el banner desaparecía y
 * el usuario creía estar actualizado). Ahora la recarga espera a
 * `controllerchange` — el aviso de que el SW nuevo ya manda — con un tope
 * de seguridad de 3 s por si el evento no llega.
 *
 * La función recibe el entorno inyectado para poder probarla sin un
 * service worker real.
 */
export interface EntornoActualizacion {
  serviceWorker?: {
    getRegistration: () => Promise<{ waiting?: { postMessage: (msg: unknown) => void } | null } | undefined>;
    addEventListener: (tipo: string, fn: () => void, opciones?: { once?: boolean }) => void;
  } | null;
  recargar: () => void;
  /** Tope de seguridad en ms (por defecto 3000). */
  topeMs?: number;
  esperar?: (ms: number) => Promise<void>;
}

export const TOPE_RECARGA_UPDATE_MS = 3000;

export async function aplicarActualizacion(env: EntornoActualizacion): Promise<void> {
  const sw = env.serviceWorker;
  if (!sw) {
    env.recargar();
    return;
  }
  let recargado = false;
  const recargarUnaVez = (): void => {
    if (recargado) return;
    recargado = true;
    env.recargar();
  };
  // El SW nuevo avisa cuando toma el control: ahí sí recargar.
  sw.addEventListener('controllerchange', recargarUnaVez, { once: true });
  try {
    const reg = await sw.getRegistration();
    if (reg?.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
  } catch {
    // Sin registro no hay SW que esperar: recargar igual.
    recargarUnaVez();
    return;
  }
  // Tope de seguridad (W-P5): si `controllerchange` no llega en 3 s,
  // recargar de todos modos en vez de dejar el banner colgado.
  const esperar = env.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  await esperar(env.topeMs ?? TOPE_RECARGA_UPDATE_MS);
  recargarUnaVez();
}
