/**
 * Rastro de corrección compartido por abono, ajuste/merma y arqueo
 * (salida a errores, diseño 2026-12-23 §2.1 y §4 «compartido»).
 *
 * Mecanismo: corregir en la misma fila dejando `correcciones[]`
 * embebido (antes, después, motivo, fecha), sin migración Dexie, sin
 * tabla nueva y sin tocar el espejo SQL. Ausente = nunca corregido,
 * así que un respaldo viejo importa igual y un respaldo nuevo importa
 * incluso en la versión anterior (los totales ya van corregidos en la
 * fila y el rastro viaja como campo ignorado).
 *
 * Este módulo es de la zona compartida: las tres piezas (abono,
 * ajuste, arqueo) importan estos tipos y NO los redefinen. Los campos
 * opcionales en cada registro viven junto a su tipo
 * (`AbonoFiado.correcciones/anulado`, `Ajuste.correcciones/anulado/
 * corrigeA`, `Arqueo.correcciones/anulado/movId`) y ya están puestos
 * por la zona compartida para que el libro diario compile contra
 * ellos; cada zona solo escribe su acción de store y su superficie.
 */

/** Pieza corregible. Solo para textos (chips) y para nombrar la zona. */
export type PiezaCorregible = 'abono' | 'ajuste' | 'arqueo' | 'movimiento-dueno' | 'compra';

/**
 * Corrección de un movimiento del dueño (aporte, retiro o par de
 * «dejar ganancia en la tienda», oleada 2 capital). Vive embebida en
 * cada fila tocada (`capital`/`retiros`), igual que abono/ajuste/
 * arqueo: corregir en el sitio, nada se borra en duro (anular =
 * monto 0 con `anulado` en la fila) y un teléfono viejo suma el monto
 * ya corregido ignorando el rastro. `antesMonto`/`despuesMonto` son
 * de ESA fila (el libro genera original+reversión+nuevo desde ahí);
 * `antesTotal`/`despuesTotal` son del movimiento completo cuando una
 * salida cruza ganancia→capital en 2 filas (para el historial).
 */
export interface CorreccionMovDueno {
  id: string;
  fecha: string;
  motivo: string;
  antesMonto: number;
  despuesMonto: number;
  antesTotal?: number;
  despuesTotal?: number;
}

/** Corrección de un abono de fiado. `despuesMonto` 0 = abono anulado. */
export interface CorreccionAbono {
  /** genId('corr'). Único dentro del abono; forma el id de asiento. */
  id: string;
  /** ISO del momento de corregir (no la fecha original del abono). */
  fecha: string;
  /** Chip elegido o texto libre, ≤ 200 (ver MOTIVO_CORRECCION_MAX). */
  motivo: string;
  antesMonto: number;
  despuesMonto: number;
}

/**
 * Corrección de un ajuste/merma.
 * - `antesCantidad`/`despuesCantidad` con signo (− quita, + añade);
 *   `despuesCantidad` 0 = ajuste anulado.
 * - `antesValor`/`despuesValor`: `costoPerdida` si era merma; valor
 *   del lote si era sobrante. El libro diario valora desde aquí, no
 *   desde el lote (que ya refleja el después).
 * - `compensatorioId` solo en período cerrado: la fila `corr-<id>`
 *   fechada hoy que lleva el efecto. Cuando está presente, el libro
 *   NO emite reversión+nuevo para esta corrección (el asiento sale de
 *   la fila compensatoria); sin él, la corrección fue en la misma
 *   fila y el libro emite original + reversión + nuevo.
 */
export interface CorreccionAjuste {
  id: string;
  fecha: string;
  motivo: string;
  antesCantidad: number;
  despuesCantidad: number;
  antesValor: number;
  despuesValor: number;
  compensatorioId?: string;
}

