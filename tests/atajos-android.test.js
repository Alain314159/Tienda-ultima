/**
 * Atajos de Android (oleada 7.11, zona E): «Vender», «Cobrar fiado»
 * y «Arqueo» desde el icono (shortcuts.xml → tiendapro://ir/<seccion>).
 *
 * - Lista blanca cerrada: solo ventas/fiados/caja navegan; el regreso
 *   de Google (tiendapro://auth), subrutas y esquemas ajenos se ignoran.
 * - En frío llega por getLaunchUrl y en caliente por appUrlOpen; el
 *   mismo enlace por las dos vías al arrancar navega una sola vez.
 * - shortcuts.xml, AndroidManifest.xml y la lista blanca coinciden:
 *   si alguien añade un atajo sin tocar el servicio (o al revés),
 *   este test lo caza antes de compilar el APK.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { RUTAS_ATAJO, rutaDeEnlaceAtajo, registrarAtajosAndroid } from '../src/services/atajosAndroid';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (rel) => readFileSync(join(RAIZ, rel), 'utf8');

describe('rutaDeEnlaceAtajo: lista blanca', () => {
  it('los tres atajos navegan a su sección', () => {
    expect(rutaDeEnlaceAtajo('tiendapro://ir/ventas')).toBe('ventas');
    expect(rutaDeEnlaceAtajo('tiendapro://ir/fiados')).toBe('fiados');
    expect(rutaDeEnlaceAtajo('tiendapro://ir/caja')).toBe('caja');
    expect(rutaDeEnlaceAtajo('tiendapro://ir/caja/')).toBe('caja');
  });

  it('el regreso de Google no es un atajo (lo atiende nube.ts)', () => {
    expect(rutaDeEnlaceAtajo('tiendapro://auth?code=XYZ&state=abc')).toBe(null);
  });

  it('fuera de la lista blanca no se navega', () => {
    for (const url of [
      'tiendapro://ir/dashboard',
      'tiendapro://ir/resumenes',
      'tiendapro://ir/ventas/abonos',
      'tiendapro://ir/',
      'tiendapro://ir',
      'tiendapro://otro/ventas',
      'https://ir/ventas',
      'tiendapro://ir/VENTAS',
      'no-es-una-url',
      '',
      null,
      undefined,
    ]) {
      expect(rutaDeEnlaceAtajo(url)).toBe(null);
    }
  });
});

describe('registrarAtajosAndroid', () => {
  function appFalsa(urlLanzamiento) {
    let cb = null;
    return {
      getLaunchUrl: vi.fn(async () => (urlLanzamiento ? { url: urlLanzamiento } : undefined)),
      addListener: vi.fn(async (_evento, fn) => {
        cb = fn;
        return { remove: vi.fn(async () => {}) };
      }),
      emitir: (url) => cb?.({ url }),
    };
  }

  it('en frío navega desde la URL de lanzamiento', async () => {
    const navegar = vi.fn();
    await registrarAtajosAndroid(navegar, appFalsa('tiendapro://ir/fiados'));
    expect(navegar).toHaveBeenCalledTimes(1);
    expect(navegar).toHaveBeenCalledWith('fiados');
  });

  it('en caliente navega desde appUrlOpen e ignora auth', async () => {
    const navegar = vi.fn();
    const app = appFalsa(null);
    await registrarAtajosAndroid(navegar, app);
    app.emitir('tiendapro://auth?code=XYZ');
    app.emitir('tiendapro://ir/caja');
    expect(navegar).toHaveBeenCalledTimes(1);
    expect(navegar).toHaveBeenCalledWith('caja');
  });

  it('el mismo enlace por las dos vías al arrancar navega una vez', async () => {
    const navegar = vi.fn();
    const app = appFalsa('tiendapro://ir/ventas');
    await registrarAtajosAndroid(navegar, app);
    app.emitir('tiendapro://ir/ventas');
    expect(navegar).toHaveBeenCalledTimes(1);
    // Otro atajo distinto sí navega aunque sea enseguida.
    app.emitir('tiendapro://ir/fiados');
    expect(navegar).toHaveBeenCalledTimes(2);
  });

  it('sin URL de lanzamiento legible, el caliente sigue vivo', async () => {
    const navegar = vi.fn();
    const app = appFalsa(null);
    app.getLaunchUrl = vi.fn(async () => {
      throw new Error('sin lanzamiento');
    });
    await registrarAtajosAndroid(navegar, app);
    app.emitir('tiendapro://ir/ventas');
    expect(navegar).toHaveBeenCalledWith('ventas');
  });
});

describe('shortcuts.xml y manifiesto coinciden con la lista blanca', () => {
  const shortcuts = leer('android/app/src/main/res/xml/shortcuts.xml');
  const manifiesto = leer('android/app/src/main/AndroidManifest.xml');
  const strings = leer('android/app/src/main/res/values/strings.xml');

  it('cada atajo apunta a una sección de la lista blanca, sin sobrar ninguna', () => {
    const enlaces = [...shortcuts.matchAll(/android:data="tiendapro:\/\/ir\/([a-z]+)"/g)].map((m) => m[1]);
    expect(enlaces.sort()).toEqual([...RUTAS_ATAJO].sort());
  });

  it('los intents son explícitos a MainActivity (ninguna otra app los dispara)', () => {
    const intents = shortcuts.match(/<intent[\s\S]*?\/>/g) ?? [];
    expect(intents).toHaveLength(3);
    for (const intent of intents) {
      expect(intent).toContain('android:targetPackage="com.tiendapro.app"');
      expect(intent).toContain('android:targetClass="com.tiendapro.app.MainActivity"');
    }
  });

  it('etiquetas e iconos referenciados existen', () => {
    for (const m of shortcuts.matchAll(/@string\/(atajo_[a-z_]+)/g)) {
      expect(strings).toContain(`name="${m[1]}"`);
    }
    for (const m of shortcuts.matchAll(/@drawable\/(ic_atajo_[a-z]+)/g)) {
      expect(existsSync(join(RAIZ, 'android/app/src/main/res/drawable', m[1] + '.xml'))).toBe(true);
    }
  });

  it('el manifiesto declara los atajos y el filtro ir sin BROWSABLE', () => {
    expect(manifiesto).toContain('android:name="android.app.shortcuts"');
    expect(manifiesto).toContain('android:resource="@xml/shortcuts"');
    const filtroIr = manifiesto.match(
      /<intent-filter>(?:(?!<\/intent-filter>)[\s\S])*?android:host="ir"[\s\S]*?<\/intent-filter>/
    );
    expect(filtroIr).not.toBe(null);
    expect(filtroIr[0]).not.toContain('BROWSABLE');
    // El regreso de Google conserva su filtro propio, intacto.
    expect(manifiesto).toContain('android:host="auth"');
  });
});
