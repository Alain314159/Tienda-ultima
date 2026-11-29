/**
 * Comprobación de la documentación (ítem I3 de la checklist).
 *
 * Sin dependencias: solo Node. Lo ejecuta la CI
 * (`.github/workflows/docs.yml`) y se puede correr en local con:
 *
 *   node scripts/check-docs.mjs
 *
 * Comprueba tres cosas:
 * 1. Enlaces internos: todo enlace relativo a un `.md` existe, y todo
 *    ancla `#...` apunta a un encabezado real del archivo destino.
 *    (Los enlaces externos no se comprueban aquí: sin red no se puede
 *    distinguir un enlace roto de un corte de red.)
 * 2. Cabecera: cada archivo de `docs/` tiene, en sus primeras 15 líneas,
 *    lector, tipo Diátaxis y `Última revisión: AAAA-MM-DD`.
 * 3. Sin huérfanos: cada archivo de `docs/` está enlazado desde
 *    `docs/README.md` (o, para los ADR, desde `docs/decisions/README.md`).
 */
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs');

const fallos = [];
const avisar = (msg) => fallos.push(msg);

/** Todos los `.md` bajo un directorio (recursivo). */
function listarMd(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listarMd(p));
    else if (e.isFile() && extname(e.name) === '.md') out.push(p);
  }
  return out;
}

/** Slug de ancla estilo GitHub, aproximado. */
function slug(titulo) {
  return titulo
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s\-_]/gu, '')
    .replace(/\s+/g, '-');
}

function encabezados(texto) {
  const set = new Set();
  for (const m of texto.matchAll(/^#{1,6}\s+(.+)$/gm)) set.add(slug(m[1]));
  return set;
}

const LINK_RE = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

function comprobarEnlaces(archivo, texto) {
  for (const m of texto.matchAll(LINK_RE)) {
    const destino = m[1];
    if (/^(https?:|mailto:|tel:)/i.test(destino)) continue;
    if (destino.startsWith('#')) {
      if (!encabezados(texto).has(slug(destino.slice(1)))) {
        avisar(`${rel(archivo)}: ancla rota ${destino}`);
      }
      continue;
    }
    const [ruta, ancla] = destino.split('#');
    if (!ruta) continue;
    const resuelto = resolve(dirname(archivo), decodeURIComponent(ruta));
    if (!existsSync(resuelto)) {
      avisar(`${rel(archivo)}: enlace roto ${destino}`);
      continue;
    }
    if (ancla && extname(resuelto) === '.md') {
      const enc = encabezados(readFileSync(resuelto, 'utf8'));
      if (!enc.has(slug(decodeURIComponent(ancla)))) {
        avisar(`${rel(archivo)}: ancla rota ${destino}`);
      }
    }
  }
}

function rel(p) {
  return relative(ROOT, p);
}

/** Enlaces `.md` que salen de un archivo (rutas resueltas). */
function enlacesMd(archivo) {
  const texto = readFileSync(archivo, 'utf8');
  const out = new Set();
  for (const m of texto.matchAll(LINK_RE)) {
    const destino = m[1].split('#')[0];
    if (!destino || /^(https?:|mailto:|tel:)/i.test(destino)) continue;
    if (extname(destino) === '.md') {
      out.add(resolve(dirname(archivo), decodeURIComponent(destino)));
    }
  }
  return out;
}

const archivosDocs = listarMd(DOCS);
const archivosRaiz = ['README.md', 'CHANGELOG.md', 'SECURITY.md', 'CONTRIBUTING.md']
  .map((f) => join(ROOT, f))
  .filter((f) => existsSync(f));

for (const archivo of [...archivosDocs, ...archivosRaiz]) {
  comprobarEnlaces(archivo, readFileSync(archivo, 'utf8'));
}

// Cabeceras en docs/
for (const archivo of archivosDocs) {
  const primeras = readFileSync(archivo, 'utf8').split('\n').slice(0, 15).join('\n');
  for (const campo of ['Lector:', 'Tipo:', 'Última revisión:']) {
    if (!primeras.includes(campo)) {
      avisar(`${rel(archivo)}: falta la cabecera (${campo})`);
    }
  }
  const m = primeras.match(/Última revisión:\*?\*?\s*(\d{4}-\d{2}(?:-\d{2})?)/);
  if (!m) avisar(`${rel(archivo)}: la última revisión no tiene fecha ISO (AAAA-MM-DD o AAAA-MM)`);
}

// Sin huérfanos
const indiceDocs = enlacesMd(join(DOCS, 'README.md'));
for (const archivo of archivosDocs) {
  if (archivo === join(DOCS, 'README.md')) continue;
  if (archivo.startsWith(join(DOCS, 'decisions'))) continue;
  if (!indiceDocs.has(archivo)) {
    avisar(`${rel(archivo)}: huérfano, no enlazado desde docs/README.md`);
  }
}
const indiceAdr = enlacesMd(join(DOCS, 'decisions', 'README.md'));
for (const archivo of archivosDocs.filter((a) => a.startsWith(join(DOCS, 'decisions')))) {
  if (archivo === join(DOCS, 'decisions', 'README.md')) continue;
  if (!indiceAdr.has(archivo)) {
    avisar(`${rel(archivo)}: huérfano, no enlazado desde docs/decisions/README.md`);
  }
}

if (fallos.length) {
  console.error(`check-docs: ${fallos.length} problema(s):`);
  for (const f of fallos) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`check-docs: OK (${archivosDocs.length} archivos en docs/, ${archivosRaiz.length} en raíz)`);
