#!/usr/bin/env node
/**
 * Presupuestos deterministas del build (robustez 2026-12-23, tanda 3).
 *
 * El presupuesto de precache (scripts/medir-precache.mjs) ya existía y
 * sigue siendo el gate principal de la primera instalación. Este
 * script añade los otros dos tamaños que importan y que nadie medía
 * en PR, siempre en bytes deterministas (nada de milisegundos: el
 * tiempo en un runner compartido es lotería, el tamaño no):
 *
 * 1. Entrada: el JS+CSS que index.html carga de forma síncrona
 *    (script module + hojas de estilo + modulepreload). Es lo que el
 *    teléfono parsea antes de pintar; un import pesado que se cuele
 *    en la entrada se ve aquí aunque el precache total no se mueva.
 * 2. Dist total: todo lo que viaja en el zip OTA de deploy.yml
 *    (`zip -qr bundle.zip dist/`). En PR se mide el dist sin
 *    comprimir como proxy determinista; en deploy, con `--zip`, se
 *    mide el zip real antes de firmarlo.
 *
 * Calibrado el 2026-12-23 sobre el build de producción de la base
 * 569ea0f (v7.4.0), medido en local: entrada 723,29 KiB en 42
 * archivos síncronos, dist total 2.372,13 KiB en 144 archivos y zip
 * OTA 1.004,52 KiB (mismo `zip -qr` de deploy.yml). Presupuesto =
 * medido + ~1 %, como el de precache. Subirlo exige justificar qué
 * entra; bajarlo cuando el build adelgace (trinquete).
 *
 * Uso:
 *   node scripts/presupuestos-build.mjs [dist]
 *   node scripts/presupuestos-build.mjs [dist] --zip ota-dist/bundle.zip
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Presupuesto de la entrada síncrona (JS+CSS de index.html), en KiB. */
export const PRESUPUESTO_ENTRADA_KIB = 731;

/** Presupuesto del dist completo sin comprimir (proxy del zip OTA), en KiB. */
export const PRESUPUESTO_DIST_KIB = 2396;

/** Presupuesto del zip OTA real, en KiB (solo con --zip en deploy). */
export const PRESUPUESTO_ZIP_KIB = 1015;

/**
 * Archivos que index.html carga de forma síncrona: script module,
 * hojas de estilo y modulepreload. Devuelve rutas relativas a dist.
 * Lanza si no hay script de entrada (eso sería un build roto).
 */
export function extraerEntrada(html) {
  const rutas = [];
  const re = /<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const etiqueta = m[0];
    const esScriptModule = etiqueta.startsWith('<script') && /type="module"/.test(etiqueta);
    const esEstilo = /rel="stylesheet"/.test(etiqueta);
    const esPreload = /rel="modulepreload"/.test(etiqueta);
    if (esScriptModule || esEstilo || esPreload) rutas.push(m[1]);
  }
  if (!rutas.some((r) => r.endsWith('.js'))) {
    throw new Error('presupuestos-build: index.html sin script de entrada');
  }
  // Las rutas llevan la base (/Tienda-ultima/assets/...): el archivo
  // vive bajo dist/ sin la base. Se recorta hasta assets/ o el nombre.
  return [...new Set(rutas)].map((r) => {
    const limpia = r.replace(/^\.?\//, '');
    const idx = limpia.indexOf('assets/');
    return idx >= 0 ? limpia.slice(idx) : limpia;
  });
}

/** KiB totales de una lista de rutas relativas a dist. Lanza si falta alguna. */
export function medirArchivos(dirDist, rutas) {
  let bytes = 0;
  const detalle = [];
  for (const ruta of rutas) {
    const tam = statSync(join(dirDist, ruta)).size;
    bytes += tam;
    detalle.push({ ruta, kib: tam / 1024 });
  }
  detalle.sort((a, b) => b.kib - a.kib);
  return { kib: bytes / 1024, detalle };
}

/** KiB totales de todo el árbol de dist (proxy sin comprimir del zip OTA). */
export function medirDist(dirDist) {
  let bytes = 0;
  let archivos = 0;
  const pila = [dirDist];
  while (pila.length > 0) {
    const dir = pila.pop();
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const ruta = join(dir, e.name);
      if (e.isDirectory()) pila.push(ruta);
      else if (e.isFile()) {
        bytes += statSync(ruta).size;
        archivos += 1;
      }
    }
  }
  if (archivos === 0) throw new Error(`presupuestos-build: dist vacío en ${dirDist}`);
  return { kib: bytes / 1024, archivos };
}

export function evaluarPresupuesto(kib, presupuesto) {
  if (kib > presupuesto) return 'excede';
  if (kib > presupuesto * 0.99) return 'aviso';
  return 'ok';
}

function comprobar(nombre, kib, presupuesto, detalle) {
  const estado = evaluarPresupuesto(kib, presupuesto);
  console.log(
    `${nombre}: ${kib.toFixed(2)} KiB (presupuesto ${presupuesto} KiB, ${((kib / presupuesto) * 100).toFixed(1)} %)` +
      (detalle ? ` — ${detalle}` : '')
  );
  if (estado === 'aviso') {
    console.log(`::warning::${nombre} va por el ${((kib / presupuesto) * 100).toFixed(1)} % del presupuesto.`);
  }
  return estado !== 'excede';
}

const esEjecucionDirecta =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (esEjecucionDirecta) {
  const args = process.argv.slice(2);
  const idxZip = args.indexOf('--zip');
  const rutaZip = idxZip >= 0 ? args[idxZip + 1] : null;
  const dirDist = args.find((a) => !a.startsWith('--') && a !== rutaZip)
    ? resolve(process.cwd(), args.find((a) => !a.startsWith('--') && a !== rutaZip))
    : join(RAIZ, 'dist');

  let todoOk = true;
  const html = readFileSync(join(dirDist, 'index.html'), 'utf8');
  const entrada = medirArchivos(dirDist, extraerEntrada(html));
  todoOk =
    comprobar(
      'entrada',
      entrada.kib,
      PRESUPUESTO_ENTRADA_KIB,
      entrada.detalle.map((d) => `${d.ruta} ${d.kib.toFixed(1)} KiB`).join(' · ')
    ) && todoOk;

  const dist = medirDist(dirDist);
  todoOk = comprobar('dist total', dist.kib, PRESUPUESTO_DIST_KIB, `${dist.archivos} archivos`) && todoOk;

  if (rutaZip) {
    const kibZip = statSync(resolve(process.cwd(), rutaZip)).size / 1024;
    todoOk = comprobar('zip OTA', kibZip, PRESUPUESTO_ZIP_KIB, rutaZip) && todoOk;
  }

  if (!todoOk) {
    console.error(
      '::error::Un presupuesto de tamaño se ha superado. Saca lo nuevo de la entrada/dist (import dinámico, ' +
        'globIgnores en vite.config.ts) o sube el presupuesto en scripts/presupuestos-build.mjs justificando ' +
        'qué entra y por qué debe viajar en cada OTA.'
    );
    process.exit(1);
  }
}
