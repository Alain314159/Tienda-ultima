/**
 * Tipos de dominio: Gasto, movimiento de caja, asiento, arqueo y turno.
 * Partido de types/index.ts en la oleada 4; index re-exporta todo.
 */
import type { CorreccionArqueo, CorreccionGasto } from './correcciones';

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
  /**
   * Gasto pagado de bolsillo (oleada 2, frente 18): id del aporte en
   * `capital` que puso el dueño para cubrirlo. El gasto sale de caja
   * como siempre y el aporte la repone: caja neta cero, capital sube
   * y ganancia baja en el mismo monto. Editar el monto ajusta el
   * aporte y borrar/deshacer el gasto borra los dos, en una sola
   * transacción. Ausente = gasto de caja normal (o viejo fuera de
   * caja, que se conserva tal cual al editar).
   */
  aporteId?: string | null;
  /**
   * Obligación que originó el gasto (revisión oleada calma): en una
   * deuda a proveedor es el gasto devengado vinculado y NO se edita,
   * elimina ni reclasifica desde Caja — se gestiona en Proveedores,
   * porque tocarlo aquí descuadra el saldo por pagar. En un gasto
   * fijo es solo rastro del ciclo pagado (ese gasto sí es de caja y
   * puede corregirse, p. ej. si el mismo ciclo se pagó en dos
   * teléfonos). Un teléfono viejo conserva estos campos tal cual
   * (frontera «loose»), así el vínculo sobrevive a la transición.
   */
  pasivoId?: string | null;
  origenPasivo?: 'deuda' | 'recurrente';
  /** Ciclo (YYYY-MM-DD) que cubrió el pago de un gasto fijo. */
  cicloPasivo?: string;
  /**
   * Rastro de correcciones de monto/concepto (frente 18). Ausente =
   * nunca corregido. Viaja en la fila por sync y respaldo; una
   * versión vieja lo ignora y los totales ya van corregidos.
   */
  correcciones?: CorreccionGasto[];
}

export interface MovCaja {
  id: string;
  /** Fecha del hecho (en un abono retroactivo, el día que pagó). */
  fecha: string;
  /**
   * Cuándo se registró (oleada 2, doble fecha): espejo de
   * `AbonoFiado.registradaEn`. Opcional: copias viejas sin el campo
   * se leen como `fecha`.
   */
  registradaEn?: string;
  tipo: 'ingreso' | 'egreso';
  monto: number;
  concepto: string;
  nota?: string | undefined;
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
  | 'abonoFiado'
  | 'pagoProveedor'
  | 'traspasoGanancia';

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
  /** Saldo que decía el sistema al contar. Opcional en el tipo por
   * filas viejas/importadas; los arqueos reales siempre lo traen. */
  cajaSistema?: number;
  /** Efectivo contado. Si trae `billetes`, su suma debe ser esto. */
  cajaFisica?: number;
  /** cajaFisica − cajaSistema (sobrante +, faltante −). */
  faltanteSobrante?: number;
  nota?: string;
  /**
   * Conteo de billetes por denominación (#9, mercado 2): cuántos
   * billetes/monedas de cada valor se contaron en el arqueo. El total
   * contado es la suma y se guarda en `cajaFisica`; el desglose queda
   * para auditar el arqueo después. Ausente = arqueo con el total
   * escrito a mano (como antes). Al corregir el total, el conteo se
   * quita de aquí y queda en `billetesAntes` del rastro.
   */
  billetes?: Record<number, number>;
  /**
   * Id del movCaja de ajuste que creó este arqueo (salida a errores
   * §5.4: antes el enlace era solo el prefijo del concepto). Solo lo
   * traen los arqueos registrados desde esa corrida; los viejos se
   * corrigen igual porque el compensatorio no necesita el original.
   * Ausente también si el arqueo cuadró y no hubo movimiento.
   */
  movId?: string | null;
  /**
   * Rastro de correcciones (salida a errores): antes/después del
   * contado y de la diferencia, motivo y fecha por corrección.
   * Ausente = nunca corregido. El efecto en caja va en el movimiento
   * compensatorio `mc-corr-arq-<id>` fechado el día de corregir.
   */
  correcciones?: CorreccionArqueo[];
  /** true si se anuló (diferencia llevada a 0). Ausente = no anulado. */
  anulado?: boolean;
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
