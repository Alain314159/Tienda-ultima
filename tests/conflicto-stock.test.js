/**
 * Tests del lote A8: conflictos de stock entre teléfonos (diseño §4.1).
 * - `rejugarStock` (puro): re-asigna las ventas a los lotes en orden
 *   (fecha, dispositivo, id) y marca la segunda venta sin stock.
 * - `resolverConflictosStock`: marca/limpia 'sin-stock' y 'fuera-periodo'
 *   en la BD y se limpia solo cuando llega stock.
 * - Motor: dos teléfonos venden la última unidad; al sincronizar, la
 *   segunda queda en conflicto y el aviso lo dice.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import { rejugarStock } from '../src/services/fifo';
import { resolverConflictosStock } from '../src/services/conflictos';
import { db, TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, obtenerEstadoCompleto } from '../src/sync/motor';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';

const T0 = '2026-12-01T10:00:00.000Z';
const T1 = '2026-12-01T10:01:00.000Z';
const T2 = '2026-12-01T10:02:00.000Z';

const lote = (id, productoId, inicial, vendida, fecha = '2026-11-01T00:00:00.000Z') => ({
  id,
  productoId,
  cantidadInicial: inicial,
  cantidadVendida: vendida,
  costo: 5,
  fecha,
});
const item = (productoId, cantidad, loteId, extra = {}) => ({
  productoId,
  nombre: productoId,
  cantidad,
  precio: 10,
  costo: 5,
  ganancia: 5,
  lotesUsados: loteId ? [{ loteId, cantidad, costo: 5 }] : [],
  ...extra,
});
const venta = (id, fecha, dispositivo, items, extra = {}) => ({
  id,
  fecha,
  dispositivo,
  items,
  // Coherente con los ítems (precio 10 x cantidad 1): la validación
  // remota rechaza ventas con total/ganancia incoherentes.
  total: 10,
  ganancia: 5,
  anulada: false,
  ...extra,
});

describe('rejugarStock (puro)', () => {
  it('la segunda venta sin stock queda marcada y la primera no', () => {
    const lotes = [lote('l1', 'p1', 1, 1)];
    const ventas = [
      venta('v1', T0, 'dev_a', [item('p1', 1, 'l1')]),
      venta('v2', T1, 'dev_b', [item('p1', 1, 'l1')]),
    ];
    const res = rejugarStock(ventas, lotes);
    expect([...res.keys()]).toEqual(['v2']);
    expect(res.get('v2')).toBe('sin-stock');
  });

  it('con dos unidades, la tercera venta queda en conflicto', () => {
    const lotes = [lote('l1', 'p1', 2, 2)];
    const ventas = [
      venta('v1', T0, 'dev_a', [item('p1', 1, 'l1')]),
      venta('v2', T1, 'dev_a', [item('p1', 1, 'l1')]),
      venta('v3', T2, 'dev_b', [item('p1', 1, 'l1')]),
    ];
    expect([...rejugarStock(ventas, lotes).keys()]).toEqual(['v3']);
  });

  it('una venta con cobertura parcial queda en conflicto y NO consume', () => {
    const lotes = [lote('l1', 'p1', 2, 2)];
    const ventas = [
      venta('v1', T0, 'dev_a', [item('p1', 2, 'l1')]),
      // v2 pide 1 pero solo queda 0 tras v1: en conflicto y no consume,
      // así que v3 (que también pide 1) también queda en conflicto.
      venta('v2', T1, 'dev_b', [item('p1', 1, 'l1')]),
      venta('v3', T2, 'dev_b', [item('p1', 1, 'l1')]),
    ];
    expect([...rejugarStock(ventas, lotes).keys()]).toEqual(['v2', 'v3']);
  });

  it('a igual fecha decide el dispositivo (el menor gana)', () => {
    const lotes = [lote('l1', 'p1', 1, 1)];
    const ventas = [
      venta('v1', T0, 'dev_b', [item('p1', 1, 'l1')]),
      venta('v2', T0, 'dev_a', [item('p1', 1, 'l1')]),
    ];
    expect([...rejugarStock(ventas, lotes).keys()]).toEqual(['v1']);
  });

  it('la venta rápida y la anulada no se re-juegan ni consumen', () => {
    const lotes = [lote('l1', 'p1', 1, 1)];
    const ventas = [
      venta('v0', T0, 'dev_a', [item('p1', 1, 'l1', { ventaRapida: true, lotesUsados: [] })]),
      venta('v1', T0, 'dev_a', [item('p1', 1, 'l1')], { anulada: true }),
      venta('v2', T1, 'dev_b', [item('p1', 1, 'l1')]),
    ];
    // v0 no consume (rápida), v1 no consume (anulada: su uso ya se restauró
    // y el contador solo trae el de v2): v2 se queda con la unidad.
    expect([...rejugarStock(ventas, lotes).keys()]).toEqual([]);
  });

  it('la venta resuelta por el jefe no consume: la posterior se queda con el stock', () => {
    const lotes = [lote('l1', 'p1', 1, 1)];
    const ventas = [
      venta('v1', T0, 'dev_a', [item('p1', 1, 'l1')], { resolucionConflicto: 'encargo' }),
      venta('v2', T1, 'dev_b', [item('p1', 1, 'l1')]),
    ];
    expect([...rejugarStock(ventas, lotes).keys()]).toEqual([]);
  });

  it('sin lotesUsados o con lotes desconocidos no se juzga la venta', () => {
    const lotes = [lote('l1', 'p1', 1, 0)];
    const ventas = [
      venta('v1', T0, 'dev_a', [item('p1', 1, null)]),
      venta('v2', T1, 'dev_b', [item('p1', 1, 'l_no_existe')]),
    ];
    expect([...rejugarStock(ventas, lotes).keys()]).toEqual([]);
  });

  it('la merma reduce el stock disponible (consumo no-venta)', () => {
    // Lote de 2: una unidad la vendió v1 y la otra se fue en una merma
    // (ajuste negativo con lotesUsados). El contador (2) no distingue
    // entre ambas, pero los registros sí: v2 no cabe.
    const lotes = [lote('l1', 'p1', 2, 2)];
    const merma = {
      id: 'a1',
      fecha: T0,
      productoId: 'p1',
      productoNombre: 'p1',
      cantidad: -1,
      motivo: 'roto',
      costoPerdida: 5,
      lotesUsados: [{ loteId: 'l1', cantidad: 1, costo: 5 }],
    };
    const ventas = [
      venta('v1', T0, 'dev_a', [item('p1', 1, 'l1')]),
      venta('v2', T1, 'dev_b', [item('p1', 1, 'l1')]),
    ];
    // Pool = 2 − merma 1 = 1: v1 la toma, v2 queda en conflicto.
    expect([...rejugarStock(ventas, lotes, [merma]).keys()]).toEqual(['v2']);
  });
});

describe('resolverConflictosStock (BD)', () => {
  async function limpiarDb() {
    await Promise.all([db.ventas.clear(), db.lotes.clear(), db.config.clear()]);
  }

  beforeEach(async () => {
    localStorage.clear();
    await limpiarDb();
  });

  async function semillarPeriodo(inicio) {
    await db.config.put({ key: 'cfg', value: { periodoInicio: inicio } });
  }

  it('marca la segunda venta y limpia la marca cuando llega stock', async () => {
    await semillarPeriodo('2026-11-01T00:00:00.000Z');
    await db.lotes.put(lote('l1', 'p1', 1, 1));
    await db.ventas.put(venta('v1', T0, 'dev_a', [item('p1', 1, 'l1')]));
    await db.ventas.put(venta('v2', T1, 'dev_b', [item('p1', 1, 'l1')]));

    const resumen = await resolverConflictosStock(db);
    expect(resumen.sinStock).toBe(1);
    expect((await db.ventas.get('v2')).estadoConflicto).toBe('sin-stock');
    expect((await db.ventas.get('v1')).estadoConflicto ?? null).toBe(null);

    // Llega una compra: la segunda venta ya cabe y la marca se limpia.
    await db.lotes.put(lote('l2', 'p1', 5, 0));
    const resumen2 = await resolverConflictosStock(db);
    expect(resumen2.limpiadas).toBe(1);
    expect((await db.ventas.get('v2')).estadoConflicto).toBe(null);
  });

  it('marca fuera de período la venta tardía y no la vuelve a marcar como sin-stock', async () => {
    await semillarPeriodo('2026-12-01T00:00:00.000Z');
    await db.lotes.put(lote('l1', 'p1', 1, 1));
    // Venta de noviembre que llegó cuando diciembre ya estaba cerrado.
    await db.ventas.put(venta('v1', '2026-11-15T10:00:00.000Z', 'dev_b', [item('p1', 1, 'l1')]));

    const resumen = await resolverConflictosStock(db);
    expect(resumen.fueraPeriodo).toBe(1);
    expect((await db.ventas.get('v1')).estadoConflicto).toBe('fuera-periodo');

    const resumen2 = await resolverConflictosStock(db);
    expect(resumen2).toEqual({ sinStock: 0, fueraPeriodo: 0, limpiadas: 0 });
    expect((await db.ventas.get('v1')).estadoConflicto).toBe('fuera-periodo');
  });

  it('una venta resuelta por el jefe no se vuelve a marcar', async () => {
    await semillarPeriodo('2026-11-01T00:00:00.000Z');
    await db.lotes.put(lote('l1', 'p1', 1, 1));
    await db.ventas.put(venta('v1', T0, 'dev_a', [item('p1', 1, 'l1')]));
    await db.ventas.put(venta('v2', T1, 'dev_b', [item('p1', 1, 'l1')]));
    await resolverConflictosStock(db);
    expect((await db.ventas.get('v2')).estadoConflicto).toBe('sin-stock');

    // El jefe la confirma como encargo: la marca se limpia y no vuelve.
    await db.ventas.put({
      ...(await db.ventas.get('v2')),
      estadoConflicto: null,
      resolucionConflicto: 'encargo',
      fechaResolucionConflicto: new Date().toISOString(),
    });
    const resumen = await resolverConflictosStock(db);
    expect(resumen).toEqual({ sinStock: 0, fueraPeriodo: 0, limpiadas: 0 });
    expect((await db.ventas.get('v2')).estadoConflicto).toBe(null);
  });
});

describe('motor: conflicto tras sincronizar', () => {
  const A = new TiendaProDB('ConflictoA');
  const B = new TiendaProDB('ConflictoB');
  const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
  const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };

  const limpiar = async (ctx) => {
    for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
    await ctx.db.cambios.clear();
    await ctx.db.descartes.clear();
    await ctx.db.config.clear();
  };

  beforeEach(() => Promise.all([limpiar(ctxA), limpiar(ctxB)]));
  afterAll(async () => {
    await A.delete();
    await B.delete();
  });

  it('dos teléfonos venden la última unidad: la segunda queda en conflicto y se avisa', async () => {
    // Misma base en ambos (sin registrar: es el estado previo común).
    for (const ctx of [ctxA, ctxB]) {
      await ctx.seg.sinRegistrar(async () => {
        await ctx.db.productos.put({ id: 'p1', nombre: 'Refresco', precio: 10 });
        await ctx.db.lotes.put(lote('l1', 'p1', 1, 0));
      });
    }
    // Cada uno vende la última unidad en su teléfono (sin verse).
    await A.ventas.put(venta('vA', T0, 'dev_aaa', [item('p1', 1, 'l1')]));
    await A.lotes.put(lote('l1', 'p1', 1, 1));
    await B.ventas.put(venta('vB', T1, 'dev_zzz', [item('p1', 1, 'l1')]));
    await B.lotes.put(lote('l1', 'p1', 1, 1));

    // A → B: la venta de B (más tardía) queda en conflicto en B.
    const resB = await aplicarRemotas(ctxB, await obtenerEstadoCompleto(ctxA), 'wifi');
    expect(resB.avisos.join(' ')).toMatch(/sin stock/i);
    expect((await B.ventas.get('vB')).estadoConflicto).toBe('sin-stock');
    expect((await B.ventas.get('vA')).estadoConflicto ?? null).toBe(null);

    // B → A: la marca viaja y en A también queda en conflicto.
    await aplicarRemotas(ctxA, await obtenerEstadoCompleto(ctxB), 'wifi');
    expect((await A.ventas.get('vB')).estadoConflicto).toBe('sin-stock');
    expect((await A.ventas.get('vA')).estadoConflicto ?? null).toBe(null);
  });
});
