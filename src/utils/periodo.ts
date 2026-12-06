/**
 * Guardas de período cerrado (lote C2/E3).
 *
 * Un período cerrado es historia contable: ninguna escritura con fecha
 * anterior a `periodoInicio` (el inicio del período actual) puede
 * modificarlo por la puerta de atrás — ni un gasto, ni una anulación de
 * venta/ítem, ni un ajuste de inventario. La UI no ofrece esas acciones
 * para registros cerrados y el store las rechaza en voz alta.
 *
 * La comparación usa `fechaMs` (mismo contrato que el resto de filtros
 * de período: un 'YYYY-MM-DD' es un día LOCAL, un ISO es el instante
 * exacto). Con fechas inválidas no se puede afirmar nada: no se bloquea
 * (fechaMs devuelve 0, que es anterior a todo, así que un periodoInicio
 * inválido tampoco bloquea: se trata como "sin período").
 */
import { fechaMs } from './fecha';

/** Mensaje único de rechazo por período cerrado (UI y stores). */
export const ERROR_PERIODO_CERRADO =
  'La fecha está en un período ya cerrado: no se puede modificar el historial cerrado';

/**
 * ¿La fecha cae en un período ya cerrado? (antes del inicio del período
 * actual). Con fecha o inicio inválidos devuelve false: sin datos no se
 * bloquea una escritura.
 */
export function fechaEnPeriodoCerrado(fecha: string, periodoInicio: string): boolean {
  const f = fechaMs(fecha);
  const ini = fechaMs(periodoInicio);
  if (!f || !ini) return false;
  return f < ini;
}

/** Lanza `ERROR_PERIODO_CERRADO` si la fecha pertenece a un período cerrado. */
export function assertFechaEnPeriodoActual(fecha: string, periodoInicio: string): void {
  if (fechaEnPeriodoCerrado(fecha, periodoInicio)) throw new Error(ERROR_PERIODO_CERRADO);
}
