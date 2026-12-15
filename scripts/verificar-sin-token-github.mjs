#!/usr/bin/env node
/**
 * Assert de CI (oleada 1, punto 7): ningún token de GitHub entra en el
 * bundle publicado.
 *
 * `StatusPanel.vue` lee `VITE_GITHUB_TOKEN` de `.env.local` en tiempo
 * de compilación: si un build lo incluye, el token queda incrustado en
 * el JS que se publica (Pages/APK/OTA). La doc afirmaba que eso no
 * pasa en CI, pero nadie lo garantizaba. Este script escanea el
 * directorio de build (por defecto `dist/`) y FALLA si encuentra:
 *
 * - el valor de `VITE_GITHUB_TOKEN` del entorno, si está puesto (sin
 *   imprimirlo nunca), o
 * - cualquier cadena con forma de token de GitHub (`ghp_…`,
 *   `github_pat_…`, `gho_…`, `ghu_…`, `ghs_…`, `ghr_…`).
 *
 * Uso: `node scripts/verificar-sin-token-github.mjs [directorio]`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const directorio = process.argv[2] ?? 'dist';
const PATRON_TOKEN = /(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}/;
const tokenEntorno = process.env.VITE_GITHUB_TOKEN ?? '';

function* archivos(dir) {
  for (const nombre of readdirSync(dir)) {
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) yield* archivos(ruta);
    else yield ruta;
  }
}

let fallos = 0;
for (const ruta of archivos(directorio)) {
  let contenido;
  try {
    contenido = readFileSync(ruta, 'utf8');
  } catch {
    continue; // binario ilegible como texto: no puede llevar el token en claro útil
  }
  if (tokenEntorno && contenido.includes(tokenEntorno)) {
    console.error(`FALLO: el valor de VITE_GITHUB_TOKEN está incrustado en ${ruta}`);
    fallos++;
  }
  if (PATRON_TOKEN.test(contenido)) {
    console.error(`FALLO: cadena con forma de token de GitHub en ${ruta}`);
    fallos++;
  }
}

if (fallos > 0) {
  console.error('El bundle publicado NO puede llevar un token de GitHub. Revisa .env.local / el entorno del build.');
  process.exit(1);
}
console.log(`OK: sin token de GitHub en ${directorio}/`);
