/**
 * Tema claro/oscuro: preferencia guardada y tema efectivo.
 *
 * La preferencia (`cfg.tema`) puede ser «light», «dark» o «auto».
 * Con «auto» manda el sistema (`prefers-color-scheme`): si el teléfono
 * pasa a oscuro por la noche, la app pasa a oscuro sin tocar nada, y
 * al volver a claro vuelve sola. «light»/«dark» son elecciones fijas
 * y el sistema no las mueve.
 *
 * Este módulo es la única regla: nadie compara `cfg.tema === 'dark'`
 * para pintar, porque con «auto» eso diría claro aunque el sistema
 * esté en oscuro. Quien pinta usa el tema EFECTIVO
 * (`useConfigStore().temaEfectivo`, que escucha al sistema).
 */

/** Lo que el usuario elige en Ajustes → Pantalla. */
export type PreferenciaTema = 'light' | 'dark' | 'auto';

/** Lo que se pinta de verdad (el `data-theme` del documento). */
export type TemaEfectivo = 'light' | 'dark';

export const CONSULTA_TEMA_OSCURO = '(prefers-color-scheme: dark)';

/** ¿El valor guardado/importado es una preferencia válida? */
export function esPreferenciaTema(valor: unknown): valor is PreferenciaTema {
  return valor === 'light' || valor === 'dark' || valor === 'auto';
}

/**
 * Tema que se pinta: la elección fija manda; «auto» (y cualquier valor
 * corrupto que se cuele) sigue al sistema.
 */
export function resolverTema(preferencia: unknown, sistemaOscuro: boolean): TemaEfectivo {
  if (preferencia === 'light' || preferencia === 'dark') return preferencia;
  return sistemaOscuro ? 'dark' : 'light';
}

/** Nombre visible de cada preferencia (Ajustes, encabezado). */
export function etiquetaPreferenciaTema(preferencia: unknown): string {
  if (preferencia === 'dark') return 'Oscuro';
  if (preferencia === 'auto') return 'Automático';
  return 'Claro';
}

/** Nombre visible del tema efectivo. */
export function etiquetaTemaEfectivo(tema: TemaEfectivo): string {
  return tema === 'dark' ? 'Oscuro' : 'Claro';
}

type FabricaMediaQuery = (consulta: string) => MediaQueryList;

function fabricaPorDefecto(): FabricaMediaQuery | null {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return (consulta) => window.matchMedia(consulta);
    }
  } catch {
    // Sin matchMedia (entorno de tests, WebView viejo): claro, como antes.
  }
  return null;
}

/** ¿El sistema está ahora en oscuro? Sin forma de saberlo: no (claro). */
export function sistemaOscuroActual(fabrica: FabricaMediaQuery | null = fabricaPorDefecto()): boolean {
  try {
    return !!fabrica?.(CONSULTA_TEMA_OSCURO).matches;
  } catch {
    return false;
  }
}

/**
 * Escucha los cambios de tema del sistema y avisa con el nuevo valor
 * de «sistema en oscuro». Devuelve la función para dejar de escuchar.
 * Sin matchMedia no escucha nada y la baja es un no-op: la app se
 * queda en claro, que es el comportamiento de siempre.
 */
export function escucharTemaSistema(
  alCambiar: (sistemaOscuro: boolean) => void,
  fabrica: FabricaMediaQuery | null = fabricaPorDefecto()
): () => void {
  let consulta: MediaQueryList | null = null;
  try {
    consulta = fabrica?.(CONSULTA_TEMA_OSCURO) ?? null;
  } catch {
    consulta = null;
  }
  if (!consulta) return () => undefined;
  const oyente = (evento: MediaQueryListEvent) => alCambiar(!!evento.matches);
  // addEventListener es lo moderno; addListener queda para WebViews
  // viejos de Android que aún no lo traen en MediaQueryList.
  if (typeof consulta.addEventListener === 'function') {
    consulta.addEventListener('change', oyente);
    return () => consulta?.removeEventListener('change', oyente);
  }
  if (typeof consulta.addListener === 'function') {
    consulta.addListener(oyente);
    return () => consulta?.removeListener(oyente);
  }
  return () => undefined;
}
