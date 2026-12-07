/**
 * Instalación de la app (W-P6): capturar `beforeinstallprompt`.
 *
 * Antes no había prompt propio: instalar dependía por completo de la
 * heurística del navegador y el usuario nunca veía la opción. Este
 * módulo captura el evento al arrancar (hay que escucharlo ANTES de que
 * el navegador decida mostrar su propio mini-prompt) y expone si se
 * puede instalar y el disparo del diálogo. Sin librería: es un evento
 * del navegador, no hace falta nada más.
 *
 * El evento solo se puede usar una vez: tras aceptar o descartar, el
 * navegador no lo vuelve a disparar en esa sesión (y en Chrome, tras
 * descartarlo, no vuelve en ~3 meses). Por eso `puedeInstalar` se apaga
 * tras usarlo y el botón «Instalar app» solo se muestra cuando hay
 * evento guardado.
 */
import { ref } from 'vue';
import { Log } from './logger';

/** Evento del navegador con el prompt guardado (no está tipado en lib.dom). */
export interface EventoInstalacion extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

/** true cuando hay un prompt guardado listo para mostrar. */
export const puedeInstalar = ref(false);

let eventoGuardado: EventoInstalacion | null = null;
let escuchaActiva = false;

/** Guarda el evento para ofrecer «Instalar app» en Ajustes. */
export function alBeforeInstallPrompt(e: Event): void {
  // Evitar el mini-prompt del navegador: la app ofrece su propio botón.
  e.preventDefault();
  eventoGuardado = e as EventoInstalacion;
  puedeInstalar.value = true;
}

/** Empieza a escuchar `beforeinstallprompt` (lo llama App.vue al arrancar). */
export function iniciarCapturaInstalacion(): void {
  if (escuchaActiva || typeof window === 'undefined') return;
  escuchaActiva = true;
  window.addEventListener('beforeinstallprompt', alBeforeInstallPrompt);
  window.addEventListener('appinstalled', () => {
    eventoGuardado = null;
    puedeInstalar.value = false;
  });
}

/**
 * Muestra el diálogo de instalación del navegador. Devuelve si el usuario
 * aceptó. Tras usarlo el evento queda gastado y el botón desaparece.
 */
export async function instalarApp(): Promise<boolean> {
  if (!eventoGuardado) return false;
  try {
    await eventoGuardado.prompt();
    const eleccion = await eventoGuardado.userChoice;
    eventoGuardado = null;
    puedeInstalar.value = false;
    return eleccion.outcome === 'accepted';
  } catch (e) {
    Log.warn('instalacion: no se pudo mostrar el diálogo', e);
    return false;
  }
}

/** ¿La app ya corre instalada (standalone)? Entonces no hay nada que instalar. */
export function correInstalada(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia('(display-mode: standalone)').matches) return true;
    return (navigator as Navigator & { standalone?: boolean }).standalone === true;
  } catch {
    return false;
  }
}

/** Solo tests: deja el módulo como recién importado. */
export function _resetInstalacionParaTests(): void {
  eventoGuardado = null;
  puedeInstalar.value = false;
  escuchaActiva = false;
}
