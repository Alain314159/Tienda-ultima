/**
 * Tipos de dominio: Carrito, venta, métodos de pago y reportes de anulaciones.
 * Partido de types/index.ts en la oleada 4; index re-exporta todo.
 */
import type { LoteUsado, Producto } from './productos';
import { n, m, nDinero } from '../utils/numero';
import { EPSILON_DINERO } from '../utils/dinero';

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
   * La UI no lo escribe (editar el precio escribe `precio`, lo
   * cobrado): solo lo pone quien arma el carrito por código y
   * `useCobro` lo aplica al vender.
   */
  descuento?: number | string;
  /**
   * Foto del precio normal (catálogo) al agregar la línea (oleada 1,
   * ventas 5): `precio` es SIEMPRE lo cobrado (editable, mayorista
   * incluido) y nadie escribe `descuento` desde la UI; el descuento
   * se deriva solo al guardar la venta comparando lo cobrado contra
   * esta foto. Ausente en venta rápida (no hay normal) y en carritos
   * viejos restaurados (no se inventa rebaja contra el catálogo
   * fresco). Solo vive en el carrito local: no se sincroniza.
   */
  precioNormal?: number | string;
  /**
   * Aviso de la repetición de una venta del historial (oleada
   * repetir): qué cambió al precargar esta línea (precio actual
   * distinto del cobrado antes, o cantidad recortada por stock).
   * Texto en pasado («al repetir…»): sigue siendo cierto aunque
   * luego se editen cantidad o precio. Solo vive en el carrito
   * local (se persiste en carritoPro y sobrevive a un apagón);
   * no se sincroniza ni entra en la venta guardada.
   */
  avisoRepeticion?: string;
  /**
   * Precio tocado a mano al armar la venta (frente 45): negociado con
   * el cliente. Al recuperar una espera se mantiene sin aviso; sin la
   * bandera, si el catálogo cambió desde que se aparcó, la vista avisa
   * y el defecto es cobrar lo pactado. `validarPrecio` la limpia si
   * un valor inválido se restaura al precio normal/de catálogo.
   */
  precioTocado?: boolean;
  /**
   * Foto del precio de catálogo al poner la venta en espera (frente
   * 45): contra ella se compara el catálogo fresco al recuperar. Solo
   * vive en la espera local y en el carrito recuperado; no se
   * sincroniza ni entra en respaldos.
   */
  precioCatalogoAlAparcar?: number | string;
}

/**
 * Venta en espera (frente 45): carrito aparcado SOLO en este teléfono
 * (clave `esperaPro`, máx. 5, sin sync ni respaldo, sin reserva de
 * stock y sin anticipos). No es una venta: no toca stock, caja,
 * fiados ni período hasta cobrarse, y al cobrarse es una venta normal
 * con fecha de cobro. `clienteId`/`clienteNombre` viajan si venía de
 * un cobro fiado sin dinero recibido; `etiqueta` es opcional y se
 * escribe después de aparcar, nunca se pide con cola delante.
 */
export interface VentaEnEspera {
  id: string;
  /** ISO de cuando se aparcó: la edad siempre se muestra. */
  creadaEn: string;
  etiqueta?: string;
  clienteId?: string;
  clienteNombre?: string;
  /** Sesión que la aparcó, solo para marcarla; nunca se oculta por esto. */
  cuentaId?: string;
  items: ItemCarrito[];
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
   * Precio normal por unidad (foto al agregar, oleada 1 ventas 5).
   * Se guarda cuando lo cobrado difirió del normal en cualquier
   * dirección: rebaja (con `descuento` > 0) o recargo (sin
   * `descuento`, nunca negativo). Sin diferencia la venta queda con
   * la forma de siempre. El descuento es `precioOriginal − precio`
   * cuando es positivo.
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
  /**
   * Cantidad ya devuelta de esta línea (devoluciones/cambios): la
   * `cantidad` vigente es lo que queda vendido y
   * `cantidad + cantidadDevuelta` es lo vendido al principio. El
   * detalle (fecha, motivo, lotes restaurados, dinero) vive en
   * `Venta.devoluciones`. Ausente = nada devuelto (ventas viejas).
   */
  cantidadDevuelta?: number;
}

