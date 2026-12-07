/**
 * Saldo de caja a partir de datos crudos (módulo hoja: solo depende de
 * la BD y de tipos, nunca de stores — lo usan useCajaStore (getter) y
 * useCapitalStore (validación E2 con datos frescos dentro de la
 * transacción) sin crear un ciclo entre stores).
 */
import type { MovCapital, Socio, Venta, Compra, Retiro, MovCaja } from '../types';
import { metodoPagoDeVenta, esCapitalInicial } from '../types';
import { n, m } from '../utils/numero';
import { db } from '../db';

/** Datos crudos para calcular el saldo de caja sin depender de los stores. */
export interface DatosCaja {
  capitalInicial: number;
  capital: MovCapital[];
  socios: Socio[];
  ventas: Venta[];
  compras: Compra[];
  retiros: Retiro[];
  movCaja: MovCaja[];
}

/**
 * C-P8 (lote r15): total de ventas EN EFECTIVO (no anuladas) de una
 * lista. Función pura, UNA sola definición: antes el mismo filtro
 * vivía triplicado en useVentasStore (ventasEfectivoTotal), en
 * saldoCajaDe y en calcularFlujoTurno de turnos — si cambiaba la
 * definición de «efectivo» (ventas viejas sin `metodoPago`, un método
 * nuevo) había que tocar 3 sitios. Las ventas viejas sin `metodoPago`
 * cuentan como efectivo (ver metodoPagoDeVenta).
 */
export function ventasEfectivo(ventas: Venta[]): number {
  return m(ventas.filter((v) => !v.anulada && metodoPagoDeVenta(v) === 'efectivo').reduce((s, v) => s + n(v.total), 0));
}

/**
 * Saldo de caja a partir de datos crudos.
 * Fórmula: ini + aportes + ventas en efectivo − compras − retiros +
 * ajustes de movCaja. La caja es un saldo ACUMULATIVO (todo el
 * histórico): el efectivo de períodos ya cerrados sigue en el cajón.
 * Mezclarlo con totales de período descuadraría los arqueos tras cada
 * cierre. Solo las ventas EN EFECTIVO entran a caja: transferencia/
 * tarjeta/fiado no son dinero en el cajón.
 */
export function saldoCajaDe(d: DatosCaja): number {
  const ini = n(d.capitalInicial);
  // Solo los aportes adicionales: capitalTotal ya incluye capitalInicial
  // y sumarlo aquí duplicaría el efectivo inicial en caja. P14: la fila
  // portadora del capital inicial tampoco se suma aquí: ya está en `ini`
  // (es el mismo dinero; la fila solo lo hace viajar).
  const aportes = m(
    d.capital.filter((x) => !esCapitalInicial(x)).reduce((s, x) => s + n(x.monto), 0) +
      d.socios.filter((s) => s.activo !== false).reduce((s, x) => s + n(x.aporte), 0)
  );
  const retiros = m(d.retiros.reduce((s, x) => s + n(x.monto), 0));
  // Compras históricas no anuladas (mismo criterio que ventasTotal)
  const compras = m(d.compras.filter((c) => !c.anulada).reduce((s, c) => s + n(c.total), 0));
  const efectivo = ventasEfectivo(d.ventas);
  const arq = m(
    d.movCaja.filter((x) => x.tipo === 'ingreso').reduce((s, x) => s + n(x.monto), 0) -
      d.movCaja.filter((x) => x.tipo === 'egreso').reduce((s, x) => s + n(x.monto), 0)
  );
  return m(ini + aportes + efectivo - compras - retiros + arq);
}

/**
 * Saldo de caja con datos FRESCOS de IndexedDB (sin pasar por los
 * stores, que pueden llevar un snapshot viejo de otra pestaña).
 *
 * Dentro de una transacción Dexie que incluya las tablas leídas, las
 * lecturas se unen a esa transacción (lote C1/E2: el retiro/reparto
 * valida la caja dentro de la transacción, no contra el snapshot).
 */
export async function saldoCajaFresco(): Promise<number> {
  const capital = await db.capital.toArray();
  const socios = await db.socios.toArray();
  const ventas = await db.ventas.toArray();
  const compras = await db.compras.toArray();
  const retiros = await db.retiros.toArray();
  const movCaja = await db.movCaja.toArray();
  const cfgRow = await db.config.get('cfg');
  return saldoCajaDe({
    capitalInicial: n((cfgRow?.value as { capitalInicial?: number } | undefined)?.capitalInicial),
    capital,
    socios,
    ventas,
    compras,
    retiros,
    movCaja,
  });
}
