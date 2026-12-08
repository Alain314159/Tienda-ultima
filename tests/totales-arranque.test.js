/**
 * Tests BASE de los totales del arranque (oleada P2-D, tarea 3).
 *
 * Contrato que debe cumplir CUALQUIER implementación del arranque, lea las
 * tablas completas en memoria (hoy) o agregados Dexie (futuro): con los
 * mismos datos en IndexedDB, `cargarInicioStores()` debe dejar los mismos
 * totales — saldo de caja, ganancia disponible, stock, valor de inventario
 * y totales del período.
 *
 * Estos tests NO cambian el arranque: son la red de seguridad que exige la
 * tarea antes de tocarlo. Si una futura oleada reescribe los getters como
 * agregados Dexie, estos tests deben seguir verdes sin tocarlos; si no lo
 * están, el cambio no se hace (ver docs/MEJORAS-PENDIENTES.md §4.8).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { cargarInicioStores } from '../src/stores/recarga';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useLotesStore } from '../src/stores/useLotesStore';

const PERIODO_INICIO = '2026-09-01T00:00:00.000Z';

beforeEach(async () => {
  setActivePinia(createPinia());
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.ajustes.clear(),
    db.gastos.clear(),
    db.movCaja.clear(),
    db.capital.clear(),
    db.retiros.clear(),
    db.socios.clear(),
    db.cierres.clear(),
    db.config.clear(),
  ]);
  await db.config.put({ key: 'cfg', value: { periodoInicio: PERIODO_INICIO, capitalInicial: 1000 } });
});

/**
 * Fixture con casos borde que los agregados futuros deben respetar:
 * - venta de período anterior (fuera del período, dentro del histórico),
 * - venta anulada (no suma en ningún total),
 * - venta por transferencia (no entra a caja, sí a ventas totales),
 * - compra anulada, gasto fuera de período, merma y sobrante,
 * - lote agotado (stock 0, valor 0) y socio con aporte inicial.
 */
async function sembrar() {
  await db.productos.bulkPut([
    { id: 'p1', nombre: 'Arroz' },
    { id: 'p2', nombre: 'Frijoles' },
  ]);
  await db.lotes.bulkPut([
    {
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 4,
      costo: 50,
      fecha: '2026-09-02T00:00:00.000Z',
    },
    {
      id: 'l2',
      productoId: 'p1',
      cantidadInicial: 5,
      cantidadVendida: 0,
      costo: 60,
      fecha: '2026-09-10T00:00:00.000Z',
    },
    {
      id: 'l3',
      productoId: 'p2',
      cantidadInicial: 20,
      cantidadVendida: 20,
      costo: 10,
      fecha: '2026-09-03T00:00:00.000Z',
    },
  ]);
  await db.ventas.bulkPut([
    {
      id: 'v1',
      fecha: '2026-09-05T00:00:00.000Z',
      metodoPago: 'efectivo',
      total: 200,
      ganancia: 80,
      items: [{ nombre: 'Arroz', precio: 100, cantidad: 2, costo: 60 }],
    },
    {
      id: 'v2',
      fecha: '2026-09-06T00:00:00.000Z',
      metodoPago: 'transferencia',
      total: 150,
      ganancia: 50,
      items: [{ nombre: 'Arroz', precio: 150, cantidad: 1, costo: 100 }],
    },
    {
      id: 'v3',
      fecha: '2026-08-15T00:00:00.000Z',
      metodoPago: 'efectivo',
      total: 500,
      ganancia: 200,
      items: [{ nombre: 'Frijoles', precio: 500, cantidad: 1, costo: 300 }],
    },
    {
      id: 'v4',
      fecha: '2026-09-07T00:00:00.000Z',
      metodoPago: 'efectivo',
      total: 999,
      ganancia: 999,
      anulada: true,
      items: [{ nombre: 'Arroz', precio: 999, cantidad: 1, costo: 0 }],
    },
  ]);
  await db.compras.bulkPut([
    { id: 'c1', fecha: '2026-09-04T00:00:00.000Z', total: 120 },
    { id: 'c2', fecha: '2026-08-20T00:00:00.000Z', total: 300 },
    { id: 'c3', fecha: '2026-09-05T00:00:00.000Z', total: 777, anulada: true },
  ]);
  await db.gastos.bulkPut([
    { id: 'g1', fecha: '2026-09-05T00:00:00.000Z', monto: 40 },
    { id: 'g2', fecha: '2026-08-10T00:00:00.000Z', monto: 100 },
  ]);
  await db.ajustes.bulkPut([
    { id: 'a1', fecha: '2026-09-09T00:00:00.000Z', cantidad: -2, costoPerdida: 25 },
    { id: 'a2', fecha: '2026-09-09T00:00:00.000Z', cantidad: 1, costoPerdida: 999 },
  ]);
  await db.movCaja.bulkPut([
    { id: 'm1', fecha: '2026-09-05T00:00:00.000Z', tipo: 'ingreso', monto: 30 },
    { id: 'm2', fecha: '2026-09-06T00:00:00.000Z', tipo: 'egreso', monto: 10 },
  ]);
  await db.capital.bulkPut([{ id: 'k1', fecha: '2026-09-02T00:00:00.000Z', monto: 200 }]);
  await db.socios.bulkPut([{ id: 's1', nombre: 'Ana', aporte: 300, porcentaje: 50 }]);
  await db.retiros.bulkPut([
    { id: 'r1', fecha: '2026-09-08T00:00:00.000Z', tipoRetiro: 'ganancia', monto: 50 },
    { id: 'r2', fecha: '2026-09-08T00:00:00.000Z', tipoRetiro: 'capital', monto: 80 },
  ]);
  await db.cierres.bulkPut([{ id: 'ci1', fecha: '2026-08-31T00:00:00.000Z', ganancia: 100 }]);
}

