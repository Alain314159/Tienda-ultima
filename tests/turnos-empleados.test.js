/**
 * Tests de TurnosEmpleadosView (HITO 3).
 *
 * La sección propia de turnos y empleados: PanelTurno (extraído de
 * Reportes), el interruptor del cuadre por turnos y el del modo
 * empleado — ambos mudados de AjustesModal para no duplicarlos — y la
 * navegación "Ver cuadre del turno" a /resumenes?turno=<id>.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useTurnosStore } from '../src/stores/useTurnosStore';
import AppIcon from '../src/components/AppIcon.vue';
import TurnosEmpleadosView from '../src/views/TurnosEmpleadosView.vue';

const mockPush = vi.fn();
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mockPush, replace: vi.fn(), currentRoute: { value: { name: 'turnos-empleados' } } }),
  useRoute: () => ({ hash: '', query: {} }),
}));

async function montar() {
  const wrapper = mount(TurnosEmpleadosView, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  await new Promise((r) => setTimeout(r, 100));
  await flushPromises();
  return wrapper;
}

async function esperar(cond, ms = 3000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  mockPush.mockClear();
  await Promise.all([db.turnos.clear(), db.config.clear(), db.ventas.clear(), db.movCaja.clear()]);
  useConfigStore().cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
});

describe('TurnosEmpleadosView: interruptores', () => {
  it('el interruptor de turnos está APARCADO (ADR-0014): encenderlo se rechaza y no muestra el PanelTurno', async () => {
    const w = await montar();
    const config = useConfigStore();
    expect(config.cfg.turnosActivos).toBe(false);
    expect(w.text()).not.toContain('Cuadre por Turno');

    const fila = w.findAll('.set-row').find((r) => r.text().includes('Cuadre por turno'));
    expect(fila, 'no existe la fila de Cuadre por turno').toBeDefined();
    const input = fila.find('input[type="checkbox"]');
    await input.setChecked(true);
    // El cambio se rechaza: sigue apagado, el checkbox vuelve a su
    // estado real y el PanelTurno no aparece.
    expect(config.cfg.turnosActivos).toBe(false);
    expect(input.element.checked).toBe(false);
    await flushPromises();
    expect(w.text()).not.toContain('Cuadre por Turno');
    expect(w.text()).toContain('Aparcado');
    w.unmount();
  });

  it('el interruptor de turnos sí deja APAGARLO a quien lo tenía encendido de antes', async () => {
    const w = await montar();
    const config = useConfigStore();
    config.cfg.turnosActivos = true;
    await w.setProps({});
    await flushPromises();
    const fila = w.findAll('.set-row').find((r) => r.text().includes('Cuadre por turno'));
    const input = fila.find('input[type="checkbox"]');
    expect(input.element.checked).toBe(true);
    await input.setChecked(false);
    expect(config.cfg.turnosActivos).toBe(false);
    w.unmount();
  });

  it('el modo empleado NO se enciende sin PIN configurado', async () => {
    const w = await montar();
    const config = useConfigStore();
    expect(config.cfg.pinActivo).toBe(false);
    const fila = w.findAll('.set-row').find((r) => r.text().includes('Modo empleado'));
    expect(fila, 'no existe la fila de Modo empleado').toBeDefined();
    const input = fila.find('input[type="checkbox"]');
    await input.setChecked(true);
    expect(config.cfg.modoEmpleado).toBe(false);
    // Y el interruptor vuelve a apagado en pantalla: el navegador lo había
    // marcado al hacer clic y el handler lo devuelve a su estado real.
    expect(input.element.checked).toBe(false);
    w.unmount();
  });

  it('el modo empleado se enciende con PIN configurado', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    const w = await montar();
    const config = useConfigStore();
    config.cfg.pinActivo = true;
    config.cfg.pin = '1234';
    const fila = w.findAll('.set-row').find((r) => r.text().includes('Modo empleado'));
    const input = fila.find('input[type="checkbox"]');
    await input.setChecked(true);
    expect(config.cfg.modoEmpleado).toBe(true);
    w.unmount();
  });
});

describe('TurnosEmpleadosView: ver cuadre del turno navega a Resúmenes', () => {
  it('el PanelTurno ya no genera el cuadre aquí: va a /resumenes?turno=<id>', async () => {
    await db.turnos.put({
      id: 't1',
      fechaApertura: '2026-10-05T08:00:00.000Z',
      fechaCierre: '2026-10-05T18:00:00.000Z',
      vendedor: 'Ana',
      efectivoInicial: 1000,
      efectivoContado: 1350,
      efectivoEsperado: 1350,
      diferencia: 0,
      ventas: 350,
      numVentas: 2,
      abonos: 0,
      aportes: 0,
      gastosCaja: 0,
      retiros: 0,
      movIngresos: 0,
      movEgresos: 0,
      estado: 'cerrado',
    });
    await useTurnosStore().cargarTurnos();
    useConfigStore().cfg.turnosActivos = true;

    const w = await montar();
    await esperar(() => w.text().includes('Turnos cerrados'));
    expect(w.text()).toContain('Ana');

    await w
      .findAll('button')
      .filter((b) => b.text().includes('Ver cuadre del turno'))[0]
      .trigger('click');
    expect(mockPush).toHaveBeenCalledWith({ name: 'resumenes', query: { turno: 't1' } });
    w.unmount();
  });

  it('el código navega a resumenes con el turno en la query (sin useCuadre aquí)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join, dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
    const src = readFileSync(join(raiz, 'src/views/TurnosEmpleadosView.vue'), 'utf8');
    expect(src).toContain("router.push({ name: 'resumenes', query: { turno: t.id } })");
    expect(src).not.toContain('useCuadre');
    expect(src).not.toContain('Cuadre por Período');
  });
});
