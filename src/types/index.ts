/**
 * Tipos de dominio de Tienda Pro.
 * Reflejan los registros persistidos en IndexedDB (Dexie).
 */
import { n, m } from '../utils/numero';

export interface Producto {
  id: string;
  nombre: string;
  precio: number | string;
  stockMinimo?: number | string;
  codigo?: string;
  unidad?: string;
  nota?: string;
  archivado?: boolean;
  fechaCreacion?: string;
  /**
   * Venta por peso (#3, lote N1): el producto se vende en cantidades
   * fraccionarias (0.5 lb, 0.25 kg) a precio por unidad de peso.
   * La `unidad` (lb/kg) es la unidad de peso y de stock. Sin la marca,
   * la cantidad es entera (1, 2, 3…) como siempre.
   */
  porPeso?: boolean;
  /**
   * Favorito (#7, lote N1): el jefe lo marca para que aparezca en la
   * fila de favoritos de Ventas y se venda con un toque.
   */
  favorito?: boolean;
}

export interface LoteUsado {
  loteId: string;
  cantidad: number;
  costo: number;
}

/** Item del carrito de venta en curso. */
export interface ItemCarrito {
  productoId: string;
  nombre: string;
  cant: number | string;
  precio: number | string;
  unidad?: string;
  /**
   * Venta rápida (#9): línea sin producto en el catálogo (nombre y
   * precio libres). No tiene stock ni lotes: no toca el inventario.
   * `costo` es el costo unitario escrito a mano (0 por defecto).
   */
  ventaRapida?: boolean;
  costo?: number | string;
  /**
   * Descuento por unidad (P12, Lote A11): lo que se rebaja del precio de
   * catálogo al cobrar. El precio que paga el cliente es
   * `precioConDescuento(precio, descuento)`; el descuento nunca supera
   * el precio (se limita al catálogo) ni es negativo (el cobro lo
   * rechaza). Ausente (o 0) = sin descuento: la venta queda como antes.
   * Todavía no hay UI que lo escriba: lo pone quien arma el carrito y
   * `useCobro` lo aplica al vender.
   */
  descuento?: number | string;
}

/**
 * Prefijo de los productoId de las líneas de venta rápida. Las líneas
 * no tienen producto real: el id solo las distingue en el carrito y en
 * el historial (el cuadre las agrupa en su fila «Venta rápida»).
 */
export const PREFIJO_VENTA_RAPIDA = 'rapida_';

/** ¿Es el productoId de una línea de venta rápida? */
export function esVentaRapidaId(productoId: string | undefined): boolean {
  return typeof productoId === 'string' && productoId.startsWith(PREFIJO_VENTA_RAPIDA);
}

export interface ItemVenta {
  productoId: string;
  nombre: string;
  cantidad: number;
  unidad?: string;
  /**
   * Precio unitario cobrado (con el descuento ya aplicado, P12).
   * Sin descuento es el precio de catálogo, como antes.
   */
  precio: number;
  /**
   * Precio de catálogo por unidad antes del descuento (P12, Lote A11).
   * Solo se guarda cuando hubo descuento (`descuento` > 0): sin
   * descuento la venta queda con la forma de siempre y no hay nada que
   * reportar. El descuento de la línea es `precioOriginal − precio`.
   */
  precioOriginal?: number;
  /**
   * Descuento por unidad aplicado (P12): lo rebajado del precio de
   * catálogo. `precio = precioOriginal − descuento` (limitado a ≥ 0).
   * Solo se guarda cuando hubo descuento.
   */
  descuento?: number;
  costo: number;
  ganancia: number;
  lotesUsados?: LoteUsado[];
  anulado?: boolean;
  /**
   * Motivo de la anulación parcial (FIX-A, R1 P-NUEVO): obligatorio al
   * anular el ítem; queda guardado aquí y alimenta el reporte de
   * anulaciones como «anulación parcial». Sin motivo no se anula nada.
   */
  motivoAnulacion?: string;
  /** Venta rápida (#9): línea sin producto en el catálogo. */
  ventaRapida?: boolean;
}

