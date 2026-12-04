/**
 * Teclado para elementos clicables que no son botones (oleada P1-C).
 *
 * Los divs/filas con @click (resultados del buscador, cabeceras de
 * inventario, filas de producto, grupos del historial, filas del
 * cuadre) llevan role="button" y tabindex="0"; este helper les da el
 * manejo de teclado: Enter o Espacio disparan la misma acción que el
 * click, sin romperlo (el Espacio lleva preventDefault para que no
 * haga scroll).
 */
export function teclaActiva(e: KeyboardEvent, fn: () => void): void {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fn();
  }
}
