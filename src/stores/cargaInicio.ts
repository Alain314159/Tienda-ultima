/**
 * Estado compartido de la carga de inicio (H-E2, lote r3).
 *
 * `cargarInicioStores` (recarga.ts) deja aquí las tablas del conjunto de
 * inicio cuya última carga FALLÓ; App.vue muestra el banner persistente
 * con «Reintentar» a partir de aquí, y arqueo/cobro se bloquean mientras
 * no esté vacío. Vive en su propio módulo (y no en recarga.ts) a
 * propósito: varios tests mockean `recarga` con factorías parciales, y
 * un estado importado desde ahí quedaría en `undefined` en esos tests.
 * Este módulo no lo mockea nadie: el guarda siempre existe.
 */
import { ref } from 'vue';

/**
 * Tablas del conjunto de inicio cuya última carga FALLÓ. Vacía mientras
 * todo carga bien; con nombres mientras alguna falle. `cargarInicioStores`
 * la actualiza en cada intento (éxito o reintento).
 */
export const errorCargaInicio = ref<string[]>([]);

/**
 * ¿Falló la carga de inicio? Mientras sea así, arqueo y cobro están
 * bloqueados: sus saldos/totales en memoria serían ceros o parciales
 * (H-E2). Leer en el momento de la acción, no cachear.
 */
export function cargaInicioFallida(): boolean {
  return errorCargaInicio.value.length > 0;
}