/**
 * Precio unitario que paga el cliente (P12): precio de catálogo menos
 * descuento por unidad. El descuento se limita a [0, catálogo]: más
 * descuento que precio es precio 0 (regalo), nunca negativo. Sin
 * descuento devuelve el catálogo tal cual (redondeado a 4 decimales,
 * como el resto del dinero).
 */
export function precioConDescuento(precioCatalogo: number | string, descuento?: number | string): number {
  const cat = n(precioCatalogo);
  const desc = Math.min(Math.max(n(descuento ?? 0), 0), Math.max(cat, 0));
  return m(cat - desc);
}

/**
 * Descuento por unidad guardado en un ítem de venta (P12, para
 * reportes): `precioOriginal − precio` cuando hay catálogo guardado;
 * si no, el `descuento` guardado (0 si no hubo). Nunca negativo.
 */
export function descuentoDeItemVenta(it: ItemVenta): number {
  if (it.precioOriginal != null) return Math.max(0, m(n(it.precioOriginal) - n(it.precio)));
  return Math.max(0, m(n(it.descuento ?? 0)));
}

/**
 * Método de pago de una venta.
 * - efectivo: entra a caja (saldoCaja y Libro Diario debitan Caja).
 * - transferencia / tarjeta: SOLO DATOS VIEJOS. Desde el 2026-12-09
 *   (cierre de decisiones reservadas, ADR-0014) la app es SOLO
 *   EFECTIVO: el cobro solo ofrece efectivo y fiado, y el gasto solo
 *   efectivo. Estos dos valores se conservan en el tipo, en el
 *   esquema de validación y en la contabilidad para que las ventas y
 *   gastos viejos (y sus respaldos) se sigan leyendo y cuadrando
 *   igual; no se pueden crear nuevos. El Libro Diario debita la
 *   cuenta correspondiente (Banco / Tarjeta) en esos registros viejos.
 * - fiado: NO entra a caja; el Libro Diario debita Cuentas por cobrar y
 *   el cobro crea el fiado con el cliente (ver useFiadosStore).
 */
export type MetodoPagoVenta = 'efectivo' | 'transferencia' | 'tarjeta' | 'fiado';

/**
 * C-P5 (lote r15): UNA sola lista canónica de métodos de pago. Antes
 * había tres en dos archivos con distinta membresía (`METODOS_PAGO`
 * con 'otro' en constants.ts para gastos, `METODOS_PAGO_VENTA_UI` con
 * 'fiado' en constants.ts para el cobro, y `METODOS_PAGO_VENTA` aquí):
 * añadir un método exigía tocar 3 listas. Ahora la lista vive aquí y
 * cada contexto deriva la suya por filtro, con las etiquetas en un
 * solo mapa. 'otro' solo existe para gastos (destino contable
 * inequívoco en ventas: Caja / Banco / Tarjeta / Por cobrar); 'fiado'
 * solo existe para ventas (un gasto no se puede pagar "a crédito").
 */
export type MetodoPago = MetodoPagoVenta | 'otro';

/** Lista canónica: todos los métodos de pago que conoce la app. */
export const METODOS_PAGO: MetodoPago[] = ['efectivo', 'transferencia', 'tarjeta', 'fiado', 'otro'];

/** Etiquetas de UI de cada método de pago (un solo mapa). */
export const ETIQUETAS_METODO_PAGO: Record<MetodoPago, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
  fiado: 'Fiado',
  otro: 'Otro',
};

/** Opciones `{ value, label }` para un `<select>` a partir de métodos. */
export function opcionesMetodoPago(metodos: readonly MetodoPago[]): { value: MetodoPago; label: string }[] {
  // `met` y no `m`: `m` es el redondeo de dinero importado arriba.
  return metodos.map((met) => ({ value: met, label: ETIQUETAS_METODO_PAGO[met] }));
}