/**
 * Precio unitario que paga el cliente (P12): precio de catálogo menos
 * descuento por unidad. El descuento se limita a [0, catálogo]: más
 * descuento que precio es precio 0 (regalo), nunca negativo. Sin
 * descuento devuelve el catálogo tal cual (redondeado a 4 decimales,
 * como el resto del dinero).
 */
export function precioConDescuento(precioCatalogo: number | string, descuento?: number | string): number {
  const cat = nDinero(precioCatalogo);
  const desc = Math.min(Math.max(nDinero(descuento ?? 0), 0), Math.max(cat, 0));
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

/** Estado del precio de una línea del carrito frente a su foto normal. */
export interface EstadoPrecioLinea {
  tipo: 'normal' | 'rebaja' | 'recargo';
  /** Precio normal (foto); en venta rápida o sin foto = lo cobrado. */
  normal: number;
  /** Lo que paga el cliente por unidad. */
  cobrado: number;
  /** % de rebaja sobre el normal (0 si no hay rebaja). */
  pct: number;
  /** Rebaja que pasa el umbral de Ajustes (estricto; umbral 0 = cualquier rebaja). */
  rebajaGrande: boolean;
  /** La línea pierde dinero (ganancia < 0): manda sobre rebajaGrande. */
  bajoCosto: boolean;
}

/**
 * Estado puro de la línea para el chip «Normal · cobras · Volver» y
 * los avisos en línea (oleada 1, ventas 5). Sin foto (venta rápida o
 * carrito viejo) no se afirma nada: tipo 'normal', sin chip ni aviso
 * de rebaja; bajo costo sí se dice (sale de la ganancia, no del chip).
 */
export function estadoPrecioLinea(it: ItemCarrito, umbralDescuentoPct: number, ganancia: number): EstadoPrecioLinea {
  const cobrado = precioConDescuento(it.precio, it.descuento);
  const bajoCosto = ganancia < -EPSILON_DINERO;
  if (it.ventaRapida || it.precioNormal == null || it.precioNormal === '') {
    return { tipo: 'normal', normal: cobrado, cobrado, pct: 0, rebajaGrande: false, bajoCosto };
  }
  const normal = m(n(it.precioNormal));
  if (!(normal > 0) || cobrado === normal) {
    return { tipo: 'normal', normal, cobrado, pct: 0, rebajaGrande: false, bajoCosto };
  }
  if (cobrado > normal) {
    return { tipo: 'recargo', normal, cobrado, pct: 0, rebajaGrande: false, bajoCosto };
  }
  const pct = m(((normal - cobrado) / normal) * 100);
  const umbral = Number.isFinite(n(umbralDescuentoPct)) ? n(umbralDescuentoPct) : 0;
  return { tipo: 'rebaja', normal, cobrado, pct, rebajaGrande: pct > umbral, bajoCosto };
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
/**
 * Etiqueta legible de un método de pago (canónica, oleada 4: antes
 * había tres copias del mapa —aquí, en utils/recibo y en VentasView—).
 * Método ausente o desconocido = «Efectivo», como las ventas viejas.
 */
export function etiquetaMetodoPago(metodo?: MetodoPago | string): string {
  return ETIQUETAS_METODO_PAGO[metodo as MetodoPago] || 'Efectivo';
}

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
 * Diferencia de cobro de una venta en efectivo: lo que faltó cuando se
 * confirmó la venta recibiendo menos que el total (frente dinero
 * 2026-12-23). Esa diferencia NO entró a caja ni quedó como deuda: se
 * registra como diferencia (historial y libro) y nunca como efectivo.
 * Sin `recibido` (pago exacto), con vuelto, fiada o anulada: 0. En el
 * fiado parcial el `recibido` es el pago inicial y la falta sí es
 * deuda, así que aquí no cuenta.
 */
export function diferenciaCobroDeVenta(v: Venta): number {
  if (v.anulada || metodoPagoDeVenta(v) !== 'efectivo') return 0;
  const recibido = n(v.recibido);
  if (!(recibido > 0)) return 0;
  const falta = m(n(v.total) - recibido);
  return falta > EPSILON_DINERO ? falta : 0;
}

/**
 * Efectivo que entró de verdad por una venta: el total, salvo que se
 * haya confirmado recibiendo menos, en cuyo caso entró solo lo
 * recibido. Con vuelto el neto es el total. Fuera del efectivo: 0.
 * Única definición para caja, turno, cierre de día y libro.
 */
export function efectivoDeVenta(v: Venta): number {
  if (v.anulada || metodoPagoDeVenta(v) !== 'efectivo') return 0;
  return m(n(v.total) - diferenciaCobroDeVenta(v));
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

/**
 * Línea de una devolución: qué ítem, cuánto vuelve y a qué costo.
 * `lotesRestaurados` son los lotes FIFO exactos a los que volvió el
 * stock (desde el final del consumo original: la venta que queda
 * conserva las capas más viejas). Venta rápida: sin lotes.
 */
export interface LineaDevolucion {
  itemIndex: number;
  productoId: string;
  nombre: string;
  cantidad: number;
  /** Precio unitario que se había cobrado (el de la venta). */
  precio: number;
  /** Costo total de lo devuelto (suma de lotesRestaurados). */
  costo: number;
  ganancia: number;
  lotesRestaurados?: LoteUsado[];
}

/**
 * Devolución (parcial o total) o cambio de una venta, con rastro.
 *
 * Vive EMBEBIDA en la venta (`Venta.devoluciones`): viaja por sync y
 * respaldo con ella, sin tabla nueva ni migración Dexie — un respaldo
 * viejo sin el campo importa igual y una versión anterior ignora el
 * rastro (la caja ya cuadra por el movCaja espejo y el stock por los
 * lotes; solo la ganancia vieja no resta la reversión).
 *
 * La venta original NO se reescribe: `total`/`ganancia` quedan como se
 * cobraron y la devolución es una corrección fechada el día en que se
 * devuelve (`fecha`), también si la venta es de un período cerrado
 * (la foto del cierre no se toca; la corrección cae en el período
 * actual). Los ítems sí bajan a lo que queda vendido
 * (`cantidad`/`costo`/`ganancia`/`lotesUsados` restantes), así stock,
 * más vendidos y re-juego de conflictos leen lo vigente; el total
 * original se reconstruye sumando `totalDevuelto` (lo hace la
 * validación de sync y el libro diario).
 *
 * Dinero según el pago original:
 * - efectivo: `reembolsoCaja` sale de caja (movCaja espejo `movId`);
 *   si se había recibido menos que el total, primero se extingue la
 *   diferencia de cobro (`diferenciaExtinguida`) y solo se devuelve
 *   el efectivo que entró de verdad.
 * - fiado: `reduccionFiado` baja la deuda y solo el exceso ya abonado
 *   vuelve en efectivo (`reembolsoCaja`).
 * - transferencia/tarjeta (ventas viejas): no toca caja; el reembolso
 *   va por el mismo canal y el libro acredita Banco/Tarjeta.
 * Cambio: además nace una venta nueva hoy (`ventaNuevaId`) con el
 * producto que se lleva, por el mismo método de pago; la diferencia
 * de caja/fiado es el neto de las dos operaciones.
 *
 * `id` determinista (venta + estado previo + líneas + cambio): el
 * doble toque, el reintento y el mismo gesto en dos teléfonos
 * escriben la misma devolución, el mismo movCaja y la misma venta de
 * cambio — no se duplica.
 */
export interface DevolucionVenta {
  id: string;
  /** Cuándo se devolvió (la corrección cuenta en este período). */
  fecha: string;
  motivo: string;
  tipo: 'devolucion' | 'cambio';
  lineas: LineaDevolucion[];
  totalDevuelto: number;
  costoDevuelto: number;
  gananciaRevertida: number;
  metodoPago: MetodoPagoVenta;
  reembolsoCaja: number;
  reduccionFiado: number;
  diferenciaExtinguida: number;
  /** movCaja espejo del reembolso (`mc-<id>`); null si no salió caja. */
  movId?: string | null;
  /** Cambio: venta nueva del producto que se llevó. */
  ventaNuevaId?: string;
  /** Cambio: total nuevo − total devuelto (con signo). */
  diferencia?: number | undefined;
}

/** Devoluciones de una venta, lectura defensiva (filas viejas/corruptas). */
export function devolucionesVenta(v: Venta | null | undefined): DevolucionVenta[] {
  if (!v || !Array.isArray(v.devoluciones)) return [];
  return v.devoluciones.filter((d) => d !== null && typeof d === 'object' && typeof d.id === 'string');
}

/**
 * Suma de devoluciones de una lista de ventas, opcionalmente solo las
 * fechadas en un rango (`enRango` sobre la fecha de la devolución, no
 * la de la venta: la corrección cuenta cuando se devuelve). Las
 * ventas anuladas no cuentan (no pueden tener devoluciones: anular
 * con devoluciones está bloqueado en el store).
 */
export function sumaDevoluciones(
  ventas: Venta[],
  enRango?: (fecha: string) => boolean
): { total: number; costo: number; ganancia: number; diferenciaExtinguida: number; reembolsoCaja: number } {
  let total = 0;
  let costo = 0;
  let ganancia = 0;
  let diferenciaExtinguida = 0;
  let reembolsoCaja = 0;
  for (const v of ventas) {
    if (!v || v.anulada) continue;
    for (const d of devolucionesVenta(v)) {
      if (enRango && !enRango(d.fecha)) continue;
      total += n(d.totalDevuelto);
      costo += n(d.costoDevuelto);
      ganancia += n(d.gananciaRevertida);
      diferenciaExtinguida += n(d.diferenciaExtinguida);
      reembolsoCaja += n(d.reembolsoCaja);
    }
  }
  return {
    total: m(total),
    costo: m(costo),
    ganancia: m(ganancia),
    diferenciaExtinguida: m(diferenciaExtinguida),
    reembolsoCaja: m(reembolsoCaja),
  };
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
  estadoConflicto?: 'sin-stock' | 'fuera-periodo' | null | undefined;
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
  tardiaContadaEnCierre?: string | null | undefined;
  /**
   * Id del cierre que ya contó esta venta (2026-12-09, hallazgo 2 de la
   * prueba en dos pestañas): el cierre marca TODAS las ventas que cuenta
   * (dentro del rango y tardías), no solo las tardías. Sin esta marca, el
   * resolutor veía la fecha anterior al nuevo `periodoInicio` y marcaba
   * 'fuera-periodo' ventas que el cierre acababa de contar — y el cierre
   * siguiente las volvía a contar (doble conteo). Con la marca, una venta
   * contada no se vuelve a marcar ni a contar nunca.
   */
  contadaEnCierre?: string | null | undefined;
  /**
   * Dinero que entregó el cliente y vuelto dado (oleada 1, ventas 3):
   * solo se guardan cuando hubo recibido tecleado o chip y difirió
   * del total. Pago exacto (vacío, chip «Exacto» o monto exacto
   * tecleado) = campos AUSENTES, igual que las ventas viejas: nadie
   * debe leer un 0 como dato. Si faltó dinero y se confirmó igual,
   * va `recibido` sin `vuelto` (nunca un vuelto negativo). La caja
   * suma lo recibido en ese caso (ver `efectivoDeVenta`) y la
   * diferencia queda registrada, nunca como efectivo.
   */
  recibido?: number;
  vuelto?: number;
  /**
   * La venta se cobró con un precio anterior al cambio de catálogo: el
   * precio del carrito quedó congelado al entrar el producto (lote A8,
   * diseño §4.2). Solo informativo para el jefe.
   */
  precioAnterior?: boolean;
  /** Devoluciones/cambios con rastro (ver DevolucionVenta). Ausente = ninguna. */
  devoluciones?: DevolucionVenta[];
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
  /**
   * Devoluciones/cambios del rango (por fecha de la devolución, no de
   * la venta): cuántas, cuánto se devolvió y por qué motivo.
   */
  devoluciones: { cantidad: number; total: number; porMotivo: AnulacionesPorMotivo[] };
}
