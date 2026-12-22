/**
 * Verificación REN-E1 / REN-E2 / REN-P1 (lote r9).
 *
 * Camina el grafo de imports ESTÁTICOS desde el entry `index-*.js` y
 * comprueba que ningún chunk del arranque importe los vendors bajo
 * demanda (chart-vendor, supabase-vendor). Además comprueba que el
 * precache del SW no incluya los chunks perezosos (chart-vendor) y que
 * los chunks retirados el 2026-12-22 (ZXing, jsPDF y arrastres) ya no
 * existan en dist.
 *
 * Uso: `npm run build` y luego `node scripts/verificar-rendimiento-r9.mjs`
 * Sale con código 1 si alguna comprobación falla.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const DIST = new URL('../dist/', import.meta.url).pathname;
const ASSETS = join(DIST, 'assets');

const VENDORS_ARRANQUE = ['chart-vendor', 'supabase-vendor'];
// REN-P1: schemas-* NO está aquí a propósito: guardar un producto es
// acción diaria sin fallback si el import() dinámico de Zod falla
// offline, así que schemas sigue precacheado (ver vite.config.ts).
const PRECACHE_PROHIBIDOS = ['chart-vendor-'];
// Retirados el 2026-12-22 (escáner ZXing y PDF jsPDF/autotable con
// html2canvas/canvg/purify): ningún chunk suyo debe volver a dist.
const CHUNKS_RETIRADOS = ['zxing', 'jspdf', 'html2canvas', 'canvg', 'purify'];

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

for (const retirado of CHUNKS_RETIRADOS) {
  const presentes = archivos.filter((c) => c.toLowerCase().includes(retirado));
  comprobar(
    presentes.length === 0,
    'sin chunk retirado ' + retirado + (presentes.length ? ' (presentes: ' + presentes.join(', ') + ')' : '')
  );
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
