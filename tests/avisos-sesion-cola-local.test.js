/**
 * Tests de regresión de la prueba en dos pestañas 2026-12-09
 * (puntos 1, 10 y cola «1 en cola» que nunca se vacía).
 *
 * - Aviso falso de pérdida de datos: una segunda pestaña abierta ANTES
 *   de crear los datos cargaba los stores vacíos y avisaba «Tus datos
 *   parecen haberse perdido» aunque los datos ya existían en la otra
 *   pestaña. El detector ahora relee la base directo antes de avisar:
 *   si otra pestaña creó datos después de cargar esta, no sale el aviso.
 * - Cola local: en modo solo (sin sesión de nube, sin equipo ni sesión
 *   de empleado) no hay destino al que mandar los cambios, así que la
 *   cola no se vacía nunca. El indicador ya no promete «N en cola, se
 *   pasarán solas»: dice «Sin nube» (los cambios se guardan solo en
 *   este teléfono). Con destino (sesión o equipo) la cola sigue
 *   mostrándose como antes.
 * - Pedir cambios pendientes: sin empleados activos resuelve de
 *   inmediato con el resumen vacío («No hay empleados activos»), sin
 *   pedir por la red, sin vuelta de nube y sin la espera de 8 s.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { createApp, h } from 'vue';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn(), anunciarErrorCritico: vi.fn() }));
vi.mock('../src/services/logger.js', () => ({
  Log: { init: async () => {}, evento: () => {}, warn: () => {}, error: () => {}, info: () => {} },
}));
vi.mock('../src/services/autosave.js', () => ({
  Autosave: { init: async () => {}, verificarAlArrancar: async () => {}, notificarOperacion: () => {} },
}));
vi.mock('virtual:pwa-register', () => ({ registerSW: () => {} }), { virtual: true });

// A-E3 (lote r11): mismo stub passthrough de reka-ui que en
// tests/mount.test.js — el Dialog real no renderiza en happy-dom.
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    AlertDialogRoot: raiz('AlertDialogRoot'),
    AlertDialogPortal: passthrough('AlertDialogPortal'),
    AlertDialogOverlay: passthrough('AlertDialogOverlay'),
    AlertDialogContent: passthrough('AlertDialogContent'),
    AlertDialogTitle: passthrough('AlertDialogTitle'),
    AlertDialogDescription: passthrough('AlertDialogDescription'),
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: passthrough('DialogContent'),
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

import { db } from '../src/db';
import App from '../src/App.vue';
import router from '../src/router/index';
import AppIcon from '../src/components/AppIcon.vue';
import SyncIndicador from '../src/components/SyncIndicador.vue';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

import { useNubeStore } from '../src/stores/useNubeStore';
import { useRedTiendaStore } from '../src/stores/useRedTiendaStore';
import { useCierresStore } from '../src/stores/useCierresStore';

const AHORA = new Date().toISOString();

/** Monta App.vue (shell completa) y devuelve su contenedor. */
function montarApp() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const errores = [];
  const app = createApp({ render: () => h(App) });
  app.use(pinia);
  app.use(router);
  app.component('Icon', AppIcon);
  app.config.errorHandler = (e) => errores.push('ERROR_HANDLER: ' + (e && e.message));
  const contenedor = document.createElement('div');
  contenedor.id = 'app';
  document.body.appendChild(contenedor);
  app.mount(contenedor);
  return { app, contenedor, errores };
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  await Promise.all([
    db.config.clear(),
    db.productos.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.empleados.clear(),
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Aviso de pérdida: no sale por la carrera entre pestañas', () => {
  it('datos creados por otra pestaña DESPUÉS de cargar esta → sin aviso', async () => {
    // Evidencia de que hubo datos (#6) y stores vacíos al arrancar:
    // el detector programa el aviso a 1,2 s.
    localStorage.setItem('tiendaProHuboDatos', JSON.stringify({ huboDatos: true }));
    await db.config.put({ key: 'cfg', value: { nombre: 'Mi Tienda' } });
    const { app, contenedor, errores } = montarApp();
    try {
      // La otra pestaña crea los datos justo después del arranque.
      await db.productos.put({ id: 'p_1', nombre: 'Café', precio: 160, stockMinimo: 1, archivado: false });
      await db.ventas.put({ id: 'v_1', fecha: AHORA, items: [], total: 160, ganancia: 60, anulada: false });
      // Esperar a que pase el retardo del detector (1,2 s) y su
      // relectura: con el código viejo el aviso salía aquí.
      await vi.waitFor(() => expect(contenedor.textContent).toContain('Mi Tienda'), { timeout: 8000 });
      await new Promise((r) => setTimeout(r, 2500));
      expect(contenedor.textContent).not.toContain('Tus datos parecen haberse perdido');
      expect(errores).toEqual([]);
    } finally {
      app.unmount();
      contenedor.remove();
    }
  });
});

describe('Cola local: sin destino no se promete que se pasarán solas', () => {
  function montarIndicador() {
    return mount(SyncIndicador, { props: { online: true } });
  }

  it('modo solo (sin sesión ni equipo): «Sin nube», no «N en cola»', async () => {
    const nube = useNubeStore();
    nube.ventasEnCola = 1;
    const w = montarIndicador();
    await flushPromises();
    expect(w.attributes('data-estado')).toBe('solo-local');
    expect(w.text()).toContain('Sin nube');
    expect(w.text()).not.toContain('en cola');
    expect(w.attributes('aria-label')).toContain('los cambios se guardan solo en este teléfono');
  });

  it('con equipo emparejado (destino local): la cola sigue mostrándose', async () => {
    const nube = useNubeStore();
    const red = useRedTiendaStore();
    nube.ventasEnCola = 3;
    red.hayEquipo = true;
    const w = montarIndicador();
    await flushPromises();
    expect(w.attributes('data-estado')).toBe('en-cola');
    expect(w.text()).toContain('3 en cola');
    expect(w.attributes('aria-label')).toContain('se pasarán solas');
  });

  it('sin ventas en cola el modo solo sigue diciendo «Sin sesión»', async () => {
    const nube = useNubeStore();
    nube.ventasEnCola = 0;
    const w = montarIndicador();
    await flushPromises();
    expect(w.attributes('data-estado')).toBe('sin-sesion');
  });
});

describe('Pedir cambios pendientes sin empleados: resuelve de inmediato', () => {
  it('sin empleados activos no espera los 8 s y devuelve el resumen vacío', async () => {
    const cierres = useCierresStore();
    const t0 = Date.now();
    const r = await cierres.pedirPendientesCierre();
    const tardoMs = Date.now() - t0;
    expect(r.filas).toHaveLength(0);
    expect(r.faltan).toHaveLength(0);
    expect(r.listoParaCerrar).toBe(true);
    // La espera vieja era de 8000 ms: con el arreglo, mucho menos.
    expect(tardoMs).toBeLessThan(5000);
  });
});
