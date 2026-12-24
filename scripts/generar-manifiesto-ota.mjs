#!/usr/bin/env node
/**
 * Genera `updates.json` (manifiesto OTA) para un bundle ya construido y
 * firmado (lote O4).
 *
 * El manifiesto es lo que la app descarga primero para saber si hay una
 * actualización. Su forma la valida `validarManifiesto()` en
 * `src/sync/ota.ts` (la app rechaza un manifiesto que no cumpla la forma
 * exacta). Los campos:
 *   version, bundleId, url, sha256, signature, size,
 *   minNativeVersion, minNativeVersionCode, dexieSchemaVersion,
 *   publishedAt, contenidoSha256, manifestSignature,
 *   manifestSignatureV2, urgente, manifestSignatureV3,
 *   notes (opcional).
 *
 * Reglas que este script respeta (decisiones de Alain / diseño OTA):
 * - El bundle se publica SOLO en Cloudflare Pages (proyecto
 *   `tienda-pro-ota`); la URL base por defecto es
 *   `https://tienda-pro-ota.pages.dev`. No hay respaldo en GitHub Pages.
 * - `minNativeVersion` / `minNativeVersionCode` salen de
 *   `otaMinNativeVersion` de package.json (el APK más viejo que puede
 *   recibir bundles OTA; hoy 7.0.0, el primero con el plugin LiveUpdate).
 *   Es un PISO, no la versión del bundle: si el piso fuera la versión
 *   del bundle, un APK viejo nunca podría actualizar por OTA (la app
 *   rechaza el manifiesto con motivo 'apk-viejo') y habría que
 *   reinstalar el APK en cada versión. Solo se sube el piso cuando un
 *   bundle necesita código nativo más nuevo. Si package.json no trae
 *   `otaMinNativeVersion`, el piso es la propia versión (comportamiento
 *   anterior).
 * - `dexieSchemaVersion` es la mayor clave de `ESQUEMAS_POR_VERSION` en
 *   `src/db.ts`. Un bundle OTA NO puede subir el esquema (regla dura del
 *   diseño): si el esquema subió, el bundle solo sale por APK, y la app
 *   rechaza el manifiesto con motivo 'esquema-nuevo'.
 * - La firma RSA (base64) la calcula el CI con la clave privada del
 *   secreto `OTA_SIGNING_PRIVATE_KEY` (openssl); este script solo la
 *   recibe y la pone en el manifiesto, no la genera.
 *
 * - `urgente` (2026-12-23): actualización urgente. Viaja firmado en
 *   el canónico v3 (`manifestSignatureV3`); el teléfono nuevo la
 *   descarga en el momento y reinicia si es seguro, el viejo ignora
 *   el campo y la firma v3 y actualiza como normal (las firmas v1/v2
 *   no cambian). Se marca en CI con `[ota-urgente]` en el mensaje del
 *   commit o con la entrada `ota_urgente` al lanzar el workflow a
 *   mano (ver deploy.yml y docs/ACTUALIZACIONES.md).
 * - `contenidoSha256` es el hash del árbol `dist`
 *   (scripts/verificar-publicacion-ota.mjs) que la guarda de
 *   publicación compara contra el manifiesto vivo. Viaja con DOBLE
 *   firma (frente 33, tanda A1): `manifestSignature` canónica v1 se
 *   mantiene intacta para los teléfonos viejos, que ignoran los campos
 *   nuevos, y `manifestSignatureV2` firma el canónico v2 que sí los
 *   incluye; el cliente nuevo exige la v2 si el campo viene. Cambiar
 *   el canónico v1 dejaría al teléfono viejo sin actualizar para
 *   siempre: prohibido.
 *
 * Uso:
 *   node scripts/generar-manifiesto-ota.mjs \
 *     --zip ota-dist/bundle-6.0.0.zip \
 *     --dist dist \
 *     --firma <base64> \
 *     --salida ota-dist/updates.json \
 *     --clave-privada ota-private.pem \
 *     [--notas "texto"] [--url-base https://tienda-pro-ota.pages.dev] [--urgente]
 */
import { createHash, sign as firmarCripto } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { versionCodeDe } from './sync-android-version.mjs';
import { hashContenidoDist } from './verificar-publicacion-ota.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
export const URL_BASE_OTA = 'https://tienda-pro-ota.pages.dev';

/**
 * Extrae la mayor versión del esquema Dexie de `src/db.ts`.
 * Lee el bloque `ESQUEMAS_POR_VERSION` como texto (no importa el módulo,
 * que es TypeScript con dependencias) y toma la mayor clave numérica.
 */
export function versionEsquemaMaxima(textoDb) {
  const bloque = /ESQUEMAS_POR_VERSION[^=]*=\s*\{([\s\S]*?)\n\s*\};/.exec(textoDb);
  if (!bloque) throw new Error('generar-manifiesto-ota: no se encontró ESQUEMAS_POR_VERSION en src/db.ts');
  const claves = [...bloque[1].matchAll(/^\s*(\d+)\s*:/gm)].map((m) => Number(m[1]));
  if (claves.length === 0) throw new Error('generar-manifiesto-ota: ESQUEMAS_POR_VERSION no tiene claves numéricas');
  return Math.max(...claves);
}

