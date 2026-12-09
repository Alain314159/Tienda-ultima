/**
 * Ganancia del Dashboard (2026-12-09, hallazgo 7 de la prueba en dos
 * pestañas): UNA SOLA definición.
 *
 * Antes el card «Ganancia» mostraba la DISPONIBLE (acumulada − retirada,
 * toda la historia: −$70) mientras «Contra el período anterior» mostraba
 * la neta del período actual ($60): dos cifras distintas con el mismo
 * nombre. Contrato nuevo: el titular es la ganancia NETA DEL PERÍODO
 * ACTUAL — la misma que la comparación y que el cuadre de Resúmenes — y
 * lo que le queda al dueño sigue visible como «Disponible» en el
 * subtítulo, con lo retirado si lo hay. Retirar mueve el Disponible, no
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

/** Extrae el card de Ganancia (lbl "Ganancia del período") del grid de stats. */
function cardGanancia(w) {
  const stats = w.findAll('.stat');
  return stats.find((s) => s.find('.lbl').text().includes('Ganancia del período'));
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
    // Lo acumulado sigue visible como Disponible (100 del cierre + 40 del período).
    expect(card.find('.stat-sub').text()).toContain('Disponible: $140.00');
    w.unmount();
  });

  it('tras retirar, el titular NO baja: baja el Disponible y aparece lo retirado', async () => {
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
    expect(sub.text()).toContain('Disponible: $80.00');
    expect(sub.text()).toContain('Retirada: $60.00');
    w.unmount();
  });

  it('sin ventas en el período actual el titular es $0.00 aunque haya ganancia acumulada', async () => {
    await sembrarCierreAnterior(100);

    const w = montarDashboard();
    await flushPromises();

    const card = cardGanancia(w);
    expect(card.find('.val').text()).toBe('$0.00');
    expect(card.find('.stat-sub').text()).toContain('Disponible: $100.00');
    w.unmount();
  });

  it('el titular y «Contra el período anterior» muestran LA MISMA ganancia', async () => {
    await sembrarCierreAnterior(100);
    await sembrarVentaHoy();

    const w = montarDashboard();
    await flushPromises();

    const card = cardGanancia(w);
    expect(card.find('.val').text()).toBe('$40.00');
    // La comparación: ganancia actual $40.00 (antes $100.00 del cierre):
    // la misma cifra que el titular, no la acumulada.
    const txt = w.text();
    expect(txt).toContain('Contra el período anterior');
    const filaGanancia = w.findAll('.row').find((r) => r.text().includes('Ganancia (período actual)'));
    expect(filaGanancia).toBeTruthy();
    expect(filaGanancia.text()).toContain('$40.00');
    expect(filaGanancia.text()).toContain('antes $100.00');
    w.unmount();
  });

  it('los retiros de CAPITAL no tocan el Disponible mostrado', async () => {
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
    expect(card.find('.stat-sub').text()).toContain('Disponible: $140.00');
    expect(card.find('.stat-sub').text()).not.toContain('Retirada');
    w.unmount();
  });
});
