/**
 * Lote r6 (B6 — Sync problemas): componentes.
 *
 * - W-P1: el listado de descartes vive en «Nube y cuenta» (CuentaNube) con
 *   «Mostrar más» y aviso de inválidos; restaurar un descarte vuelve a
 *   dejar la fila en su tabla.
 * - W-P2: con la sincronización en pausa, SyncWifi muestra el mismo aviso
 *   y el mismo botón «Reanudar sincronización» que «Nube y cuenta».
 * - W-P4: el aviso de gráficos (errorComponent del defineAsyncComponent).
 * - W-P6: el botón «Instalar app» aparece en Ajustes solo cuando el
 *   navegador guardó el evento beforeinstallprompt.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { useNubeStore } from '../src/stores/useNubeStore';
import { useUIStore } from '../src/stores/useUIStore';
import SyncWifi from '../src/components/SyncWifi.vue';
import CuentaNube from '../src/components/CuentaNube.vue';
import { GraficoAviso } from '../src/components/charts/graficoAviso';
import AjustesModal from '../src/components/AjustesModal.vue';
import { alBeforeInstallPrompt, _resetInstalacionParaTests } from '../src/services/instalacion';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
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

// A-E3 (lote r11): los modales migraron a reka-ui Dialog; el Dialog real
// no renderiza su contenido en happy-dom (ver tests/accesibilidad.test.js),
// asi que se usa el mismo stub passthrough que alli.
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

let wrappers = [];

function montar(componente, props = {}, sinStubs = false) {
  // GraficoAviso es un componente funcional sin plantilla: el stub de
  // teleport de VTU no le aplica y rompe el montaje.
  const w = sinStubs
    ? mount(componente, { props })
    : mount(componente, { props, global: { stubs: { teleport: true } } });
  wrappers.push(w);
  return w;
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
  await db.descartes.clear();
  await db.ventas.clear();
  _resetInstalacionParaTests();
});

afterEach(() => {
  for (const w of wrappers) w.unmount();
  wrappers = [];
  try {
    useNubeStore().detenerSyncFondo();
  } catch {
    // Sin Pinia activa.
  }
});

describe('W-P2: SyncWifi respeta la pausa de sincronización', () => {
  it('con syncPausada muestra el aviso y el botón de reanudar', async () => {
    const nube = useNubeStore();
    nube.syncPausada = true;
    const w = montar(SyncWifi, { abierto: true });
    await flushPromises();
    expect(w.text()).toMatch(/pausa/);
    const boton = w.findAll('button').filter((b) => b.text().includes('Reanudar sincronización'));
    expect(boton.length).toBe(1);
    await boton[0].trigger('click');
    await flushPromises();
    expect(nube.syncPausada).toBe(false);
  });

  it('sin pausa no muestra el aviso', async () => {
    const nube = useNubeStore();
    nube.syncPausada = false;
    const w = montar(SyncWifi, { abierto: true });
    await flushPromises();
    expect(w.findAll('button').filter((b) => b.text().includes('Reanudar sincronización')).length).toBe(0);
  });
});

describe('W-P1: descartes en «Nube y cuenta»', () => {
  it('lista los descartes con su tabla, muestra más y restaura', async () => {
    // 25 descartes: la primera página trae 20 y hay «Mostrar más».
    const lotes = [];
    for (let i = 0; i < 25; i++) {
      lotes.push({
        tabla: 'ventas',
        registroId: 'v' + i,
        ts: 1000 + i,
        origen: 'nube',
        motivo: 'reemplazado',
        datos: { id: 'v' + i, fecha: '2026-12-07', total: 10 + i, items: [] },
      });
    }
    lotes.push({
      tabla: 'ventas',
      registroId: 'mala',
      ts: 1,
      origen: 'nube',
      motivo: 'remoto-invalido',
      datos: {},
    });
    await db.descartes.bulkAdd(lotes);

    const w = montar(CuentaNube, { abierto: true });
    await esperar(() => w.text().includes('Versiones que perdieron'));
    expect(w.text()).toMatch(/Versiones más antiguas que perdieron/);
    // El descarte inválido no se lista, pero sí se avisa.
    expect(w.text()).toMatch(/1 versión descartada por inválida/);
    expect(w.findAll('button').filter((b) => b.text().includes('Restaurar')).length).toBe(20);
    const botonMas = w.findAll('button').filter((b) => b.text().includes('Mostrar más'));
    expect(botonMas.length).toBe(1);
    await botonMas[0].trigger('click');
    // La segunda página es una consulta Dexie: esperar a que llegue.
    await esperar(() => w.findAll('button').filter((b) => b.text().includes('Restaurar')).length === 25);
    // Las 25 filas restaurables ya están en la lista.
    expect(w.findAll('button').filter((b) => b.text().includes('Restaurar')).length).toBe(25);
    expect(w.findAll('button').filter((b) => b.text().includes('Mostrar más')).length).toBe(0);

    // Restaurar la más nueva (v24) la vuelve a dejar en ventas.
    const restaurar = w.findAll('button').filter((b) => b.text().includes('Restaurar'));
    expect(restaurar.length).toBeGreaterThan(0);
    await restaurar[0].trigger('click');
    await flushPromises();
    expect(await db.ventas.get('v24')).toBeTruthy();
    expect(await db.descartes.where('registroId').equals('v24').count()).toBe(0);
  });

  it('sin descartes no aparece la sección', async () => {
    const w = montar(CuentaNube, { abierto: true });
    await flushPromises();
    expect(w.text()).not.toMatch(/Versiones que perdieron/);
  });
});

describe('W-P4: aviso de gráficos sin internet la primera vez', () => {
  it('sin error muestra «Cargando gráficos…»; con error, el mensaje de internet', () => {
    const cargando = montar(GraficoAviso, {}, true);
    expect(cargando.text()).toBe('Cargando gráficos…');
    const sinInternet = montar(GraficoAviso, { error: new Error('Failed to fetch dynamically imported module') }, true);
    expect(sinInternet.text()).toMatch(/Los gráficos necesitan internet la primera vez/);
  });
});

describe('W-P6: «Instalar app» en Ajustes', () => {
  it('sin evento beforeinstallprompt el botón no aparece; con él, sí', async () => {
    const ui = useUIStore();
    ui.ajustesAbierto = true;
    ui.ajustesSeccion = 'mantenimiento';
    const sinEvento = montar(AjustesModal);
    await flushPromises();
    expect(sinEvento.text()).not.toMatch(/Instalar app/);

    const evento = new Event('beforeinstallprompt');
    evento.preventDefault();
    Object.assign(evento, {
      prompt: vi.fn(async () => undefined),
      userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' }),
    });
    alBeforeInstallPrompt(evento);
    const conEvento = montar(AjustesModal);
    await flushPromises();
    expect(conEvento.text()).toMatch(/Instalar app/);
    expect(conEvento.findAll('button').filter((b) => b.text() === 'Instalar').length).toBe(1);
  });
});
