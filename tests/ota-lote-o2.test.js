/**
 * Lote O2 (OTA): manifiesto, descarga reanudable, verificación e instalación.
 *
 * - `compararVersiones` y `validarManifiesto` (puros).
 * - `comprobarActualizacion`: disponible / actualizado / esquema-nuevo
 *   (REGLA DURA: el bundle nunca sube el esquema Dexie) / apk-viejo /
 *   sin-internet / manifiesto-invalido / red / throttle de 6 h.
 * - `descargarActualizacion`: por trozos con Range (3 trozos en el zip
 *   de prueba, ~600 KiB), pausa y reanudación, corte de red y reanudación,
 *   servidor sin Range (HTTP 200 → archivo entero), datos móviles
 *   (pregunta / permitir / rechazar), verificación SHA-256 + firma RSA,
 *   instalación en la carpeta del plugin + `setNextBundle`.
 * - `instalarBundle`, `volverVersionApk`, `comprobarEnSegundoPlano`.
 *
 * La red es un servidor falso (fetch stubbeado) con soporte de Range.
 * La firma RSA se hace con una llave de PRUEBA generada aquí (la real
 * solo vive en el secreto de GitHub); `descargarActualizacion` acepta
 * `clavePublicaPem` solo para eso. El Filesystem es un Map en memoria.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { generateKeyPairSync, sign as firmarCripto, createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync, strToU8 } from 'fflate';

// ---------- Llave RSA de prueba (NO es la real) ----------
const parPrueba = generateKeyPairSync('rsa', { modulusLength: 2048 });
const CLAVE_PUBLICA_TEST = parPrueba.publicKey.export({ type: 'spki', format: 'pem' });
function firmarZip(bytes) {
  return firmarCripto('sha256', Buffer.from(bytes), parPrueba.privateKey).toString('base64');
}
function sha256Node(bytes) {
  return createHash('sha256').update(Buffer.from(bytes)).digest('hex');
}

// ---------- Zip de prueba (~600 KiB, 3 trozos de 256 KiB) ----------
function zipPrueba() {
  return zipSync({
    'index.html': strToU8('<html><body>Tienda Pro 6.1.0</body></html>'),
    'assets/app.js': strToU8('console.log("6.1.0");'),
    'assets/grande.bin': randomBytes(600 * 1024),
  });
}

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---------- Mocks ----------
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
    conexion: 'wifi',
    LiveUpdate: {
      ready: vi.fn(async () => ({ currentBundleId: null, previousBundleId: null, rollback: false })),
      getVersionName: vi.fn(async () => ({ versionName: '6.0.0' })),
      getVersionCode: vi.fn(async () => ({ versionCode: '60000' })),
      getCurrentBundle: vi.fn(async () => ({ bundleId: null })),
      setNextBundle: vi.fn(async () => {}),
      reload: vi.fn(async () => {}),
      reset: vi.fn(async () => {}),
    },
    Network: {
      getStatus: vi.fn(async () => ({ connected: true, connectionType: 'wifi' })),
    },
    Filesystem: {
      writeFile: vi.fn(async ({ path, data: b64, directory }) => {
        fsDe(directory).set(path, aBytes(b64));
        return {};
      }),
      appendFile: vi.fn(async ({ path, data: b64, directory }) => {
        const m = fsDe(directory);
        const prev = m.get(path) ?? new Uint8Array(0);
        const nuevo = new Uint8Array(prev.length + aBytes(b64).length);
        nuevo.set(prev, 0);
        nuevo.set(aBytes(b64), prev.length);
        m.set(path, nuevo);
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
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: mocks.Filesystem,
  Directory: mocks.Directory,
}));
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
  CLAVE_DESCARGA_OTA,
  CLAVE_ESTADO_OTA,
  CLAVE_MANIFIESTO_OTA,
  CLAVE_PUBLICA_OTA,
  CLAVE_RECHAZADO_OTA,
  TAMANO_TROZO_OTA,
  URL_MANIFIESTO_OTA,
  base64ABytes,
  bytesABase64,
  bundleActual,
  cargarEstadoOta,
  comprobarActualizacion,
  comprobarEnSegundoPlano,
  compararVersiones,
  descargarActualizacion,
  estadoOta,
  fueRechazadoDatos,
  guardarPreguntarAntesDatosMoviles,
  instalarBundle,
  marcarAppLista,
  pausarDescarga,
  pemADer,
  reanudarDescarga,
  rechazarDescargaDatos,
  restablecerDescargaOta,
  restablecerEstadoOta,
  sha256Hex,
  tipoConexion,
  validarManifiesto,
  manifiestoCanonico,
  manifiestoCanonicoV2,
  manifiestoCanonicoV3,
  verificarManifiesto,
  verificarZip,
  versionInstalada,
  volverVersionApk,
} from '../src/sync/ota';

// ---------- Servidor falso (fetch) ----------
const servidor = {
  manifiesto: null,
  zip: null,
  sinRango: false,
  cortarDespuesDe: Infinity,
  servidos: 0,
  errorManifiesto: null, // 'http404' | 'red' | null
};

function respuesta(status, body, esJson = false) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => (esJson ? body : JSON.parse(body)),
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
  };
}

async function fetchFalso(url, opciones = {}) {
  if (url === URL_MANIFIESTO_OTA) {
    if (servidor.errorManifiesto === 'red') throw new Error('red caída');
    if (servidor.errorManifiesto === 'http404' || !servidor.manifiesto) return respuesta(404, '{}', true);
    return respuesta(200, servidor.manifiesto, true);
  }
  if (servidor.zip === null) return respuesta(404, '{}', true);
  const rango = opciones.headers?.Range;
  const m = typeof rango === 'string' ? /^bytes=(\d+)-(\d+)$/.exec(rango) : null;
  if (servidor.sinRango || !m) {
    // Sin Range: archivo entero (HTTP 200).
    servidor.servidos += servidor.zip.length;
    return respuesta(200, servidor.zip);
  }
  const inicio = Number(m[1]);
  const fin = Math.min(Number(m[2]), servidor.zip.length - 1);
  if (servidor.servidos + (fin - inicio + 1) > servidor.cortarDespuesDe) {
    throw new Error('red cortada a mitad');
  }
  const trozo = servidor.zip.slice(inicio, fin + 1);
  servidor.servidos += trozo.length;
  return respuesta(206, trozo);
}

function firmarManifiesto(m) {
  m.manifestSignature = firmarCripto(
    'sha256',
    Buffer.from(manifiestoCanonico(m), 'utf8'),
    parPrueba.privateKey
  ).toString('base64');
  return m;
}

function manifiestoUrgente(m) {
  const urgente = { ...m, urgente: true };
  urgente.manifestSignatureV3 = firmarCripto(
    'sha256',
    Buffer.from(manifiestoCanonicoV3(urgente), 'utf8'),
    parPrueba.privateKey
  ).toString('base64');
  return urgente;
}

function manifiestoBase(zipBytes) {
  const m = {
    version: '6.1.0',
    bundleId: '6.1.0',
    url: 'https://tienda-pro-ota.pages.dev/bundle-6.1.0.zip',
    sha256: sha256Node(zipBytes),
    signature: firmarZip(zipBytes),
    size: zipBytes.length,
    minNativeVersion: '6.0.0',
    minNativeVersionCode: 60000,
    dexieSchemaVersion: 17,
    publishedAt: '2026-12-07T12:00:00.000Z',
    notes: 'Prueba',
  };
  m.manifestSignature = firmarCripto(
    'sha256',
    Buffer.from(manifiestoCanonico(m), 'utf8'),
    parPrueba.privateKey
  ).toString('base64');
  return m;
}

let zipBytes;
let manifiesto;

beforeEach(async () => {
  mocks.nativo = true;
  mocks.conexion = 'wifi';
  mocks.store.clear();
  mocks.cache.clear();
  mocks.data.clear();
  vi.clearAllMocks();
  mocks.Network.getStatus.mockImplementation(async () => ({
    connected: mocks.conexion !== 'none',
    connectionType: mocks.conexion,
  }));
  mocks.LiveUpdate.ready.mockResolvedValue({ currentBundleId: null, previousBundleId: null, rollback: false });
  mocks.LiveUpdate.getVersionName.mockResolvedValue({ versionName: '6.0.0' });
  mocks.LiveUpdate.getVersionCode.mockResolvedValue({ versionCode: '60000' });
  mocks.LiveUpdate.getCurrentBundle.mockResolvedValue({ bundleId: null });
  restablecerEstadoOta();
  restablecerDescargaOta();
  await cargarEstadoOta();
  zipBytes = zipPrueba();
  manifiesto = manifiestoBase(zipBytes);
  servidor.manifiesto = manifiesto;
  servidor.zip = zipBytes;
  servidor.sinRango = false;
  servidor.cortarDespuesDe = Infinity;
  servidor.servidos = 0;
  servidor.errorManifiesto = null;
  vi.stubGlobal('fetch', fetchFalso);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('O2: compararVersiones', () => {
  it('compara numérico, no lexicográfico', () => {
    expect(compararVersiones('6.0.0', '6.1.0')).toBe(-1);
    expect(compararVersiones('6.1.0', '6.0.0')).toBe(1);
    expect(compararVersiones('6.1.0', '6.1.0')).toBe(0);
    expect(compararVersiones('7.0.0', '6.9.9')).toBe(1);
    expect(compararVersiones('6.0.10', '6.0.9')).toBe(1);
    expect(compararVersiones('6.0.9', '6.0.10')).toBe(-1);
  });

  it('lanza si no es x.y.z numérico', () => {
    expect(() => compararVersiones('6.0', '6.0.0')).toThrow();
    expect(() => compararVersiones('6.0.0-beta', '6.0.0')).toThrow();
    expect(() => compararVersiones('', '6.0.0')).toThrow();
  });
});

describe('O2: validarManifiesto', () => {
  it('acepta un manifiesto completo (sha256 en minúscula)', () => {
    const m = validarManifiesto({ ...manifiesto, sha256: manifiesto.sha256.toUpperCase() });
    expect(m).not.toBeNull();
    expect(m?.version).toBe('6.1.0');
    expect(m?.sha256).toBe(manifiesto.sha256);
  });

  it('rechaza lo que venga incompleto o con tipos raros', () => {
    expect(validarManifiesto(null)).toBeNull();
    expect(validarManifiesto('texto')).toBeNull();
    expect(validarManifiesto({ ...manifiesto, version: '6.1' })).toBeNull();
    expect(validarManifiesto({ ...manifiesto, sha256: 'xyz' })).toBeNull();
    expect(validarManifiesto({ ...manifiesto, sha256: 'a'.repeat(64) })).not.toBeNull();
    expect(validarManifiesto({ ...manifiesto, size: 0 })).toBeNull();
    expect(validarManifiesto({ ...manifiesto, size: '100' })).toBeNull();
    expect(validarManifiesto({ ...manifiesto, url: 'no-es-url' })).toBeNull();
    expect(validarManifiesto({ ...manifiesto, dexieSchemaVersion: '16' })).toBeNull();
    expect(validarManifiesto({ ...manifiesto, signature: '' })).toBeNull();
    const sinCampo = { ...manifiesto };
    delete sinCampo.bundleId;
    expect(validarManifiesto(sinCampo)).toBeNull();
  });
});

describe('O2: tipoConexion', () => {
  it('devuelve lo que dice @capacitor/network', async () => {
    mocks.conexion = 'wifi';
    expect(await tipoConexion()).toBe('wifi');
    mocks.conexion = 'cellular';
    expect(await tipoConexion()).toBe('cellular');
    mocks.conexion = 'none';
    expect(await tipoConexion()).toBe('none');
  });
});

describe('O2: comprobarActualizacion', () => {
  it('en web no comprueba nada', async () => {
    mocks.nativo = false;
    expect(await comprobarActualizacion({ clavePublicaPem: CLAVE_PUBLICA_TEST })).toMatchObject({
      disponible: false,
      motivo: 'web',
    });
  });

  it('sin internet no pide el manifiesto', async () => {
    mocks.conexion = 'none';
    const c = await comprobarActualizacion({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(c).toMatchObject({ disponible: false, motivo: 'sin-internet' });
  });

  it('encuentra la 6.1.0 cuando la instalada es la 6.0.0 del APK', async () => {
    const c = await comprobarActualizacion({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(c.disponible).toBe(true);
    expect(c.manifiesto?.version).toBe('6.1.0');
    expect(c.tipoConexion).toBe('wifi');
    expect(estadoOta.value.disponible).toBe(true);
    expect(estadoOta.value.versionDisponible).toBe('6.1.0');
    expect(estadoOta.value.ultimaComprobacion).not.toBeNull();
  });

  it('no ofrece nada si la instalada ya es la del manifiesto', async () => {
    mocks.LiveUpdate.getVersionName.mockResolvedValue({ versionName: '6.1.0' });
    const c = await comprobarActualizacion({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(c).toMatchObject({ disponible: false, motivo: 'actualizado' });
  });

  it('compara contra el bundle OTA en uso, no contra el APK', async () => {
    mocks.LiveUpdate.getCurrentBundle.mockResolvedValue({ bundleId: '6.1.0' });
    const c = await comprobarActualizacion({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(c).toMatchObject({ disponible: false, motivo: 'actualizado' });
    servidor.manifiesto = firmarManifiesto({
      ...manifiesto,
      version: '6.2.0',
      bundleId: '6.2.0',
      url: 'https://tienda-pro-ota.pages.dev/bundle-6.2.0.zip',
    });
    const c2 = await comprobarActualizacion({ forzar: true, clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(c2.disponible).toBe(true);
    expect(c2.manifiesto?.version).toBe('6.2.0');
  });

  it('REGLA DURA: si el bundle sube el esquema Dexie, no se ofrece (hace falta APK)', async () => {
    servidor.manifiesto = firmarManifiesto({ ...manifiesto, dexieSchemaVersion: 18 });
    const c = await comprobarActualizacion({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(c).toMatchObject({ disponible: false, motivo: 'esquema-nuevo' });
  });

  it('si el APK es demasiado viejo para el bundle, no se ofrece (hace falta APK)', async () => {
    servidor.manifiesto = firmarManifiesto({ ...manifiesto, minNativeVersionCode: 70000 });
    const c = await comprobarActualizacion({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(c).toMatchObject({ disponible: false, motivo: 'apk-viejo' });
  });

  it('manifiesto inválido o red caída se devuelven como motivo, no lanzan', async () => {
    servidor.manifiesto = { version: '6.1' };
    expect(await comprobarActualizacion({ clavePublicaPem: CLAVE_PUBLICA_TEST })).toMatchObject({
      disponible: false,
      motivo: 'manifiesto-invalido',
    });
    servidor.manifiesto = manifiesto;
    servidor.errorManifiesto = 'red';
    expect(await comprobarActualizacion({ forzar: true, clavePublicaPem: CLAVE_PUBLICA_TEST })).toMatchObject({
      disponible: false,
      motivo: 'red',
    });
    servidor.errorManifiesto = 'http404';
    expect(await comprobarActualizacion({ forzar: true, clavePublicaPem: CLAVE_PUBLICA_TEST })).toMatchObject({
      disponible: false,
      motivo: 'red',
    });
  });

  it('dentro de las 6 h no vuelve a pedir el manifiesto (usa lo guardado)', async () => {
    const c1 = await comprobarActualizacion({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(c1.disponible).toBe(true);
    servidor.manifiesto = firmarManifiesto({
      ...manifiesto,
      version: '9.9.9',
      bundleId: '9.9.9',
      url: 'https://tienda-pro-ota.pages.dev/bundle-9.9.9.zip',
    });
    const c2 = await comprobarActualizacion({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(c2).toMatchObject({ disponible: true, motivo: 'reciente' });
    expect(c2.manifiesto?.version).toBe('6.1.0');
    const c3 = await comprobarActualizacion({ forzar: true, clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(c3.manifiesto?.version).toBe('9.9.9');
  });
});

describe('O2: verificación (SHA-256 + firma RSA)', () => {
  it('sha256Hex coincide con Node', async () => {
    const bytes = new TextEncoder().encode('Tienda Pro');
    expect(await sha256Hex(bytes)).toBe(sha256Node(bytes));
  });

  it('bytesABase64 / base64ABytes son inversos (zip de 600 KiB)', () => {
    const b64 = bytesABase64(zipBytes);
    const vuelta = base64ABytes(b64);
    expect(vuelta.length).toBe(zipBytes.length);
    expect(Buffer.from(vuelta).equals(Buffer.from(zipBytes))).toBe(true);
  });

  it('pemADer acepta el PEM y rechaza basura', () => {
    expect(pemADer(CLAVE_PUBLICA_TEST)).not.toBeNull();
    expect(pemADer(CLAVE_PUBLICA_TEST)?.length).toBeGreaterThan(200);
    expect(pemADer('no-es-un-pem')).toBeNull();
    expect(pemADer('')).toBeNull();
  });

  it('verifica un zip bien firmado con su SHA-256', async () => {
    expect(await verificarZip(zipBytes, manifiesto.sha256, manifiesto.signature, CLAVE_PUBLICA_TEST)).toBe(true);
  });

  it('rechaza SHA-256 wrong, firma de otra llave y zip alterado', async () => {
    expect(await verificarZip(zipBytes, '0'.repeat(64), manifiesto.signature, CLAVE_PUBLICA_TEST)).toBe(false);
    const otra = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const firmaOtra = firmarCripto('sha256', Buffer.from(zipBytes), otra.privateKey).toString('base64');
    expect(await verificarZip(zipBytes, manifiesto.sha256, firmaOtra, CLAVE_PUBLICA_TEST)).toBe(false);
    const alterado = new Uint8Array(zipBytes);
    alterado[alterado.length - 1] ^= 0xff;
    expect(await verificarZip(alterado, manifiesto.sha256, manifiesto.signature, CLAVE_PUBLICA_TEST)).toBe(false);
    expect(await verificarZip(zipBytes, manifiesto.sha256, '!!!no-base64!!!', CLAVE_PUBLICA_TEST)).toBe(false);
  });

  it('la clave pública del código coincide con capacitor.config.json (que no se desvíen)', () => {
    const config = JSON.parse(readFileSync(join(RAIZ, 'capacitor.config.json'), 'utf8'));
    expect(CLAVE_PUBLICA_OTA).toBe(config.plugins.LiveUpdate.publicKey);
  });
});

describe('O2: descargarActualizacion', () => {
  it('descarga por trozos, verifica, instala y marca el bundle para el próximo arranque', async () => {
    const progresos = [];
    const r = await descargarActualizacion(manifiesto, {
      clavePublicaPem: CLAVE_PUBLICA_TEST,
      onProgress: (p) => progresos.push(p),
    });
    expect(r).toEqual({ ok: true, bundleId: '6.1.0' });
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledWith({ bundleId: '6.1.0' });
    // 3 trozos (600 KiB / 256 KiB) y progreso hasta el 100%.
    expect(progresos.length).toBeGreaterThanOrEqual(3);
    expect(progresos[progresos.length - 1].porcentaje).toBe(100);
    expect(progresos[progresos.length - 1].descargado).toBe(manifiesto.size);
    // Archivos instalados en la carpeta del plugin (Directory.Data).
    expect(mocks.data.has('_capacitor_live_update_bundles/6.1.0/index.html')).toBe(true);
    expect(mocks.data.has('_capacitor_live_update_bundles/6.1.0/assets/app.js')).toBe(true);
    // Parcial y estado de descarga borrados; estado actualizado.
    expect(mocks.cache.has('ota-parcial-6.1.0.zip')).toBe(false);
    expect(mocks.store.has(CLAVE_DESCARGA_OTA)).toBe(false);
    expect(estadoOta.value.bundleActual).toBe('6.1.0');
    expect(estadoOta.value.disponible).toBe(false);
    expect(estadoOta.value.descargando).toBe(false);
  });

  it('pausa tras el primer trozo y reanuda donde quedó (no desde cero)', async () => {
    let pausado = false;
    const r1 = await descargarActualizacion(manifiesto, {
      clavePublicaPem: CLAVE_PUBLICA_TEST,
      onProgress: (p) => {
        if (!pausado && p.descargado >= TAMANO_TROZO_OTA) {
          pausado = true;
          pausarDescarga();
        }
      },
    });
    expect(r1).toMatchObject({ ok: false, motivo: 'pausado' });
    const estado = JSON.parse(mocks.store.get(CLAVE_DESCARGA_OTA));
    expect(estado.descargado).toBeGreaterThanOrEqual(TAMANO_TROZO_OTA);
    expect(estado.descargado).toBeLessThan(manifiesto.size);
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
    // Reanudar: no vuelve a pedir los trozos ya bajados.
    const servidosAntes = servidor.servidos;
    const r2 = await reanudarDescarga(manifiesto, { clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(r2).toEqual({ ok: true, bundleId: '6.1.0' });
    expect(servidor.servidos - servidosAntes).toBeLessThan(manifiesto.size);
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledWith({ bundleId: '6.1.0' });
  });

  it('si se corta la red a mitad, guarda el estado y reanuda después', async () => {
    servidor.cortarDespuesDe = TAMANO_TROZO_OTA + 1000;
    const r1 = await descargarActualizacion(manifiesto, { clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(r1).toMatchObject({ ok: false, motivo: 'red' });
    const estado = JSON.parse(mocks.store.get(CLAVE_DESCARGA_OTA));
    expect(estado.descargado).toBeGreaterThanOrEqual(TAMANO_TROZO_OTA);
    servidor.cortarDespuesDe = Infinity;
    const r2 = await reanudarDescarga(manifiesto, { clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(r2).toEqual({ ok: true, bundleId: '6.1.0' });
  });

  it('si el parcial se pierde (la caché la vació el sistema), empieza desde cero', async () => {
    mocks.store.set(
      CLAVE_DESCARGA_OTA,
      JSON.stringify({
        bundleId: '6.1.0',
        version: '6.1.0',
        url: manifiesto.url,
        sha256: manifiesto.sha256,
        signature: manifiesto.signature,
        descargado: TAMANO_TROZO_OTA,
        total: manifiesto.size,
      })
    );
    // No hay parcial en caché: tiene que bajarlo entero.
    const r = await descargarActualizacion(manifiesto, { clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(r).toEqual({ ok: true, bundleId: '6.1.0' });
    expect(servidor.servidos).toBeGreaterThanOrEqual(manifiesto.size);
  });

  it('servidor sin Range (HTTP 200): baja el archivo entero de una vez', async () => {
    servidor.sinRango = true;
    const r = await descargarActualizacion(manifiesto, { clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(r).toEqual({ ok: true, bundleId: '6.1.0' });
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledWith({ bundleId: '6.1.0' });
  });

  it('con datos móviles y el ajuste apagado (defecto) descarga sola, aun con un rechazo anterior', async () => {
    mocks.conexion = 'cellular';
    expect(estadoOta.value.preguntarAntesDatosMoviles).toBe(false);
    // Rechazo de la época en que siempre se preguntaba: con el ajuste
    // apagado no bloquea la descarga automática.
    await rechazarDescargaDatos('6.1.0');
    const r = await descargarActualizacion(manifiesto, { clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(r).toEqual({ ok: true, bundleId: '6.1.0' });
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledWith({ bundleId: '6.1.0' });
  });

  it('con el ajuste activo pide permiso: sin él no descarga, con él sí, y el rechazo queda guardado', async () => {
    await guardarPreguntarAntesDatosMoviles(true);
    mocks.conexion = 'cellular';
    const r1 = await descargarActualizacion(manifiesto, { clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(r1).toMatchObject({ ok: false, motivo: 'necesita-permiso-datos' });
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
    const r2 = await descargarActualizacion(manifiesto, {
      permitirDatos: true,
      clavePublicaPem: CLAVE_PUBLICA_TEST,
    });
    expect(r2).toEqual({ ok: true, bundleId: '6.1.0' });

    // Rechazo: se guarda y la próxima vez ni siquiera se ofrece.
    mocks.conexion = 'cellular';
    await rechazarDescargaDatos('6.2.0');
    expect(await fueRechazadoDatos('6.2.0')).toBe(true);
    expect(await fueRechazadoDatos('6.1.0')).toBe(false);
    const m2 = firmarManifiesto({
      ...manifiesto,
      version: '6.2.0',
      bundleId: '6.2.0',
      url: 'https://tienda-pro-ota.pages.dev/bundle-6.2.0.zip',
    });
    const r3 = await descargarActualizacion(m2, { clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(r3).toMatchObject({ ok: false, motivo: 'rechazado-datos' });
    expect(JSON.parse(mocks.store.get(CLAVE_RECHAZADO_OTA))).toContain('6.2.0');
  });

  it('si la verificación falla, borra el zip y el estado y registra el error', async () => {
    const malo = firmarManifiesto({ ...manifiesto, sha256: '0'.repeat(64) });
    const r = await descargarActualizacion(malo, { clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(r).toMatchObject({ ok: false, motivo: 'verificacion' });
    expect(mocks.cache.has('ota-parcial-6.1.0.zip')).toBe(false);
    expect(mocks.store.has(CLAVE_DESCARGA_OTA)).toBe(false);
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
    expect(estadoOta.value.ultimoError?.mensaje).toMatch(/verificación/);
    expect(estadoOta.value.ultimoError?.version).toBe('6.1.0');
  });

  it('si el zip no trae index.html, no se instala (motivo instalacion)', async () => {
    const zipSinIndex = zipSync({ 'assets/app.js': strToU8('x') });
    const m = firmarManifiesto({
      ...manifiesto,
      sha256: sha256Node(zipSinIndex),
      signature: firmarZip(zipSinIndex),
      size: zipSinIndex.length,
    });
    servidor.zip = zipSinIndex;
    const r = await descargarActualizacion(m, { clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(r).toMatchObject({ ok: false, motivo: 'instalacion' });
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
  });

  it('dos descargas a la vez: la segunda devuelve en-curso', async () => {
    let segundo = null;
    const p1 = descargarActualizacion(manifiesto, {
      clavePublicaPem: CLAVE_PUBLICA_TEST,
      onProgress: (p) => {
        if (segundo === null && p.descargado >= TAMANO_TROZO_OTA) {
          segundo = descargarActualizacion(manifiesto, { clavePublicaPem: CLAVE_PUBLICA_TEST });
        }
      },
    });
    const r1 = await p1;
    expect(r1).toEqual({ ok: true, bundleId: '6.1.0' });
    expect(segundo).not.toBeNull();
    expect(await segundo).toMatchObject({ ok: false, motivo: 'en-curso' });
  });

  it('en web no descarga', async () => {
    mocks.nativo = false;
    const r = await descargarActualizacion(manifiesto, { clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(r).toMatchObject({ ok: false, motivo: 'web' });
  });
});

describe('O2: instalarBundle', () => {
  it('instala un zip válido y marca el bundle', async () => {
    expect(await instalarBundle('6.1.0', zipBytes)).toBe(true);
    expect(mocks.data.has('_capacitor_live_update_bundles/6.1.0/index.html')).toBe(true);
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledWith({ bundleId: '6.1.0' });
  });

  it('rechaza un zip sin index.html en la raíz', async () => {
    const zip = zipSync({ 'sub/index.html': strToU8('x') });
    expect(await instalarBundle('6.1.0', zip)).toBe(false);
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
  });

  it('rechaza rutas ../ y absolutas sin escribir nada (zip-slip)', async () => {
    for (const ruta of ['../evil.js', 'assets/../../evil.js', '/evil.js', 'C:/evil.js', 'assets\\evil.js']) {
      mocks.data.clear();
      const zip = zipSync({ 'index.html': strToU8('x'), [ruta]: strToU8('evil') });
      expect(await instalarBundle('6.1.0', zip)).toBe(false);
      expect(mocks.data.size).toBe(0);
      expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
    }
  });

  it('rechaza un zip con demasiadas entradas sin escribir nada', async () => {
    const entradas = { 'index.html': strToU8('x') };
    for (let i = 0; i < 2001; i++) entradas['assets/f' + i + '.js'] = strToU8('x');
    expect(await instalarBundle('6.1.0', zipSync(entradas))).toBe(false);
    expect(mocks.data.size).toBe(0);
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
  });

  it('validarEntradasZipOta corta expandido por archivo y total', async () => {
    const { validarEntradasZipOta, MAX_EXPANDIDO_ARCHIVO_OTA, MAX_EXPANDIDO_TOTAL_OTA } =
      await import('../src/sync/ota');
    expect(validarEntradasZipOta([{ name: 'index.html', originalSize: 100 }])).toBeNull();
    expect(validarEntradasZipOta([{ name: 'grande.bin', originalSize: MAX_EXPANDIDO_ARCHIVO_OTA + 1 }])).toMatch(
      /demasiado grande/
    );
    const tercio = Math.floor(MAX_EXPANDIDO_TOTAL_OTA / 3) + 1;
    expect(
      validarEntradasZipOta([
        { name: 'a.bin', originalSize: tercio },
        { name: 'b.bin', originalSize: tercio },
        { name: 'c.bin', originalSize: tercio },
      ])
    ).toMatch(/expande demasiado/);
    expect(validarEntradasZipOta([{ name: '../x', originalSize: 1 }])).toMatch(/ruta insegura/);
  });
});

describe('O2: volverVersionApk', () => {
  it('llama a reset() y limpia lo disponible', async () => {
    await marcarAppLista();
    const ok = await volverVersionApk();
    expect(ok).toBe(true);
    expect(mocks.LiveUpdate.reset).toHaveBeenCalledTimes(1);
  });

  it('en web devuelve false y no llama a reset()', async () => {
    mocks.nativo = false;
    expect(await volverVersionApk()).toBe(false);
    expect(mocks.LiveUpdate.reset).not.toHaveBeenCalled();
  });
});

describe('O2: comprobarEnSegundoPlano', () => {
  it('con WiFi y actualización disponible, descarga sola en silencio', async () => {
    await comprobarEnSegundoPlano({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledWith({ bundleId: '6.1.0' });
  });

  it('con datos móviles descarga sola (ajuste apagado por defecto)', async () => {
    mocks.conexion = 'cellular';
    await comprobarEnSegundoPlano({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledWith({ bundleId: '6.1.0' });
    expect(estadoOta.value.disponible).toBe(false);
  });

  it('con datos móviles y el ajuste activo solo la deja marcada, no descarga', async () => {
    await guardarPreguntarAntesDatosMoviles(true);
    mocks.conexion = 'cellular';
    await comprobarEnSegundoPlano({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
    expect(estadoOta.value.disponible).toBe(true);
  });

  it('con el ajuste activo respeta el rechazo explícito de esa versión', async () => {
    await guardarPreguntarAntesDatosMoviles(true);
    await rechazarDescargaDatos('6.1.0');
    mocks.conexion = 'cellular';
    await comprobarEnSegundoPlano({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
    expect(estadoOta.value.disponible).toBe(true);
  });

  it('si esa versión ya falló la verificación, no la vuelve a descargar sola', async () => {
    mocks.store.set(
      CLAVE_ESTADO_OTA,
      JSON.stringify({
        ultimoError: { mensaje: 'verificación', fecha: '2026-12-23T00:00:00.000Z', version: '6.1.0' },
      })
    );
    await cargarEstadoOta();
    mocks.conexion = 'cellular';
    await comprobarEnSegundoPlano({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
    expect(estadoOta.value.disponible).toBe(true);
  });

  it('sin actualización no hace nada', async () => {
    mocks.LiveUpdate.getVersionName.mockResolvedValue({ versionName: '6.1.0' });
    await comprobarEnSegundoPlano({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
    expect(estadoOta.value.disponible).toBe(false);
  });
});

describe('OTA urgente y cadencia normal (2026-12-23)', () => {
  it('urgente con datos móviles y ajuste activo: descarga en el momento y reinicia si es seguro', async () => {
    await guardarPreguntarAntesDatosMoviles(true);
    mocks.conexion = 'cellular';
    servidor.manifiesto = manifiestoUrgente(manifiesto);
    await comprobarEnSegundoPlano({ clavePublicaPem: CLAVE_PUBLICA_TEST, puedeReiniciar: () => true });
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledWith({ bundleId: '6.1.0' });
    expect(mocks.LiveUpdate.reload).toHaveBeenCalledTimes(1);
    expect(estadoOta.value.urgentePendienteAplicar).toBeNull();
  });

  it('urgente con carrito en curso: descarga, no reinicia, queda pendiente y se aplica al terminar', async () => {
    mocks.conexion = 'cellular';
    servidor.manifiesto = manifiestoUrgente(manifiesto);
    await comprobarEnSegundoPlano({ clavePublicaPem: CLAVE_PUBLICA_TEST, puedeReiniciar: () => false });
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledWith({ bundleId: '6.1.0' });
    expect(mocks.LiveUpdate.reload).not.toHaveBeenCalled();
    expect(estadoOta.value.urgentePendienteAplicar).toBe('6.1.0');
    // Al terminar la venta, el siguiente disparador la aplica.
    await comprobarEnSegundoPlano({
      clavePublicaPem: CLAVE_PUBLICA_TEST,
      disparador: 'sincronizacion',
      puedeReiniciar: () => true,
    });
    expect(mocks.LiveUpdate.reload).toHaveBeenCalledTimes(1);
    expect(estadoOta.value.urgentePendienteAplicar).toBeNull();
  });

  it('urgente sin firma v3 no se honra: se trata como normal', async () => {
    await guardarPreguntarAntesDatosMoviles(true);
    mocks.conexion = 'cellular';
    servidor.manifiesto = { ...manifiesto, urgente: true };
    expect(validarManifiesto(servidor.manifiesto).urgente).toBeUndefined();
    await comprobarEnSegundoPlano({ clavePublicaPem: CLAVE_PUBLICA_TEST, puedeReiniciar: () => true });
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
    expect(mocks.LiveUpdate.reload).not.toHaveBeenCalled();
  });

  it('compatibilidad: el teléfono viejo ignora urgente y la v3; las firmas v1/v2 no cambian', async () => {
    const urgente = manifiestoUrgente({ ...manifiesto, campoDelFuturo: 1 });
    // validarManifiesto construye campo a campo: lo desconocido se ignora.
    const validado = validarManifiesto(urgente);
    expect(validado).not.toBeNull();
    expect(validado.campoDelFuturo).toBeUndefined();
    expect(validado.urgente).toBe(true);
    // Los canónicos v1/v2 son idénticos con y sin urgente: la firma
    // que verifica el teléfono viejo sigue valiendo.
    expect(manifiestoCanonico(urgente)).toBe(manifiestoCanonico(manifiesto));
    expect(manifiestoCanonicoV2(urgente)).toBe(manifiestoCanonicoV2(manifiesto));
    expect(await verificarManifiesto(validado, CLAVE_PUBLICA_TEST)).toBe(true);
    // Manipular urgente tras firmar rompe la v3.
    const manipulado = { ...validado, urgente: false };
    expect(await verificarManifiesto(manipulado, CLAVE_PUBLICA_TEST)).toBe(false);
  });

  it('normal: una descarga automática al día como mucho', async () => {
    await comprobarEnSegundoPlano({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledWith({ bundleId: '6.1.0' });
    expect(estadoOta.value.ultimaDescargaAutomaticaNormal).not.toBeNull();
    // Otra versión normal el mismo día: espera a mañana.
    mocks.LiveUpdate.setNextBundle.mockClear();
    servidor.manifiesto = firmarManifiesto({
      ...manifiesto,
      version: '6.2.0',
      bundleId: '6.2.0',
      url: 'https://tienda-pro-ota.pages.dev/bundle-6.2.0.zip',
    });
    await comprobarEnSegundoPlano({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(mocks.LiveUpdate.setNextBundle).not.toHaveBeenCalled();
    expect(estadoOta.value.disponible).toBe(true);
    // Pasado un día desde la última automática, descarga sola.
    const estado = JSON.parse(mocks.store.get(CLAVE_ESTADO_OTA));
    estado.ultimaDescargaAutomaticaNormal = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    mocks.store.set(CLAVE_ESTADO_OTA, JSON.stringify(estado));
    await cargarEstadoOta();
    await comprobarEnSegundoPlano({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledWith({ bundleId: '6.2.0' });
  });

  it('primer plano/sincronización no piden el manifiesto en cada vuelta (freno 15 min)', async () => {
    await comprobarEnSegundoPlano({ clavePublicaPem: CLAVE_PUBLICA_TEST, disparador: 'apertura' });
    expect(mocks.LiveUpdate.setNextBundle).toHaveBeenCalledTimes(1);
    const servidos = servidor.servidos;
    servidor.manifiesto = manifiestoUrgente(
      firmarManifiesto({
        ...manifiesto,
        version: '6.2.0',
        bundleId: '6.2.0',
        url: 'https://tienda-pro-ota.pages.dev/bundle-6.2.0.zip',
      })
    );
    await comprobarEnSegundoPlano({
      clavePublicaPem: CLAVE_PUBLICA_TEST,
      disparador: 'sincronizacion',
      puedeReiniciar: () => true,
    });
    // Dentro del freno no se pidió el manifiesto nuevo.
    expect(mocks.LiveUpdate.reload).not.toHaveBeenCalled();
    expect(servidor.servidos).toBe(servidos);
  });
});

describe('O2: versionInstalada', () => {
  it('devuelve el bundle OTA en uso, o la versión del APK', async () => {
    expect(await versionInstalada()).toEqual({ version: '6.0.0', versionCode: 60000 });
    mocks.LiveUpdate.getCurrentBundle.mockResolvedValue({ bundleId: '6.1.0' });
    expect(await versionInstalada()).toEqual({ version: '6.1.0', versionCode: 60000 });
    mocks.nativo = false;
    expect(await versionInstalada()).toBeNull();
  });

  it('bundleActual devuelve el id o null', async () => {
    expect(await bundleActual()).toBeNull();
    mocks.LiveUpdate.getCurrentBundle.mockResolvedValue({ bundleId: '6.1.0' });
    expect(await bundleActual()).toBe('6.1.0');
  });
});

describe('O2: main.ts comprueba en segundo plano al arrancar en nativo', () => {
  it('llama a comprobarEnSegundoPlano() tras confirmar el bundle cuando sirve', () => {
    const main = readFileSync(join(RAIZ, 'src', 'main.ts'), 'utf8');
    expect(main).toContain('comprobarEnSegundoPlano');
    const idxLista = main.indexOf('confirmarBundleCuandoSirva();');
    const idxSegundo = main.indexOf('comprobarEnSegundoPlano();');
    expect(idxLista).toBeGreaterThan(-1);
    expect(idxSegundo).toBeGreaterThan(idxLista);
  });

  it('el manifiesto y el estado se guardan para Ajustes (lote O3)', async () => {
    await comprobarActualizacion({ clavePublicaPem: CLAVE_PUBLICA_TEST });
    expect(mocks.store.has(CLAVE_MANIFIESTO_OTA)).toBe(true);
    expect(mocks.store.has(CLAVE_ESTADO_OTA)).toBe(true);
  });
});
