/**
 * Utilidades de navegación entre secciones con scroll + highlight
 * del elemento destino (ref-<id>).
 */

/**
 * Comportamiento de scroll según el sistema: si el usuario pide
 * movimiento reducido (`prefers-reduced-motion: reduce`), el scroll
 * es instantáneo (`auto`); si no, suave (`smooth`). A-M2: el CSS ya
 * anulaba animaciones con movimiento reducido, pero el scroll por JS
 * seguía siendo suave.
 */
export function comportamientoScroll(): ScrollBehavior {
  try {
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return 'auto';
    }
  } catch {
    // Sin matchMedia (o sin window): scroll suave como antes.
  }
  return 'smooth';
}

/**
 * Navega a una sección y (opcionalmente) hace scroll + highlight
 * al elemento `ref-<refId>`.
 * @param {import('vue-router').Router} router
 * @param {string} s nombre de la ruta/sección
 * @param {string} [refId] id del elemento a resaltar
 */
export function ir(router: import('vue-router').Router, s: string, refId?: string) {
  if (router.currentRoute.value.name !== s) {
    try {
      router.push({ name: s });
    } catch (e) {
      // Navegación fallida: el usuario tocó y no llegó a la sección.
      // No es un error visible (no hay toast aquí), pero queda rastro.
      console.warn('navegacion: router.push falló', s, e);
    }
  }
  if (refId) {
    setTimeout(() => {
      const el = document.getElementById('ref-' + refId);
      if (el) {
        el.scrollIntoView({ behavior: comportamientoScroll(), block: 'center' });
        el.classList.add('highlight-flash');
        setTimeout(() => el.classList.remove('highlight-flash'), 3000);
      }
    }, 400);
  }
}
