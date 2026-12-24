/**
 * Lote O1 (OTA): plugin + config + ready() + llaves RSA + versionado nativo.
 *
 * - La config LiveUpdate existe en capacitor.config.json con los valores
 *   correctos (readyTimeout 10 s, bloqueo de bundles con rollback,
 *   borrado automático, clave pública RSA válida) y SIN nada de nube
 *   (modo autoalojado: sin appId, serverDomain, defaultChannel ni
 *   autoUpdateStrategy).
 * - La fórmula versionCode = major*10000 + minor*100 + patch y el
 *   build.gradle ya en sync con package.json.
 * - `marcarAppLista()` llama a `LiveUpdate.ready()` en nativo, registra
 *   el resultado (incluido el rollback) y no hace nada en web ni si
 *   `ready()` falla. `versionNativaInstalada()` y `bundleActual()` igual.
 * - `main.ts` llama a `confirmarBundleCuandoSirva({ precargarVentas })`
 *   dentro del bloque
 *   nativo (pieza 14: ya no confirma tras montar), antes que
 *   StatusBar/SplashScreen en el texto.
 *
 * El plugin y la plataforma están mockeados; el Storage es un Map en
 * memoria. La clave privada RSA NUNCA se lee aquí (solo vive en el
 * secreto de GitHub `OTA_SIGNING_PRIVATE_KEY`).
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
      ready: vi.fn(async () => ({ currentBundleId: null, previousBundleId: null, rollback: false })),
      getVersionName: vi.fn(async () => ({ versionName: '6.0.0' })),
      // El plugin declara versionCode como STRING (el puente lo serializa).
      getVersionCode: vi.fn(async () => ({ versionCode: '60000' })),
      getCurrentBundle: vi.fn(async () => ({ bundleId: null })),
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
    get: vi.fn(async (key) => (mocks.store.has(key) ? mocks.store.get(key) : null)),
    set: vi.fn(async (key, value) => {
      mocks.store.set(key, value);
    }),
    remove: vi.fn(async (key) => {
      mocks.store.delete(key);
    }),
    getJSON: vi.fn(async (key) => {
      const raw = mocks.store.get(key);
      if (!raw) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    }),
    setJSON: vi.fn(async (key, value) => {
      mocks.store.set(key, JSON.stringify(value));
    }),
  },
}));

import {
  CLAVE_ESTADO_OTA,
  DIR_BUNDLES_OTA,
  URL_MANIFIESTO_OTA,
  bundleActual,
  cargarEstadoOta,
  estadoOta,
  marcarAppLista,
  restablecerEstadoOta,
  versionNativaInstalada,
} from '../src/sync/ota';
import { versionCodeDe } from '../scripts/sync-android-version.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

beforeEach(() => {
  mocks.nativo = true;
  mocks.store.clear();
  vi.clearAllMocks();
  mocks.LiveUpdate.ready.mockResolvedValue({ currentBundleId: null, previousBundleId: null, rollback: false });
  mocks.LiveUpdate.getVersionName.mockResolvedValue({ versionName: '6.0.0' });
  mocks.LiveUpdate.getVersionCode.mockResolvedValue({ versionCode: '60000' });
  mocks.LiveUpdate.getCurrentBundle.mockResolvedValue({ bundleId: null });
  restablecerEstadoOta();
});

describe('O1: config LiveUpdate en capacitor.config.json', () => {
  it('tiene publicKey RSA, readyTimeout 10 s, bloqueo de rollback y conservación del último bueno', () => {
    const config = JSON.parse(readFileSync(join(RAIZ, 'capacitor.config.json'), 'utf8'));
    const lu = config.plugins?.LiveUpdate;
    expect(lu).toBeDefined();
    expect(lu.readyTimeout).toBe(10000);
    expect(lu.autoBlockRolledBackBundles).toBe(true);
    expect(lu.autoDeleteBundles).toBe(false); // oleada APK: se conserva el último bueno y se poda a 2
    // Clave pública PEM válida (RSA 2048: DER de 294 bytes, empieza en SEQUENCE).
    expect(typeof lu.publicKey).toBe('string');
    expect(lu.publicKey.startsWith('-----BEGIN PUBLIC KEY-----')).toBe(true);
    expect(lu.publicKey.endsWith('-----END PUBLIC KEY-----')).toBe(true);
    const b64 = lu.publicKey.replace('-----BEGIN PUBLIC KEY-----', '').replace('-----END PUBLIC KEY-----', '');
    const der = Buffer.from(b64, 'base64');
    expect(der.length).toBe(294);
    expect(der[0]).toBe(0x30); // SEQUENCE (DER)
  });

  it('es modo autoalojado: sin nada de nube (sin appId, serverDomain, defaultChannel ni autoUpdateStrategy)', () => {
    const config = JSON.parse(readFileSync(join(RAIZ, 'capacitor.config.json'), 'utf8'));
    const lu = config.plugins?.LiveUpdate;
    expect(lu.appId).toBeUndefined();
    expect(lu.serverDomain).toBeUndefined();
    expect(lu.defaultChannel).toBeUndefined();
    expect(lu.autoUpdateStrategy).toBeUndefined();
  });

  it('las constantes OTA apuntan a Cloudflare Pages y a la carpeta fija del plugin', () => {
    expect(URL_MANIFIESTO_OTA).toBe('https://tienda-pro-ota.pages.dev/updates.json');
    expect(DIR_BUNDLES_OTA).toBe('_capacitor_live_update_bundles');
    expect(CLAVE_ESTADO_OTA).toBe('ota-estado');
  });
});

describe('O1: versionado nativo (script sync-android-version)', () => {
  it('versionCode = major*10000 + minor*100 + patch', () => {
    expect(versionCodeDe('6.0.0')).toBe(60000);
    expect(versionCodeDe('7.0.0')).toBe(70000);
    expect(versionCodeDe('7.1.3')).toBe(70103);
    expect(versionCodeDe('10.2.3')).toBe(100203);
  });

  it('rechaza versiones que no son x.y.z numérico', () => {
    expect(() => versionCodeDe('6.0.0-beta')).toThrow();
    expect(() => versionCodeDe('6.0')).toThrow();
    expect(() => versionCodeDe('')).toThrow();
    expect(() => versionCodeDe('x.y.z')).toThrow();
  });

  it('build.gradle está en sync con package.json', () => {
    const pkg = JSON.parse(readFileSync(join(RAIZ, 'package.json'), 'utf8'));
    const gradle = readFileSync(join(RAIZ, 'android', 'app', 'build.gradle'), 'utf8');
    expect(gradle).toContain(`versionCode ${versionCodeDe(pkg.version)}`);
    expect(gradle).toContain(`versionName "${pkg.version}"`);
    // build:cap corre el sync antes de compilar.
    expect(pkg.scripts['build:cap']).toContain('sync-android-version.mjs');
  });
});

describe('O1: marcarAppLista()', () => {
  it('llama a ready() en nativo, registra el bundle y persiste el estado', async () => {
    mocks.LiveUpdate.ready.mockResolvedValue({
      currentBundleId: '6.1.0',
      previousBundleId: null,
      rollback: false,
    });
    const r = await marcarAppLista();
    expect(mocks.LiveUpdate.ready).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ bundleActual: '6.1.0', bundleAnterior: null, huboRollback: false });
    expect(estadoOta.value.listo).toBe(true);
    expect(estadoOta.value.bundleActual).toBe('6.1.0');
    expect(estadoOta.value.huboRollback).toBe(false);
    const guardado = JSON.parse(mocks.store.get(CLAVE_ESTADO_OTA));
    expect(guardado.bundleActual).toBe('6.1.0');
    expect(guardado.listo).toBe(true);
  });

  it('registra el rollback cuando el plugin volvió solo al bundle del APK', async () => {
    mocks.LiveUpdate.ready.mockResolvedValue({
      currentBundleId: null,
      previousBundleId: '6.1.0',
      rollback: true,
    });
    const r = await marcarAppLista();
    expect(r?.huboRollback).toBe(true);
    expect(r?.bundleActual).toBeNull();
    expect(r?.bundleAnterior).toBe('6.1.0');
    expect(estadoOta.value.huboRollback).toBe(true);
    expect(estadoOta.value.bundleActual).toBeNull();
  });

  it('en web no hace nada (no llama a ready())', async () => {
    mocks.nativo = false;
    const r = await marcarAppLista();
    expect(r).toBeNull();
    expect(mocks.LiveUpdate.ready).not.toHaveBeenCalled();
    expect(estadoOta.value.listo).toBe(false);
  });

  it('si ready() falla, devuelve null y no rompe el arranque', async () => {
    mocks.LiveUpdate.ready.mockRejectedValue(new Error('plugin no disponible'));
    const r = await marcarAppLista();
    expect(r).toBeNull();
    expect(estadoOta.value.listo).toBe(false);
  });
});

describe('O1: versión nativa y bundle actual', () => {
  it('versionNativaInstalada convierte el versionCode string del plugin a número', async () => {
    const v = await versionNativaInstalada();
    expect(v).toEqual({ versionName: '6.0.0', versionCode: 60000 });
    expect(typeof v?.versionCode).toBe('number');
  });

  it('versionNativaInstalada devuelve null si el versionCode no es numérico', async () => {
    mocks.LiveUpdate.getVersionCode.mockResolvedValue({ versionCode: 'no-numérico' });
    expect(await versionNativaInstalada()).toBeNull();
  });

  it('versionNativaInstalada devuelve null en web y si el plugin falla', async () => {
    mocks.nativo = false;
    expect(await versionNativaInstalada()).toBeNull();
    mocks.nativo = true;
    mocks.LiveUpdate.getVersionCode.mockRejectedValue(new Error('sin plugin'));
    expect(await versionNativaInstalada()).toBeNull();
  });

  it('bundleActual devuelve el id del bundle o null (bundle del APK)', async () => {
    expect(await bundleActual()).toBeNull();
    mocks.LiveUpdate.getCurrentBundle.mockResolvedValue({ bundleId: '6.1.0' });
    expect(await bundleActual()).toBe('6.1.0');
    mocks.nativo = false;
    expect(await bundleActual()).toBeNull();
  });
});

describe('O1: cargarEstadoOta()', () => {
  it('carga el estado guardado y lo pone en el ref', async () => {
    mocks.store.set(
      CLAVE_ESTADO_OTA,
      JSON.stringify({
        listo: true,
        bundleActual: '6.1.0',
        bundleAnterior: null,
        huboRollback: true,
        ultimaComprobacion: '2026-12-07T12:00:00.000Z',
      })
    );
    const e = await cargarEstadoOta();
    expect(e.bundleActual).toBe('6.1.0');
    expect(e.huboRollback).toBe(true);
    expect(estadoOta.value.bundleActual).toBe('6.1.0');
  });

  it('sin nada guardado devuelve el estado inicial', async () => {
    const e = await cargarEstadoOta();
    expect(e).toMatchObject({ listo: false, bundleActual: null, huboRollback: false, ultimaComprobacion: null });
  });
});

describe('O1: main.ts confirma el bundle cuando sirve al arrancar en nativo', () => {
  it('importa confirmarBundleCuandoSirva y la llama dentro del bloque nativo, antes que StatusBar', () => {
    const main = readFileSync(join(RAIZ, 'src', 'main.ts'), 'utf8');
    // REND-96: el import es dinámico (para que fflate y el plugin de
    // LiveUpdate no pesen en el arranque web); en nativo se llama igual
    // de pronto, dentro del bloque nativo y antes que StatusBar.
    expect(main).toMatch(/import\('\.\/sync\/ota'\)/);
    const idxNativo = main.indexOf('if (esNativo())');
    const idxImport = main.indexOf("import('./sync/ota')", idxNativo);
    const idxLlamada = main.indexOf('confirmarBundleCuandoSirva({', idxNativo);
    const idxStatusBar = main.indexOf('StatusBar.setStyle', idxNativo);
    expect(idxNativo).toBeGreaterThan(-1);
    expect(idxImport).toBeGreaterThan(idxNativo);
    expect(idxLlamada).toBeGreaterThan(idxImport);
    expect(idxLlamada).toBeLessThan(idxStatusBar);
    // Pieza 14: main ya no confirma directo tras montar.
    expect(main).not.toContain('marcarAppLista();');
    // Arquitectura (CI 51483564327): la precarga de Ventas se inyecta
    // desde main; sync/ota.ts no importa vistas (ciclo stores -> ota
    // -> vista -> stores en cuanto un store dispara la comprobación).
    expect(main).toContain("precargarVentas: () => import('./views/VentasView.vue')");
    const ota = readFileSync(join(RAIZ, 'src', 'sync', 'ota.ts'), 'utf8');
    expect(ota).not.toMatch(/(?:from\s+|import\()\s*['"][^'"]*views\//);
  });
});
