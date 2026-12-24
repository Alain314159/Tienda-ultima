/**
 * Tipos de dominio: Compra, cliente y fiado.
 * Partido de types/index.ts en la oleada 4; index re-exporta todo.
 */
import type { CorreccionAbono, CorreccionCompra } from './correcciones';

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
  /**
   * Proveedor al que se le compró (oleada calma, precios): texto
   * libre opcional, normalizado al guardar (sin espacios de más).
   * Alimenta el comparador de costo por proveedor de Compras.
   * Ausente = compra anterior a esta función o sin proveedor
   * anotado; el comparador las agrupa como «Sin proveedor».
   */
  proveedor?: string | undefined;
  anulada?: boolean;
  fechaAnulacion?: string;
  /**
   * Motivo de la anulación (FIX-A, R1 P-NUEVO): obligatorio al anular
   * la compra, igual que en las ventas (motivoAnulacion de Venta).
   */
  motivoAnulacion?: string;
  /**
   * Doble fecha (frente 48): `fecha` es el día del hecho (manda en
   * período, FIFO y libro) y `registradaEn` el momento en que se
   * tecleó. Opcional: una copia vieja sin el campo importa igual y
   * se lee como registrada el día del hecho.
   */
  registradaEn?: string;
  /**
   * Rastro de correcciones del costo total ya vendido (oleada 2
   * compras). Ausente = nunca corregida. El total vigente es
   * `total`; un respaldo nuevo en la versión anterior importa igual
   * porque los totales ya van corregidos en la fila.
   */
  correcciones?: CorreccionCompra[] | undefined;
  /**
   * Rastro de «No era gasto» (oleada 2, frente 18): esta compra nació
   * al corregir un gasto que en realidad era mercancía aún en la
   * tienda. El gasto se borró en la misma transacción. Ausente =
   * compra normal.
   */
  origenGastoId?: string | null;
  origenGastoConcepto?: string;
  /**
   * Sello de la conversión «No era gasto» que creó esta fila
   * (revisión oleada 2, P1-2): todas las filas destino de una misma
   * conversión comparten sello. Si los dos teléfonos convierten el
   * mismo gasto a destinos o divisiones distintas, al sincronizar
   * sobrevive una sola conversión y la otra se descarta con rastro.
   */
  origenGastoConversion?: string;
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
  telefono?: string | undefined;
  /** Notas (opcional). */
  notas?: string | undefined;
  /**
   * Límite de crédito (falta #5 del segundo informe de mercado): tope
   * de lo que el cliente puede deber en fiados. Vacío (o 0) = sin
   * límite: la venta fiada pasa sin avisar. Con tope, al cobrar una
   * venta fiada que lo supere la app avisa y el jefe decide si lo
   * permite (confirmación explícita, con PIN si está activo).
   */
  limiteCredito?: number | undefined;
  /** Creación (ms). */
  creadoEn: number;
}

/** Abono parcial (o total) de un fiado. `movId` enlaza su ingreso en caja. */
export interface AbonoFiado {
  id: string;
  /** Fecha del hecho: cuándo pagó el cliente (puede ser un día pasado). */
  fecha: string;
  /**
   * Cuándo se registró en la app (oleada 2, doble fecha). Siempre se
   * escribe en abonos nuevos; ausente en copias viejas = se lee como
   * `fecha`. Si difiere de `fecha`, la lista dice «registrado hoy».
   */
  registradaEn?: string;
  monto: number;
  /** Id del movCaja espejo (ingreso en caja). Sin él el abono no entró a caja. */
  movId?: string | null;
  nota?: string | undefined;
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
  /**
   * Rastro de correcciones (salida a errores): cada vez que el monto
   * se corrigió, antes/después/motivo/fecha. Ausente = nunca
   * corregido. El monto vigente es `monto`; el libro diario emite
   * asiento original + reversión + nuevo desde este rastro.
   */
  correcciones?: CorreccionAbono[] | undefined;
  /**
   * true si la corrección lo dejó en 0 (anulado). Sigue en el
   * historial, tachado, y se puede revivir escribiendo un monto.
   * Ausente = no anulado (los abonos viejos no lo traen).
   */
  anulado?: boolean;
  /**
   * Grupo de un abono a la deuda total del cliente (diario de fiados):
   * todas las partes repartidas entre sus fiados comparten este id,
   * así cada parte se reconoce como trozo del mismo pago. Ausente =
   * abono a un solo fiado, como siempre.
   */
  grupoAbonoId?: string;
  /**
   * Fusión dos teléfonos (frente 31): si el abono cruzó el tope del
   * total al unir abonos concurrentes, la parte que cabe queda en
   * `abonos` con `montoOriginal` y el resto en `Fiado.abonosExceso`
   * con `origenId` = id de este abono. Agrupar por `origenId ?? id`
   * reconstruye el abono lógico; así la fila fusionada pasa la
   * validación remota de siempre (`abonado ≤ total`) y un teléfono
   * sin actualizar la acepta. Ausente = abono normal.
   */
  origenId?: string;
  montoOriginal?: number;
}

/** Rastro de una prórroga de vencimiento (antes/después y cuándo). */
export interface ProrrogaFiado {
  id: string;
  /** Cuándo se prorrogó (ISO). */
  fecha: string;
  /** Vencimiento anterior (YYYY-MM-DD); null si no tenía fecha. */
  antes: string | null;
  /** Vencimiento nuevo (YYYY-MM-DD). */
  despues: string;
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
 * - SSOT (z17): la fuente única es `total + abonos[]`. `abonado`,
 *   `saldoPendiente` y `estado` son copias derivadas que se guardan
 *   para filtrar/sumar y para que un teléfono viejo lea la fila igual,
 *   pero ningún lector las cree: se deriva con `fiadoSaldo.ts`
 *   (`abonadoDe`/`saldoPendienteDe`/`estadoFiadoDe`) y todo escritor
 *   las reconcilia con `reconciliarFiado` en la misma escritura.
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
  /**
   * Rastro de prórrogas del vencimiento. Ausente = nunca prorrogado.
   * El vencimiento vigente es `fechaVencimiento`; esto solo cuenta
   * cómo llegó ahí (también al ponerle fecha a uno que no tenía).
   */
  prorrogas?: ProrrogaFiado[];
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
  /**
   * Exceso cobrado entre los dos teléfonos (frente 31): partes de
   * abonos que superan el total al fusionar. No suman en `abonado`
   * (la fila sigue válida para un teléfono viejo), pero su dinero
   * sí entró en caja: los lectores de espejos/libro los cuentan con
   * `abonosDeFiado`. Ausente = sin exceso.
   */
  abonosExceso?: AbonoFiado[];
}

/** Todos los abonos que entraron en caja: los que saldan y el exceso. */
export function abonosDeFiado(f: Fiado): AbonoFiado[] {
  return [...(f.abonos || []), ...(f.abonosExceso || [])];
}