/** SHA-256 en hexadecimal de un archivo. */
export function sha256DeArchivo(ruta) {
  return createHash('sha256').update(readFileSync(ruta)).digest('hex');
}

/**
 * Construye el manifiesto. `opciones`:
 *   version, versionCode, dexieSchemaVersion, urlBase, zipRuta, firmaBase64, notas?
 *   minNativeVersion?, minNativeVersionCode?: piso nativo (el APK más
 *   viejo que puede recibir este bundle). Si no se pasan, el piso es la
 *   propia versión (comportamiento anterior). El piso nunca puede ser más
 *   nuevo que la versión del bundle.
 * No toca el disco (salvo leer el zip para el hash y el tamaño): la
 * escritura la hace `generarManifiestoArchivo`.
 */
/**
 * Texto canónico firmado del manifiesto (#28). Debe coincidir byte a
 * byte con manifiestoCanonico() en src/sync/ota.ts.
 */
export function manifiestoCanonico(m) {
  return [
    'tienda-pro-ota-manifiesto-v1',
    m.version,
    m.bundleId,
    m.url,
    m.sha256.toLowerCase(),
    String(m.size),
    m.minNativeVersion,
    String(m.minNativeVersionCode),
    String(m.dexieSchemaVersion),
    m.publishedAt,
  ].join('\n');
}

/**
 * Texto canónico v2 firmado del manifiesto (frente 33, tanda A1):
 * los campos de la v1 más `contenidoSha256`. Debe coincidir byte a
 * byte con manifiestoCanonicoV2() en src/sync/ota.ts.
 */
export function manifiestoCanonicoV2(m) {
  return [
    'tienda-pro-ota-manifiesto-v2',
    m.version,
    m.bundleId,
    m.url,
    m.sha256.toLowerCase(),
    String(m.size),
    m.minNativeVersion,
    String(m.minNativeVersionCode),
    String(m.dexieSchemaVersion),
    m.publishedAt,
    String(m.contenidoSha256 ?? '').toLowerCase(),
  ].join('\n');
}

/**
 * Texto canónico v3 firmado del manifiesto: los campos de la v2 más
 * `urgente` (1/0). Debe coincidir byte a byte con
 * manifiestoCanonicoV3() en src/sync/ota.ts.
 */
export function manifiestoCanonicoV3(m) {
  return [
    'tienda-pro-ota-manifiesto-v3',
    m.version,
    m.bundleId,
    m.url,
    m.sha256.toLowerCase(),
    String(m.size),
    m.minNativeVersion,
    String(m.minNativeVersionCode),
    String(m.dexieSchemaVersion),
    m.publishedAt,
    String(m.contenidoSha256 ?? '').toLowerCase(),
    m.urgente === true ? '1' : '0',
  ].join('\n');
}

export function generarManifiesto(opciones) {
  const { version, versionCode, dexieSchemaVersion, urlBase, zipRuta, firmaBase64, notas } = opciones;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`generar-manifiesto-ota: versión no semver x.y.z: "${version}"`);
  if (!Number.isFinite(versionCode) || versionCode <= 0) throw new Error('generar-manifiesto-ota: versionCode inválido');
  const minNativeVersion = opciones.minNativeVersion ?? version;
  const minNativeVersionCode = opciones.minNativeVersionCode ?? versionCode;
  if (!/^\d+\.\d+\.\d+$/.test(minNativeVersion)) throw new Error(`generar-manifiesto-ota: minNativeVersion no semver x.y.z: "${minNativeVersion}"`);
  if (!Number.isFinite(minNativeVersionCode) || minNativeVersionCode <= 0) throw new Error('generar-manifiesto-ota: minNativeVersionCode inválido');
  if (minNativeVersionCode > versionCode) throw new Error(`generar-manifiesto-ota: el piso nativo (${minNativeVersion}) es más nuevo que la versión del bundle (${version})`);
  if (!Number.isFinite(dexieSchemaVersion) || dexieSchemaVersion <= 0) throw new Error('generar-manifiesto-ota: dexieSchemaVersion inválido');
  if (!firmaBase64 || typeof firmaBase64 !== 'string' || firmaBase64.trim() === '') {
    throw new Error('generar-manifiesto-ota: falta la firma RSA (base64)');
  }
  const contenidoSha256 = opciones.contenidoSha256 ?? (opciones.distRuta ? hashContenidoDist(opciones.distRuta) : undefined);
  if (contenidoSha256 !== undefined && !/^[0-9a-f]{64}$/i.test(contenidoSha256)) {
    throw new Error('generar-manifiesto-ota: contenidoSha256 inválido');
  }
  const tamano = statSync(zipRuta).size;
  if (tamano <= 0) throw new Error('generar-manifiesto-ota: el zip está vacío');
  const sha256 = sha256DeArchivo(zipRuta);
  const manifiesto = {
    version,
    bundleId: version,
    url: `${urlBase.replace(/\/$/, '')}/bundle-${version}.zip`,
    sha256,
    signature: firmaBase64.trim(),
    size: tamano,
    minNativeVersion,
    minNativeVersionCode,
    dexieSchemaVersion,
    publishedAt: new Date().toISOString(),
  };
  if (contenidoSha256 !== undefined) manifiesto.contenidoSha256 = contenidoSha256.toLowerCase();
  manifiesto.urgente = opciones.urgente === true;
  if (notas && notas.trim() !== '') manifiesto.notes = notas.trim();
  // #28: firma del manifiesto canónico con la misma clave privada que
  // firma el zip. Sin clave no hay manifiesto: publicar uno sin firmar
  // dejaría la app sin actualización (lo rechaza) o, peor, reabriría
  // el replay de bundles viejos con versión falsa.
  const clavePrivadaPem = opciones.clavePrivadaPem;
  if (!clavePrivadaPem || typeof clavePrivadaPem !== 'string' || clavePrivadaPem.trim() === '') {
    throw new Error('generar-manifiesto-ota: falta la clave privada para firmar el manifiesto (--clave-privada)');
  }
  manifiesto.manifestSignature = firmarCripto(
    'sha256',
    Buffer.from(manifiestoCanonico(manifiesto), 'utf8'),
    clavePrivadaPem
  ).toString('base64');
  if (contenidoSha256 !== undefined) {
    manifiesto.manifestSignatureV2 = firmarCripto(
      'sha256',
      Buffer.from(manifiestoCanonicoV2(manifiesto), 'utf8'),
      clavePrivadaPem
    ).toString('base64');
  }
  manifiesto.manifestSignatureV3 = firmarCripto(
    'sha256',
    Buffer.from(manifiestoCanonicoV3(manifiesto), 'utf8'),
    clavePrivadaPem
  ).toString('base64');
  return manifiesto;
}

