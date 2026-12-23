/**
 * Señal única de «arranque útil» (oleada 1, pieza 14; frente 33, A2).
 *
 * `useArranqueApp` la emite al poner `cargando=false`: la app ya cargó
 * (o falló de forma definida) y puede servir. `confirmarBundleCuandoSirva`
 * en `src/sync/ota.ts` la espera para llamar a `LiveUpdate.ready()` solo
 * cuando el bundle nuevo de verdad arranca, en vez de confirmar tras
 * montar sin saber si la tienda carga o vende.
 *
 * Módulo aparte y sin dependencias para no crear ciclos entre el
 * arranque, OTA y la vista de Ventas. La señal puede llegar antes de
 * que OTA la pida (el import dinámico de `main.ts` compite con el
 * arranque): por eso se guarda la última y `esperarArranqueUtil`
 * resuelve al instante si ya llegó.
 */
export interface ArranqueUtil {
  /** `true` si la carga de inicio no tuvo fallos ni borrado pendiente. */
  ok: boolean;
  /** Tablas que no cargaron (huella de salud del arranque). */
  fallosCarga: string[];
  /** Milisegundos desde que empezó `inicializar()` hasta servir. */
  ms: number;
}

let ultimo: ArranqueUtil | null = null;
const esperando: Array<(a: ArranqueUtil) => void> = [];

/** Emite la señal (una vez por arranque; repetirla actualiza la última). */
export function emitirArranqueUtil(senal: ArranqueUtil): void {
  ultimo = { ok: senal.ok, fallosCarga: [...senal.fallosCarga], ms: senal.ms };
  const pendientes = esperando.splice(0, esperando.length);
  for (const resolver of pendientes) resolver(ultimo);
}

/** Espera la señal; si ya llegó, resuelve con la guardada. */
export function esperarArranqueUtil(): Promise<ArranqueUtil> {
  if (ultimo) return Promise.resolve(ultimo);
  return new Promise((resolve) => esperando.push(resolve));
}

/** Última señal emitida, o `null` si el arranque aún no sirvió. */
export function ultimoArranqueUtil(): ArranqueUtil | null {
  return ultimo;
}

/** Solo tests: olvida la señal y los que esperaban. */
export function restablecerArranqueUtil(): void {
  ultimo = null;
  esperando.length = 0;
}