/** Valores válidos de MetodoPagoVenta (para validar respaldos viejos). */
export const METODOS_PAGO_VENTA: MetodoPagoVenta[] = METODOS_PAGO.filter(
  (met): met is MetodoPagoVenta => met !== 'otro'
);

/**
 * Opciones del selector de método de pago del cobro de ventas.
 * SOLO EFECTIVO (decisión de Alain 2026-12-09, ADR-0014, resuelve
 * E8): efectivo y fiado. Transferencia/tarjeta ya no se ofrecen;
 * siguen en `METODOS_PAGO_VENTA` (validación de respaldos viejos) y
 * en la contabilidad, pero no se pueden crear ventas nuevas con
 * esos métodos.
 */
export const METODOS_PAGO_VENTA_UI = opcionesMetodoPago(['efectivo', 'fiado']);

/**
 * Opciones del selector de método de pago de gastos.
 * SOLO EFECTIVO (decisión de Alain 2026-12-09, ADR-0014): un gasto
 * siempre sale de caja. Los gastos viejos por transferencia/tarjeta/
 * otro se siguen leyendo y editando con su método guardado, pero no
 * se pueden crear nuevos.
 */
export const METODOS_PAGO_GASTO_UI = opcionesMetodoPago(['efectivo']);

/**
 * Método de pago efectivo de una venta, con compatibilidad hacia atrás:
 * las ventas viejas (respaldos anteriores a esta oleada) no traen
 * `metodoPago` y se tratan como efectivo, que era el único método que
 * existía. Un valor desconocido (respaldo editado a mano) también cae
 * a efectivo en lectura; la validación de importación lo rechaza.
 */
export function metodoPagoDeVenta(v: Venta): MetodoPagoVenta {
  // `mp` y no `m`: `m` es el redondeo de dinero importado arriba.
  const mp = (v as Venta).metodoPago;
  return mp === 'transferencia' || mp === 'tarjeta' || mp === 'fiado' ? mp : 'efectivo';
}

/**
 * Ítems de una venta, lectura defensiva (H-E4, lote r2): filas viejas o
 * corruptas en IndexedDB pueden no traer `items` array (antes de que la
 * validación de esquema lo exigiera) y `v.items.filter/map/length`
 * reventaba el render de VentasView, el cuadre, los insights y el Libro
 * en cada arranque. Sin `items` la venta vale por su total/ganancia, sin
 * desglose por producto (ver `ventasEnCuarentena` en useVentasStore).
 */
export function itemsVenta(v: Venta | null | undefined): ItemVenta[] {
  return v && Array.isArray(v.items) ? v.items : [];
}

