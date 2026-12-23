/**
 * Oleada 1, pieza 11 (frente 29): última sincronización con fecha en
 * TODOS los sitios, formato único «hoy 10:32 / ayer 21:05 /
 * 21 dic, 09:14». Antes el panel solo decía la hora, la cabecera
 * ninguna y Ajustes otro formato (dd/mm/aa).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';

import { fmtUltimaSync } from '../src/utils/formato';
import SyncIndicador from '../src/components/SyncIndicador.vue';
import SyncDescartes from '../src/components/syncWifi/SyncDescartes.vue';
import CuentaNube from '../src/components/CuentaNube.vue';
import AjustesModal from '../src/components/AjustesModal.vue';
import AppIcon from '../src/components/AppIcon.vue';
import { useNubeStore } from '../src/stores/useNubeStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useBackupStore } from '../src/stores/useBackupStore';
import { textoIndicadorCamino } from '../src/stores/useRedTiendaStore';

vi.mock('../src/sync/nube', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    salirDeNube: vi.fn(async () => {}),
    sesionNube: vi.fn(async () => null),
    entrarConGoogle: vi.fn(async () => {}),
    googleListo: vi.fn(async () => true),
    alVolverDeGoogle: vi.fn(() => () => {}),
  };
});
vi.mock('../src/stores/recarga', () => ({ recargarTodoStores: vi.fn(async () => {}) }));
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: passthrough('DialogContent'),
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

const local = (y, mes, d, h, min) => new Date(y, mes, d, h, min).toISOString();

describe('fmtUltimaSync: hoy / ayer / fecha', () => {
  const ahora = new Date(2026, 11, 23, 12, 0);
  it('hoy, ayer y otro día del mismo año', () => {
    expect(fmtUltimaSync(local(2026, 11, 23, 10, 32), ahora)).toBe('hoy 10:32');
    expect(fmtUltimaSync(local(2026, 11, 22, 21, 5), ahora)).toBe('ayer 21:05');
    expect(fmtUltimaSync(local(2026, 11, 21, 9, 14), ahora)).toBe('21 dic, 09:14');
  });
  it('otro año lleva el año', () => {
    expect(fmtUltimaSync(local(2025, 11, 21, 9, 14), ahora)).toBe('21 dic 2025, 09:14');
    expect(fmtUltimaSync(local(2026, 0, 2, 8, 0), new Date(2027, 0, 3, 12, 0))).toBe('2 ene 2026, 08:00');
  });
  it('medianoche: ayer 23:59 visto hoy 00:01 es «ayer», no «hoy»', () => {
    expect(fmtUltimaSync(local(2026, 11, 22, 23, 59), new Date(2026, 11, 23, 0, 1))).toBe('ayer 23:59');
    expect(fmtUltimaSync(local(2026, 11, 23, 0, 1), new Date(2026, 11, 23, 0, 2))).toBe('hoy 00:01');
  });
  it('hora futura (reloj mal puesto) cae a fecha completa sin «hoy»', () => {
    expect(fmtUltimaSync(local(2026, 11, 23, 18, 0), ahora)).toBe('23 dic, 18:00');
    expect(fmtUltimaSync(local(2026, 11, 24, 9, 0), ahora)).toBe('24 dic, 09:00');
  });
  it('sin fecha o corrupta devuelve vacío', () => {
    expect(fmtUltimaSync(null, ahora)).toBe('');
    expect(fmtUltimaSync(undefined, ahora)).toBe('');
    expect(fmtUltimaSync('no-es-fecha', ahora)).toBe('');
  });
});

describe('superficies con la fecha', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
  });

  it('chip de cabecera: «Al día · hoy 10:32» visible y en aria', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueno@example.com');
    nube.ultimaSync = local(2026, 11, 23, 10, 32);
    const w = mount(SyncIndicador, { props: { online: true } });
    nube.ahoraMs = new Date(2026, 11, 23, 12, 0).getTime();
    await nextTick();
    expect(w.text()).toContain('Al día · hoy 10:32');
    expect(w.attributes('aria-label')).toContain('Última sincronización completa: hoy 10:32');
    w.unmount();
  });

  it('chip en cola y sin conexión también llevan la fecha de la última completa', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueno@example.com');
    nube.ultimaSync = local(2026, 11, 22, 21, 5);
    nube.ventasEnCola = 3;
    const w = mount(SyncIndicador, { props: { online: true } });
    nube.ahoraMs = new Date(2026, 11, 23, 12, 0).getTime();
    await nextTick();
    expect(w.text()).toContain('3 en cola · ayer 21:05');
    w.unmount();

    nube.ventasEnCola = 0;
    const w2 = mount(SyncIndicador, { props: { online: false } });
    nube.ahoraMs = new Date(2026, 11, 23, 12, 0).getTime();
    await nextTick();
    expect(w2.text()).toContain('Sin conexión · ayer 21:05');
    w2.unmount();
  });

  it('sin última sync no se inventa fecha', () => {
    const w = mount(SyncIndicador, { props: { online: true } });
    expect(w.text()).toContain('Sin sesión');
    expect(w.text()).not.toContain('hoy');
    w.unmount();
  });

  it('panel de nube: completa y parcial con fecha', async () => {
    const w = mount(CuentaNube, { props: { abierto: true }, global: { stubs: { teleport: true } } });
    await flushPromises();
    const nube = useNubeStore();
    nube.setSesion('dueno@example.com');
    nube.ultimaSync = local(2026, 11, 21, 9, 14);
    nube.ultimaSyncParcial = local(2026, 11, 22, 21, 5);
    nube.ahoraMs = new Date(2026, 11, 23, 12, 0).getTime();
    await nextTick();
    expect(w.text()).toContain('Última copia completa: 21 dic, 09:14');
    expect(w.text()).toContain('Copia incompleta: ayer 21:05');
    w.unmount();
  });

  it('Ajustes → copia fuera usa el mismo formato', async () => {
    useUIStore().ajustesAbierto = true;
    const w = mount(AjustesModal, {
      props: { otraPestana: false },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await w.find('[data-menu="datos"]').trigger('click');
    await flushPromises();
    const ayer = new Date();
    ayer.setDate(ayer.getDate() - 1);
    ayer.setHours(21, 5, 0, 0);
    useBackupStore().estadoCopiaFuera = {
      ultimaCopiaFuera: ayer.toISOString(),
      via: 'sync',
      exportCompartidoPendiente: null,
      diasSinCopiaFuera: 1,
      tocaRecordar: false,
    };
    await nextTick();
    const bloque = w.find('[data-copia-fuera]');
    expect(bloque.text()).toContain('ayer 21:05');
    expect(bloque.text()).toContain('sincronización con la nube');
    w.unmount();
  });

  it('descartes y camino por nube usan el mismo formato', () => {
    const ayer = new Date();
    ayer.setDate(ayer.getDate() - 1);
    ayer.setHours(21, 5, 0, 0);
    const w = mount(SyncDescartes, {
      props: {
        descartes: [
          { id: 'd1', tabla: 'productos', registroId: 'p1', ts: ayer.getTime(), motivo: 'reemplazado', datos: {} },
        ],
      },
    });
    expect(w.text()).toContain('ayer 21:05');
    w.unmount();
    expect(
      textoIndicadorCamino('nube', 0, local(2026, 11, 21, 9, 14), 0, new Date(2026, 11, 23, 12, 0).getTime())
    ).toBe('Por nube · al día · 21 dic, 09:14');
  });
});
