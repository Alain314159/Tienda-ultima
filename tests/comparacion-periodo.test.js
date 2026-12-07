/**
 * Tests de comparar el período con el anterior (falta #16).
 * - Servicio puro: % de cambio, anterior en 0 (sin división), sin cierre.
 * - Store: el computed usa las ventas y la ganancia neta del período
 *   actual contra el último cierre.
 * - DashboardView: el renglón aparece con un cierre previo y se oculta
 *   sin cierres.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { compararPeriodos, variacionPct, fmtVariacion } from '../src/services/comparacion';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import AppIcon from '../src/components/AppIcon.vue';
import DashboardView from '../src/views/DashboardView.vue';

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), currentRoute: { value: { name: 'dashboard' } } }),
  useRoute: () => ({ hash: '', query: {} }),
}));

function montarDashboard() {
  return mount(DashboardView, {
    global: {
      components: { Icon: AppIcon },
      provide: { sec: 'dashboard' },
      stubs: { teleport: true },
    },
  });
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  localStorage.clear();
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.cierres.clear(),
    db.movCaja.clear(),
    db.retiros.clear(),
    db.capital.clear(),
    db.gastos.clear(),
    db.ajustes.clear(),
    db.config.clear(),
  ]);
  useConfigStore().cfg.periodoInicio = '2026-12-01T00:00:00.000Z';
});

describe('compararPeriodos (servicio puro)', () => {
  it('calcula el % de cambio de ventas y ganancia', () => {
    const r = compararPeriodos(
      { ventas: 1200, ganancia: 300 },
      { ventas: 1000, ganancia: 400, periodo: 'Período anterior' }
    );
    expect(r.ventasActual).toBe(1200);
    expect(r.ventasAnterior).toBe(1000);
    expect(r.ventasPct).toBeCloseTo(20, 5);
    expect(r.gananciaPct).toBeCloseTo(-25, 5);
    expect(r.periodoAnterior).toBe('Período anterior');
  });

  it('anterior en 0: el % es null (no se divide entre cero)', () => {
    expect(variacionPct(100, 0)).toBeNull();
    const r = compararPeriodos({ ventas: 100, ganancia: 50 }, { ventas: 0, ganancia: 0, periodo: 'P' });
    expect(r.ventasPct).toBeNull();
    expect(r.gananciaPct).toBeNull();
  });

  it('sin período anterior devuelve null', () => {
    expect(compararPeriodos({ ventas: 100, ganancia: 50 }, null)).toBeNull();
  });

  it('fmtVariacion: signo, una cifra decimal y «—» sin dato', () => {
    expect(fmtVariacion(20)).toBe('+20,0 %');
    expect(fmtVariacion(-25.5)).toBe('−25,5 %');
    expect(fmtVariacion(0)).toBe('0,0 %');
    expect(fmtVariacion(null)).toBe('—');
  });
});

describe('comparacionPeriodoAnterior (store)', () => {
  async function semillar() {
    await db.ventas.put({
      id: 'v1',
      fecha: '2026-12-03T10:00:00.000Z',
      items: [{ productoId: 'p1', nombre: 'Refresco', cantidad: 2, precio: 600, costo: 600, ganancia: 600 }],
      total: 1200,
      ganancia: 600,
      anulada: false,
    });
    await db.cierres.put({
      id: 'c1',
      periodo: 'Período 01/11/2026 al 30/11/2026',
      periodoInicio: '2026-11-01T00:00:00.000Z',
      periodoFin: '2026-11-30T23:59:59.000Z',
      fecha: '2026-11-30T23:59:59.000Z',
      ventas: 1000,
      ganancia: 400,
    });
    await useVentasStore().cargarVentas();
    await useCierresStore().cargarCierres();
  }

  it('compara el período actual contra el último cierre', async () => {
    await semillar();
    const c = useCierresStore().comparacionPeriodoAnterior;
    expect(c).not.toBeNull();
    expect(c.ventasActual).toBe(1200);
    expect(c.ventasAnterior).toBe(1000);
    expect(c.ventasPct).toBeCloseTo(20, 5);
    // Ganancia neta actual 600 contra 400 del cierre → +50 %
    expect(c.gananciaActual).toBe(600);
    expect(c.gananciaAnterior).toBe(400);
    expect(c.gananciaPct).toBeCloseTo(50, 5);
    expect(c.periodoAnterior).toContain('01/11/2026');
  });

  it('sin cierres no hay comparación', async () => {
    await useVentasStore().cargarVentas();
    await useCierresStore().cargarCierres();
    expect(useCierresStore().comparacionPeriodoAnterior).toBeNull();
  });
});

describe('DashboardView: renglón de comparación', () => {
  it('muestra ventas y ganancia contra el período anterior con su %', async () => {
    await db.ventas.put({
      id: 'v1',
      fecha: '2026-12-03T10:00:00.000Z',
      items: [{ productoId: 'p1', nombre: 'Refresco', cantidad: 2, precio: 600, costo: 600, ganancia: 600 }],
      total: 1200,
      ganancia: 600,
      anulada: false,
    });
    await db.cierres.put({
      id: 'c1',
      periodo: 'Período 01/11/2026 al 30/11/2026',
      fecha: '2026-11-30T23:59:59.000Z',
      ventas: 1000,
      ganancia: 400,
    });
    await useVentasStore().cargarVentas();
    await useCierresStore().cargarCierres();

    const w = montarDashboard();
    await flushPromises();

    expect(w.text()).toContain('Contra el período anterior');
    expect(w.text()).toContain('$1,200.00');
    expect(w.text()).toContain('+20,0 %');
    expect(w.text()).toContain('+50,0 %');
    w.unmount();
  });

  it('sin cierres no muestra el renglón', async () => {
    await useVentasStore().cargarVentas();
    await useCierresStore().cargarCierres();

    const w = montarDashboard();
    await flushPromises();

    expect(w.text()).not.toContain('Contra el período anterior');
    w.unmount();
  });
});
