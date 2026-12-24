/**
 * Ganancias acumuladas y capital total con datos FRESCOS de IndexedDB
 * (auditoría 2026-12-17, hallazgo 23): retiro y reparto validaban el
 * acumulado contra el snapshot reactivo, así que otra pestaña que
 * anulara una venta dejaba retirar ganancia ya inexistente. Dentro de
 * una transacción Dexie que incluya las tablas leídas, estas lecturas
 * se unen a esa transacción.
 *
 * Misma fórmula que los getters: suma de cierres + ganancia neta del
 * período actual (bruta − gastos − mermas + sobrantes + ajustes de
 * arqueo − diferencias de cobro). `periodoInicio`/`capitalInicial` de
 * memoria solo son respaldo si la fila de config aún no está
 * persistida.
 */
import { db } from '../db';
import { n, m } from '../utils/numero';
import { crearEnPeriodo } from '../utils/fecha';
import { cuentaEnPeriodoActual } from './conflictos';
import { sumaGananciaCierresDe } from './cierres';
import { esCapitalInicial, diferenciaCobroDeVenta, sumaDevoluciones } from '../types';

async function cfgFresca(): Promise<{ periodoInicio?: string; capitalInicial?: number }> {
  return ((await db.config.get('cfg'))?.value as { periodoInicio?: string; capitalInicial?: number }) || {};
}

export async function gananciasAcumuladasFrescas(periodoInicioMemoria?: string): Promise<number> {
  const cfg = await cfgFresca();
  const ini = cfg.periodoInicio || periodoInicioMemoria || '';
  const enPeriodo = crearEnPeriodo(ini || 0);
  const [cierres, ventas, gastos, ajustes, lotes, movCaja] = await Promise.all([
    db.cierres.toArray(),
    db.ventas.toArray(),
    db.gastos.toArray(),
    db.ajustes.toArray(),
    db.lotes.toArray(),
    db.movCaja.toArray(),
  ]);
  // Oleada 2: fuera deshechos, descartados y solapados sin elegir,
  // la misma regla que sumaGananciaCierres del store.
  const sumaCierres = sumaGananciaCierresDe(cierres);
  const ventasPeriodo = ventas.filter((v) => cuentaEnPeriodoActual(v, ini || null));
  const dev = sumaDevoluciones(ventas, enPeriodo);
  const bruta = ventasPeriodo.reduce((s, v) => s + n(v.ganancia), 0) - dev.ganancia;
  // Revisión oleada APK+dinero (P1): la diferencia de cobro también
  // descuenta aquí. Sin restarla, la validación fresca de retirar/
  // capitalizar/repartir aceptaba sobre la ganancia mostrada (ya
  // descontada en pantalla) un monto que incluía dinero que nunca
  // entró: la pantalla decía 0 y el guardián dejaba sacar la falta.
  const diferencias = ventasPeriodo.reduce((s, v) => s + diferenciaCobroDeVenta(v), 0) - dev.diferenciaExtinguida;
  const totGastos = gastos.filter((g) => enPeriodo(g.fecha)).reduce((s, g) => s + n(g.monto), 0);
  const mermas = ajustes
    .filter((a) => n(a.cantidad) < 0 && enPeriodo(a.fecha))
    .reduce((s, a) => s + n(a.costoPerdida), 0);
  const sobrantes = ajustes
    .filter((a) => n(a.cantidad) > 0 && enPeriodo(a.fecha))
    .reduce((s, a) => {
      const lote = lotes.find((l) => l.compraId === 'aj-' + a.id);
      return s + (lote ? n(lote.cantidadInicial) * n(lote.costo) : 0);
    }, 0);
  const arqueo = movCaja
    .filter((x) => enPeriodo(x.fecha) && (x.concepto || '').startsWith('Ajuste por arqueo'))
    .reduce((s, x) => s + (x.tipo === 'ingreso' ? n(x.monto) : -n(x.monto)), 0);
  return m(sumaCierres + bruta - totGastos - mermas + sobrantes + arqueo - diferencias);
}

export async function capitalTotalFresco(capitalInicialMemoria?: number): Promise<number> {
  const cfg = await cfgFresca();
  const ini = cfg.capitalInicial === undefined ? n(capitalInicialMemoria) : n(cfg.capitalInicial);
  const [capital, socios] = await Promise.all([db.capital.toArray(), db.socios.toArray()]);
  const aportes =
    capital.filter((x) => !esCapitalInicial(x)).reduce((s, x) => s + n(x.monto), 0) +
    socios.filter((s) => s.activo !== false).reduce((s, x) => s + n(x.aporte), 0);
  return m(ini + aportes);
}
