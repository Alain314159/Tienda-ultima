/**
 * Tests de ventas por empleado (Lote A6):
 * - Consultas del store (useVentasStore): ventas de un empleado y «mis
 *   ventas del día» (hoy, sin anuladas, solo las suyas; las ventas
 *   viejas sin vendedor cuentan como del jefe, D10).
 * - Sync mutuo a nivel de motor (el mismo motor que usan WiFi y nube):
 *   la venta estampada del empleado llega al jefe con vendedor y
 *   dispositivo intactos (empleado→jefe), y el producto/precio
 *   actualizado del jefe llega al empleado (jefe→empleado).
 * - Rendimiento: filtrar «mis ventas del día» sobre miles de ventas es
 *   una pasada lineal y no se nota (límite generoso para CI lenta).
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, obtenerEstadoCompleto } from '../src/sync/motor';
import { useVentasStore } from '../src/stores/useVentasStore';
import { db, seguimiento } from '../src/db';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

const EMP_ANA = 'emp_ana';
const EMP_LUIS = 'emp_luis';

function ventaSemilla(id, fecha, total, vendedor, extra = {}) {
  return {
    id,
    fecha,
    items: [
      {
        productoId: 'p_1',
        nombre: 'Refresco',
        cantidad: 1,
        precio: total,
        costo: total / 2,
        ganancia: total / 2,
        lotesUsados: [],
      },
    ],
    total,
    ganancia: total / 2,
    anulada: false,
    ...(vendedor ? { vendedor } : {}),
    ...extra,
  };
}

beforeEach(async () => {
  setActivePinia(createPinia());
  await db.ventas.clear();
});

describe('consultas por vendedor en el store', () => {
  it('ventasDeEmpleado: solo las suyas, sin anuladas; sin vendedor = jefe', async () => {
    const hoy = new Date().toISOString();
    const ayer = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    await db.ventas.bulkPut([
      ventaSemilla('v1', hoy, 100, EMP_ANA),
      ventaSemilla('v2', hoy, 50, EMP_LUIS),
      ventaSemilla('v3', ayer, 70, EMP_ANA),
      ventaSemilla('v4', hoy, 30, null), // vieja, sin vendedor = jefe
      ventaSemilla('v5', hoy, 999, EMP_ANA, { anulada: true }),
    ]);
    const store = useVentasStore();
    await store.cargarVentas();
    expect(
      store
        .ventasDeEmpleado(EMP_ANA)
        .map((v) => v.id)
        .sort()
    ).toEqual(['v1', 'v3']);
    expect(store.ventasDeEmpleado(EMP_LUIS).map((v) => v.id)).toEqual(['v2']);
    expect(store.ventasDeEmpleado('jefe').map((v) => v.id)).toEqual(['v4']);
  });

  it('ventasDelDiaDeEmpleado: solo las suyas de hoy, con su total', async () => {
    const hoy = new Date().toISOString();
    const ayer = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    await db.ventas.bulkPut([
      ventaSemilla('v1', hoy, 100, EMP_ANA),
      ventaSemilla('v2', hoy, 60, EMP_ANA),
      ventaSemilla('v3', ayer, 70, EMP_ANA),
      ventaSemilla('v4', hoy, 50, EMP_LUIS),
    ]);
    const store = useVentasStore();
    await store.cargarVentas();
    const mias = store.ventasDelDiaDeEmpleado(EMP_ANA);
    expect(mias.map((v) => v.id).sort()).toEqual(['v1', 'v2']);
    expect(mias.reduce((s, v) => s + v.total, 0)).toBe(160);
    expect(store.ventasDelDiaDeEmpleado(EMP_LUIS).map((v) => v.id)).toEqual(['v4']);
    expect(store.ventasDelDiaDeEmpleado('jefe')).toEqual([]);
  });

  it('rendimiento: filtrar mis ventas del día sobre 2000 ventas es instantáneo', async () => {
    const hoy = new Date().toISOString();
    const filas = [];
    for (let i = 0; i < 2000; i++) {
      filas.push(ventaSemilla('v' + i, hoy, 10 + (i % 90), i % 3 === 0 ? EMP_ANA : EMP_LUIS));
    }
    // Sin registrar cambios: la siembra no es lo que se mide (el gancho
    // de seguimiento escribiría 2000 entradas en `cambios`).
    await seguimiento.sinRegistrar(() => db.ventas.bulkPut(filas));
    const store = useVentasStore();
    await store.cargarVentas();
    const t0 = performance.now();
    const mias = store.ventasDelDiaDeEmpleado(EMP_ANA);
    const ms = performance.now() - t0;
    expect(mias.length).toBeGreaterThan(500);
    expect(ms).toBeLessThan(1000);
  });
});

describe('sync mutuo con vendedor y dispositivo (motor)', () => {
  // A = teléfono del empleado (dev_aaa), B = teléfono del jefe (dev_zzz).
  const A = new TiendaProDB('EmpleadoSyncA');
  const B = new TiendaProDB('EmpleadoSyncB');
  const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
  const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };

  afterAll(async () => {
    await A.delete();
    await B.delete();
  });

  it('empleado→jefe: la venta llega con vendedor y dispositivo intactos', async () => {
    await A.ventas.put(ventaSemilla('v_emp1', new Date().toISOString(), 120, EMP_ANA, { dispositivo: 'dev_aaa' }));
    const res = await aplicarRemotas(ctxB, await obtenerEstadoCompleto(ctxA), 'wifi');
    expect(res.descartes).toBe(0);
    const enJefe = await B.ventas.get('v_emp1');
    expect(enJefe).toBeTruthy();
    expect(enJefe.vendedor).toBe(EMP_ANA);
    expect(enJefe.dispositivo).toBe('dev_aaa');
    expect(enJefe.total).toBe(120);
  });

  it('jefe→empleado: el producto con precio actualizado llega al empleado', async () => {
    await B.productos.put({ id: 'p_1', nombre: 'Refresco', precio: 25 });
    const res = await aplicarRemotas(ctxA, await obtenerEstadoCompleto(ctxB), 'nube');
    expect(res.descartes).toBe(0);
    const enEmpleado = await A.productos.get('p_1');
    expect(enEmpleado).toBeTruthy();
    expect(enEmpleado.precio).toBe(25);
  });
});
