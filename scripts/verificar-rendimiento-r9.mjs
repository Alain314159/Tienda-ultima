/**
 * Verificación REN-E1 / REN-E2 / REN-P1 (lote r9).
 *
 * Camina el grafo de imports ESTÁTICOS desde el entry `index-*.js` y
 * comprueba que ningún chunk del arranque importe los vendors bajo
 * demanda (chart-vendor, canvg-vendor, supabase-vendor, jspdf). Además
 * comprueba que el precache del SW no incluya los chunks muertos o
 * perezosos (purify, schemas, chart-vendor, canvg-vendor, ZXing).
 *
 * Uso: `npm run build` y luego `node scripts/verificar-rendimiento-r9.mjs`
 * Sale con código 1 si alguna comprobación falla.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const DIST = new URL('../dist/', import.meta.url).pathname;
const ASSETS = join(DIST, 'assets');

const VENDORS_ARRANQUE = ['chart-vendor', 'canvg-vendor', 'supabase-vendor', 'jspdf'];
// REN-P1: schemas-* NO está aquí a propósito: guardar un producto es
// acción diaria sin fallback si el import() dinámico de Zod falla
// offline, así que schemas sigue precacheado (ver vite.config.ts).
// REND-96: ZXing (lector de códigos) TAMPOCO va en el precache: solo se
// usa al escanear, con import() dinámico, y el escáner avisa si es la
// primera vez sin internet. Los nombres son los chunks de Rolldown para
// @zxing/library y @zxing/browser; si cambian, actualizar aquí y en
// vite.config.ts (globIgnores + runtimeCaching).
const PRECACHE_PROHIBIDOS = [
  'purify.es-',
  'chart-vendor-',
  'canvg-vendor-',
  'esm-wNALX1j8.js',
  'esm-Ca3AVOhw.js',
];

let fallos = 0;
function comprobar(ok, mensaje) {
  console.log((ok ? '  OK  ' : '  FALLO  ') + mensaje);
  if (!ok) fallos++;
}

const archivos = readdirSync(ASSETS).filter((f) => f.endsWith('.js'));
// Imports estáticos: `from"./X.js"` (minificado) o `from './X.js'`.
const IMPORT_RE = /from\s*["']\.\/([^"']+\.js)["']/g;

function importsEstaticos(archivo) {
  const texto = readFileSync(join(ASSETS, archivo), 'utf8');
  const deps = new Set();
  let m;
  while ((m = IMPORT_RE.exec(texto)) !== null) deps.add(m[1]);
  return deps;
}

// Grafo estático desde el entry.
const entry = archivos.find((f) => /^index-[A-Za-z0-9_-]+\.js$/.test(f));
if (!entry) {
  console.error('No se encontró el entry index-*.js en dist/assets');
  process.exit(1);
}
const alcanzables = new Set([entry]);
const cola = [entry];
while (cola.length) {
  const actual = cola.pop();
  for (const dep of importsEstaticos(actual)) {
    if (!alcanzables.has(dep)) {
      alcanzables.add(dep);
      cola.push(dep);
    }
  }
}
console.log('Entry: ' + entry);
console.log('Chunks alcanzables estáticamente desde el arranque: ' + alcanzables.size);

for (const vendor of VENDORS_ARRANQUE) {
  const culpables = [...alcanzables].filter((c) => c.startsWith(vendor));
  comprobar(
    culpables.length === 0,
    'ningún chunk del arranque importa ' + vendor + (culpables.length ? ' (lo importan: ' + culpables.join(', ') + ')' : '')
  );
}

// El chunk de jspdf NO debe importar canvg estático (REN-E2): canvg solo
// llega por el import() dinámico del plugin SVG de jsPDF, que la app no usa.
const jspdf = archivos.find((f) => f.startsWith('jspdf.es.min-'));
if (jspdf) {
  const deps = importsEstaticos(jspdf);
  comprobar(
    ![...deps].some((d) => d.startsWith('canvg-vendor-')),
    'jspdf.es.min no importa canvg-vendor estático (deps: ' + [...deps].join(', ') + ')'
  );
} else {
  comprobar(false, 'no se encontró el chunk jspdf.es.min-*.js');
}

// Precache del SW.
const sw = readFileSync(join(DIST, 'sw.js'), 'utf8');
const precache = [...sw.matchAll(/url:"([^"]+)"/g)].map((m) => m[1]);
console.log('Entradas en el precache: ' + precache.length);
let totalPrecache = 0;
for (const u of precache) {
  try {
    totalPrecache += statSync(join(DIST, u)).size;
  } catch {
    /* URL externa o ausente: no cuenta */
  }
}
console.log('Tamaño del precache: ' + (totalPrecache / 1024).toFixed(1) + ' KiB');
for (const prohibido of PRECACHE_PROHIBIDOS) {
  const dentro = precache.filter((u) => u.includes(prohibido));
  comprobar(dentro.length === 0, 'precache sin ' + prohibido + (dentro.length ? ' (dentro: ' + dentro.join(', ') + ')' : ''));
}
// REN-P1 (valoración): schemas-* sigue precacheado a propósito (ver arriba).
comprobar(
  precache.some((u) => u.includes('schemas-')),
  'precache CON schemas- (guardar producto offline lo necesita)'
);

if (fallos > 0) {
  console.error('\n' + fallos + ' comprobación(es) fallida(s).');
  process.exit(1);
}
console.log('\nTodas las comprobaciones REN-E1/REN-E2/REN-P1 pasaron.');
