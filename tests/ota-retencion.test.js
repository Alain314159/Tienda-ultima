/**
 * Oleada APK: retención del último bundle bueno.
 *
 * - `captureInput: false` y `autoDeleteBundles: false` en
 *   capacitor.config.json (config nativa: solo llega con APK nuevo).
 * - Al confirmar un bundle nuevo, el bueno saliente queda como
 *   `bundleBuenoAnterior` y se poda a máximo 2 (+ el siguiente).
 * - Si el plugin revierte al APK, se vuelve solo al último bueno
 *   conservado (marca anti-bucle) en vez de quedarse en el APK viejo.
 * - «Volver a la anterior» manual cae en el anterior conservado; sin
 *   ninguno, en el APK.
 *
 * Plugin mockeado: el rollback/reload reales solo se prueban en
 * teléfono o emulador con APK.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const mocks = vi.hoisted(() => {
  const store = new Map();
  return {
    store,
    nativo: true,
    LiveUpdate: {
      ready: vi.fn(async () => ({ currentBundleId: '7.4.0', previousBundleId: '7.3.0', rollback: false })),
      getVersionName: vi.fn(async () => ({ versionName: '7.2.0' })),
      getVersionCode: vi.fn(async () => ({ versionCode: '70200' })),
      getCurrentBundle: vi.fn(async () => ({ bundleId: '7.4.0' })),
      getDownloadedBundles: vi.fn(async () => ({ bundleIds: ['7.2.0', '7.3.0', '7.4.0'] })),
      getBlockedBundles: vi.fn(async () => ({ bundleIds: [] })),
      getNextBundle: vi.fn(async () => ({ bundleId: null })),
      deleteBundle: vi.fn(async () => {}),
      setNextBundle: vi.fn(async () => {}),
      reload: vi.fn(async () => {}),
      reset: vi.fn(async () => {}),
    },
  };
});

vi.mock('@capawesome/capacitor-live-update', () => ({ LiveUpdate: mocks.LiveUpdate }));
vi.mock('../src/services/platform', () => ({
  esNativo: () => mocks.nativo,
  plataforma: () => (mocks.nativo ? 'android' : 'web'),
}));
vi.mock('../src/services/storage', () => ({
  Storage: {
    get: vi.fn(async (key) => mocks.store.get(key) ?? null),
    set: vi.fn(async (key, value) => mocks.store.set(key, value)),
    remove: vi.fn(async (key) => mocks.store.delete(key)),
    getJSON: vi.fn(async (key) => {
      const raw = mocks.store.get(key);
      if (!raw) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    }),
    setJSON: vi.fn(async (key, value) => mocks.store.set(key, JSON.stringify(value))),
  },
}));

import {
  CLAVE_ESTADO_OTA,
  bundlesABorrar,
  confirmarBundleCuandoSirva,
  decisionRecuperacionRollback,
  estadoOta,
  marcarAppLista,
  restablecerEstadoOta,
  volverVersionAnterior,
} from '../src/sync/ota';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const senalOk = () => async () => ({ ok: true, fallosCarga: [], ms: 100 });
const ventasOk = async () => ({});

function sembrarEstado(extra) {
  mocks.store.set(CLAVE_ESTADO_OTA, JSON.stringify(extra));
}

beforeEach(() => {
  mocks.nativo = true;
  mocks.store.clear();
  vi.clearAllMocks();
  mocks.LiveUpdate.ready.mockResolvedValue({ currentBundleId: '7.4.0', previousBundleId: '7.3.0', rollback: false });
  mocks.LiveUpdate.getCurrentBundle.mockResolvedValue({ bundleId: '7.4.0' });
  mocks.LiveUpdate.getDownloadedBundles.mockResolvedValue({ bundleIds: ['7.2.0', '7.3.0', '7.4.0'] });
  mocks.LiveUpdate.getBlockedBundles.mockResolvedValue({ bundleIds: [] });
  mocks.LiveUpdate.getNextBundle.mockResolvedValue({ bundleId: null });
  restablecerEstadoOta();
});

describe('oleada APK: config nativa', () => {
  it('captureInput false y autoDeleteBundles false', () => {
    const config = JSON.parse(readFileSync(join(RAIZ, 'capacitor.config.json'), 'utf8'));
    expect(config.android.captureInput).toBe(false);
    expect(config.plugins.LiveUpdate.autoDeleteBundles).toBe(false);
    expect(config.plugins.LiveUpdate.autoBlockRolledBackBundles).toBe(true);
  });
});

describe('oleada APK: decisiones puras', () => {
  it('bundlesABorrar conserva actual, anterior y siguiente', () => {
    expect(bundlesABorrar(['7.1.0', '7.2.0', '7.3.0', '7.4.0'], ['7.4.0', '7.3.0', null])).toEqual(['7.1.0', '7.2.0']);
    expect(bundlesABorrar(['7.3.0', '7.5.0'], ['7.4.0', '7.3.0', '7.5.0'])).toEqual([]);
    expect(bundlesABorrar([], ['7.4.0'])).toEqual([]);
  });

  it('decisionRecuperacionRollback: último bueno, luego anterior, sin bucle ni bloqueados', () => {
    const base = {
      ultimoBueno: '7.3.0',
      bundleBuenoAnterior: '7.2.0',
      bundleActual: null,
      descargados: ['7.2.0', '7.3.0'],
      bloqueados: [],
      recuperacionIntentadaPara: null,
    };
    expect(decisionRecuperacionRollback(base)).toBe('7.3.0');
    expect(decisionRecuperacionRollback({ ...base, recuperacionIntentadaPara: '7.3.0' })).toBe('7.2.0');
    // P2-3: con los dos intentados no se vuelve a ninguno (antes la
    // marca única se pisaba y había bucle 7.3.0 ↔ 7.2.0).
    expect(decisionRecuperacionRollback({ ...base, recuperacionesIntentadas: ['7.3.0', '7.2.0'] })).toBeNull();
    expect(decisionRecuperacionRollback({ ...base, recuperacionesIntentadas: ['7.3.0'] })).toBe('7.2.0');
    expect(decisionRecuperacionRollback({ ...base, bloqueados: ['7.3.0', '7.2.0'] })).toBeNull();
    expect(decisionRecuperacionRollback({ ...base, descargados: [] })).toBeNull();
    expect(decisionRecuperacionRollback({ ...base, bundleActual: '7.3.0' })).toBe('7.2.0');
    expect(decisionRecuperacionRollback({ ...base, ultimoBueno: null, bundleBuenoAnterior: null })).toBeNull();
  });
});

describe('oleada APK: confirmar conserva el anterior y poda', () => {
  it('el bueno saliente queda como anterior y sobra el más viejo', async () => {
    sembrarEstado({ ultimoBueno: '7.3.0', bundleBuenoAnterior: '7.2.0' });
    const r = await confirmarBundleCuandoSirva({ esperarArranque: senalOk(), precargarVentas: ventasOk });
    expect(r.confirmado).toBe(true);
    expect(estadoOta.value.ultimoBueno).toBe('7.4.0');
    expect(estadoOta.value.bundleBuenoAnterior).toBe('7.3.0');
    expect(mocks.LiveUpdate.deleteBundle).toHaveBeenCalledTimes(1);
    expect(mocks.LiveUpdate.deleteBundle).toHaveBeenCalledWith({ bundleId: '7.2.0' });
  });

  it('no poda el bundle siguiente ya descargado esperando arranque', async () => {
    sembrarEstado({ ultimoBueno: '7.3.0', bundleBuenoAnterior: '7.2.0' });
    mocks.LiveUpdate.getDownloadedBundles.mockResolvedValue({ bundleIds: ['7.3.0', '7.4.0', '7.5.0'] });
    mocks.LiveUpdate.getNextBundle.mockResolvedValue({ bundleId: '7.5.0' });
    await confirmarBundleCuandoSirva({ esperarArranque: senalOk(), precargarVentas: ventasOk });
    expect(mocks.LiveUpdate.deleteBundle).not.toHaveBeenCalled();
  });
});

describe('oleada APK: rollback vuelve al último bueno, no al APK viejo', () => {
  it('ready() con rollback: setNextBundle al último bueno + reload, con marca anti-bucle', async () => {
    sembrarEstado({ ultimoBueno: '7.3.0', bundleBuenoAnterior: '7.2.0' });
    mocks.LiveUpdate.ready.mockResolvedValue({ currentBundleId: null, previousBundleId: '7.4.0', rollback: true });
    const r = await marcarAppLista();
    expect(r.huboRollback).toBe(true);
    expect(r.recuperadoA).toBe('7.3.0');
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledWith({ bundleId: '7.3.0' });
    expect(mocks.LiveUpdate.reload).toHaveBeenCalledTimes(1);
    const guardado = JSON.parse(mocks.store.get(CLAVE_ESTADO_OTA));
    expect(guardado.recuperacionIntentadaPara).toBe('7.3.0');
    expect(guardado.recuperacionesIntentadas).toEqual(['7.3.0']);
    expect(guardado.ultimoBueno).toBe('7.3.0');
  });

  it('si el recuperado también revierte, prueba el anterior y luego se queda en el APK', async () => {
    sembrarEstado({
      ultimoBueno: '7.3.0',
      bundleBuenoAnterior: '7.2.0',
      recuperacionIntentadaPara: '7.3.0',
    });
    mocks.LiveUpdate.ready.mockResolvedValue({ currentBundleId: null, previousBundleId: '7.3.0', rollback: true });
    mocks.LiveUpdate.getBlockedBundles.mockResolvedValue({ bundleIds: ['7.4.0', '7.3.0'] });
    const r = await marcarAppLista();
    expect(r.recuperadoA).toBe('7.2.0');
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledWith({ bundleId: '7.2.0' });
  });

  it('P2-3: la cadena A→B no vuelve a A; agotados los dos se queda en el APK', async () => {
    sembrarEstado({
      ultimoBueno: '7.3.0',
      bundleBuenoAnterior: '7.2.0',
      recuperacionIntentadaPara: '7.3.0',
      recuperacionesIntentadas: ['7.3.0'],
    });
    mocks.LiveUpdate.ready.mockResolvedValue({ currentBundleId: null, previousBundleId: '7.3.0', rollback: true });
    const r1 = await marcarAppLista();
    expect(r1.recuperadoA).toBe('7.2.0');
    const guardado = JSON.parse(mocks.store.get(CLAVE_ESTADO_OTA));
    expect(guardado.recuperacionesIntentadas).toEqual(['7.3.0', '7.2.0']);
    expect(guardado.recuperacionIntentadaPara).toBe('7.2.0');

    // Siguiente arranque: 7.2.0 también revierte. Sin la lista se
    // volvía a 7.3.0 y el bucle no terminaba nunca.
    restablecerEstadoOta();
    vi.clearAllMocks();
    mocks.LiveUpdate.ready.mockResolvedValue({ currentBundleId: null, previousBundleId: '7.2.0', rollback: true });
    mocks.LiveUpdate.getDownloadedBundles.mockResolvedValue({ bundleIds: ['7.2.0', '7.3.0', '7.4.0'] });
    mocks.LiveUpdate.getBlockedBundles.mockResolvedValue({ bundleIds: [] });
    const r2 = await marcarAppLista();
    expect(r2.recuperadoA).toBeNull();
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
    expect(mocks.LiveUpdate.reload).not.toHaveBeenCalled();
  });

  it('P2-3: si getBlockedBundles falla no se recupera a ciegas', async () => {
    sembrarEstado({ ultimoBueno: '7.3.0', bundleBuenoAnterior: '7.2.0' });
    mocks.LiveUpdate.ready.mockResolvedValue({ currentBundleId: null, previousBundleId: '7.4.0', rollback: true });
    mocks.LiveUpdate.getBlockedBundles.mockRejectedValue(new Error('plugin caído'));
    const r = await marcarAppLista();
    expect(r.huboRollback).toBe(true);
    expect(r.recuperadoA).toBeNull();
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
    expect(mocks.LiveUpdate.reload).not.toHaveBeenCalled();
  });

  it('sin bundle bueno conservado se queda en el APK (como antes)', async () => {
    sembrarEstado({ ultimoBueno: null, bundleBuenoAnterior: null });
    mocks.LiveUpdate.ready.mockResolvedValue({ currentBundleId: null, previousBundleId: '7.4.0', rollback: true });
    const r = await marcarAppLista();
    expect(r.recuperadoA).toBeNull();
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
    expect(mocks.LiveUpdate.reload).not.toHaveBeenCalled();
  });

  it('confirmar tras rollback no pisa ultimoBueno con la versión del APK', async () => {
    sembrarEstado({ ultimoBueno: '7.3.0', bundleBuenoAnterior: '7.2.0' });
    mocks.LiveUpdate.ready.mockResolvedValue({ currentBundleId: null, previousBundleId: '7.4.0', rollback: true });
    mocks.LiveUpdate.getCurrentBundle.mockResolvedValue({ bundleId: null });
    const r = await confirmarBundleCuandoSirva({ esperarArranque: senalOk(), precargarVentas: ventasOk });
    expect(r).toMatchObject({ confirmado: false, motivo: 'rollback' });
    expect(estadoOta.value.ultimoBueno).toBe('7.3.0');
    expect(estadoOta.value.bundleBuenoAnterior).toBe('7.2.0');
  });
});

describe('oleada APK: volver a la anterior manual', () => {
  it('cae en el anterior conservado', async () => {
    sembrarEstado({ ultimoBueno: '7.4.0', bundleBuenoAnterior: '7.3.0', bundleActual: '7.4.0' });
    const r = await volverVersionAnterior();
    expect(r).toEqual({ destino: 'anterior', version: '7.3.0' });
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledWith({ bundleId: '7.3.0' });
    expect(mocks.LiveUpdate.reset).not.toHaveBeenCalled();
  });

  it('P2-3: si getBlockedBundles falla, la vuelta manual cae en el APK, no en un posible bloqueado', async () => {
    sembrarEstado({ ultimoBueno: '7.4.0', bundleBuenoAnterior: '7.3.0', bundleActual: '7.4.0' });
    mocks.LiveUpdate.getBlockedBundles.mockRejectedValue(new Error('plugin caído'));
    const r = await volverVersionAnterior();
    expect(r).toEqual({ destino: 'apk', version: null });
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
    expect(mocks.LiveUpdate.reset).toHaveBeenCalledTimes(1);
  });

  it('sin anterior descargado cae en el APK', async () => {
    sembrarEstado({ ultimoBueno: '7.4.0', bundleBuenoAnterior: null, bundleActual: '7.4.0' });
    mocks.LiveUpdate.getDownloadedBundles.mockResolvedValue({ bundleIds: ['7.4.0'] });
    const r = await volverVersionAnterior();
    expect(r).toEqual({ destino: 'apk', version: null });
    expect(mocks.LiveUpdate.reset).toHaveBeenCalledTimes(1);
  });
});
