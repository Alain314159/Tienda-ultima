#!/usr/bin/env node
/**
 * Guarda de publicación OTA (oleada 1, pieza 14; frente 33, tanda A1).
 *
 * El fallo que cierra: publicar contenido nuevo con la MISMA versión.
 * El teléfono solo acepta una versión mayor que la instalada, así que
 * republicar `bundle-7.2.0.zip` con arreglos dentro no llega a nadie y
 * CI quedaba verde igual. Esta guarda corre en el job `ota` tras el
 * build y antes de empaquetar/firmar/publicar:
 *
 *   vivo < nueva                         -> publicar
 *   vivo = nueva, mismo contenido        -> no republicar (job verde)
 *   vivo = nueva, contenido distinto     -> FALLA: falta subir versión
 *   vivo = nueva, manifiesto viejo sin
 *     contenidoSha256                    -> FALLA: falta subir versión
 *   vivo > nueva                         -> FALLA: nunca degradar
 *   sin manifiesto vivo (404)            -> publicar (primera vez)
 *   error de red / manifiesto inválido   -> FALLA y no se publica
 *
 * El contenido se identifica con un hash del árbol `dist` (ruta +
 * tamaño + sha256 de cada archivo, ordenado), no con el sha del zip:
 * `zip` mete fechas y su sha cambia en cada build aunque el contenido
 * sea idéntico, lo que haría la guarda inútil o ruidosa.
 *
 * Uso en CI:
 *   node scripts/verificar-publicacion-ota.mjs --dist dist
 * Escribe `publicar=true|false` y `contenidoSha256=...` en
 * $GITHUB_OUTPUT si existe; los pasos de empaquetar/firmar/publicar se
 * condicionan a `publicar == 'true'`.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
export const URL_MANIFIESTO_OTA = 'https://tienda-pro-ota.pages.dev/updates.json';

const ES_SEMVER = /^\d+\.\d+\.\d+$/;
const ES_SHA256 = /^[0-9a-f]{64}$/i;

function sha256DeBytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function listarArchivos(dir, base = dir, salida = []) {
  const entradas = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entrada of entradas) {
    const ruta = join(dir, entrada.name);
    if (entrada.isDirectory()) {
      listarArchivos(ruta, base, salida);
    } else if (entrada.isFile() || entrada.isSymbolicLink()) {
      salida.push(ruta);
    }
  }
  return salida;
}

/**
 * Hash estable del contenido de un directorio: árbol ordenado por ruta
 * relativa (con `/`), y por archivo su tamaño y sha256. Cambiar un
 * byte, renombrar o añadir/quitar un archivo cambia el hash; tocar las
 * fechas de los archivos, no.
 */
export function hashContenidoDist(dir) {
  const hash = createHash('sha256');
  hash.update('tienda-pro-ota-contenido-v1\n');
  const archivos = listarArchivos(dir)
    .map((ruta) => ({ ruta, rel: relative(dir, ruta).split(sep).join('/') }))
    .sort((a, b) => a.rel.localeCompare(b.rel));
  for (const { ruta, rel } of archivos) {
    const st = lstatSync(ruta);
    if (st.isSymbolicLink()) {
      const destino = readlinkSync(ruta);
      hash.update(`${rel}\0enlace\0${destino.length}\0${sha256DeBytes(Buffer.from(destino, 'utf8'))}\n`);
    } else {
      const bytes = readFileSync(ruta);
      hash.update(`${rel}\0${bytes.length}\0${sha256DeBytes(bytes)}\n`);
    }
  }
  return hash.digest('hex');
}

