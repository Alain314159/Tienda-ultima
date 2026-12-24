/**
 * Bug de Alain (2026-12-23): el indicador ponía «Sin sesión» siempre y
 * solo al tocarlo aparecía la sesión. Causa: la restauración esperaba
 * a la primera vuelta de fondo (~30 s) y el estado inicial sin correo
 * se pintaba como «Sin sesión»; tocar abría CuentaNube, que sí leía la
 * sesión guardada al montarse.
 * Arreglo: con sesión guardada el estado es «Comprobando sesión…»
 * hasta resolverla (y la primera vuelta llega a los ~3 s); «Sin
 * sesión» solo cuando está comprobado que no hay nada guardado.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import SyncIndicador from '../src/components/SyncIndicador.vue';
import { useNubeStore } from '../src/stores/useNubeStore';

beforeEach(() => {
  localStorage.removeItem('tp-nube-sesion');
  setActivePinia(createPinia());
});
afterEach(() => localStorage.removeItem('tp-nube-sesion'));

describe('arranque en frío: sesión guardada y sin red', () => {
  it('con sesión guardada dice «Comprobando sesión…», nunca «Sin sesión»', () => {
    localStorage.setItem('tp-nube-sesion', '{"access_token":"x"}');
    setActivePinia(createPinia());
    const nube = useNubeStore();
    expect(nube.sesionComprobada).toBe(false);
    expect(nube.estado).toBe('comprobando-sesion');
    const w = mount(SyncIndicador, { props: { online: false } });
    // Sin red manda «Sin conexión», pero jamás «Sin sesión» falso.
    expect(w.text()).not.toContain('Sin sesión');
    w.unmount();
    const w2 = mount(SyncIndicador, { props: { online: true } });
    expect(w2.attributes('data-estado')).toBe('comprobando-sesion');
    expect(w2.text()).toContain('Comprobando sesión');
    w2.unmount();
  });

  it('al restaurar la sesión el estado deja de comprobar', () => {
    localStorage.setItem('tp-nube-sesion', '{"access_token":"x"}');
    setActivePinia(createPinia());
    const nube = useNubeStore();
    nube.setSesion('dueno@example.com');
    expect(nube.sesionComprobada).toBe(true);
    expect(nube.estado).not.toBe('comprobando-sesion');
    expect(nube.estado).not.toBe('sin-sesion');
  });

  it('si la guardada resulta inválida, «Sin sesión» ya es verdad', () => {
    localStorage.setItem('tp-nube-sesion', '{"access_token":"x"}');
    setActivePinia(createPinia());
    const nube = useNubeStore();
    nube.setSesion(null);
    expect(nube.estado).toBe('sin-sesion');
  });
});

describe('arranque en frío: indicador desde el estado guardado, sin esperar red', () => {
  it('con correo guardado y última sync de hoy dice «Al día · hoy HH:MM» al instante', async () => {
    localStorage.setItem('tp-nube-sesion', JSON.stringify({ access_token: 'x', user: { email: 'dueno@example.com' } }));
    setActivePinia(createPinia());
    const nube = useNubeStore();
    // Sin restaurar contra la red: el correo sale de lo guardado.
    expect(nube.sesionCorreo).toBeNull();
    expect(nube.sesionGuardadaCorreo).toBe('dueno@example.com');
    // Un minuto atrás: «ahora» exacto puede quedar en el futuro del
    // reloj que el componente capturó y fmtUltimaSync lo pinta con fecha.
    nube.ultimaSync = new Date(Date.now() - 60000).toISOString();
    expect(nube.estado).toBe('al-dia');
    const w = mount(SyncIndicador, { props: { online: true } });
    expect(w.attributes('data-estado')).toBe('al-dia');
    expect(w.text()).toMatch(/Al día · hoy \d{2}:\d{2}/);
    w.unmount();
  });

  it('con correo guardado y sin sync previa dice «Sin sincronizar», no «Comprobando»', () => {
    localStorage.setItem(
      'tp-nube-sesion',
      JSON.stringify({ currentSession: { user: { email: 'dueno@example.com' } } })
    );
    setActivePinia(createPinia());
    const nube = useNubeStore();
    expect(nube.estado).toBe('sin-sincronizar');
  });
});

describe('arranque en frío: sin sesión de verdad', () => {
  it('sin nada guardado dice «Sin sesión» desde el primer pintado', () => {
    const nube = useNubeStore();
    expect(nube.sesionComprobada).toBe(true);
    expect(nube.estado).toBe('sin-sesion');
    const w = mount(SyncIndicador, { props: { online: true } });
    expect(w.attributes('data-estado')).toBe('sin-sesion');
    expect(w.text()).toContain('Sin sesión');
    w.unmount();
  });
});
