/**
 * Saldo de caja a partir de datos crudos (módulo hoja: solo depende de
 * la BD y de tipos, nunca de stores — lo usan useCajaStore (getter) y
 * useCapitalStore (validación E2 con datos frescos dentro de la
 * transacción) sin crear un ciclo entre stores).
 */
import type { MovCapital, Socio, Venta, Compra, Retiro, MovCaja } from '../types';
import { esCapitalInicial, clasificarVenta, inalcanzable, efectivoDeVenta } from '../types';
import { excedeConTolerancia } from '../utils/dinero';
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
  // Unión discriminada: una anulada no tiene método que sumar; si
  // mañana hay una clase nueva, el `never` rompe aquí hasta tratarla.
  return m(
    ventas.reduce((s, v) => {
      const c = clasificarVenta(v);
      switch (c.clase) {
        case 'anulada':
          return s;
        case 'vigente':
          // Lo que entró de verdad: si faltó dinero y se confirmó
          // igual, entra solo lo recibido, nunca el total.
          return c.metodo === 'efectivo' ? s + efectivoDeVenta(v) : s;
        default:
          return inalcanzable(c);
      }
    }, 0)
  );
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
 * ¿Cabe esta compra en la caja? (W5, 2026-12-09, prueba en dos pestañas
 * §8: una compra de $1000 con caja $0 se confirmaba con solo un aviso y
 * la caja quedaba en −$1250.)
 *
 * Criterio — EL MISMO QUE EL RETIRO: la compra NO puede dejar la caja
 * en negativo. El diseño no prevé compras a crédito (no hay proveedores
 * ni cuentas por pagar: una compra es siempre un pago en efectivo al
 * contado), así que no hay «confirmar con aviso» que valga: si el total
 * supera el saldo, la compra se BLOQUEA y la app dice cuánto falta y
 * que hay que hacer un aporte antes. La tolerancia de 1 céntimo es la
 * misma que la del retiro (`registrarRetiro`), para no bloquear por
 * redondeo. Al EDITAR una compra, `saldoCaja` debe ser el saldo
 * disponible con el total viejo ya devuelto (la compra vieja se
 * sustituye, no se suma): quien llama suma el total anterior.
 */
export function compraCabeEnCaja(total: number, saldoCaja: number): boolean {
  return !excedeConTolerancia(n(total), n(saldoCaja));
}

/**
 * Saldo de caja con datos FRESCOS de IndexedDB (sin pasar por los
 * stores, que pueden llevar un snapshot viejo de otra pestaña).
 *
 * Dentro de una transacción Dexie que incluya las tablas leídas, las
 * lecturas se unen a esa transacción (lote C1/E2: el retiro/reparto
 * valida la caja dentro de la transacción, no contra el snapshot).
 *
 * `capitalInicial` (opcional): la cfg en memoria es la fuente de verdad
 * que muestra la pantalla y usa useCajaStore.saldoCaja; la fila de
 * db.config es solo su copia persistida y puede ir por detrás (un cambio
 * fire-and-forget aún no guardado, o una cfg puesta a mano en memoria).
 * Quien llama con la cfg viva evita bloquear compras que la caja real
 * sí cubre; sin el parámetro se lee la fila de la BD (comportamiento
 * anterior, el que usa el retiro).
 */
export async function saldoCajaFresco(capitalInicial?: number): Promise<number> {
  const capital = await db.capital.toArray();
  const socios = await db.socios.toArray();
  const ventas = await db.ventas.toArray();
  const compras = await db.compras.toArray();
  const retiros = await db.retiros.toArray();
  const movCaja = await db.movCaja.toArray();
  const ini =
    capitalInicial === undefined
      ? n(((await db.config.get('cfg'))?.value as { capitalInicial?: number } | undefined)?.capitalInicial)
      : n(capitalInicial);
  return saldoCajaDe({
    capitalInicial: ini,
    capital,
    socios,
    ventas,
    compras,
    retiros,
    movCaja,
  });
}
