/**
 * Oleada 3 (punto 13): medidor de precache con presupuesto en CI.
 * La medición real corre en quality.yml tras el build; aquí se prueba
 * la lógica (parseo del manifiesto, deduplicación y umbrales) con un
 * dist de juguete, sin depender del build.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PRESUPUESTO_PRECACHE_KIB,
  extraerUrlsPrecache,
  medirPrecache,
  evaluarPresupuesto,
} from '../scripts/medir-precache.mjs';

describe('oleada 3 — presupuesto de precache', () => {
  it('extrae las URLs del manifiesto y deduplica', () => {
    const sw =
      'precacheAndRoute([{url:"index.html",revision:"a"},{url:"assets/x.js",revision:null},' +
      '{url:"index.html",revision:"a"}])';
    expect(extraerUrlsPrecache(sw)).toEqual(['index.html', 'assets/x.js']);
  });

  it('umbrales: ok / aviso al 99 % / excede sobre el presupuesto', () => {
    expect(evaluarPresupuesto(PRESUPUESTO_PRECACHE_KIB * 0.9)).toBe('ok');
    expect(evaluarPresupuesto(PRESUPUESTO_PRECACHE_KIB * 0.995)).toBe('aviso');
    expect(evaluarPresupuesto(PRESUPUESTO_PRECACHE_KIB + 1)).toBe('excede');
    expect(evaluarPresupuesto(PRESUPUESTO_PRECACHE_KIB)).not.toBe('excede');
  });

  describe('medirPrecache sobre un dist de juguete', () => {
    let dir;
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'precache-'));
      mkdirSync(join(dir, 'assets'));
      writeFileSync(join(dir, 'index.html'), 'x'.repeat(1024));
      writeFileSync(join(dir, 'assets', 'x.js'), 'y'.repeat(2048));
      writeFileSync(
        join(dir, 'sw.js'),
        'precacheAndRoute([{url:"index.html",revision:"a"},{url:"assets/x.js",revision:null},{url:"index.html",revision:"a"}])'
      );
    });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it('suma las URLs únicas una sola vez', () => {
      const m = medirPrecache(dir);
      expect(m.entradas).toBe(2);
      expect(m.kib).toBeCloseTo(3, 5);
      expect(m.detalle[0].url).toBe('assets/x.js');
    });

    it('lanza si el manifiesto está vacío o falta un archivo', () => {
      const vacio = mkdtempSync(join(tmpdir(), 'precache-vacio-'));
      writeFileSync(join(vacio, 'sw.js'), 'precacheAndRoute([])');
      expect(() => medirPrecache(vacio)).toThrow(/sin entradas/);
      rmSync(vacio, { recursive: true, force: true });
      const roto = mkdtempSync(join(tmpdir(), 'precache-roto-'));
      writeFileSync(join(roto, 'sw.js'), 'precacheAndRoute([{url:"no-existe.js",revision:null}])');
      expect(() => medirPrecache(roto)).toThrow();
      rmSync(roto, { recursive: true, force: true });
    });
  });
});
