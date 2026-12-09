/**
 * Tests del indicador de sync del header (SyncIndicador.vue + useNubeStore):
 * cada estado muestra su texto y color, sin conexión manda sobre todos y
 * tocarlo abre la cuenta nube.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import SyncIndicador from '../src/components/SyncIndicador.vue';
import { useNubeStore } from '../src/stores/useNubeStore';

function montar(props = {}) {
  return mount(SyncIndicador, { props: { online: true, ...props } });
}

beforeEach(() => {
  setActivePinia(createPinia());
});

describe('SyncIndicador: estados', () => {
  it('sin sesión: gris "Sin sesión" cuando no hay cuenta', () => {
    const w = montar();
    expect(w.attributes('data-estado')).toBe('sin-sesion');
    expect(w.text()).toContain('Sin sesión');
    expect(w.classes()).toContain('sync-idle');
  });

  it('al día: verde cuando la última sync correcta es reciente', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await nube.marcarExito();
    const w = montar();
    await flushPromises();
    expect(w.attributes('data-estado')).toBe('al-dia');
    expect(w.text()).toContain('Al día');
    expect(w.classes()).toContain('sync-ok');
  });

  it('sincronizando: amarillo mientras hay una vuelta en curso', () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    nube.marcarInicio();
    const w = montar();
    expect(w.attributes('data-estado')).toBe('sincronizando');
    expect(w.text()).toContain('Sincronizando');
    expect(w.classes()).toContain('sync-sync');
  });

  it('error: rojo cuando la última vuelta falló', () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    nube.marcarError('sin red');
    const w = montar();
    expect(w.attributes('data-estado')).toBe('error');
    expect(w.text()).toContain('Error de sync');
    expect(w.classes()).toContain('sync-off');
  });

  it('sin sincronizar: ámbar (no rojo) cuando la última sync correcta es vieja', () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    nube.ultimaSync = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    const w = montar();
    expect(w.attributes('data-estado')).toBe('sin-sincronizar');
    expect(w.text()).toContain('Sin sincronizar');
    expect(w.classes()).toContain('sync-warn');
    expect(w.classes()).not.toContain('sync-off');
  });

  it('sin rojo falso: una sync de hace 60 minutos sigue siendo "Al día"', () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    nube.ultimaSync = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const w = montar();
    expect(w.attributes('data-estado')).toBe('al-dia');
    expect(w.classes()).toContain('sync-ok');
  });

  it('sin sesión pero con sync vieja: sigue siendo "Sin sesión"', () => {
    const nube = useNubeStore();
    nube.ultimaSync = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const w = montar();
    expect(w.attributes('data-estado')).toBe('sin-sesion');
  });

  it('sin conexión: ámbar "Sin conexión" aunque haya sesión y sync al día', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await nube.marcarExito();
    const w = montar({ online: false });
    expect(w.attributes('data-estado')).toBe('sin-conexion');
    expect(w.text()).toContain('Sin conexión');
    expect(w.classes()).toContain('sync-warn');
    expect(w.classes()).not.toContain('sync-off');
  });

  it('sesión pendiente (refresh sin red): ámbar "Reconectando…"', () => {
    const nube = useNubeStore();
    nube.sesionPendiente = true;
    const w = montar();
    expect(w.attributes('data-estado')).toBe('sesion-pendiente');
    expect(w.text()).toContain('Reconectando');
    expect(w.classes()).toContain('sync-warn');
  });

  it('tocarlo emite abrir-cuenta', async () => {
    const w = montar();
    await w.trigger('click');
    expect(w.emitted('abrir-cuenta')).toHaveLength(1);
  });

  it('en cola: «N en cola» cuando hay ventas sin subir y hay sesión de nube', () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    nube.ventasEnCola = 3;
    const w = montar();
    expect(w.attributes('data-estado')).toBe('en-cola');
    expect(w.text()).toContain('3 en cola');
    expect(w.classes()).toContain('sync-warn');
    expect(w.attributes('aria-label')).toContain('3 ventas en cola, se pasarán solas');
  });

  it('en cola manda sobre «Al día»: con ventas esperando no dice que todo está al día', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await nube.marcarExito();
    nube.ventasEnCola = 1;
    const w = montar();
    await flushPromises();
    expect(w.attributes('data-estado')).toBe('en-cola');
    expect(w.text()).toContain('1 en cola');
    expect(w.attributes('aria-label')).toContain('1 venta en cola, se pasarán solas');
  });

  it('sincronizando manda sobre la cola', () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    nube.marcarInicio();
    nube.ventasEnCola = 2;
    const w = montar();
    expect(w.attributes('data-estado')).toBe('sincronizando');
  });

  it('el error manda sobre la cola', () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    nube.marcarError('sin red');
    nube.ventasEnCola = 2;
    const w = montar();
    expect(w.attributes('data-estado')).toBe('error');
  });
});

describe('useNubeStore: persistencia de la última sync', () => {
  it('marcarExito guarda la fecha en db.config y cargarUltimaSync la lee', async () => {
    const { db } = await import('../src/db');
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await nube.marcarExito();
    const rec = await db.config.get('ultimaSyncNube');
    expect(rec?.value).toBe(nube.ultimaSync);

    // Simular recarga: store nuevo, misma BD
    setActivePinia(createPinia());
    const nube2 = useNubeStore();
    expect(nube2.ultimaSync).toBeNull();
    await nube2.cargarUltimaSync();
    expect(nube2.ultimaSync).toBe(rec.value);
  });
});

describe('SyncIndicador con conectividad real (C1)', () => {
  it('muestra Sin conexión cuando el servicio dice offline aunque la prop diga online', async () => {
    const { online: conectividadOnline } = await import('../src/services/conectividad');
    conectividadOnline.value = false;
    const w = montar({ online: true });
    await flushPromises();
    expect(w.attributes('data-estado')).toBe('sin-conexion');
    expect(w.text()).toContain('Sin conexión');
    conectividadOnline.value = true;
    w.unmount();
  });

  it('no muestra Sin conexión cuando ambas fuentes dicen online', async () => {
    const { online: conectividadOnline } = await import('../src/services/conectividad');
    conectividadOnline.value = true;
    const w = montar({ online: true });
    await flushPromises();
    expect(w.attributes('data-estado')).not.toBe('sin-conexion');
    w.unmount();
  });

  it('reacciona en vivo al cambio del servicio', async () => {
    const { online: conectividadOnline } = await import('../src/services/conectividad');
    conectividadOnline.value = true;
    const w = montar({ online: true });
    await flushPromises();
    expect(w.attributes('data-estado')).not.toBe('sin-conexion');
    conectividadOnline.value = false;
    await flushPromises();
    expect(w.attributes('data-estado')).toBe('sin-conexion');
    conectividadOnline.value = true;
    w.unmount();
  });
});