/** Compara dos versiones x.y.z: -1, 0 o 1. Lanza si no son semver. */
export function compararVersiones(a, b) {
  if (!ES_SEMVER.test(a) || !ES_SEMVER.test(b)) {
    throw new Error(`verificar-publicacion-ota: versión no semver x.y.z: "${a}" vs "${b}"`);
  }
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/**
 * Decide si se publica. `manifiestoVivo` es el `updates.json` ya
 * publicado o `null` si no hay ninguno (404). Lanza con el motivo
 * exacto cuando publicar sería un error (contenido sin bump o
 * degradación); devuelve `{ publicar, motivo }` en el resto.
 */
export function decidirPublicacion({ versionNueva, contenidoSha256, manifiestoVivo, urgente = false }) {
  if (!ES_SEMVER.test(versionNueva)) {
    throw new Error(`verificar-publicacion-ota: versión nueva no semver x.y.z: "${versionNueva}"`);
  }
  if (!ES_SHA256.test(contenidoSha256 ?? '')) {
    throw new Error('verificar-publicacion-ota: contenidoSha256 inválido');
  }
  if (manifiestoVivo === null || manifiestoVivo === undefined) {
    return { publicar: true, motivo: 'sin-manifiesto-vivo' };
  }
  if (typeof manifiestoVivo !== 'object' || !ES_SEMVER.test(manifiestoVivo.version ?? '')) {
    throw new Error('verificar-publicacion-ota: el manifiesto vivo no tiene una versión válida; no se publica');
  }
  const cmp = compararVersiones(manifiestoVivo.version, versionNueva);
  if (cmp < 0) return { publicar: true, motivo: 'version-nueva' };
  if (cmp > 0) {
    throw new Error(
      `El manifiesto vivo (${manifiestoVivo.version}) es más nuevo que la versión a publicar (${versionNueva}): ` +
        'no se publica para no degradar'
    );
  }
  const contenidoVivo = manifiestoVivo.contenidoSha256;
  if (typeof contenidoVivo === 'string' && contenidoVivo.toLowerCase() === contenidoSha256.toLowerCase()) {
    // Marcar urgente una versión ya publicada (mismo contenido) sí
    // republica: solo cambia el manifiesto firmado, el bundle es el
    // mismo y los teléfonos que aún no la tienen la reciben urgente.
    if (urgente && manifiestoVivo.urgente !== true) return { publicar: true, motivo: 'urgente-mismo-contenido' };
    return { publicar: false, motivo: 'mismo-contenido' };
  }
  throw new Error(
    `El contenido cambió pero la versión sigue en ${versionNueva}: sube la versión en package.json antes de publicar`
  );
}

/**
 * Descarga el manifiesto vivo (con cache-bust: Cloudflare puede servir
 * una copia cacheada y la guarda decidiría sobre datos viejos).
 * 404 -> `null`. Cualquier otro fallo lanza: sin saber qué hay vivo no
 * se publica a ciegas.
 */
export async function descargarManifiestoVivo(url = URL_MANIFIESTO_OTA, fetchImpl = fetch) {
  const separador = url.includes('?') ? '&' : '?';
  const urlConBust = `${url}${separador}guard=${Date.now()}`;
  let respuesta;
  try {
    respuesta = await fetchImpl(urlConBust, {
      cache: 'no-store',
      headers: { 'cache-control': 'no-cache' },
    });
  } catch (e) {
    throw new Error(
      `verificar-publicacion-ota: no se pudo descargar el manifiesto vivo (${e?.message ?? e}); no se publica`
    );
  }
  if (respuesta.status === 404) return null;
  if (!respuesta.ok) {
    throw new Error(
      `verificar-publicacion-ota: el manifiesto vivo devolvió HTTP ${respuesta.status}; no se publica`
    );
  }
  let datos;
  try {
    datos = await respuesta.json();
  } catch {
    throw new Error('verificar-publicacion-ota: el manifiesto vivo no es JSON válido; no se publica');
  }
  if (!datos || typeof datos !== 'object' || !ES_SEMVER.test(datos.version ?? '')) {
    throw new Error('verificar-publicacion-ota: el manifiesto vivo no tiene una versión válida; no se publica');
  }
  if (datos.contenidoSha256 !== undefined && !ES_SHA256.test(datos.contenidoSha256)) {
    throw new Error('verificar-publicacion-ota: el manifiesto vivo trae un contenidoSha256 inválido; no se publica');
  }
  return datos;
}

/** Guarda completa: hash del dist + manifiesto vivo + decisión. */
export async function verificarPublicacionOta({ dist, versionNueva, url = URL_MANIFIESTO_OTA, fetchImpl = fetch, urgente = false }) {
  const contenidoSha256 = hashContenidoDist(dist);
  const manifiestoVivo = await descargarManifiestoVivo(url, fetchImpl);
  const decision = decidirPublicacion({ versionNueva, contenidoSha256, manifiestoVivo, urgente });
  return { ...decision, contenidoSha256, versionViva: manifiestoVivo?.version ?? null };
}

function leerArgOpcional(nombre, argv) {
  const i = argv.indexOf(nombre);
  return i !== -1 && i + 1 < argv.length ? argv[i + 1] : undefined;
}

async function main() {
  const argv = process.argv.slice(2);
  const dist = leerArgOpcional('--dist', argv);
  if (!dist) throw new Error('verificar-publicacion-ota: falta el argumento --dist <directorio>');
  const versionNueva =
    leerArgOpcional('--version', argv) ?? JSON.parse(readFileSync(join(RAIZ, 'package.json'), 'utf8')).version;
  const url = leerArgOpcional('--url', argv) ?? URL_MANIFIESTO_OTA;
  const r = await verificarPublicacionOta({ dist, versionNueva, url, urgente: argv.includes('--urgente') });
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `publicar=${r.publicar}\ncontenidoSha256=${r.contenidoSha256}\n`);
  }
  if (r.publicar) {
    console.log(
      `verificar-publicacion-ota: se publica la ${versionNueva} (motivo: ${r.motivo}; ` +
        `vivo: ${r.versionViva ?? 'ninguno'}; contenido ${r.contenidoSha256.slice(0, 12)}…)`
    );
  } else {
    console.log(
      `verificar-publicacion-ota: la ${versionNueva} ya está publicada con este mismo contenido; no se republica`
    );
  }
}

const esEjecucionDirecta =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (esEjecucionDirecta) {
  main().catch((e) => {
    console.error(`::error::${e?.message ?? e}`);
    process.exit(1);
  });
}
