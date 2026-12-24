/**
 * Wrapper único de notificaciones toast (vue-sonner).
 * Centraliza el mapeo de tipos internos (ok/warn/bad) a vue-sonner
 * y la vibración háptica asociada.
 *
 * Duración (5.6/2.6): los errores necesitan tiempo de lectura — 6 s
 * (antes 3 s, lo mismo que un aviso de éxito) — y los avisos 5 s.
 * El contenedor de vue-sonner ya anuncia los toasts con
 * aria-live="polite" (Toaster.vue de la librería), así que TalkBack los
 * lee sin añadir nada en App.vue. Los errores, además, se escriben en
 * la live region assertiva propia `#anuncios-errores` (A-M4).
 */
import { toast } from 'vue-sonner';
import { vib } from './haptics';
import { TOAST } from '../constants';

/** Duración mínima de lectura por tipo (ms). */
export const DURACION_TOAST = { ok: 3000, warn: 5000, bad: 6000 } as const;

/**
 * Escribe un error crítico en la live region assertiva propia
 * (`#anuncios-errores`, montada en App.vue). A-M4: el Toaster de
 * vue-sonner anuncia con `aria-live="polite"`, así que un error grave
 * podía quedar tapado por otros anuncios; aquí se anuncia de forma
 * assertiva. Si el toast lleva acción, se anuncia su etiqueta y el
 * atajo Alt+T de vue-sonner, que es la única vía de teclado para
 * alcanzarla (la acción también se ve como botón en el propio toast).
 * No hace nada si la región no está montada (p. ej. en tests que no
 * montan App.vue). Se limpia y se reescribe con un pequeño retardo
 * para que el lector vuelva a anunciar el mensaje aunque se repita.
 * @param {string} msg texto del error
 * @param {string} [accionTxt] etiqueta de la acción del toast, si la hay
 */
export function anunciarErrorCritico(msg: string, accionTxt = '') {
  if (typeof document === 'undefined') return;
  const region = document.getElementById('anuncios-errores');
  if (!region) return;
  const texto = accionTxt ? `${msg} Acción disponible: ${accionTxt}. Atajo de teclado: Alt+T.` : msg;
  region.textContent = '';
  window.setTimeout(() => {
    region.textContent = texto;
  }, 50);
}

/**
 * Despide todos los toasts visibles.
 *
 * W5 (2026-12-09, §11): un toast de error («Máximo -130») se quedaba
 * visible en varias pantallas después del fallo: vue-sonner no los
 * despide al navegar. El router lo llama en cada cambio de ruta
 * (ver `router/index.ts`): al cambiar de pantalla no queda ningún
 * toast viejo. La duración por tipo no cambia (un error sigue
 * viviendo 6 s si no se navega antes).
 */
export function dismissToasts(): void {
  try {
    toast.dismiss();
  } catch {
    // Sin Toaster montado (tests que no montan App.vue): nada que despedir.
  }
}

/**
 * Muestra un toast.
 * @param {string} msg texto a mostrar
 * @param {'ok'|'warn'|'bad'} type tipo interno
 * @param {string} accionTxt etiqueta de la acción opcional
 * @param {Function|null} accionFn callback de la acción opcional
 */
export function toastMsg(
  msg: string,
  type: string = TOAST.OK,
  accionTxt: string = '',
  accionFn: (() => void) | null = null,
  duracionMs?: number,
  idToast?: string
) {
  vib(type === TOAST.OK ? 20 : 40);
  const tipo = type === TOAST.BAD ? 'error' : type === TOAST.WARN ? 'warning' : 'success';
  const base = tipo === 'error' ? DURACION_TOAST.bad : tipo === 'warning' ? DURACION_TOAST.warn : DURACION_TOAST.ok;
  const opts: { duration: number; id?: string; action?: { label: string; onClick: () => void } } = {
    // Con acción (p. ej. reintentar) el usuario necesita leerla: nunca
    // menos de 5 s aunque el tipo sea de éxito.
    duration: duracionMs ?? (accionTxt ? Math.max(base, 5000) : base),
  };
  if (accionTxt && accionFn) opts.action = { label: accionTxt, onClick: () => accionFn() };
  // Id fijo (p. ej. «deshacer-cobro»): vue-sonner reemplaza el toast
  // vivo con ese id en vez de apilar otro. Con la ventana de 30 s,
  // dos cobros seguidos dejaban dos «Deshacer» idénticos y se podía
  // anular la venta equivocada (revisión P2): solo vive el último.
  if (idToast) opts.id = idToast;
  toast[tipo](msg, opts);
  // A-M4: los errores también se anuncian de forma assertiva.
  if (tipo === 'error') anunciarErrorCritico(msg, accionTxt);
}