export interface Venta {
  id: string;
  fecha: string;
  items: ItemVenta[];
  total: number;
  ganancia: number;
  anulada?: boolean;
  fechaAnulacion?: string;
  /**
   * Motivo de la anulación (#6, lote N1): obligatorio al anular
   * («cliente se arrepintió», «error de precio», «producto dañado»,
   * «Devolución del cliente» — la devolución es una anulación con ese
   * motivo desde que la sección Devoluciones se eliminó el 2026-12-07;
   * ver MOTIVOS_ANULACION en useVentasStore). Las ventas anuladas
   * antes de esta oleada no lo traen.
   */
  motivoAnulacion?: string;
  metodoPago?: MetodoPagoVenta;
  /**
   * Quién vendió (Lote A1b, cuentas/empleados; diseño §11.2 pieza 2):
   * nombre (o id) del empleado que cobró la venta. Es el mismo valor
   * que `Turno.vendedor`.
   *
   * CONVENCIÓN (D10, PLAN-LOTES.md §5): las ventas viejas no traen
   * `vendedor` y quedan como «jefe». No hay migración de datos: donde
   * se lea, la ausencia = jefe (ver `vendedorDeVenta`). El jefe también
   * puede estampar su propio nombre, pero nunca es obligatorio.
   */
  vendedor?: string;
  /**
   * Teléfono que cobró la venta (Lote A1b; diseño §11.2 pieza 2): el id
   * de dispositivo, la misma marca que ya usan `cambios` y `FilaRemota`
   * (`seguimiento.idDispositivo`, `DispositivoEquipo.id`). Sirve para
   * auditar por teléfono y para revocar por dispositivo (Lote A10).
   */
  dispositivo?: string;
  /**
   * Conflicto de la venta (Lote A1b; diseño §4, Lote A8): solo lo pone
   * el re-juego de conflictos, nunca el cobro. Ausente (o `null`) = sin
   * conflicto. Valores exactos del diseño §4:
   * - 'sin-stock': otra venta anterior se llevó el stock; la venta queda
   *   en la lista «Ventas en conflicto» del jefe, que la confirma como
   *   fiado/encargo o la anula con devolución.
   * - 'fuera-periodo': venta tardía que cayó en un período ya cerrado;
   *   se cuenta en el período siguiente.
   */
  estadoConflicto?: 'sin-stock' | 'fuera-periodo' | null;
  /**
   * Cómo resolvió el jefe el conflicto (lote A8): 'fiado' (queda como
   * fiado del cliente) o 'encargo' (el cliente lo recoge/paga luego).
   * Al ponerla, la venta deja de consumir stock en el re-juego.
   */
  resolucionConflicto?: 'fiado' | 'encargo' | null;
  /** Fecha ISO en que el jefe resolvió el conflicto (lote A8). */
  fechaResolucionConflicto?: string;
  /**
   * Id del cierre que ya contó esta venta tardía (FIX-A, R2 E1): una
   * venta tardía se cuenta UNA sola vez. Sin esta marca, el cierre
   * limpiaba solo `estadoConflicto` y la venta se volvía a contar en
   * todos los cierres siguientes (el resolutor la volvía a marcar
   * 'fuera-periodo' porque su fecha sigue siendo anterior al período
   * actual). Con la marca, `esVentaTardiaSinContar` es false para
   * siempre y el resolutor ya no la vuelve a marcar.
   */
  tardiaContadaEnCierre?: string | null;
  /**
   * Id del cierre que ya contó esta venta (2026-12-09, hallazgo 2 de la
   * prueba en dos pestañas): el cierre marca TODAS las ventas que cuenta
   * (dentro del rango y tardías), no solo las tardías. Sin esta marca, el
   * resolutor veía la fecha anterior al nuevo `periodoInicio` y marcaba
   * 'fuera-periodo' ventas que el cierre acababa de contar — y el cierre
   * siguiente las volvía a contar (doble conteo). Con la marca, una venta
   * contada no se vuelve a marcar ni a contar nunca.
   */
  contadaEnCierre?: string | null;
  /**
   * La venta se cobró con un precio anterior al cambio de catálogo: el
   * precio del carrito quedó congelado al entrar el producto (lote A8,
   * diseño §4.2). Solo informativo para el jefe.
   */
  precioAnterior?: boolean;
}

/**
 * Quién vendió una venta (D10): la ausencia de `vendedor` = el jefe.
 * Las ventas viejas (anteriores al Lote A1b) no traen el campo y no se
 * migran; los resúmenes y las consultas por empleado usan este valor
 * para no repartir ventas sin vendedor entre los empleados.
 */
export function vendedorDeVenta(v: Venta): string {
  return v.vendedor ?? 'jefe';
}

/** Un producto entre los más vendidos, con sus cifras del período. */
export interface MasVendido {
  producto: Producto;
  /** Cantidad total vendida (suma de ítems no anulados, sin anuladas). */
  cantidadVendida: number;
  /** Nº de ventas distintas en las que aparece. */
  numVentas: number;
}

/** Anulaciones agrupadas por un motivo, para el reporte (#6). */
export interface AnulacionesPorMotivo {
  motivo: string;
  cantidad: number;
  total: number;
}

