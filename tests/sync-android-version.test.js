/**
 * Sincronización de la versión de Android con `package.json`
 * (lote C2, hallazgo H2): versionCode = mayor*10000 + menor*100 + parche.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { versionACodigo } from '../scripts/sync-android-version.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(ROOT, 'scripts', 'sync-android-version.mjs');

describe('versionACodigo', () => {
  it('6.0.0 → 60000', () => expect(versionACodigo('6.0.0')).toBe(60000));
  it('7.0.0 → 70000', () => expect(versionACodigo('7.0.0')).toBe(70000));
  it('6.1.2 → 60102', () => expect(versionACodigo('6.1.2')).toBe(60102));
  it('10.2.3 → 100203', () => expect(versionACodigo('10.2.3')).toBe(100203));
  it('rechaza versiones inválidas', () => {
    expect(() => versionACodigo('6.0')).toThrow();
    expect(() => versionACodigo('v6.0.0')).toThrow();
    expect(() => versionACodigo('6.0.x')).toThrow();
  });
});

describe('script sobre una copia temporal', () => {
  let dir;
  const GRADLE_BASE = [
    'android {',
    '    defaultConfig {',
    '        applicationId "com.tiendapro.app"',
    '        versionCode 1',
    '        versionName "1.0"',
    '    }',
    '}',
    '',
  ].join('\n');

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sync-version-'));
    mkdirSync(join(dir, 'android', 'app'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '6.1.2' }));
    writeFileSync(join(dir, 'android', 'app', 'build.gradle'), GRADLE_BASE);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function correr() {
    return execFileSync('node', [SCRIPT, '--root', dir], { encoding: 'utf8' });
  }

  function leerGradle() {
    return readFileSync(join(dir, 'android', 'app', 'build.gradle'), 'utf8');
  }

  it('escribe versionCode y versionName según package.json', () => {
    correr();
    const gradle = leerGradle();
    expect(gradle).toContain('versionCode 60102');
    expect(gradle).toContain('versionName "6.1.2"');
    expect(gradle).not.toContain('versionCode 1');
    expect(gradle).not.toContain('versionName "1.0"');
  });

  it('es idempotente: la segunda vez no toca nada', () => {
    correr();
    const trasPrimera = leerGradle();
    const salida = correr();
    expect(salida).toContain('ya estaba al día');
    expect(leerGradle()).toBe(trasPrimera);
  });

  it('falla si no encuentra las líneas', () => {
    writeFileSync(join(dir, 'android', 'app', 'build.gradle'), 'android {\n}\n');
    expect(() => correr()).toThrow(/versionCode/);
  });
});

describe('build.gradle real coincide con package.json', () => {
  it('versionCode y versionName son los de package.json', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const gradle = readFileSync(join(ROOT, 'android', 'app', 'build.gradle'), 'utf8');
    const codigo = versionACodigo(pkg.version);
    expect(gradle).toContain(`versionCode ${codigo}`);
    expect(gradle).toContain(`versionName "${pkg.version}"`);
  });
});
