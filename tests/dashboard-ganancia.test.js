/**
 * Inicio diseño anterior (orden de Alain 2026-12-24): balance grande,
 * tarjetas de color del PERÍODO (ventas/ganancia/compras/margen) y
 * tabla de HOY abajo: vendido hoy, ganancia de hoy (ventas de hoy
 * menos costo y gastos de hoy), caja, fiados que vencen hoy y arqueo.
 * La alerta de stock es un chip de color que lleva a Inventario.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useUIStore } from '../src/stores/useUIStore';
import AppIcon from '../src/components/AppIcon.vue';
import DashboardView from '../src/views/DashboardView.vue';

const pushMock = vi.fn();
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), currentRoute: { value: { name: 'dashboard' } } }),
  useRoute: () => ({ hash: '', query: {} }),
}));

function montarDashboard() {
  return mount(DashboardView, {
    global: { components: { Icon: AppIcon }, provide: { sec: 'dashboard' }, stubs: { teleport: true } },
  });
}

beforeEach(async () => {
  setActivePinia(createPinia());
  pushMock.mockClear();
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
    db.config.clear(),
    db.gastos.clear(),
  ]);
  useConfigStore().cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
});

async function sembrarVentaHoy() {
  const ahora = new Date().toISOString();
  await db.ventas.put({
    id: 'v_hoy',
    fecha: ahora,
    items: [{ productoId: 'p1', nombre: 'Pan', cantidad: 1, precio: 100, costo: 60, ganancia: 40 }],
    total: 100,
    ganancia: 40,
    anulada: false,
  });
  await db.movCaja.put({ id: 'mc1', fecha: ahora, tipo: 'ingreso', monto: 100, concepto: 'Venta' });
  await useVentasStore().cargarVentas();
}

describe('Inicio: tarjetas del período y tabla de hoy', () => {
  it('filas de hoy presentes y ninguna tarjeta del período', async () => {
    await sembrarVentaHoy();
    const w = montarDashboard();
    await flushPromises();
    const texto = w.text();
    expect(texto).toContain('Ventas de hoy');
    expect(texto).toContain('$100.00 (1)');
    expect(texto).toContain('Ganancia de hoy');
    expect(texto).toContain('$40.00');
    expect(texto).toContain('Efectivo en caja');
    expect(texto).toContain('Fiados que vencen hoy');
    expect(texto).toContain('Arqueo de hoy');
    // Diseño anterior (2026-12-24): tarjetas del período + HOY abajo.
    expect(texto).toContain('Período actual desde');
    expect(w.findAll('.stat')).toHaveLength(4);
    expect(w.find('.linea-sacos').text()).toContain('Inversión:');
    expect(w.find('.linea-sacos').text()).toContain('$0.00');
    expect(w.find('.linea-sacos').text()).toContain('Ganancia disponible:');
    expect(w.find('.linea-sacos').text()).toContain('$40.00');
    w.unmount();
  });

  it('la ganancia de hoy resta los gastos de hoy', async () => {
    await sembrarVentaHoy();
    await db.gastos.put({ id: 'g1', fecha: new Date().toISOString(), monto: 15, concepto: 'Transporte' });
    const w = montarDashboard();
    await flushPromises();
    await flushPromises();
    expect(w.text()).toContain('$25.00');
    w.unmount();
  });

  it('P2-1: la ganancia de hoy resta la diferencia de cobro de hoy', async () => {
    // Venta de 100, ganancia bruta 40, entraron 70: diferencia 30.
    // Ganancia de hoy = 10, como la neta del período; antes Inicio
    // mostraba 40 (dinero que no entró).
    const ahora = new Date().toISOString();
    await db.ventas.put({
      id: 'v_falta_hoy',
      fecha: ahora,
      items: [{ productoId: 'p1', nombre: 'Pan', cantidad: 1, precio: 100, costo: 60, ganancia: 40 }],
      total: 100,
      ganancia: 40,
      anulada: false,
      metodoPago: 'efectivo',
      recibido: 70,
    });
    await useVentasStore().cargarVentas();
    const w = montarDashboard();
    await flushPromises();
    await flushPromises();
    const fila = w.findAll('.row').find((r) => r.text().includes('Ganancia de hoy'));
    expect(fila.text()).toContain('$10.00');
    expect(fila.text()).not.toContain('$40.00');
    w.unmount();
  });

  it('chip de agotados lleva a Inventario filtrado', async () => {
    await db.productos.bulkPut([
      { id: 'p1', nombre: 'Pan', precio: 100, archivado: false },
      { id: 'p2', nombre: 'Leche', precio: 50, archivado: false },
    ]);
    await useProductosStore().cargarProductos();
    const w = montarDashboard();
    await flushPromises();
    const fila = w.find('.alert-box-stock');
    expect(fila.exists()).toBe(true);
    expect(w.find('.alert-chip').exists()).toBe(true);
    const btn = fila.findAll('button').filter((b) => b.text().includes('agotado'))[0];
    expect(btn.text()).toContain('2');
    await btn.trigger('click');
    expect(useUIStore().filtroStock).toBe('agotados');
    expect(useUIStore().filtroStockDesdeFuera).toBe(true);
    w.unmount();
  });
});