/** Reporte simple de anulaciones de un período (#6, lote N1). */
export interface ReporteAnulaciones {
  cantidad: number;
  total: number;
  porMotivo: AnulacionesPorMotivo[];
  /**
   * Anulaciones PARCIALES (FIX-A, R1 P-NUEVO): ítems anulados en ventas
   * que siguen vigentes. Mismo desglose por motivo; el valor es
   * precio × cantidad del ítem. Sin esto, una anulación parcial no
   * dejaba rastro en ningún reporte.
   */
  parciales: { cantidad: number; total: number; porMotivo: AnulacionesPorMotivo[] };
}

export interface Compra {
  id: string;
  fecha: string;
  productoId: string;
  productoNombre?: string;
  productoUnidad?: string;
  cantidad: number;
  costo: number;
  total: number;
  unidad?: string;
  anulada?: boolean;
  fechaAnulacion?: string;
  /**
   * Motivo de la anulación (FIX-A, R1 P-NUEVO): obligatorio al anular
   * la compra, igual que en las ventas (motivoAnulacion de Venta).
   */
  motivoAnulacion?: string;
}

/**
 * Cliente (directorio de deudores, falta #1 del análisis de mercado).
 *
 * SOLO se crean clientes que deben algo o han debido (fiados): NO hay
 * cliente por cada comprador en efectivo. Un cliente = una persona que
 * debe o ha debido. El nombre se guarda NORMALIZADO (primera letra de
 * cada palabra en mayúscula, resto en minúscula, sin espacios de más):
 * así «maría», «María» y «MARÍA PÉREZ» son el mismo cliente y la deuda
 * no se parte en dos por un error de tipeo.
 */
export interface Cliente {
  id: string;
  /** Nombre normalizado (ver normalizarNombreCliente). */
  nombre: string;
  /** Teléfono (opcional). */
  telefono?: string;
  /** Notas (opcional). */
  notas?: string;
  /**
   * Límite de crédito (falta #5 del segundo informe de mercado): tope
   * de lo que el cliente puede deber en fiados. Vacío (o 0) = sin
   * límite: la venta fiada pasa sin avisar. Con tope, al cobrar una
   * venta fiada que lo supere la app avisa y el jefe decide si lo
   * permite (confirmación explícita, con PIN si está activo).
   */
  limiteCredito?: number;
  /** Creación (ms). */
  creadoEn: number;
}

/** Abono parcial (o total) de un fiado. `movId` enlaza su ingreso en caja. */
export interface AbonoFiado {
  id: string;
  fecha: string;
  monto: number;
  /** Id del movCaja espejo (ingreso en caja). Sin él el abono no entró a caja. */
  movId?: string | null;
  nota?: string;
  /**
   * Quién cobró el abono (Lote A1b; diseño §11.2 pieza 2): nombre (o id)
   * del empleado. Ausente = el jefe (D10, igual que `Venta.vendedor`).
   */
  cobradoPor?: string;
  /**
   * Teléfono que cobró el abono (Lote A1b): id de dispositivo, la misma
   * marca que `Venta.dispositivo` (`seguimiento.idDispositivo`).
   */
  dispositivo?: string;
}

/** Estado guardado de un fiado. 'vencido' NO se guarda: se deriva de
 * fechaVencimiento + saldoPendiente > 0 (ver useFiadosStore). */
export type EstadoFiado = 'pendiente' | 'pagado';

/**
 * Fiado (venta a crédito / por cobrar): un cliente debe el total de una
 * venta y lo paga en abonos. El cliente queda ligado al directorio
 * (`clienteId`); `cliente` guarda además el nombre para mostrarlo sin
 * tener que resolver el cliente (los fiados viejos solo tienen el nombre).
 *
 * - `total` es el total de la venta; `abonado` es lo ya cobrado;
 *   `saldoPendiente` = total − abonado (se guarda para poder filtrar y
 *   sumar sin recalcular, y se valida en sync e importación).
 * - La venta fiada NO entra a caja (solo el efectivo); cada abono SÍ
 *   entra como movCaja de ingreso, con su asiento en el libro diario
 *   (debe Caja, haber Cuentas por cobrar).
 * - `abonos` guarda el historial dentro del propio registro: así el
 *   fiado viaja completo por sync como una sola fila (como los ítems de
 *   una venta) y su espejo de caja se identifica por movId.
 */
