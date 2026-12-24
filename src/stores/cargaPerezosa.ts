/**
 * Carga perezosa por tabla (4.8).
 *
 * Cada store de datos expone, por cada tabla que lee con `toArray()`:
 * - `cargado`: ref que indica si la tabla ya está en memoria.
 * - `asegurarX()`: carga la tabla SOLO si aún no está cargada; las
 *   llamadas concurrentes comparten la misma promesa (un solo `toArray()`).
 * - `cargarX()`: recarga forzada, como antes (la usan las escrituras y la
 *   sync para refrescar tras un cambio); marca la tabla como cargada.
 *
 * La carga que falla NO marca la tabla como cargada: los `cargarX`
 * propagan el error (H-E2, lote r3: lo registran en consola y lo
 * relanzan) sin llamar a `marcarCargado()`, así que el próximo
 * `asegurarX()` lo reintenta en vez de dejar la vista vacía para siempre.
 */
import { ref, type Ref } from 'vue';

export interface CargaPerezosa {
  cargado: Ref<boolean>;
  asegurar: () => Promise<void>;
  marcarCargado: () => void;
  /**
   * Invalida la tabla sin materializarla (oleada batería/sync): tras
   * aplicar filas remotas, una tabla dormida NO se carga entera solo
   * para refrescarla; queda marcada sin cargar y la próxima vista que
   * la asegure la relee fresca. Si una carga está en curso (pudo leer
   * la foto anterior a la sync), se espera a que acabe y se invalida
   * después: su `marcarCargado` no puede resucitar la foto vieja.
   */
  invalidar: () => Promise<void>;
}

export function crearCargaPerezosa(cargar: () => Promise<void>): CargaPerezosa {
  const cargado = ref(false);
  let enCurso: Promise<void> | null = null;

  async function asegurar(): Promise<void> {
    if (cargado.value) return;
    if (!enCurso)
      enCurso = cargar().finally(() => {
        enCurso = null;
      });
    await enCurso;
  }

  function marcarCargado(): void {
    cargado.value = true;
  }

  async function invalidar(): Promise<void> {
    if (enCurso) {
      try {
        await enCurso;
      } catch {
        // La carga falló: tampoco quedó cargada; invalidar igual.
      }
    }
    cargado.value = false;
  }

  return { cargado, asegurar, marcarCargado, invalidar };
}

/**
 * Registro de cargas perezosas por tabla (C-M9, lote r16).
 *
 * Antes cada tabla declaraba 3 miembros en el return del store
 * (`cargarX` / `Xcargado` / `asegurarX`): solo `useCapitalStore`
 * retornaba 12 miembros solo para la carga de sus 4 tablas. Ahora un
 * store declara sus tablas en un solo objeto y expone `cargas`:
 *
 *   const cargas = crearRegistroCargas({ capital: cargarCapital, retiros: cargarRetiros });
 *   // uso: cargas.capital.asegurar() · cargas.capital.cargado · cargas.capital.cargar()
 *   // (Pinia desenvuelve el ref anidado: el consumidor lee `cargado`
 *   // como booleano, sin `.value`; dentro del store sigue siendo un Ref).
 *
 * El contrato es el mismo que `crearCargaPerezosa` (la carga que falla
 * NO marca la tabla como cargada; las llamadas concurrentes a
 * `asegurar` comparten la misma promesa). Los stores que aún no se
 * tocan conservan sus 3 miembros por tabla; migran a `cargas` cuando
 * se toquen (ver `docs/ARQUITECTURA.md`).
 */
export type RegistroCargas<T extends Record<string, () => Promise<void>>> = {
  [K in keyof T]: CargaPerezosa & { cargar: T[K] };
};

export function crearRegistroCargas<T extends Record<string, () => Promise<void>>>(cargadores: T): RegistroCargas<T> {
  const registro = {} as RegistroCargas<T>;
  for (const nombre of Object.keys(cargadores) as (keyof T)[]) {
    const cargar = cargadores[nombre];
    if (!cargar) continue;
    registro[nombre] = { ...crearCargaPerezosa(cargar), cargar };
  }
  return registro;
}
