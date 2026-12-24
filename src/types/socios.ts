/**
 * Tipos de dominio: Socio, capital, retiro, distribución y cierre.
 * Partido de types/index.ts en la oleada 4; index re-exporta todo.
 */
import type { CorreccionMovDueno } from './correcciones';

export interface Socio {
  id: string;
  nombre: string;
  porcentaje: number;
  aporte: number;
  fecha?: string | null;
  activo?: boolean;
}

export interface MovCapital {
  id: string;
  fecha: string;
  monto: number;
  nota?: string;
  socioId?: string | null;
  /**
   * Aporte vinculado a un gasto pagado de bolsillo (oleada 2, frente
   * 18): id del gasto que este dinero cubrió. El gasto lleva el enlace
   * de vuelta en `Gasto.aporteId`; editar/borrar el gasto ajusta o
   * borra este aporte en la misma transacción, para que no quede
   * capital huérfano. Ausente = aporte normal de siempre.
   */
  gastoId?: string | null;
  /**
   * Tipo de movimiento. 'inicial' marca la fila PORTADORA del capital
   * inicial sincronizable (P14, Lote A11; id fijo ID_CAPITAL_INICIAL):
   * es el capital inicial viajando en la tabla `capital` (que ya se
   * sincroniza), NO un aporte. No se suma en aportes, ni en caja, ni en
   * el libro como aporte, ni en el flujo de turnos (ver
   * esCapitalInicial). Ausente = aporte normal, como antes.
   */
  tipo?: string;
  /**
   * Aporte conservado de un socio eliminado (ver eliminarSocio en
   * useCapitalStore, lote C1/P4): el dinero sigue en el negocio, pero el
   * socio ya no existe — no es un aporte "sin asignar" pendiente de
   * migrar. `socioId` guarda el socio original.
   */
  socioEliminado?: boolean;
  /**
   * Oleada 2 (capital): par de «dejar ganancia en la tienda». La fila
   * de `capital` y su pareja en `retiros` (tipoRetiro 'ganancia')
   * comparten `traspasoId`; tipos de siempre, sin tipo nuevo, para
   * que el teléfono viejo en OTA sume el par igual (neto cero en
   * caja). Ausente = aporte normal de siempre.
   */
  traspasoId?: string;
  /** Rastro de correcciones del movimiento del dueño (antes/después+motivo). */
  correcciones?: CorreccionMovDueno[];
  /** Anulado al corregir a 0: la fila queda (nada se borra en duro), monto 0. */
  anulado?: boolean;
}

/**
 * Id fijo de la fila portadora del capital inicial (P14, Lote A11):
 * UNA sola fila en la tabla `capital` por tienda. El id fijo hace que
 * los dos teléfonos escriban LA MISMA fila y el conflicto se resuelva
 * por LWW como cualquier otra fila (el último cambio gana, el perdedor
 * va a `descartes`).
 */
export const ID_CAPITAL_INICIAL = 'capital-inicial';

/**
 * ¿Es la fila portadora del capital inicial (P14)? No es un aporte: no
 * se suma en aportes, caja, libro ni turnos. Se reconoce por `tipo` y,
 * en defensa, por el id fijo (una fila con ese id sin tipo sería un
 * resto corrupto que tampoco debe contarse como aporte).
 */
export function esCapitalInicial(x: MovCapital | null | undefined): boolean {
  return !!x && (x.tipo === 'inicial' || x.id === ID_CAPITAL_INICIAL);
}

export interface Retiro {
  id: string;
  fecha: string;
  monto: number;
  concepto: string;
  tipoRetiro?: string;
  /** Socio al que se atribuye el retiro (FIX-A, R1 P2): opcional; sin
   * socio el retiro no se atribuye a nadie (como antes). */
  socioId?: string | null;
  socios?: { socioId: string; nombre: string; monto: number }[];
  /**
   * Oleada 2 (capital): grupo de una salida del dueño. Si cruza
   * ganancia→capital se escribe en 2 filas con el mismo `grupoId`
   * para corregirla como un solo movimiento. Filas viejas sin grupo
   * se emparejan solo con fecha exacta+concepto+tipos complementarios.
   */
  grupoId?: string;
  /** Par de «dejar ganancia en la tienda» (ver MovCapital.traspasoId). */
  traspasoId?: string;
  /** Rastro de correcciones del movimiento del dueño (antes/después+motivo). */
  correcciones?: CorreccionMovDueno[];
  /** Anulado al corregir a 0: la fila queda (nada se borra en duro), monto 0. */
  anulado?: boolean;
  /**
   * Rastro de «No era gasto» (oleada 2, frente 18): este retiro nació
   * al corregir un gasto que en realidad era dinero que sacó el dueño.
   * El gasto se borró en la misma transacción; aquí queda de dónde
   * vino. Ausente = retiro normal.
   */
  origenGastoId?: string | null;
  origenGastoConcepto?: string;
  /** Sello de la conversión «No era gasto» (ver Compra.origenGastoConversion). */
  origenGastoConversion?: string;
}