export interface Fiado {
  id: string;
  /** Venta que originó el fiado. */
  ventaId: string;
  /** Nombre del cliente, escrito al vender (obligatorio). */
  cliente: string;
  /**
   * Cliente del directorio al que pertenece el fiado (falta #1).
   * Los fiados viejos (anteriores al directorio) no lo traen: la
   * migración los liga por nombre normalizado al cargar fiados.
   */
  clienteId?: string | null;
  total: number;
  abonado: number;
  saldoPendiente: number;
  /** Fecha de la venta (ISO). */
  fechaVenta: string;
  /** Fecha límite de pago (YYYY-MM-DD), opcional. */
  fechaVencimiento?: string | null;
  estado: EstadoFiado;
  abonos: AbonoFiado[];
  /** Última actualización (ms): solo informativa, el orden de sync lo da `cambios`. */
  actualizadoEn?: number;
  /**
   * Quién cobró el abono (Lote A1b; diseño §11.2 pieza 2): nombre (o id)
   * del empleado que cobró el último abono del fiado. Ausente = el jefe
   * (D10, igual que `Venta.vendedor`). El detalle por abono vive en
   * `AbonoFiado.cobradoPor`.
   */
  cobradoPor?: string;
  /**
   * Teléfono que cobró el último abono (Lote A1b): id de dispositivo, la
   * misma marca que `Venta.dispositivo` (`seguimiento.idDispositivo`).
   */
  dispositivo?: string;
}

export interface Lote {
  id: string;
  compraId?: string;
  productoId: string;
  productoNombre?: string;
  productoUnidad?: string;
  cantidadInicial: number;
  cantidadVendida: number;
  costo: number;
  fecha: string;
  nota?: string;
}

export interface Ajuste {
  id: string;
  fecha: string;
  productoId: string;
  productoNombre: string;
  cantidad: number;
  motivo: string;
  costoPerdida: number;
  lotesUsados?: LoteUsado[];
}

export interface Gasto {
  id: string;
  fecha: string;
  categoria: string;
  concepto: string;
  monto: number;
  nota?: string;
  metodoPago: string;
  saleDeCaja: boolean;
  movId?: string | null;
  migrado?: boolean;
}

export interface MovCaja {
  id: string;
  fecha: string;
  tipo: 'ingreso' | 'egreso';
  monto: number;
  concepto: string;
  nota?: string;
  metodoPago?: string;
}

/** Tipo de evento de origen de un asiento del libro diario. */
export type RefTipoAsiento =
  | 'capitalInicial'
  | 'aporteInicial'
  | 'aporte'
  | 'compra'
  | 'venta'
  | 'costo'
  | 'gasto'
  | 'retiro'
  | 'ajusteCaja'
  | 'merma'
  | 'sobrante'
  | 'abonoFiado';

/** Partida del libro diario: cargo a cuentaDebe y abono a cuentaHaber. */
export interface Asiento {
  id: string;
  fecha: string;
  refTipo: RefTipoAsiento;
  refId: string;
  concepto: string;
  cuentaDebe: string;
  cuentaHaber: string;
  monto: number;
}

export interface Arqueo {
  id: string;
  fecha: string;
  /**
   * Conteo de billetes por denominación (#9, mercado 2): cuántos
   * billetes/monedas de cada valor se contaron en el arqueo. El total
   * contado es la suma y se guarda en `cajaFisica`; el desglose queda
   * para auditar el arqueo después. Ausente = arqueo con el total
   * escrito a mano (como antes).
   */
  billetes?: Record<number, number>;
  [key: string]: unknown;
}

