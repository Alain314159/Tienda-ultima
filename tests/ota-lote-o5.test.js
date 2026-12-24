/**
 * Oleada 1, pieza 14 (frente 33, tanda A): guarda de publicación OTA,
 * doble firma del manifiesto, confirmación de arranque útil y rechecks
 * de descarga.
 *
 * La guarda y el manifiesto son script/CI: aquí se prueban con
 * manifiesto vivo simulado y directorios temporales; en CI el job
 * `ota` corre el mismo script contra el `updates.json` vivo antes de
 * empaquetar. Nada de esto prueba un teléfono real.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { generateKeyPairSync, sign as firmarCripto, verify as verificarCripto, createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';

const parPrueba = generateKeyPairSync('rsa', { modulusLength: 2048 });
const CLAVE_PUBLICA_TEST = parPrueba.publicKey.export({ type: 'spki', format: 'pem' });
const CLAVE_PRIVADA_TEST = parPrueba.privateKey.export({ type: 'pkcs8', format: 'pem' });
const sha256Node = (bytes) => createHash('sha256').update(Buffer.from(bytes)).digest('hex');
const firmar = (datos) => firmarCripto('sha256', Buffer.from(datos), parPrueba.privateKey).toString('base64');

const mocks = vi.hoisted(() => {
  const store = new Map();
  const cache = new Map();
  const data = new Map();
  const fsDe = (dir) => (dir === 'CACHE' ? cache : data);
  const aBytes = (b64) => new Uint8Array(Buffer.from(b64, 'base64'));
  const aB64 = (bytes) => Buffer.from(bytes).toString('base64');
  return {
    store,
    cache,
    data,
    nativo: true,
    LiveUpdate: {
      ready: vi.fn(async () => ({ currentBundleId: '6.1.0', previousBundleId: null, rollback: false })),
      getVersionName: vi.fn(async () => ({ versionName: '6.0.0' })),
      getVersionCode: vi.fn(async () => ({ versionCode: '60000' })),
      getCurrentBundle: vi.fn(async () => ({ bundleId: '6.1.0' })),
      setNextBundle: vi.fn(async () => {}),
      reset: vi.fn(async () => {}),
    },
    Network: { getStatus: vi.fn(async () => ({ connected: true, connectionType: 'wifi' })) },
    Filesystem: {
      writeFile: vi.fn(async ({ path, data: b64, directory }) => {
        fsDe(directory).set(path, aBytes(b64));
        return {};
      }),
      appendFile: vi.fn(async ({ path, data: b64, directory }) => {
        const m = fsDe(directory);
        m.set(path, new Uint8Array([...(m.get(path) ?? []), ...aBytes(b64)]));
        return {};
      }),
      readFile: vi.fn(async ({ path, directory }) => {
        const bytes = fsDe(directory).get(path);
        if (!bytes) throw new Error('archivo no existe: ' + path);
        return { data: aB64(bytes) };
      }),
      stat: vi.fn(async ({ path, directory }) => {
        const bytes = fsDe(directory).get(path);
        if (!bytes) throw new Error('archivo no existe: ' + path);
        return { size: bytes.length, type: 'file', ctime: 0, mtime: 0, uri: path };
      }),
      deleteFile: vi.fn(async ({ path, directory }) => {
        if (!fsDe(directory).delete(path)) throw new Error('archivo no existe: ' + path);
        return {};
      }),
    },
    Directory: { Data: 'DATA', Cache: 'CACHE' },
  };
});

vi.mock('@capawesome/capacitor-live-update', () => ({ LiveUpdate: mocks.LiveUpdate }));
vi.mock('@capacitor/network', () => ({ Network: mocks.Network }));
vi.mock('@capacitor/filesystem', () => ({ Filesystem: mocks.Filesystem, Directory: mocks.Directory }));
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
  CLAVE_DESCARGA_OTA,
  CLAVE_ESTADO_OTA,
  confirmarBundleCuandoSirva,
  descargarActualizacion,
  estadoOta,
  manifiestoCanonico,
  manifiestoCanonicoV2,
  restablecerDescargaOta,
  restablecerEstadoOta,
  validarManifiesto,
  verificarManifiesto,
} from '../src/sync/ota';
import {
  hashContenidoDist,
  decidirPublicacion,
  descargarManifiestoVivo,
  verificarPublicacionOta,
} from '../scripts/verificar-publicacion-ota.mjs';
import {
  generarManifiesto,
  manifiestoCanonico as canonicoScript,
  manifiestoCanonicoV2 as canonicoV2Script,
} from '../scripts/generar-manifiesto-ota.mjs';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const temporales = [];

function distTemporal(archivos = { 'index.html': '<html>ok</html>', 'assets/app.js': 'console.log(1)' }) {
  const dir = mkdtempSync(join(tmpdir(), 'ota-dist-'));
  temporales.push(dir);
  for (const [ruta, contenido] of Object.entries(archivos)) {
    const completa = join(dir, ruta);
    mkdirSync(join(completa, '..'), { recursive: true });
    writeFileSync(completa, contenido);
  }
  return dir;
}

function zipPrueba() {
  return zipSync({
    'index.html': strToU8('<html><body>Tienda Pro 6.1.0</body></html>'),
    'assets/app.js': strToU8('console.log("6.1.0");'),
  });
}

function manifiestoBase(zipBytes, extra = {}) {
  const m = {
    version: '6.1.0',
    bundleId: '6.1.0',
    url: 'https://tienda-pro-ota.pages.dev/bundle-6.1.0.zip',
    sha256: sha256Node(zipBytes),
    signature: firmar(zipBytes),
    size: zipBytes.length,
    minNativeVersion: '6.0.0',
    minNativeVersionCode: 60000,
    dexieSchemaVersion: 17,
    publishedAt: '2026-12-23T12:00:00.000Z',
    ...extra,
  };
  m.manifestSignature = firmar(manifiestoCanonico(m));
  if (m.contenidoSha256) m.manifestSignatureV2 = firmar(manifiestoCanonicoV2(m));
  return m;
}

let zipBytes;
let manifiesto;

beforeEach(() => {
  mocks.nativo = true;
  mocks.store.clear();
  mocks.cache.clear();
  mocks.data.clear();
  vi.clearAllMocks();
  mocks.LiveUpdate.ready.mockResolvedValue({ currentBundleId: '6.1.0', previousBundleId: null, rollback: false });
  mocks.LiveUpdate.getVersionName.mockResolvedValue({ versionName: '6.0.0' });
  mocks.LiveUpdate.getVersionCode.mockResolvedValue({ versionCode: '60000' });
  mocks.LiveUpdate.getCurrentBundle.mockResolvedValue({ bundleId: null });
  mocks.Network.getStatus.mockResolvedValue({ connected: true, connectionType: 'wifi' });
  restablecerEstadoOta();
  restablecerDescargaOta();
  zipBytes = zipPrueba();
  manifiesto = manifiestoBase(zipBytes);
});

afterEach(() => {
  vi.unstubAllGlobals();
  while (temporales.length) rmSync(temporales.pop(), { recursive: true, force: true });
});

describe('A1: hash de contenido del dist', () => {
  it('es estable ante fechas y cambia con un byte, un renombre o un archivo más', () => {
    const dir = distTemporal();
    const h1 = hashContenidoDist(dir);
    const pasado = new Date('2020-01-01T00:00:00Z');
    utimesSync(join(dir, 'index.html'), pasado, pasado);
    expect(hashContenidoDist(dir)).toBe(h1);

    writeFileSync(join(dir, 'assets/app.js'), 'console.log(2)');
    expect(hashContenidoDist(dir)).not.toBe(h1);

    const dir2 = distTemporal({ 'index.html': '<html>ok</html>', 'assets/otro.js': 'console.log(1)' });
    expect(hashContenidoDist(dir2)).not.toBe(h1);

    const dir3 = distTemporal({
      'index.html': '<html>ok</html>',
      'assets/app.js': 'console.log(1)',
      'extra.txt': 'x',
    });
    expect(hashContenidoDist(dir3)).not.toBe(h1);
    expect(hashContenidoDist(distTemporal())).toBe(h1);
  });
});

describe('A1: decidirPublicacion', () => {
  it('sin manifiesto vivo o con vivo menor: publica', () => {
    expect(decidirPublicacion({ versionNueva: '7.2.1', contenidoSha256: HASH_A, manifiestoVivo: null })).toEqual({
      publicar: true,
      motivo: 'sin-manifiesto-vivo',
    });
    expect(
      decidirPublicacion({
        versionNueva: '7.2.1',
        contenidoSha256: HASH_A,
        manifiestoVivo: { version: '7.2.0', contenidoSha256: HASH_B },
      }).publicar
    ).toBe(true);
  });

  it('misma versión y mismo contenido: no republica (idempotente)', () => {
    expect(
      decidirPublicacion({
        versionNueva: '7.2.1',
        contenidoSha256: HASH_A,
        manifiestoVivo: { version: '7.2.1', contenidoSha256: HASH_A.toUpperCase() },
      })
    ).toEqual({ publicar: false, motivo: 'mismo-contenido' });
  });

  it('marcar urgente la misma versión y contenido sí republica el manifiesto', () => {
    expect(
      decidirPublicacion({
        versionNueva: '7.2.1',
        contenidoSha256: HASH_A,
        manifiestoVivo: { version: '7.2.1', contenidoSha256: HASH_A, urgente: false },
        urgente: true,
      })
    ).toEqual({ publicar: true, motivo: 'urgente-mismo-contenido' });
    // Ya urgente en vivo: idempotente, no republica.
    expect(
      decidirPublicacion({
        versionNueva: '7.2.1',
        contenidoSha256: HASH_A,
        manifiestoVivo: { version: '7.2.1', contenidoSha256: HASH_A, urgente: true },
        urgente: true,
      })
    ).toEqual({ publicar: false, motivo: 'mismo-contenido' });
  });

  it('misma versión y contenido distinto o manifiesto viejo sin hash: falla exigiendo bump', () => {
    const mensaje =
      'El contenido cambió pero la versión sigue en 7.2.1: sube la versión en package.json antes de publicar';
    expect(() =>
      decidirPublicacion({
        versionNueva: '7.2.1',
        contenidoSha256: HASH_A,
        manifiestoVivo: { version: '7.2.1', contenidoSha256: HASH_B },
      })
    ).toThrow(mensaje);
    expect(() =>
      decidirPublicacion({ versionNueva: '7.2.1', contenidoSha256: HASH_A, manifiestoVivo: { version: '7.2.1' } })
    ).toThrow(mensaje);
  });

  it('vivo mayor: falla, nunca degrada; vivo inválido también', () => {
    expect(() =>
      decidirPublicacion({
        versionNueva: '7.2.1',
        contenidoSha256: HASH_A,
        manifiestoVivo: { version: '7.3.0', contenidoSha256: HASH_A },
      })
    ).toThrow(/más nuevo/);
    expect(() =>
      decidirPublicacion({ versionNueva: '7.2.1', contenidoSha256: HASH_A, manifiestoVivo: { version: 'x' } })
    ).toThrow(/no se publica/);
  });
});

describe('A1: manifiesto vivo (fetch simulado)', () => {
  const respuesta = (status, datos) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (datos instanceof Error) throw datos;
      return datos;
    },
  });

  it('descarga con cache-bust y 404 significa primera publicación', async () => {
    const urls = [];
    const fetchImpl = vi.fn(async (url) => {
      urls.push(url);
      return respuesta(404, {});
    });
    expect(await descargarManifiestoVivo('https://ejemplo.test/updates.json', fetchImpl)).toBeNull();
    expect(urls[0]).toMatch(/^https:\/\/ejemplo\.test\/updates\.json\?guard=\d+$/);

    const dir = distTemporal();
    const r = await verificarPublicacionOta({
      dist: dir,
      versionNueva: '7.2.1',
      url: 'https://ejemplo.test/updates.json',
      fetchImpl,
    });
    expect(r.publicar).toBe(true);
    expect(r.contenidoSha256).toBe(hashContenidoDist(dir));
  });

  it('error de red, HTTP 500 o manifiesto inválido: no publica', async () => {
    await expect(
      descargarManifiestoVivo('https://ejemplo.test/updates.json', async () => {
        throw new Error('sin red');
      })
    ).rejects.toThrow(/no se publica/);
    await expect(
      descargarManifiestoVivo('https://ejemplo.test/updates.json', async () => respuesta(500, {}))
    ).rejects.toThrow(/HTTP 500/);
    await expect(
      descargarManifiestoVivo('https://ejemplo.test/updates.json', async () => respuesta(200, new Error('json')))
    ).rejects.toThrow(/no es JSON/);
    await expect(
      descargarManifiestoVivo('https://ejemplo.test/updates.json', async () =>
        respuesta(200, { version: '7.2.1', contenidoSha256: 'xyz' })
      )
    ).rejects.toThrow(/contenidoSha256 inválido/);
  });
});

describe('A1: doble firma del manifiesto', () => {
  it('el generador firma v1 y v2; el cliente nuevo verifica ambas y el viejo ignora lo nuevo', async () => {
    const dir = distTemporal();
    const zipRuta = join(dir, 'bundle.zip');
    writeFileSync(zipRuta, zipBytes);
    const m = generarManifiesto({
      version: '6.1.0',
      versionCode: 60100,
      minNativeVersion: '6.0.0',
      minNativeVersionCode: 60000,
      dexieSchemaVersion: 17,
      urlBase: 'https://tienda-pro-ota.pages.dev',
      zipRuta,
      distRuta: dir,
      firmaBase64: firmar(zipBytes),
      clavePrivadaPem: CLAVE_PRIVADA_TEST,
    });
    expect(m.contenidoSha256).toBe(hashContenidoDist(dir));
    expect(m.manifestSignature).toBeTruthy();
    expect(m.manifestSignatureV2).toBeTruthy();
    // Canónicos de script y cliente idénticos byte a byte.
    expect(canonicoScript(m)).toBe(manifiestoCanonico(m));
    expect(canonicoV2Script(m)).toBe(manifiestoCanonicoV2(m));

    const validado = validarManifiesto(m);
    expect(validado?.contenidoSha256).toBe(m.contenidoSha256);
    expect(await verificarManifiesto(validado, CLAVE_PUBLICA_TEST)).toBe(true);

    // Cliente viejo: solo conoce la v1 e ignora campos desconocidos.
    const okViejo = verificarCripto(
      'sha256',
      Buffer.from(manifiestoCanonico(m), 'utf8'),
      parPrueba.publicKey,
      Buffer.from(m.manifestSignature, 'base64')
    );
    expect(okViejo).toBe(true);
  });

  it('contenido manipulado o v2 ausente: el cliente nuevo rechaza; manifiesto viejo solo v1 sigue válido', async () => {
    const nuevo = manifiestoBase(zipBytes, { contenidoSha256: HASH_A });
    expect(await verificarManifiesto(validarManifiesto(nuevo), CLAVE_PUBLICA_TEST)).toBe(true);

    const manipulado = { ...nuevo, contenidoSha256: HASH_B };
    expect(await verificarManifiesto(validarManifiesto(manipulado), CLAVE_PUBLICA_TEST)).toBe(false);

    const sinV2 = { ...nuevo };
    delete sinV2.manifestSignatureV2;
    expect(validarManifiesto(sinV2)).toBeNull();

    const viejo = manifiestoBase(zipBytes);
    expect(viejo.contenidoSha256).toBeUndefined();
    expect(await verificarManifiesto(validarManifiesto(viejo), CLAVE_PUBLICA_TEST)).toBe(true);
  });
});

describe('A2: confirmarBundleCuandoSirva', () => {
  const senal =
    (fallosCarga = [], ms = 1200) =>
    async () => ({ ok: fallosCarga.length === 0, fallosCarga, ms });
  const ventasOk = async () => ({});
  const sembrarSaludPrevia = (fallosCarga) =>
    mocks.store.set(CLAVE_ESTADO_OTA, JSON.stringify({ saludPrevia: { version: '6.1.0', fallosCarga } }));

  it('arranque limpio + Ventas carga: ready, ultimoBueno y tiempo guardados', async () => {
    const r = await confirmarBundleCuandoSirva({ esperarArranque: senal([], 1234), precargarVentas: ventasOk });
    expect(r).toMatchObject({ confirmado: true, motivo: 'ok', arranqueMs: 1234 });
    expect(mocks.LiveUpdate.ready).toHaveBeenCalledTimes(1);
    expect(estadoOta.value.ultimoBueno).toBe('6.1.0');
    expect(estadoOta.value.ultimoArranqueMs).toBe(1234);
    expect(estadoOta.value.salud).toBe('ok');
  });

  it('fallos idénticos a los previos: se confirma igual', async () => {
    sembrarSaludPrevia(['ventas']);
    const r = await confirmarBundleCuandoSirva({ esperarArranque: senal(['ventas']), precargarVentas: ventasOk });
    expect(r).toMatchObject({ confirmado: true, motivo: 'fallos-identicos' });
    expect(mocks.LiveUpdate.ready).toHaveBeenCalledTimes(1);
  });

  it('fallo nuevo al cargar: NO se llama ready (el plugin revierte)', async () => {
    sembrarSaludPrevia(['ventas']);
    const r = await confirmarBundleCuandoSirva({
      esperarArranque: senal(['ventas', 'productos']),
      precargarVentas: ventasOk,
    });
    expect(r).toMatchObject({ confirmado: false, motivo: 'fallo-arranque' });
    expect(mocks.LiveUpdate.ready).not.toHaveBeenCalled();
    expect(estadoOta.value.salud).toBe('fallo');
  });

  it('chunk de Ventas roto: NO se llama ready', async () => {
    const r = await confirmarBundleCuandoSirva({
      esperarArranque: senal([]),
      precargarVentas: async () => {
        throw new Error('chunk roto');
      },
    });
    expect(r).toMatchObject({ confirmado: false, motivo: 'fallo-ventas' });
    expect(mocks.LiveUpdate.ready).not.toHaveBeenCalled();
    expect(estadoOta.value.salud).toBe('fallo');
  });

  it('P2-6: tope interno SIN señal alguna: NO se confirma (bundle que ni montó)', async () => {
    const nunca = () => new Promise(() => {});
    const r = await confirmarBundleCuandoSirva({ esperarArranque: nunca, precargarVentas: nunca, timeoutMs: 20 });
    expect(r).toMatchObject({ confirmado: false, motivo: 'sin-confirmar' });
    expect(mocks.LiveUpdate.ready).not.toHaveBeenCalled();
    expect(estadoOta.value.salud).toBe('sin-confirmar');
  });

  it('P2-6: tope con señal parcial (Ventas cargó, arranque lento): sí se confirma', async () => {
    const nunca = () => new Promise(() => {});
    const r = await confirmarBundleCuandoSirva({ esperarArranque: nunca, precargarVentas: ventasOk, timeoutMs: 20 });
    expect(r).toMatchObject({ confirmado: true, motivo: 'sin-confirmar' });
    expect(mocks.LiveUpdate.ready).toHaveBeenCalledTimes(1);
    expect(estadoOta.value.salud).toBe('sin-confirmar');
  });

  it('P2-6: tope con señal parcial (arranque útil, Ventas lento): sí se confirma', async () => {
    const nunca = () => new Promise(() => {});
    const r = await confirmarBundleCuandoSirva({ esperarArranque: senal([]), precargarVentas: nunca, timeoutMs: 20 });
    expect(r).toMatchObject({ confirmado: true, motivo: 'sin-confirmar' });
    expect(mocks.LiveUpdate.ready).toHaveBeenCalledTimes(1);
    expect(estadoOta.value.salud).toBe('sin-confirmar');
  });
});

describe('A3: rechecks de descarga', () => {
  it('ya instalada: no gasta datos y devuelve actualizado', async () => {
    mocks.LiveUpdate.getCurrentBundle.mockResolvedValue({ bundleId: '6.1.0' });
    const fetchImpl = vi.fn(async () => {
      throw new Error('no debería descargar');
    });
    vi.stubGlobal('fetch', fetchImpl);
    const r = await descargarActualizacion(manifiesto, { clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(r).toMatchObject({ ok: false, motivo: 'actualizado' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('pisos: esquema nuevo y APK viejo se rechazan antes de descargar', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('no debería descargar');
      })
    );
    const esquema = manifiestoBase(zipBytes, { dexieSchemaVersion: 18 });
    expect(await descargarActualizacion(esquema, { clavePublicaPem: CLAVE_PUBLICA_TEST })).toMatchObject({
      ok: false,
      motivo: 'esquema-nuevo',
    });
    const apkViejo = manifiestoBase(zipBytes, { minNativeVersion: '7.0.0', minNativeVersionCode: 70000 });
    expect(await descargarActualizacion(apkViejo, { clavePublicaPem: CLAVE_PUBLICA_TEST })).toMatchObject({
      ok: false,
      motivo: 'apk-viejo',
    });
  });

  it('reanudación con sha cambiado: descarta el parcial y empieza de cero', async () => {
    mocks.store.set(
      CLAVE_DESCARGA_OTA,
      JSON.stringify({
        bundleId: '6.1.0',
        version: '6.1.0',
        url: manifiesto.url,
        sha256: HASH_A,
        signature: manifiesto.signature,
        descargado: 10,
        total: manifiesto.size,
      })
    );
    mocks.cache.set('ota-parcial-6.1.0.zip', new Uint8Array(10));
    const rangos = [];
    vi.stubGlobal('fetch', async (url, opciones = {}) => {
      rangos.push(opciones.headers?.Range);
      return {
        ok: true,
        status: 206,
        arrayBuffer: async () => zipBytes.buffer.slice(zipBytes.byteOffset, zipBytes.byteOffset + zipBytes.byteLength),
      };
    });
    const r = await descargarActualizacion(manifiesto, { clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(r).toEqual({ ok: true, bundleId: '6.1.0' });
    expect(rangos[0]).toMatch(/^bytes=0-/);
  });

  it('al instalar guarda la salud previa para comparar al arrancar', async () => {
    mocks.store.set(CLAVE_ESTADO_OTA, JSON.stringify({ ultimosFallosCarga: ['ventas'] }));
    const { cargarEstadoOta } = await import('../src/sync/ota');
    await cargarEstadoOta();
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      status: 206,
      arrayBuffer: async () => zipBytes.buffer.slice(zipBytes.byteOffset, zipBytes.byteOffset + zipBytes.byteLength),
    }));
    const r = await descargarActualizacion(manifiesto, { clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(r.ok).toBe(true);
    expect(estadoOta.value.saludPrevia).toEqual({ version: '6.1.0', fallosCarga: ['ventas'] });
  });
});