describe('totales del arranque (contrato para agregados Dexie)', () => {
  it('saldo de caja acumulativo: ini + aportes + efectivo − compras − retiros + arqueos', async () => {
    await sembrar();
    await cargarInicioStores();
    // 1000 + (200 capital + 300 socio) + (200 v1 + 500 v3 efectivo) − (120 + 300) − 130 + (30 − 10)
    expect(useCajaStore().saldoCaja).toBe(1670);
  });

  it('ganancia disponible: cierres + neta del período − retiros de ganancia', async () => {
    await sembrar();
    await cargarInicioStores();
    // Neta del período: bruta (80 + 50) − gastos período 40 − mermas 25 = 65
    expect(useCierresStore().gananciaNetaPeriodo).toBe(65);
    // Disponible: 100 (cierre) + 65 − 50 (retiro ganancia) = 115
    expect(useCapitalStore().gananciaDisponible).toBe(115);
    // La ganancia bruta del período excluye la venta anulada y la anterior
    expect(useVentasStore().gananciaBrutaPeriodo).toBe(130);
  });

  it('stock y valor de inventario desde lotes (FIFO intacto)', async () => {
    await sembrar();
    await cargarInicioStores();
    const lotes = useLotesStore();
    expect(lotes.stock('p1')).toBe(11);
    expect(lotes.stock('p2')).toBe(0);
    expect(lotes.stockMap).toEqual({ p1: 11, p2: 0 });
    // 6×50 + 5×60 + 0×10 = 600
    expect(lotes.valorInventario).toBe(600);
  });

  it('totales del período excluyen el histórico y lo anulado', async () => {
    await sembrar();
    await cargarInicioStores();
    // Ventas del período: 200 + 150 (v3 es de agosto, v4 anulada)
    expect(useVentasStore().ventasPeriodo).toBe(350);
    // Ventas históricas totales: 200 + 150 + 500 (v4 anulada fuera)
    expect(useVentasStore().ventasTotal).toBe(850);
    // Solo efectivo a caja: 200 + 500 (v2 es transferencia)
    expect(useVentasStore().ventasEfectivoTotal).toBe(700);
    expect(useComprasStore().comprasPeriodo).toBe(120);
    expect(useComprasStore().comprasTotal).toBe(420);
    expect(useGastosStore().gastosOpPeriodo).toBe(40);
    expect(useGastosStore().gastosTotalAcumulado).toBe(140);
  });
});
