/**
 * Ganancia del Dashboard (2026-12-09, hallazgo 7 de la prueba en dos
 * pestañas): UNA SOLA definición.
 *
 * Antes el card «Ganancia» mostraba la DISPONIBLE (acumulada − retirada,
 * toda la historia: −$70) mientras «Contra el período anterior» mostraba
 * la neta del período actual ($60): dos cifras distintas con el mismo
 * nombre. Contrato nuevo: el titular es la ganancia NETA DEL PERÍODO
 * ACTUAL — la misma que la comparación y que el cuadre de Resúmenes — y
 * lo que el dueño puede sacar sigue visible como «Puedes sacar» en el
 * subtítulo (ADR-0016: un solo concepto), con lo sacado si lo hay.
 * Sacar mueve el «Puedes sacar», no
 * el titular del período.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useVentasStore } from '../src/stores/useVentasStore';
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

/** Extrae el card de Ganancia (lbl "Ganancia neta del período") del grid de stats. */
function cardGanancia(w) {
  const stats = w.findAll('.stat');
  return stats.find((s) => s.find('.lbl').text().includes('Ganancia neta del período'));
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
    db.config.clear(),
  ]);
  const config = useConfigStore();
  config.cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
});

/** Venta de hoy: total $100, ganancia $40 (el período actual gana $40). */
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
  await useVentasStore().cargarVentas();
}

async function sembrarCierreAnterior(ganancia = 100) {
  await db.cierres.put({ id: 'c1', fecha: '2026-09-15T00:00:00.000Z', ganancia });
  await useCierresStore().cargarCierres();
  await useCapitalStore().cargarTodo();
}

describe('Dashboard: el card Ganancia es la neta del período actual', () => {
  it('con venta hoy muestra la ganancia del período ($40), no la acumulada', async () => {
    await sembrarCierreAnterior(100);
    await sembrarVentaHoy();

    const w = montarDashboard();
    await flushPromises();

    const card = cardGanancia(w);
    expect(card).toBeTruthy();
    expect(card.find('.val').text()).toBe('$40.00');
    // #3: «Puedes sacar ahora» es el efectivo en caja (la venta de hoy,
    // $100); los $40 restantes de lo acumulado no están en efectivo.
    expect(card.find('.stat-sub').text()).toContain('Puedes sacar ahora: $100.00');
    expect(card.find('.stat-sub').text()).toContain('No está en efectivo: $40.00');
    w.unmount();
  });

  it('tras sacar, el titular NO baja: baja el «Puedes sacar» y aparece lo sacado', async () => {
    await sembrarCierreAnterior(100);
    await sembrarVentaHoy();
    await db.retiros.put({
      id: 'r1',
      fecha: '2026-10-10T00:00:00.000Z',
      monto: 60,
      concepto: 'retiro del dueño',
      tipoRetiro: 'ganancia',
    });
    await useCapitalStore().cargarTodo();

    const capital = useCapitalStore();
    expect(capital.gananciaDisponible).toBe(80); // sanity del fixture

    const w = montarDashboard();
    await flushPromises();

    const card = cardGanancia(w);
    expect(card.find('.val').text()).toBe('$40.00');

    const sub = card.find('.stat-sub');
    expect(sub.exists()).toBe(true);
    expect(sub.text()).toContain('Puedes sacar ahora: $40.00'); // caja: 100 de la venta − 60 sacados
    expect(sub.text()).toContain('Sacado: $60.00');
    w.unmount();
  });

  it('sin ventas en el período actual el titular es $0.00 aunque haya ganancia acumulada', async () => {
    await sembrarCierreAnterior(100);

    const w = montarDashboard();
    await flushPromises();

    const card = cardGanancia(w);
    expect(card.find('.val').text()).toBe('$0.00');
    expect(card.find('.stat-sub').text()).toContain('Puedes sacar ahora: $0.00'); // ganancia sin efectivo en caja
    expect(card.find('.stat-sub').text()).toContain('No está en efectivo: $100.00');
    w.unmount();
  });

  it('sacar del dinero metido también baja el «Puedes sacar» (un solo concepto)', async () => {
    await sembrarCierreAnterior(100);
    await sembrarVentaHoy();
    await db.retiros.put({
      id: 'r1',
      fecha: '2026-10-10T00:00:00.000Z',
      monto: 50,
      concepto: 'retiro de capital',
      tipoRetiro: 'capital',
    });
    await useCapitalStore().cargarTodo();

    const w = montarDashboard();
    await flushPromises();

    const card = cardGanancia(w);
    expect(card.find('.val').text()).toBe('$40.00');
    // Disponible total 90, pero en caja quedan 50 (100 − 50 sacados).
    expect(card.find('.stat-sub').text()).toContain('Puedes sacar ahora: $50.00');
    expect(card.find('.stat-sub').text()).toContain('Sacado: $50.00');
    w.unmount();
  });
});
