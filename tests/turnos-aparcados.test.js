/**
 * Tests de los turnos APARCADOS (decisión de Alain, 2026-12-06):
 * - En la app NO se pueden activar: no hay interruptor en Ajustes y
 *   cargarCfg fuerza turnosActivos a false aunque la config guardada
 *   (o un respaldo viejo) lo traiga en true.
 * - El código de turnos se queda para después: el store sigue
 *   abriendo y cerrando turnos a nivel interno (E4 queda sin efecto
 *   mientras estén aparcados y calcularFlujoTurno no se toca por E4).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useTurnosStore } from '../src/stores/useTurnosStore';
import { useUIStore } from '../src/stores/useUIStore';
import AppIcon from '../src/components/AppIcon.vue';
import AjustesModal from '../src/components/AjustesModal.vue';

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  window.Notification = Object.assign(vi.fn(), {
    permission: 'granted',
    requestPermission: vi.fn().mockResolvedValue('granted'),
  });
  await Promise.all([db.config.clear(), db.turnos.clear()]);
});

describe('turnos aparcados: no se pueden activar desde la app', () => {
  it('cargarCfg fuerza turnosActivos a false aunque la config guardada lo traiga en true', async () => {
    await db.config.put({
      key: 'cfg',
      value: { turnosActivos: true, periodoInicio: '2026-09-01T00:00:00.000Z' },
    });
    const config = useConfigStore();
    await config.cargarCfg();

    expect(config.cfg.turnosActivos).toBe(false);
    // Y la corrección persiste: la próxima carga no lo revive
    await flushPromises();
    expect((await db.config.get('cfg')).value.turnosActivos).toBe(false);
  });

  it('con turnosActivos en false, Ajustes no muestra ninguna forma de encenderlos', async () => {
    const config = useConfigStore();
    expect(config.cfg.turnosActivos).toBe(false);
    const ui = useUIStore();
    ui.ajustesAbierto = true;
    const w = mount(AjustesModal, {
      props: { otraPestana: false },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();

    expect(w.text()).not.toContain('Cuadre por turno');
    expect(w.findAll('.set-row').find((r) => r.text().includes('Cuadre por turno'))).toBeUndefined();
    w.unmount();
  });
});

describe('turnos aparcados: el código sigue ahí para después', () => {
  it('el store sigue abriendo y cerrando turnos (aunque la UI no lo ofrezca)', async () => {
    const turnos = useTurnosStore();
    await turnos.cargarTurnos();

    const t = await turnos.abrirTurno(1000, 'Ana');
    expect(t.efectivoInicial).toBe(1000);
    expect(turnos.turnoAbierto).toBeTruthy();

    const cerrado = await turnos.cerrarTurno(1000);
    expect(cerrado.fechaCierre).toBeTruthy();
    expect(turnos.turnoAbierto).toBeNull();
  });
});
