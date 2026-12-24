/**
 * Manifiesto de Android (lotes C1 y C4): permisos que necesita la app.
 * C1: ACCESS_NETWORK_STATE para @capacitor/network.
 * C4: VIBRATE porque la app vibra (navigator.vibrate).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function manifiesto() {
  return readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
}

describe('manifiesto de Android (C1, C4)', () => {
  it('declara ACCESS_NETWORK_STATE (C1)', () => {
    expect(manifiesto()).toContain('android.permission.ACCESS_NETWORK_STATE');
  });

  it('declara VIBRATE (C4)', () => {
    expect(manifiesto()).toContain('android.permission.VIBRATE');
  });

  it('sigue declarando INTERNET y CAMERA', () => {
    const xml = manifiesto();
    expect(xml).toContain('android.permission.INTERNET');
    expect(xml).toContain('android.permission.CAMERA');
  });
});

describe('manifiesto: sin alarma exacta (robustez)', () => {
  it('retira SCHEDULE_EXACT_ALARM de la fusión con el plugin', () => {
    const xml = manifiesto();
    expect(xml).toContain('android.permission.SCHEDULE_EXACT_ALARM');
    expect(xml).toContain('tools:node="remove"');
    expect(xml).toContain('xmlns:tools=');
    expect(xml).toContain('android.permission.POST_NOTIFICATIONS');
  });
});
