/**
 * Paginación incremental 20/pág + "Mostrar más" (REN-P6, lote r9).
 *
 * Es el MISMO patrón que `useHistorial` (POR_PAGINA = 20, `slice`,
 * `hayMas` / `restantes` / `mostrarMas` y la etiqueta única
 * «Mostrar más (X restantes)»), factorizado para listas que NO son
 * historiales por período (Inventario, Fiados pagados, Socios): esas
 * listas no tienen fecha de agrupación, así que no pueden usar
 * `useHistorial` (su `getItems` exige `{ id, fecha }`), pero el usuario
 * ve exactamente el mismo comportamiento. `useHistorial` sigue como
 * está: sus helpers de paginación simple son idénticos a estos.
 */
import { reactive } from 'vue';

/** Filas por página, igual que en `useHistorial`. */
export const POR_PAGINA = 20;

export function usePaginacion() {
  const estado = reactive({ pagina: 1 });

  /** Filas visibles: las primeras `pagina * POR_PAGINA`. */
  function itemsMostrados<T>(items: T[]): T[] {
    return items.slice(0, estado.pagina * POR_PAGINA);
  }

  /** ¿Quedan filas sin mostrar? */
  function hayMas<T>(items: T[]): boolean {
    return items.length > estado.pagina * POR_PAGINA;
  }

  /** Cuántas filas quedan sin mostrar. */
  function restantes<T>(items: T[]): number {
    return Math.max(0, items.length - estado.pagina * POR_PAGINA);
  }

  /** Muestra la siguiente página. */
  function mostrarMas(): void {
    estado.pagina++;
  }

  /** Texto único del botón "Mostrar más" (igual que `useHistorial`). */
  function etiquetaMostrarMas(quedan: number): string {
    return 'Mostrar más (' + Math.max(0, quedan) + ' restantes)';
  }

  /** Vuelve a la primera página (al cambiar de lista, p. ej.). */
  function reset(): void {
    estado.pagina = 1;
  }

  return {
    pagina: estado,
    porPagina: POR_PAGINA,
    itemsMostrados,
    hayMas,
    restantes,
    mostrarMas,
    etiquetaMostrarMas,
    reset,
  };
}
