/**
 * Pronóstico simple de caja a 7 días (oleada 7.11, zona D).
 *
 * No promete certeza: devuelve un RANGO entre dos escenarios con la
 * misma caja de hoy y las mismas salidas conocidas:
 * - Prudente: ventas en efectivo de un día flojo (cuartil inferior
 *   de los últimos 14 días cerrados) y ningún fiado cobrado.
 * - Típico: ventas de un día típico (mediana de esos días) y los
 *   fiados que vencen en el horizonte cobrados enteros.
 *
 * Fuentes únicas, sin recalcular duplicado:
 * - La caja de hoy llega ya calculada (`useCajaStore.saldoCaja`,
 *   SSOT en saldoCaja.ts): aquí no se reimplementa su fórmula.
 * - El efectivo de cada día pasado sale de `ventasEfectivo`
 *   (saldoCaja.ts), la misma definición que alimenta la caja:
 *   anuladas fuera, solo método efectivo, lo recibido de verdad.
 * - El saldo de cada fiado sale de `saldoPendienteDe`
 *   (fiadoSaldo.ts) y el de cada cuenta por pagar de
 *   `saldoDePasivo` (types/pasivos.ts), nunca de las copias
 *   guardadas. Los ciclos de un gasto fijo avanzan con
 *   `siguienteVencimiento`, la misma regla del store al pagar.
 *
 * Qué entra en el horizonte (hoy y los 6 días siguientes):
 * - Fiados con vencimiento en el horizonte o ya vencidos: pueden
 *   cobrarse cualquier día; solo cuentan en el escenario típico.
 * - Cuentas por pagar con vencimiento en el horizonte o vencidas:
 *   salen en ambos escenarios (la deuda ya existe).
 * - Gastos fijos activos: cada ciclo que vence en el horizonte
 *   (un semanal atrasado puede deber dos ciclos; se cuentan todos
 *   los que caen hasta el fin, con tope de seguridad).
 * - Sin fecha de vencimiento no se adivina cuándo: fiados y cuentas
 *   sin fecha quedan fuera y se cuentan aparte para decirlo.
 *
 * Ventas típicas: mediana (y cuartil inferior) del efectivo diario
 * de los últimos 14 días CERRADOS (hoy va a medias y no cuenta).
 * Los días sin ventas cuentan como $0 —cerrar un día también es un
 * día típico—, pero no se inventan días anteriores a la primera
 * venta registrada: con menos historial la ventana se acorta, y
 * con menos de 3 días cerrados no hay estimación de ventas (0 en
 * ambos escenarios y la tarjeta lo dice).
 */
import type { Fiado, Pasivo, Venta } from '../types';
import { diaVencimiento, esRecurrente, saldoDePasivo, siguienteVencimiento, sumarDias } from '../types/pasivos';
import { saldoPendienteDe } from '../types/fiadoSaldo';
import { ventasEfectivo } from './saldoCaja';
import { fechaLocal, fechaValida, hoyLocal } from '../utils/fecha';
import { m, n } from '../utils/numero';

/** Días del horizonte, contando hoy. */
export const DIAS_PRONOSTICO = 7;
/** Días cerrados que miran las ventas típicas. */
export const DIAS_HISTORIAL_VENTAS = 14;
/** Mínimo de días cerrados para estimar ventas. */
const MIN_DIAS_HISTORIAL = 3;
/** Tope de ciclos de un fijo contados (guarda ante fechas corruptas). */
const MAX_CICLOS_FIJO = 60;

export interface PronosticoCaja {
  /** Hoy (YYYY-MM-DD local) y último día del horizonte. */
  hoy: string;
  hasta: string;
  /** Efectivo en caja hoy (SSOT, llega calculado). */
  cajaHoy: number;
  /** Días cerrados usados para las ventas típicas (0 = sin historial). */
  diasHistorial: number;
  /** Efectivo de un día flojo / típico (cuartil inferior / mediana). */
  ventasDiaPrudente: number;
  ventasDiaTipico: number;
  /** Ventas estimadas del horizonte en cada escenario. */
  ventasPrudente: number;
  ventasTipicas: number;
  /** Fiados que vencen en el horizonte o ya vencidos (solo típico). */
  fiadosVencen: number;
  fiadosVencenNum: number;
  /** Fiados pendientes sin fecha: fuera del pronóstico. */
  fiadosSinFecha: number;
  /** Cuentas por pagar que vencen en el horizonte o vencidas. */
  porPagar: number;
  porPagarNum: number;
  /** Cuentas por pagar sin fecha: fuera del pronóstico. */
  porPagarSinFecha: number;
  /** Ciclos de gastos fijos que caen en el horizonte. */
  gastosFijos: number;
  gastosFijosNum: number;
  /** Caja estimada al fin del horizonte en cada escenario. */
  saldoPrudente: number;
  saldoTipico: number;
}

export interface DatosPronostico {
  cajaHoy: number;
  ventas: readonly Venta[];
  fiados: readonly Fiado[];
  pasivos: readonly Pasivo[];
  /** Hoy (YYYY-MM-DD local); por defecto el día real. */
  hoy?: string;
}

/** Día válido (YYYY-MM-DD real) o '' si no lo es. */
function diaValido(dia: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(dia) && fechaValida(dia) ? dia : '';
}

/** Mediana de una lista ordenada (promedio de los dos del centro). */
function mediana(ordenados: number[]): number {
  const mitad = Math.floor(ordenados.length / 2);
  const centro = ordenados[mitad];
  if (centro === undefined) return 0;
  if (ordenados.length % 2 === 1) return centro;
  const anterior = ordenados[mitad - 1];
  return anterior === undefined ? centro : (anterior + centro) / 2;
}