/**
 * Corrección de un gasto (oleada 2, frente 18): antes/después de
 * monto y concepto (y categoría/fecha si cambiaron) al editarlo en el
 * período abierto. El efecto en caja/ganancia/libro va en la misma
 * fila y su espejo, ya corregidos; esto es solo el rastro de qué
 * cambió, cuándo y por qué. En período cerrado el gasto no se edita
 * (guardas de siempre): no hay corrección compensatoria de gasto.
 */
export interface CorreccionGasto {
  id: string;
  /** ISO del momento de corregir (no la fecha del gasto). */
  fecha: string;
  motivo: string;
  antesMonto: number;
  despuesMonto: number;
  antesConcepto: string;
  despuesConcepto: string;
  antesCategoria?: string;
  despuesCategoria?: string;
  antesFecha?: string;
  despuesFecha?: string;
}

/**
 * Corrección de un arqueo. Anular = `despuesFisica` igual al
 * `cajaSistema` original y `despuesDiferencia` 0.
 * `billetesAntes` guarda el conteo por denominación que se quitó de
 * la fila al corregir el total (si se quedara, la validación
 * billetes = cajaFisica rechazaría la fila en sync y respaldo).
 */
export interface CorreccionArqueo {
  id: string;
  fecha: string;
  motivo: string;
  antesFisica: number;
  despuesFisica: number;
  antesDiferencia: number;
  despuesDiferencia: number;
  billetesAntes?: Record<number, number>;
}

/**
 * Corrección del costo total de una compra ya vendida (oleada 2
 * compras). La cantidad nunca se corrige por esta vía: cambiarla con
 * ventas encima inventaría stock o reasignaría ventas ya cobradas.
 * Solo se corrige el dinero pagado; el costo por unidad se deriva
 * (`despuesTotal / cantidad`) con precisión completa, igual que en
 * el modo costo total, y la ganancia de las ventas que consumieron
 * el lote se ajusta por la parte vendida en la misma transacción.
 */
export interface CorreccionCompra {
  id: string;
  /** ISO del momento de corregir (no la fecha de la compra). */
  fecha: string;
  motivo: string;
  antesTotal: number;
  despuesTotal: number;
  antesCosto: number;
  despuesCosto: number;
  /** Cantidad del lote ya consumida (ventas + mermas) al corregir. */
  cantidadVendida: number;
}

/** Cualquier corrección del rastro, sea de la pieza que sea. */
export type CorreccionRegistro =
  | CorreccionAbono
  | CorreccionAjuste
  | CorreccionArqueo
  | CorreccionMovDueno
  | CorreccionCompra;

/**
 * Datos que entrega `CorregirRegistroModal` a la acción de guardar de
 * cada pieza. `valor` ya viene con signo en ajuste (− quita, + añade)
 * y sin signo en abono/arqueo. `anulando` es true solo si se tocó el
 * botón «Anular» del diálogo (escribir a mano el valor de anulación
 * llega con `anulando: false` y el mismo `valor`; cada store trata
 * ese valor como anulación donde el diseño lo pide: monto 0 en abono
 * y cantidad 0 en ajuste).
 */
export interface DatosCorreccionRegistro {
  valor: number;
  motivo: string;
  anulando: boolean;
  /** Solo ajuste en «Añadir» con costo precargado; si no, null. */
  costoUnitario: number | null;
}

/** Chip preseleccionado en el diálogo de corregir (criterio de facilidad). */
export const MOTIVO_CORRECCION_PRESELECCIONADO = 'Error al teclear';

/** Largo máximo del motivo guardado en el rastro (como anular venta). */
export const MOTIVO_CORRECCION_MAX = 200;

/**
 * Chips de motivo por pieza, en orden de pantalla y sin «Otro» (el
 * diálogo lo añade al final y enfoca el texto libre). El primero va
 * preseleccionado.
 */
