#!/usr/bin/env node
/**
 * Sincroniza el versionado nativo de Android con package.json (lote O1/C2).
 *
 * El aviso del diseño OTA: `android/app/build.gradle` tenía
 * `versionCode 1` / `versionName "1.0"` mientras la app iba por 6.0.0.
 * Android RECHAZA instalar una actualización con versionCode igual o
 * menor que el instalado, así que reinstalar el APK por encima fallaba y
 * obligaba a desinstalar (perdiendo los datos locales). Además el
 * manifiesto OTA usa `minNativeVersionCode` para no ofrecer un bundle a
 * un APK viejo: ese número solo tiene sentido si el versionCode del APK
 * es real.
 *
 * Fórmula (la misma que usa el manifiesto OTA y el lote C2 de Capacitor):
 *   versionCode = major * 10000 + minor * 100 + patch
 *   versionName = version de package.json
 * Ejemplos: 6.0.0 -> 60000, 7.0.0 -> 70000, 7.1.3 -> 70103.
 *
 * Se ejecuta antes de cada build Capacitor (`build:cap` lo corre primero)
 * y en CI (el job `apk` de deploy.yml). Es idempotente: si build.gradle
 * ya está en sync, no toca el archivo. Falla si no encuentra las líneas
 * en `build.gradle` (C2).
 *
 * Uso: node scripts/sync-android-version.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Convierte una versión semver "x.y.z" en versionCode de Android.
 * Solo acepta x.y.z numérico (sin pre-release); si no, lanza.
 */
export function versionCodeDe(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!m) throw new Error(`sync-android-version: versión no semver x.y.z: "${version}"`);
  const [major, minor, patch] = m.slice(1).map(Number);
  return major * 10000 + minor * 100 + patch;
}

export function sincronizarVersionAndroid() {
  const pkg = JSON.parse(readFileSync(join(RAIZ, 'package.json'), 'utf8'));
  const version = pkg.version;
  const versionCode = versionCodeDe(version);
  const rutaGradle = join(RAIZ, 'android', 'app', 'build.gradle');
  let gradle = readFileSync(rutaGradle, 'utf8');
  // C2: fallar si no están las líneas (antes el script decía "ya en sync"
  // aunque faltaran, y el APK seguiría con la versión vieja).
  if (!/^(\s*)versionCode \d+$/m.test(gradle) || !/^(\s*)versionName "[^"]*"$/m.test(gradle)) {
    throw new Error(`sync-android-version: no se encontraron versionCode/versionName en ${rutaGradle}`);
  }
  const antes = gradle;
  gradle = gradle.replace(/^(\s*)versionCode \d+$/m, `$1versionCode ${versionCode}`);
  gradle = gradle.replace(/^(\s*)versionName "[^"]*"$/m, `$1versionName "${version}"`);
  if (gradle === antes) {
    console.log(`sync-android-version: build.gradle ya en sync (versionCode ${versionCode}, versionName "${version}")`);
    return { version, versionCode, cambiado: false };
  }
  writeFileSync(rutaGradle, gradle, 'utf8');
  console.log(`sync-android-version: build.gradle actualizado -> versionCode ${versionCode}, versionName "${version}"`);
  return { version, versionCode, cambiado: true };
}

// Solo se ejecuta al invocarlo directamente, no al importarlo (el
// manifiesto OTA lo importa para reutilizar versionCodeDe). process.argv[1]
// es undefined cuando se importa desde `node -e` o un test: se protege.
const esEjecucionDirecta =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (esEjecucionDirecta) {
  sincronizarVersionAndroid();
}
