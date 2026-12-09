/**
 * Libro diario de partida doble (asientos automáticos).
 *
 * Barril (C-M3, lote r16): el viejo `libroDiario.ts` (1015 líneas) se
 * partió por responsabilidad en tres módulos y este archivo solo
 * re-exporta sus APIs para que los consumidores no cambien:
 *   - `libroDiarioGeneracion.ts`: plan contable y `generarAsientos`
 *   - `libroDiarioConsultas.ts`: balanza y balance general
 *   - `libroDiarioRegeneracion.ts`: regeneración completa/incremental
 */

// Re-exportar para conveniencia de los consumidores (UI, tests)
export type { Asiento, RefTipoAsiento } from '../types';
// C-P7 (lote r15): alias RefTipo borrado (0 usos; el canónico
// RefTipoAsiento es el que se usa).
export { CUENTAS, cuentaDebeVenta, generarAsientos } from './libroDiarioGeneracion';
export type { DatosLibro } from './libroDiarioGeneracion';
export { balanzaDeComprobacion, sumaDebe, asientosEnPeriodo, balanceGeneral } from './libroDiarioConsultas';
export type { FilaBalanza, BalanceGeneral } from './libroDiarioConsultas';
export {
  statsRegeneracion,
  regenerarAsientos,
  regenerarAsientosPorRefs,
  hayRegeneracionAsientosPendiente,
  programarRegeneracionAsientos,
} from './libroDiarioRegeneracion';
export type { TablaFuenteLibro, RefAfectado } from './libroDiarioRegeneracion';