export function motivosCorreccion(pieza: PiezaCorregible): string[] {
  const segundo =
    pieza === 'abono'
      ? 'Cliente se arrepintió'
      : pieza === 'movimiento-dueno'
        ? 'No era ese dinero'
        : pieza === 'compra'
          ? 'Precio distinto'
          : 'Conteo equivocado';
  return [MOTIVO_CORRECCION_PRESELECCIONADO, segundo];
}

/**
 * Motivo que se guarda: el texto libre si se escribió algo; si no, el
 * chip elegido. Recortado a MOTIVO_CORRECCION_MAX. Nunca vacío: sin
 * texto ni chip cae en el preseleccionado.
 */
export function motivoCorreccionFinal(chip: string, textoLibre: string): string {
  const texto = (textoLibre || '').trim();
  const elegido = texto || (chip || '').trim() || MOTIVO_CORRECCION_PRESELECCIONADO;
  return elegido.slice(0, MOTIVO_CORRECCION_MAX);
}

// ============================================================
// Ids deterministas de lo compensatorio (diseño §0.5 + por período)
// ============================================================
// Si los dos teléfonos corrigen lo mismo a la vez, la fila
// compensatoria es la misma y gana una sola versión por LWW: no hay
// doble reversión.
//
// POR PERÍODO (revisión 2026-12-23, P1): el compensatorio lleva el
// período en el id (`mc-corr-arq-<id>-<periodoInicio>`,
// `corr-<id>-<periodoInicio>`) y su monto/cantidad es el delta desde
// lo ya compensado en períodos anteriores. Antes era una sola fila
// recalculada contra el original y refechada a hoy: si entre dos
// correcciones hubo un cierre, la foto ya incluía el compensatorio
// viejo y el nuevo entero entraba otra vez en la ganancia
// disponible. Ahora el compensatorio de un período cerrado no se
// toca ni se refechada nunca; re-corregir tras el cierre escribe el
// del período actual con solo el delta que falta.
//
// Compatibilidad: compensatorios ya creados sin sufijo de período
// (`mc-corr-arq-<id>`, `corr-<id>`, de la OTA anterior en el otro
// teléfono o de un respaldo) cuentan como ya compensado previo y no
// se tocan ni se duplican; el del período actual lleva solo el
// resto. Sin `periodoInicio` los helpers devuelven el id viejo
// (lectura/compatibilidad y tests puros).
//
// El sufijo es el instante de `periodoInicio` en ms: determinista en
// los dos teléfonos aunque el ISO venga con otro formato, y sin
// caracteres raros en el id.

/** Sufijo de período para ids compensatorios: ms de periodoInicio. */
export function sufijoPeriodo(periodoInicio?: string | null): string {
  if (!periodoInicio) return '';
  const ms = new Date(periodoInicio).getTime();
  return isFinite(ms) && ms > 0 ? '-' + String(ms) : '';
}

/** movCaja compensatorio de corregir un arqueo en un período. */
export function idMovCorreccionArqueo(arqueoId: string, periodoInicio?: string | null): string {
  return 'mc-corr-arq-' + arqueoId + sufijoPeriodo(periodoInicio);
}

/** Ajuste compensatorio de período cerrado, por período de corrección. */
export function idAjusteCompensatorio(ajusteId: string, periodoInicio?: string | null): string {
  return 'corr-' + ajusteId + sufijoPeriodo(periodoInicio);
}

/** Lote del ajuste compensatorio cuando devuelve existencia. */
export function idLoteCompensatorio(ajusteId: string, periodoInicio?: string | null): string {
  return 'lote-corr-' + ajusteId + sufijoPeriodo(periodoInicio);
}

/**
 * `compraId` del lote compensatorio: `aj-<id del compensatorio>`.
 * Con ese valor el libro diario y sobrantesPeriodo lo valoran solos,
 * porque buscan el lote `aj-<id del ajuste compensatorio>`.
 */
export function compraIdLoteCompensatorio(ajusteId: string, periodoInicio?: string | null): string {
  return 'aj-corr-' + ajusteId + sufijoPeriodo(periodoInicio);
}
