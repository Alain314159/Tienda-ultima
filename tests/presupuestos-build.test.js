/**
 * Presupuestos deterministas del build (robustez 2026-12-23, tanda 3):
 * la extracción de la entrada síncrona y la medición del dist que
 * scripts/presupuestos-build.mjs usa como gate en CI. Sin build real:
 * se siembra un dist de juguete en un directorio temporal.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  extraerEntrada,
  medirArchivos,
  medirDist,
  evaluarPresupuesto,
  PRESUPUESTO_ENTRADA_KIB,
  PRESUPUESTO_DIST_KIB,
  PRESUPUESTO_ZIP_KIB,
} from '../scripts/presupuestos-build.mjs';

describe('extraerEntrada', () => {
  it('recoge script module, stylesheet y modulepreload, sin la base', () => {
    const html = [
      '<link rel="icon" href="/Tienda-ultima/favicon.ico">',
      '<script type="module" crossorigin src="/Tienda-ultima/assets/index-abc.js"></script>',
      '<link rel="modulepreload" crossorigin href="/Tienda-ultima/assets/vendor-def.js">',
      '<link rel="stylesheet" crossorigin href="/Tienda-ultima/assets/index-ghi.css">',
      '<link rel="manifest" href="/Tienda-ultima/manifest.webmanifest">',
    ].join('\n');
    expect(extraerEntrada(html)).toEqual(['assets/index-abc.js', 'assets/vendor-def.js', 'assets/index-ghi.css']);
  });

  it('sin script de entrada lanza (build roto, no presupuesto a cero)', () => {
    expect(() => extraerEntrada('<html><body>nada</body></html>')).toThrow(/sin script de entrada/);
  });
});

describe('medición sobre un dist sembrado', () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'presupuestos-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<script type="module" src="/assets/index.js"></script>');
    writeFileSync(join(dir, 'assets', 'index.js'), 'x'.repeat(2048));
    writeFileSync(join(dir, 'assets', 'lazy.js'), 'y'.repeat(1024));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('la entrada suma solo lo síncrono; el dist suma todo', () => {
    const entrada = medirArchivos(dir, extraerEntrada('<script type="module" src="/assets/index.js"></script>'));
    expect(entrada.kib).toBeCloseTo(2, 5);
    const dist = medirDist(dir);
    expect(dist.archivos).toBe(3);
    expect(dist.kib).toBeGreaterThan(3);
  });

  it('archivo de entrada ausente lanza en vez de medir cero', () => {
    expect(() => medirArchivos(dir, ['assets/no-existe.js'])).toThrow();
  });
});

describe('evaluarPresupuesto', () => {
  it('ok, aviso al 99 % y excede por encima', () => {
    expect(evaluarPresupuesto(50, 100)).toBe('ok');
    expect(evaluarPresupuesto(99.5, 100)).toBe('aviso');
    expect(evaluarPresupuesto(100.1, 100)).toBe('excede');
  });

  it('los presupuestos calibrados son positivos (nada de gate a cero)', () => {
    expect(PRESUPUESTO_ENTRADA_KIB).toBeGreaterThan(0);
    expect(PRESUPUESTO_DIST_KIB).toBeGreaterThan(PRESUPUESTO_ENTRADA_KIB);
    expect(PRESUPUESTO_ZIP_KIB).toBeGreaterThan(0);
    expect(PRESUPUESTO_ZIP_KIB).toBeLessThan(PRESUPUESTO_DIST_KIB);
  });
});
