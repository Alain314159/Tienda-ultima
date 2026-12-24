/**
 * Registro de la carga de `pasivos` para `recarga.ts`.
 *
 * `usePasivosStore` necesita `recargarStores('gastos', 'movCaja')`
 * tras pagar, y `recarga.ts` necesita recargar `pasivos` tras sync e
 * importación: importarse mutuamente (aunque sea con `import()`
 * dinámico) cerraba un ciclo que dependency-cruiser marca en CI.
 * Este módulo rompe el ciclo: el store se registra al crearse (por
 * instancia Pinia, para no mezclar sesiones) y `recarga` solo lee el
 * registro. Si el store aún no se creó en esta Pinia, no hay memoria
 * que refrescar: la primera vista que lo asegure lee la BD fresca.
 */
export interface EntradaCargaPasivos {
  cargar: () => Promise<void>;
  asegurar: () => Promise<void>;
  carga: { cargado: boolean; invalidar: () => Promise<void> };
}

const entradas = new WeakMap<object, EntradaCargaPasivos>();

export function registrarCargaPasivos(pinia: object, entrada: EntradaCargaPasivos): void {
  entradas.set(pinia, entrada);
}

export function obtenerCargaPasivos(pinia: object | undefined): EntradaCargaPasivos | undefined {
  return pinia ? entradas.get(pinia) : undefined;
}