export interface Distribucion {
  id: string;
  fecha: string;
  socioId?: string;
  socioNombre?: string;
  montoTotal?: number;
  monto: number;
  porcentaje?: number;
  concepto: string;
  detalles?: { socioId: string; socioNombre: string; porcentaje: number; monto: number }[];
}

export interface Cierre {
  id: string;
  periodo: string;
  fechaCierre?: string;
  fecha?: string;
  periodoInicio?: string;
  periodoFin?: string;
  ganancia: number;
  totalVentas?: number;
  cogs?: number;
  gastos?: number;
  mermas?: number;
  numVentas?: number;
  ventas?: number;
  compras?: number;
  gananciaBruta?: number;
  valorInventario?: number;
  cajaFinal?: number;
  /**
   * Sobrantes de inventario del período (valorados desde su lote
   * origen, misma regla que el libro diario): dato informativo.
   * Desde el frente 44 NO entran en `ganancia` (la mercancía que
   * apareció no es ganancia hasta venderla); los cierres anteriores
   * sí los sumaban y su ganancia ya está fijada. Ajustes de arqueo
   * (sobrantes de caja +, faltantes −) sí entran en `ganancia`.
   */
  sobrantes?: number;
  /**
   * false en cierres nuevos: `ganancia` no suma `sobrantes` (frente
   * 44). Ausente = cierre anterior, cuya ganancia sí los sumaba. La
   * validación remota y el diagnóstico del libro lo usan para no
   * rechazar ni descuadrar cierres de la otra época.
   */
  sobrantesEnGanancia?: boolean;
  /**
   * Aporte de los ajustes del período a `ganancia` (frente 44):
   * mermas en negativo, sobrantes 0 y compensatorios de correcciones
   * con su `aporteGanancia`. Se persiste para que la coherencia
   * remota recompruebe la ganancia sin adivinar la época de cada
   * compensatorio. Ausente en cierres viejos = −mermas + sobrantes.
   */
  aporteAjustes?: number;
  ajustesArqueo?: number;
  /**
   * Diferencias de cobro del período (falta confirmada): ya restan en
   * `ganancia`. Se persiste para que la coherencia de la fila remota
   * (sync/importación) pueda recomprobar la ganancia; sin el campo,
   * un cierre con falta parecía incoherente y el otro teléfono lo
   * rechazaba. Ausente en cierres viejos = 0.
   */
  diferenciasCobro?: number;
  /**
   * Lo que deben los clientes por ventas fiadas al cerrar (lote C1/P1,
   * solo dato: la vista del desglose vive en Resúmenes/Caja).
   */
  porCobrar?: number;
  /** Nº de fiados pendientes al cerrar (el importe es `porCobrar`). */
  fiadosPendientes?: number;
  /**
   * Deshacer el último cierre (oleada 2, frente 17 pieza 4): instante
   * en que se deshizo. La fila NO se borra: es el rastro en el
   * historial y la lápida que viaja por sync para que el otro
   * teléfono retroceda su período y limpie los mismos sellos. Un
   * cierre con `deshechoEn` no suma en la ganancia cerrada (ver
   * services/cierres.ts). Ausente = cierre vigente.
   */
  deshechoEn?: string | null;
  /** Motivo elegido al deshacer (preseleccionado «Me equivoqué»). */
  deshechoMotivo?: string;
  /**
   * Solape de cierres (frente 17 pieza 3): id del cierre con el que el
   * dueño se quedó cuando dos teléfonos cerraron el mismo período.
   * Este quedó descartado: se conserva visible en el historial, no
   * suma y la marca viaja por sync. Ausente = no descartado.
   */
  descartadoPorSolape?: string | null;
}
