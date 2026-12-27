/**
 * Añadido oleada 2: actualizaciones visibles en Ajustes.
 * Superficie de los tres estados (al día, hay nueva, recién
 * actualizado) + última comprobación con fecha simple, y la decisión
 * pura del aviso de una sola vez. El motor OTA se mockea como en
 * tests/ota-lote-o3.test.js (estado reactivo controlable).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia } from 'pinia';

const mocks = vi.hoisted(() => ({
  nativo: true,
  estadoOta: null,
  cargarEstadoOta: vi.fn(async () => {}),
  comprobarActualizacion: vi.fn(),
  descargarActualizacion: vi.fn(),
  manifiestoGuardado: vi.fn(async () => null),
  rechazarDescargaDatos: vi.fn(async () => {}),
  guardarPreguntarAntesDatosMoviles: vi.fn(async () => {}),
}));

vi.mock('../src/sync/ota', async (importOriginal) => {
  const real = await importOriginal();
  const { ref } = await import('vue');
  const estadoOta = ref({
    disponible: false,
    versionDisponible: null,
    descargando: false,
    ultimaComprobacion: null,
    avisoActualizadoPendiente: null,
    versionVista: null,
    preguntarAntesDatosMoviles: false,
  });
  mocks.estadoOta = estadoOta;
  return {
    ...real,
    estadoOta,
    cargarEstadoOta: mocks.cargarEstadoOta,
    comprobarActualizacion: mocks.comprobarActualizacion,
    descargarActualizacion: mocks.descargarActualizacion,
    manifiestoGuardado: mocks.manifiestoGuardado,
    rechazarDescargaDatos: mocks.rechazarDescargaDatos,
    guardarPreguntarAntesDatosMoviles: mocks.guardarPreguntarAntesDatosMoviles,
  };
});

vi.mock('../src/services/platform', () => ({
  esNativo: () => mocks.nativo,
  plataforma: () => (mocks.nativo ? 'android' : 'web'),
}));

import FilaActualizaciones from '../src/components/FilaActualizaciones.vue';
import AvisoActualizado from '../src/components/AvisoActualizado.vue';
import AppIcon from '../src/components/AppIcon.vue';
import { decisionAvisoActualizado } from '../src/sync/ota';
import { version as versionApp } from '../package.json';

function montarFila() {
  return mount(FilaActualizaciones, {
    global: { plugins: [createPinia()], components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
}

beforeEach(() => {
  // Reloj fijo (solo Date; los temporizadores siguen reales para
  // flushPromises): «hoy 09:05» no puede depender de la hora ni la
  // zona en que corra CI — antes de las 09:05 locales la marca era
  // futura y fmtUltimaSync la pintaba con fecha, no «hoy».
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0));
  mocks.nativo = true;
  mocks.estadoOta.value = {
    disponible: false,
    versionDisponible: null,
    descargando: false,
    ultimaComprobacion: null,
    avisoActualizadoPendiente: null,
    versionVista: null,
    preguntarAntesDatosMoviles: false,
  };
  mocks.guardarPreguntarAntesDatosMoviles.mockClear();
  mocks.manifiestoGuardado.mockResolvedValue(null);
  mocks.comprobarActualizacion.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('fila Actualizaciones en Ajustes', () => {
  it('al día: versión puesta, «al día», última comprobación hoy con hora y Buscar ahí mismo', async () => {
    // Hoy a las 09:05 locales, con el reloj fijo a mediodía (ver beforeEach).
    mocks.estadoOta.value.ultimaComprobacion = new Date(2026, 5, 15, 9, 5, 0).toISOString();
    mocks.comprobarActualizacion.mockResolvedValue({ disponible: false, motivo: 'actualizado' });
    const w = montarFila();
    await flushPromises();
    expect(w.text()).toContain(`Versión ${versionApp} · al día`);
    expect(w.text()).toContain('Última comprobación: hoy 09:05');
    const buscar = w.findAll('button').filter((b) => b.text().trim() === 'Buscar actualizaciones')[0];
    expect(buscar).toBeTruthy();
    await buscar.trigger('click');
    await flushPromises();
    expect(mocks.comprobarActualizacion).toHaveBeenCalledWith({ forzar: true });
    expect(w.text()).toContain('Ya tienes la última versión.');
    w.unmount();
  });

  it('hay una nueva: lo dice con su versión, sin Ver detalles ni Descargar suelto', async () => {
    mocks.estadoOta.value.disponible = true;
    mocks.estadoOta.value.versionDisponible = '7.5.0';
    // Ayer a las 09:05 locales (no «hace 24 h»: con cambio de hora eso
    // puede caer el mismo día o hace dos).
    mocks.estadoOta.value.ultimaComprobacion = new Date(2026, 5, 14, 9, 5, 0).toISOString();
    mocks.manifiestoGuardado.mockResolvedValue({ version: '7.5.0', bundleId: '7.5.0', size: 1000 });
    const w = montarFila();
    await flushPromises();
    expect(w.text()).toContain(`Versión ${versionApp} · hay una nueva: 7.5.0`);
    expect(w.text()).toContain('Última comprobación: ayer 09:05');
    expect(w.findAll('button').some((b) => b.text().includes('Ver detalles'))).toBe(false);
    expect(w.findAll('button').some((b) => b.text().trim() === 'Buscar actualizaciones')).toBe(true);
    w.unmount();
  });

  it('sin comprobar todavía y en web dice la verdad simple', async () => {
    const w = montarFila();
    await flushPromises();
    expect(w.text()).toContain('sin comprobar todavía');
    expect(w.text()).toContain('Última comprobación: nunca');
    w.unmount();

    mocks.nativo = false;
    const web = montarFila();
    await flushPromises();
    expect(web.text()).toContain('en el navegador se actualiza sola al recargar');
    expect(web.findAll('button').some((b) => b.text().trim() === 'Buscar')).toBe(false);
    web.unmount();
  });
});

describe('ajuste «preguntar antes con datos móviles»', () => {
  it('apagado por defecto, con su explicación, y el interruptor guarda el cambio', async () => {
    const w = montarFila();
    await flushPromises();
    expect(w.text()).toContain('Preguntar antes de descargar con datos móviles');
    expect(w.text()).toContain('se descargan automáticamente también con datos móviles');
    const interruptor = w.find('input[type="checkbox"]');
    expect(interruptor.exists()).toBe(true);
    expect(interruptor.element.checked).toBe(false);
    await interruptor.setValue(true);
    expect(mocks.guardarPreguntarAntesDatosMoviles).toHaveBeenCalledWith(true);
    w.unmount();
  });

  it('en web no se muestra el ajuste', async () => {
    mocks.nativo = false;
    const w = montarFila();
    await flushPromises();
    expect(w.find('input[type="checkbox"]').exists()).toBe(false);
    w.unmount();
  });
});

describe('aviso «Actualizado a la versión X» una sola vez', () => {
  it('superficie: se ve claro y Entendido lo cierra', async () => {
    const w = mount(AvisoActualizado, { props: { version: '7.5.0' } });
    expect(w.text()).toContain('Actualizado a la versión 7.5.0');
    await w.find('button').trigger('click');
    expect(w.emitted('entendido')).toHaveLength(1);
    const sin = mount(AvisoActualizado, { props: { version: null } });
    expect(sin.text()).toBe('');
  });

  it('decisión: primera vez no avisa, mayor avisa, pendiente se conserva, rollback no avisa', () => {
    expect(decisionAvisoActualizado(null, null, '7.4.0')).toEqual({
      versionVista: '7.4.0',
      avisoActualizadoPendiente: null,
    });
    expect(decisionAvisoActualizado('7.4.0', null, '7.5.0')).toEqual({
      versionVista: '7.4.0',
      avisoActualizadoPendiente: '7.5.0',
    });
    // Sin verlo y reabrir con la misma versión: sigue pendiente.
    expect(decisionAvisoActualizado('7.4.0', '7.5.0', '7.5.0').avisoActualizadoPendiente).toBe('7.5.0');
    // Rollback a una menor: se registra y no se anuncia.
    expect(decisionAvisoActualizado('7.5.0', '7.5.0', '7.4.0')).toEqual({
      versionVista: '7.4.0',
      avisoActualizadoPendiente: null,
    });
  });
});