/**
 * Turno de venta: periodo de trabajo con apertura y cierre, pensado
 * para cuando un empleado vende. El cierre guarda las ventas del turno,
 * el efectivo esperado (inicial + ventas) y la diferencia contra el
 * efectivo contado. El cierre de turno NO mueve caja ni genera asientos:
 * es solo un registro, así el cierre de período no lo vuelve a contar
 * (las ventas ya se cuentan una vez por fecha).
 */
export interface Turno {
  id: string;
  /** Momento de apertura del turno. */
  fechaApertura: string;
  /** Momento de cierre (solo si estado === 'cerrado'). */
  fechaCierre?: string | null;
  estado: 'abierto' | 'cerrado';
  /** Quién vendió en el turno (opcional). */
  vendedor?: string;
  /** Efectivo en caja al abrir el turno. */
  efectivoInicial: number;
  /** Total de ventas del turno (al cerrar). */
  ventas?: number;
  numVentas?: number;
  /** Efectivo esperado al cerrar: inicial + ventas del turno. */
  efectivoEsperado?: number;
  /** Efectivo contado al cerrar. */
  efectivoContado?: number | null;
  /** Contado − esperado (al cerrar). */
  diferencia?: number;
  nota?: string;
  /**
   * Desglose del efectivo esperado al cerrar (E4, lote C2): abonos de
   * fiado, aportes, gastos de caja, retiros y movCaja genérico del turno.
   * Solo se guarda al cerrar; los turnos viejos no los traen.
   */
  abonos?: number;
  aportes?: number;
  gastosCaja?: number;
  retiros?: number;
  movIngresos?: number;
  movEgresos?: number;
}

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
   * Sobrantes de inventario del período (valorados desde su lote origen,
   * misma regla que el libro diario) y ajustes de arqueo (sobrantes de
   * caja +, faltantes −). Ambos entran en `ganancia` (lote C1/E10: una
   * sola regla, coherente con el balance general).
   */
  sobrantes?: number;
  ajustesArqueo?: number;
  /**
   * Lo que deben los clientes por ventas fiadas al cerrar (lote C1/P1,
   * solo dato: la vista del desglose vive en Resúmenes/Caja).
   */
  porCobrar?: number;
  /** Nº de fiados pendientes al cerrar (el importe es `porCobrar`). */
  fiadosPendientes?: number;
}

export interface Config {
  nombre: string;
  tema: 'light' | 'dark';
  fontScale: number;
  pin: string;
  pinActivo: boolean;
  capitalInicial: number;
  periodoInicio: string;
  busquedaGlobalActiva: boolean;
  calcBilletesActiva: boolean;
  /**
   * Recibo digital por venta (falta 4 del análisis de mercado).
   * Apagado por defecto: con el interruptor apagado la venta termina
   * como antes y no se ofrece ningún recibo. Al activarlo (Ajustes →
   * Ventas e inventario) al terminar una venta se ofrece el recibo
   * para compartir por WhatsApp o guardar en PDF.
   */
  reciboActivo: boolean;
  /** Escáner de código de barras en Ventas (falta #3 del análisis de
   * mercado): apagado por defecto; con el interruptor apagado el botón
   * de escanear no aparece y la librería ZXing no se carga. */
  escanerCodigoActivo: boolean;
  /** Cuadre por turno (apertura/cierre de turnos de venta). Apagado por defecto. */
  turnosActivos: boolean;
  /** Modo empleado: solo permite vender; se sale con el PIN del dueño. Apagado por defecto. */
  modoEmpleado: boolean;
  notifActivo: boolean;
  horaArqueo: string;
  umbralDiasCierre: number;
  umbralMermasSemana: number;
  umbralFaltantesMes: number;
  umbralSobrantesMes: number;
  umbralBackupDias: number;
  umbralSinMovimientoDias: number;
  umbralDescuentoPct: number;
  stockMinDefault: number;
  anomaliasDescartadas: string[];
  productosAvisados: string[];
  nombreTienda: string;
  /** Datos de contacto para la lista de precios compartida (editables en Ajustes) */
  contactoDireccion?: string;
  contactoTelefonos?: string;
  contactoGrupoWa?: string;
  tutorialVisto: boolean;
  mostrarSplash: boolean;
  graficoVista: string;
  graficoProdPeriodo: string;
  graficoProdTipo: string;
  safeMode: boolean;
  ultimoExport?: string;
  ultimoBackupAuto?: number;
  ultimaNotifStock?: string;
  ultimaNotifArqueo?: string;
  ultimaNotifCriticas?: string;
  ultimaNotifCierre?: string;
  ultimaNotifRespaldo?: string;
  ultimaNotifBackupFail?: string;
  [key: string]: unknown;
}