/** Genera el manifiesto y lo escribe en `salida`. Devuelve el manifiesto. */
export function generarManifiestoArchivo({ zip, dist, firma, salida, notas, urlBase = URL_BASE_OTA, clavePrivadaRuta, urgente = false }) {
  const pkg = JSON.parse(readFileSync(join(RAIZ, 'package.json'), 'utf8'));
  const version = pkg.version;
  const versionCode = versionCodeDe(version);
  // Piso nativo: `otaMinNativeVersion` de package.json (7.0.0, el primer
  // APK con el plugin). Sin ese campo, el piso es la propia versión.
  const minNativeVersion = typeof pkg.otaMinNativeVersion === 'string' && pkg.otaMinNativeVersion.trim() !== '' ? pkg.otaMinNativeVersion.trim() : version;
  const minNativeVersionCode = versionCodeDe(minNativeVersion);
  const dexieSchemaVersion = versionEsquemaMaxima(readFileSync(join(RAIZ, 'src', 'db.ts'), 'utf8'));
  if (!clavePrivadaRuta) throw new Error('generar-manifiesto-ota: falta --clave-privada <ruta.pem>');
  // En producción el hash de contenido es obligatorio: sin él la
  // guarda de publicación no puede distinguir «mismo contenido» de
  // «arreglos que nunca llegan» en la siguiente publicación.
  if (!dist) throw new Error('generar-manifiesto-ota: falta --dist <directorio> (hash de contenido del manifiesto)');
  const clavePrivadaPem = readFileSync(clavePrivadaRuta, 'utf8');
  const manifiesto = generarManifiesto({ version, versionCode, minNativeVersion, minNativeVersionCode, dexieSchemaVersion, urlBase, zipRuta: zip, distRuta: dist, firmaBase64: firma, notas, clavePrivadaPem, urgente });
  writeFileSync(salida, `${JSON.stringify(manifiesto, null, 2)}\n`, 'utf8');
  console.log(`generar-manifiesto-ota: ${salida} (versión ${version}, bundle ${manifiesto.bundleId}, piso nativo ${minNativeVersion}, ${manifiesto.size} bytes, sha256 ${manifiesto.sha256.slice(0, 12)}…, esquema Dexie ${dexieSchemaVersion})`);
  return manifiesto;
}

function leerArg(nombre, argv) {
  const i = argv.indexOf(nombre);
  if (i === -1 || i + 1 >= argv.length) throw new Error(`generar-manifiesto-ota: falta el argumento ${nombre} <valor>`);
  return argv[i + 1];
}

// Solo se ejecuta al invocarlo directamente, no al importarlo (los tests
// importan las funciones). Ver sync-android-version.mjs.
const esEjecucionDirecta =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (esEjecucionDirecta) {
  const argv = process.argv.slice(2);
  generarManifiestoArchivo({
    zip: leerArg('--zip', argv),
    dist: leerArg('--dist', argv),
    firma: leerArg('--firma', argv),
    salida: leerArg('--salida', argv),
    notas: argv.includes('--notas') ? leerArg('--notas', argv) : undefined,
    urlBase: argv.includes('--url-base') ? leerArg('--url-base', argv) : URL_BASE_OTA,
    clavePrivadaRuta: leerArg('--clave-privada', argv),
    urgente: argv.includes('--urgente'),
  });
}