/**
 * Efectivo diario de los días cerrados de la ventana: un total por
 * día (con $0 los días sin ventas) desde la primera venta o desde
 * hace 14 días, lo que sea más reciente, hasta ayer.
 */
function efectivoDiarioReciente(ventas: readonly Venta[], hoy: string): number[] {
  const ayer = sumarDias(hoy, -1);
  const inicioVentana = sumarDias(hoy, -DIAS_HISTORIAL_VENTAS);
  const porDia = new Map<string, Venta[]>();
  let primeraVenta = '';
  for (const v of ventas) {
    // El día crudo se valida antes de convertir: un '2026-02-30'
    // haría rollover a marzo en `new Date` y parecería una venta real.
    const crudo = typeof v.fecha === 'string' ? v.fecha.slice(0, 10) : '';
    if (crudo && !diaValido(crudo)) continue;
    const dia = diaValido(fechaLocal(v.fecha));
    if (!dia || dia > ayer) continue;
    if (!primeraVenta || dia < primeraVenta) primeraVenta = dia;
    if (dia < inicioVentana) continue;
    const lista = porDia.get(dia);
    if (lista) lista.push(v);
    else porDia.set(dia, [v]);
  }
  if (!primeraVenta) return [];
  const desde = primeraVenta > inicioVentana ? primeraVenta : inicioVentana;
  const dias: number[] = [];
  for (let dia = desde; dia <= ayer; dia = sumarDias(dia, 1)) {
    dias.push(ventasEfectivo(porDia.get(dia) ?? []));
  }
  return dias;
}

/** Ciclos de un gasto fijo que vencen hasta `hasta` (incl. atrasados). */
function ciclosFijoHasta(p: Pasivo, hasta: string): number {
  if (p.activo === false) return 0;
  let dia = diaValido(diaVencimiento(p));
  let ciclos = 0;
  while (dia && dia <= hasta && ciclos < MAX_CICLOS_FIJO) {
    ciclos++;
    dia = siguienteVencimiento(dia, p.periodicidad === 'semanal' ? 'semanal' : 'mensual');
  }
  return ciclos;
}

export function pronosticoCaja(datos: DatosPronostico): PronosticoCaja {
  const hoy = diaValido(datos.hoy ?? '') || hoyLocal();
  const hasta = sumarDias(hoy, DIAS_PRONOSTICO - 1);
  const cajaHoy = m(n(datos.cajaHoy));

  // Ventas típicas: día flojo (cuartil inferior) y día típico
  // (mediana) del efectivo de los días cerrados recientes.
  const diarios = efectivoDiarioReciente(datos.ventas, hoy);
  const diasHistorial = diarios.length >= MIN_DIAS_HISTORIAL ? diarios.length : 0;
  let ventasDiaPrudente = 0;
  let ventasDiaTipico = 0;
  if (diasHistorial > 0) {
    const ordenados = [...diarios].sort((a, b) => a - b);
    ventasDiaTipico = m(mediana(ordenados));
    ventasDiaPrudente = m(ordenados[Math.floor((ordenados.length - 1) * 0.25)]);
  }
  const ventasPrudente = m(ventasDiaPrudente * DIAS_PRONOSTICO);
  const ventasTipicas = m(ventasDiaTipico * DIAS_PRONOSTICO);

  // Fiados que vencen: saldo derivado de la fuente, nunca la copia.
  let fiadosVencen = 0;
  let fiadosVencenNum = 0;
  let fiadosSinFecha = 0;
  for (const f of datos.fiados) {
    const saldo = saldoPendienteDe(f);
    if (saldo <= 0) continue;
    const dia = diaValido(typeof f.fechaVencimiento === 'string' ? f.fechaVencimiento.slice(0, 10) : '');
    if (!dia) fiadosSinFecha = m(fiadosSinFecha + saldo);
    else if (dia <= hasta) {
      fiadosVencen = m(fiadosVencen + saldo);
      fiadosVencenNum++;
    }
  }

  // Cuentas por pagar y gastos fijos: misma tabla, dos naturalezas.
  let porPagar = 0;
  let porPagarNum = 0;
  let porPagarSinFecha = 0;
  let gastosFijos = 0;
  let gastosFijosNum = 0;
  for (const p of datos.pasivos) {
    if (esRecurrente(p)) {
      const ciclos = ciclosFijoHasta(p, hasta);
      if (ciclos > 0 && n(p.monto) > 0) {
        gastosFijos = m(gastosFijos + m(n(p.monto)) * ciclos);
        gastosFijosNum += ciclos;
      }
      continue;
    }
    const saldo = saldoDePasivo(p);
    if (saldo <= 0) continue;
    const dia = diaValido(diaVencimiento(p));
    if (!dia) porPagarSinFecha = m(porPagarSinFecha + saldo);
    else if (dia <= hasta) {
      porPagar = m(porPagar + saldo);
      porPagarNum++;
    }
  }

  const salidas = m(porPagar + gastosFijos);
  return {
    hoy,
    hasta,
    cajaHoy,
    diasHistorial,
    ventasDiaPrudente,
    ventasDiaTipico,
    ventasPrudente,
    ventasTipicas,
    fiadosVencen,
    fiadosVencenNum,
    fiadosSinFecha,
    porPagar,
    porPagarNum,
    porPagarSinFecha,
    gastosFijos,
    gastosFijosNum,
    saldoPrudente: m(cajaHoy + ventasPrudente - salidas),
    saldoTipico: m(cajaHoy + ventasTipicas + fiadosVencen - salidas),
  };
}