export interface Respaldo {
  version: number;
  fecha: string;
  cfg: Config;
  productos: Producto[];
  lotes: Lote[];
  ventas: Venta[];
  compras: Compra[];
  ajustes: Ajuste[];
  arqueos: Arqueo[];
  movCaja: MovCaja[];
  cierres: Cierre[];
  capital: MovCapital[];
  retiros: Retiro[];
  socios: Socio[];
  distribuciones: Distribucion[];
  gastos: Gasto[];
  asientos: unknown[];
  pasivos: unknown[];
  auditorias: unknown[];
  turnos?: Turno[];
  fiados?: Fiado[];
  clientes?: Cliente[];
  cifrado?: boolean;
  salt?: string;
  iv?: string;
  data?: string;
}

export interface Recomendacion {
  clave: string;
  peso?: number;
  nivel: 'urgente' | 'atencion' | 'oportunidad' | 'info';
  titulo: string;
  detalle: string;
  icono: string;
  sec?: string | null;
  refId?: string;
}

export interface SubfilaCuadre {
  costo: number;
  precio: number | null;
  comprasCant: number;
  cantVend: number;
  ingresos: number;
  costoVend: number;
  ganancia: number;
  stockActual: number;
  valorActual: number;
  /**
   * Sin desglose FIFO (E5, lote C2): el ítem no traía lotesUsados (o sus
   * cantidades no sumaban it.cantidad) y la subfila se armó con el ítem
   * mismo; no es el desglose por lotes de una venta.
   */
  sinDesglose?: boolean;
}

export interface FilaCuadre {
  id: string;
  nombre: string;
  compras: number;
  costoCompra: number;
  ventas: number;
  precioVenta: number;
  ingresos: number;
  costo: number;
  ganancia: number;
  stockFinal: number;
  valorInv: number;
  subfilas: SubfilaCuadre[];
}

export interface ResultadoCuadre {
  ingresos: number;
  cogs: number;
  bruta: number;
  mermas: number;
  gastos: number;
  /** Sobrantes de inventario valorados del período (FIX-A, R1
   * E-NUEVO-2): entran en la neta, como en gananciaNetaPeriodo. */
  sobrantes: number;
  /** Ajustes de arqueo del período (FIX-A, R1 E-NUEVO-2): sobrante de
   * caja (+) o faltante (−); entran en la neta, como en
   * gananciaNetaPeriodo. */
  ajustesArqueo: number;
  neta: number;
  numVentas: number;
  margenB: string;
  margenN: string;
  cuadre: FilaCuadre[];
  totales: {
    compras: number;
    ventas: number;
    ingresos: number;
    costo: number;
    ganancia: number;
    stockFinal: number;
    valorInv: number;
  };
  /**
   * E6 (lote C2): el cuadre es de un rango que ya terminó (fechaFin
   * anterior a hoy). El stock por producto es el ACTUAL, no el del
   * período: en los totales se excluye (stockFinal y valorInv en 0),
   * salvo que el rango sea un período cerrado, en cuyo caso valorInv es
   * el valorInventario guardado en el cierre.
   */
  esHistorico: boolean;
  /** Valor del inventario guardado en el cierre (null si no es un cierre). */
  valorInventarioCierre: number | null;
  _fechaI: string;
  _fechaF: string;
}
