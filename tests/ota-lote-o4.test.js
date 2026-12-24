/**
 * Lote O4 (OTA): el script que genera `updates.json` en CI.
 *
 * El script (scripts/generar-manifiesto-ota.mjs) toma el zip ya construido
 * y firmado y genera el manifiesto que la app descarga de Cloudflare
 * Pages. La prueba fuerte es cruzada: el manifiesto que genera el script
 * debe pasar `validarManifiesto()` de la app (src/sync/ota.ts), que es la
 * misma validación que hace el teléfono antes de descargar.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { generateKeyPairSync, sign as firmarCripto, createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync, strToU8 } from 'fflate';

vi.mock('../src/services/platform', () => ({
  esNativo: () => false,
  plataforma: () => 'web',
}));
vi.mock('../src/services/storage', () => ({
  Storage: {
    get: vi.fn(async () => null),
    set: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    getJSON: vi.fn(async () => null),
    setJSON: vi.fn(async () => {}),
  },
}));

import {
  versionEsquemaMaxima,
  sha256DeArchivo,
  generarManifiesto,
  generarManifiestoArchivo,
  URL_BASE_OTA,
} from '../scripts/generar-manifiesto-ota.mjs';
import { versionCodeDe } from '../scripts/sync-android-version.mjs';
import { validarManifiesto, URL_MANIFIESTO_OTA } from '../src/sync/ota';
import { VERSION_RESPALDO } from '../src/db';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(readFileSync(join(RAIZ, 'package.json'), 'utf8'));

// Llave RSA de prueba (NO es la real) para firmar el zip.
const parPrueba = generateKeyPairSync('rsa', { modulusLength: 2048 });
function firmar(bytes) {
  return firmarCripto('sha256', Buffer.from(bytes), parPrueba.privateKey).toString('base64');
}

let dirTmp;
function rutaClavePrueba() {
  const ruta = join(dirTmp, 'clave-prueba.pem');
  writeFileSync(ruta, parPrueba.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  return ruta;
}
function zipPrueba() {
  return zipSync({
    'index.html': strToU8('<html><body>Tienda Pro 6.0.0</body></html>'),
    'assets/app.js': strToU8('console.log("6.0.0");'),
  });
}

beforeEach(() => {
  dirTmp = mkdtempSync(join(tmpdir(), 'ota-o4-'));
});
afterEach(() => {
  rmSync(dirTmp, { recursive: true, force: true });
});

describe('O4: versión del esquema Dexie', () => {
  it('lee la mayor clave de ESQUEMAS_POR_VERSION del db.ts real', () => {
    const texto = readFileSync(join(RAIZ, 'src', 'db.ts'), 'utf8');
    // La mayor clave del db.ts real coincide con la constante de la app
    // (era 16 en ota-4; subió a 17 en la revisión final con ESQUEMA_V17).
    expect(versionEsquemaMaxima(texto)).toBe(VERSION_RESPALDO);
  });

  it('toma la mayor aunque no estén en orden', () => {
    const texto = `
      export const ESQUEMAS_POR_VERSION = {
        2: ESQUEMA_V2,
        9: ESQUEMA_V9,
        5: ESQUEMA_V5,
      };
    `;
    expect(versionEsquemaMaxima(texto)).toBe(9);
  });

  it('falla si no hay ESQUEMAS_POR_VERSION', () => {
    expect(() => versionEsquemaMaxima('const X = {};')).toThrow('ESQUEMAS_POR_VERSION');
  });
});

describe('O4: generarManifiesto', () => {
  function prepararZip() {
    const bytes = zipPrueba();
    const rutaZip = join(dirTmp, `bundle-${PKG.version}.zip`);
    writeFileSync(rutaZip, bytes);
    return { bytes, rutaZip };
  }

  it('genera un manifiesto que la app acepta (validarManifiesto)', () => {
    const { bytes, rutaZip } = prepararZip();
    const manifiesto = generarManifiesto({
      version: PKG.version,
      versionCode: versionCodeDe(PKG.version),
      dexieSchemaVersion: VERSION_RESPALDO,
      urlBase: URL_BASE_OTA,
      zipRuta: rutaZip,
      firmaBase64: firmar(bytes),
      clavePrivadaPem: parPrueba.privateKey.export({ type: 'pkcs8', format: 'pem' }),
      notas: 'Lote O4 de prueba',
    });
    expect(manifiesto.version).toBe(PKG.version);
    expect(manifiesto.bundleId).toBe(PKG.version);
    expect(manifiesto.url).toBe(`${URL_BASE_OTA}/bundle-${PKG.version}.zip`);
    expect(manifiesto.sha256).toBe(createHash('sha256').update(Buffer.from(bytes)).digest('hex'));
    expect(manifiesto.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifiesto.size).toBe(bytes.length);
    expect(manifiesto.minNativeVersion).toBe(PKG.version);
    expect(manifiesto.minNativeVersionCode).toBe(versionCodeDe(PKG.version));
    expect(manifiesto.dexieSchemaVersion).toBe(VERSION_RESPALDO);
    expect(manifiesto.notes).toBe('Lote O4 de prueba');
    expect(manifiesto.publishedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // La prueba fuerte: la validación de la app lo acepta tal cual.
    expect(validarManifiesto(manifiesto)).toEqual(manifiesto);
  });

  it('con urgente firma el canónico v3 y la app lo acepta como urgente', () => {
    const { bytes, rutaZip } = prepararZip();
    const manifiesto = generarManifiesto({
      version: PKG.version,
      versionCode: versionCodeDe(PKG.version),
      dexieSchemaVersion: VERSION_RESPALDO,
      urlBase: URL_BASE_OTA,
      zipRuta: rutaZip,
      firmaBase64: firmar(bytes),
      clavePrivadaPem: parPrueba.privateKey.export({ type: 'pkcs8', format: 'pem' }),
      urgente: true,
    });
    expect(manifiesto.urgente).toBe(true);
    expect(manifiesto.manifestSignatureV3).toBeTruthy();
    expect(validarManifiesto(manifiesto)?.urgente).toBe(true);
    // Sin urgente, el campo va en false y también firmado en v3.
    const normal = generarManifiesto({
      version: PKG.version,
      versionCode: versionCodeDe(PKG.version),
      dexieSchemaVersion: VERSION_RESPALDO,
      urlBase: URL_BASE_OTA,
      zipRuta: rutaZip,
      firmaBase64: firmar(bytes),
      clavePrivadaPem: parPrueba.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    });
    expect(normal.urgente).toBe(false);
    expect(validarManifiesto(normal)?.urgente).toBe(false);
  });

  it('la URL base del manifiesto es la misma que usa la app', () => {
    expect(URL_MANIFIESTO_OTA).toBe(`${URL_BASE_OTA}/updates.json`);
  });

  it('sin notas no pone el campo notes', () => {
    const { bytes, rutaZip } = prepararZip();
    const manifiesto = generarManifiesto({
      version: PKG.version,
      versionCode: versionCodeDe(PKG.version),
      dexieSchemaVersion: VERSION_RESPALDO,
      urlBase: URL_BASE_OTA,
      zipRuta: rutaZip,
      firmaBase64: firmar(bytes),
      clavePrivadaPem: parPrueba.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    });
    expect(manifiesto).not.toHaveProperty('notes');
    expect(validarManifiesto(manifiesto)).toEqual(manifiesto);
  });

  it('rechaza versión no semver, firma vacía y zip vacío', () => {
    const { bytes, rutaZip } = prepararZip();
    const base = {
      version: PKG.version,
      versionCode: versionCodeDe(PKG.version),
      dexieSchemaVersion: VERSION_RESPALDO,
      urlBase: URL_BASE_OTA,
      zipRuta: rutaZip,
      firmaBase64: firmar(bytes),
      clavePrivadaPem: parPrueba.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    };
    expect(() => generarManifiesto({ ...base, version: '6.0' })).toThrow('semver');
    expect(() => generarManifiesto({ ...base, firmaBase64: '' })).toThrow('firma');
    expect(() => generarManifiesto({ ...base, firmaBase64: '   ' })).toThrow('firma');
    expect(() => generarManifiesto({ ...base, versionCode: NaN })).toThrow('versionCode');
    expect(() => generarManifiesto({ ...base, dexieSchemaVersion: 0 })).toThrow('dexieSchemaVersion');
    const vacio = join(dirTmp, 'vacio.zip');
    writeFileSync(vacio, Buffer.alloc(0));
    expect(() => generarManifiesto({ ...base, zipRuta: vacio })).toThrow('vacío');
  });
});

describe('O4: piso nativo OTA', () => {
  function baseConPiso() {
    const bytes = zipPrueba();
    const rutaZip = join(dirTmp, `bundle-${PKG.version}.zip`);
    writeFileSync(rutaZip, bytes);
    return {
      bytes,
      rutaZip,
      base: {
        version: '7.0.1',
        versionCode: versionCodeDe('7.0.1'),
        dexieSchemaVersion: VERSION_RESPALDO,
        urlBase: URL_BASE_OTA,
        zipRuta: rutaZip,
        firmaBase64: firmar(bytes),
        clavePrivadaPem: parPrueba.privateKey.export({ type: 'pkcs8', format: 'pem' }),
      },
    };
  }

  it('el piso nativo puede ser más viejo que la versión del bundle', () => {
    const { base } = baseConPiso();
    const manifiesto = generarManifiesto({
      ...base,
      minNativeVersion: '7.0.0',
      minNativeVersionCode: versionCodeDe('7.0.0'),
    });
    expect(manifiesto.version).toBe('7.0.1');
    expect(manifiesto.bundleId).toBe('7.0.1');
    expect(manifiesto.minNativeVersion).toBe('7.0.0');
    expect(manifiesto.minNativeVersionCode).toBe(70000);
    // La app lo acepta: un APK 7.0.0 puede recibir el bundle 7.0.1.
    expect(validarManifiesto(manifiesto)).toEqual(manifiesto);
  });

  it('sin piso explícito, el piso es la propia versión (comportamiento anterior)', () => {
    const { base } = baseConPiso();
    const manifiesto = generarManifiesto({ ...base });
    expect(manifiesto.minNativeVersion).toBe('7.0.1');
    expect(manifiesto.minNativeVersionCode).toBe(versionCodeDe('7.0.1'));
  });

  it('rechaza un piso más nuevo que la versión del bundle o no semver', () => {
    const { base } = baseConPiso();
    expect(() =>
      generarManifiesto({ ...base, minNativeVersion: '7.0.2', minNativeVersionCode: versionCodeDe('7.0.2') })
    ).toThrow('piso nativo');
    expect(() => generarManifiesto({ ...base, minNativeVersion: '7.0', minNativeVersionCode: 70000 })).toThrow(
      'minNativeVersion'
    );
    expect(() => generarManifiesto({ ...base, minNativeVersion: '7.0.0', minNativeVersionCode: NaN })).toThrow(
      'minNativeVersionCode'
    );
  });

  it('generarManifiestoArchivo usa el piso de package.json (7.0.0)', () => {
    // La versión vigente no se fija aquí (sube en cada oleada: 7.2.0
    // en la 4); lo que se vigila es que sea semver y que el manifiesto
    // la tome de package.json, con el piso nativo fijo en 7.0.0.
    expect(PKG.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(PKG.otaMinNativeVersion).toBe('7.0.0');
    const bytes = zipPrueba();
    const rutaZip = join(dirTmp, `bundle-${PKG.version}.zip`);
    writeFileSync(rutaZip, bytes);
    const salida = join(dirTmp, 'updates.json');
    const manifiesto = generarManifiestoArchivo({
      zip: rutaZip,
      dist: dirTmp,
      firma: firmar(bytes),
      salida,
      notas: 'Piso OTA de prueba',
      clavePrivadaRuta: rutaClavePrueba(),
    });
    const leido = JSON.parse(readFileSync(salida, 'utf8'));
    expect(leido).toEqual(manifiesto);
    expect(leido.version).toBe(PKG.version);
    expect(leido.minNativeVersion).toBe('7.0.0');
    expect(leido.minNativeVersionCode).toBe(70000);
    // Pieza 14: hash de contenido + firma v2 obligatorios al publicar.
    expect(leido.contenidoSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(leido.manifestSignatureV2).toBeTruthy();
    expect(validarManifiesto(leido)).toEqual(leido);
  });
});

describe('O4: generarManifiestoArchivo (extremo a extremo)', () => {
  it('escribe updates.json con la versión de package.json y el esquema real', () => {
    const bytes = zipPrueba();
    const rutaZip = join(dirTmp, `bundle-${PKG.version}.zip`);
    writeFileSync(rutaZip, bytes);
    const salida = join(dirTmp, 'updates.json');
    const manifiesto = generarManifiestoArchivo({
      zip: rutaZip,
      dist: dirTmp,
      firma: firmar(bytes),
      salida,
      notas: 'Publicación de prueba O4',
      clavePrivadaRuta: rutaClavePrueba(),
    });
    const leido = JSON.parse(readFileSync(salida, 'utf8'));
    expect(leido).toEqual(manifiesto);
    expect(leido.version).toBe(PKG.version);
    // El piso nativo sale de `otaMinNativeVersion` de package.json.
    expect(leido.minNativeVersion).toBe(PKG.otaMinNativeVersion);
    expect(leido.minNativeVersionCode).toBe(versionCodeDe(PKG.otaMinNativeVersion));
    expect(leido.dexieSchemaVersion).toBe(VERSION_RESPALDO);
    expect(leido.url).toBe(`https://tienda-pro-ota.pages.dev/bundle-${PKG.version}.zip`);
    // La app acepta el archivo tal cual está en disco.
    expect(validarManifiesto(leido)).toEqual(leido);
  });

  it('sha256DeArchivo coincide con el hash del zip', () => {
    const bytes = zipPrueba();
    const rutaZip = join(dirTmp, 'prueba.zip');
    writeFileSync(rutaZip, bytes);
    expect(sha256DeArchivo(rutaZip)).toBe(createHash('sha256').update(Buffer.from(bytes)).digest('hex'));
  });
});
