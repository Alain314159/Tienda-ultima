/**
 * Libro diario: consultas sobre asientos ya generados (C-M3, lote r16).
 *
 * Parte 2 de 3 del viejo `libroDiario.ts`: balanza de comprobación y
 * balance general. Puras: solo leen el array de asientos que les pasan.
 */
import type { Asiento } from '../types';
import { CUENTAS } from './libroDiarioGeneracion';
import { m } from '../utils/numero';
import { EPSILON_DINERO } from '../utils/dinero';
import { fechaLocal } from '../utils/fecha';

/** Fila de la balanza de comprobación (sumas y saldo por cuenta). */
export interface FilaBalanza {
  cuenta: string;
  debe: number;
  haber: number;
  saldo: number; // + = deudor (como Caja), - = acreedor (como Ingresos)
}

/** Balanza de comprobación: sumas de debe/haber y saldo por cuenta. */
export function balanzaDeComprobacion(asientos: Asiento[]): FilaBalanza[] {
  const map = new Map<string, FilaBalanza>();
  for (const a of asientos) {
    for (const [cuenta, esDebe] of [
      [a.cuentaDebe, true],
      [a.cuentaHaber, false],
    ] as [string, boolean][]) {
      let f = map.get(cuenta);
      if (!f) {
        f = { cuenta, debe: 0, haber: 0, saldo: 0 };
        map.set(cuenta, f);
      }
      if (esDebe) f.debe = m(f.debe + a.monto);
      else f.haber = m(f.haber + a.monto);
    }
  }
  const filas: FilaBalanza[] = [];
  map.forEach((f) => {
    filas.push({ cuenta: f.cuenta, debe: f.debe, haber: f.haber, saldo: m(f.debe - f.haber) });
  });
  return filas.sort((x, y) => x.cuenta.localeCompare(y.cuenta));
}

/** Total de cargos (debe). Debe ser idéntico al total de abonos (haber). */
export function sumaDebe(asientos: Asiento[]): number {
  return m(asientos.reduce((s, a) => s + a.monto, 0));
}

/**
 * Asientos dentro de un rango de fechas del calendario LOCAL
 * (2026-12-09, hallazgo 6 de la prueba en dos pestañas): el Libro Diario
 * debe filtrar por el período seleccionado igual que el resto de
 * Resúmenes. Antes el filtro vivía solo en la vista y con fechas vacías
 * mostraba TODO el historial aunque el cuadre fuera de otro período
 * («Mes ant.» a cero con el libro en $3890 de diciembre).
 *
 * `desde`/`hasta` son 'YYYY-MM-DD' (días locales, inclusivos) o '' (sin
 * límite en ese lado). La fecha del asiento es un ISO completo: se
 * compara su DÍA LOCAL (`fechaLocal`), no el instante UTC — un asiento
 * de las 13:00 en Cuba es del día local aunque en UTC sea otro día.
 */
export function asientosEnPeriodo(asientos: Asiento[], desde: string, hasta: string): Asiento[] {
  if (!desde && !hasta) return asientos;
  return asientos.filter((a) => {
    const f = fechaLocal(a.fecha);
    return (!desde || f >= desde) && (!hasta || f <= hasta);
  });
}

/** Balance general (estado de situación) derivado de la balanza.
 *  Identidad contable: Σ saldos deudores = Σ saldos acreedores, luego
 *  Activo (Caja + Banco + Tarjeta + Inventario + Cuentas por cobrar) =
 *  Pasivo (Pagos fuera de caja: lo que la tienda debe a quien pagó un
 *  gasto por fuera) + Patrimonio (Capital + Resultado integral −
 *  Retiros de ganancia). El resultado integral añade al P&L clásico los
 *  sobrantes de inventario y los ajustes de arqueo (sus cuentas de
 *  contrapartida). Sin Por cobrar en el activo, una venta fiada rompía
 *  la identidad: el ingreso subía el patrimonio sin subir el activo.
 *  FIX-A (R1 E1): Banco y Tarjeta TAMBIÉN son activo — las ventas por
 *  transferencia/tarjeta debitan esas cuentas (cuentaDebeVenta) y sin
 *  ellas el BG no cuadraba nunca con ese método de pago. */
export interface BalanceGeneral {
  caja: number;
  /** Dinero cobrado por transferencia (saldo deudor de Banco). */
  banco: number;
  /** Dinero cobrado con tarjeta (saldo deudor de Tarjeta). */
  tarjeta: number;
  inventario: number;
  /** Lo que deben los clientes por ventas fiadas (saldo deudor de Por cobrar). */
  porCobrar: number;
  totalActivo: number;
  capital: number;
  resultado: number;
  /** Sobrantes de inventario (mercancía que apareció; no es ganancia
   * hasta venderla): patrimonio aparte, fuera del resultado. */
  sobrantes: number;
  retirosGanancia: number;
  /** Pagos fuera de caja: PASIVO, no patrimonio. El gasto lo pagó alguien
   * por fuera de la caja (bolsillo o transferencia del dueño), así que la
   * tienda se lo debe: es una cuenta por pagar. Antes del lote C3
   * (P13, 2026-12-06) se sumaba al patrimonio. */
  fueraCaja: number;
  /** Total del pasivo: los pagos fuera de caja, que incluyen las
   * cuentas por pagar a proveedores sin saldar (su gasto devengado
   * acredita esta cuenta y cada pago la debita; oleada calma). */
  totalPasivo: number;
  totalPatrimonio: number;
  cuadra: boolean;
}

export function balanceGeneral(asientos: Asiento[]): BalanceGeneral {
  const saldos = new Map<string, number>();
  for (const a of asientos) {
    saldos.set(a.cuentaDebe, m((saldos.get(a.cuentaDebe) || 0) + a.monto));
    saldos.set(a.cuentaHaber, m((saldos.get(a.cuentaHaber) || 0) - a.monto));
  }
  const s = (c: string) => saldos.get(c) || 0;

  const caja = s(CUENTAS.CAJA);
  const banco = s(CUENTAS.BANCO);
  const tarjeta = s(CUENTAS.TARJETA);
  const inventario = s(CUENTAS.INVENTARIO);
  const porCobrar = s(CUENTAS.POR_COBRAR);
  const capital = -s(CUENTAS.CAPITAL) || 0;
  const resultado = m(
    -s(CUENTAS.INGRESOS) - s(CUENTAS.COSTO) - s(CUENTAS.GASTOS) - s(CUENTAS.MERMAS) - s(CUENTAS.AJUSTES_CAJA)
  );
  const sobrantes = m(-s(CUENTAS.SOBRANTES)) || 0;
  const retirosGanancia = s(CUENTAS.RETIROS_GANANCIA);
  // «Pagos fuera de caja» es PASIVO (P13, lote C3): el gasto lo pagó
  // alguien por fuera, así que la tienda se lo debe. NO va al patrimonio.
  // El `|| 0` convierte el -0 (sin gastos fuera de caja) en 0.
  const fueraCaja = -s(CUENTAS.FUERA_CAJA) || 0;

  const totalActivo = m(caja + banco + tarjeta + inventario + porCobrar);
  const totalPasivo = fueraCaja;
  const totalPatrimonio = m(capital + resultado + sobrantes - retirosGanancia);
  return {
    caja,
    banco,
    tarjeta,
    inventario,
    porCobrar,
    totalActivo,
    capital,
    resultado,
    sobrantes,
    retirosGanancia,
    fueraCaja,
    totalPasivo,
    totalPatrimonio,
    cuadra: Math.abs(totalActivo - (totalPasivo + totalPatrimonio)) < EPSILON_DINERO,
  };
}
