/**
 * Color de marca (lote C3, hallazgo H3): splash y barra de estado en
 * verde (#15803d), el mismo verde de la app, no azul (#2196F3).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VERDE_MARCA = '#15803d';

describe('color de marca (C3)', () => {
  it('capacitor.config.json: splash y barra de estado en verde de marca', () => {
    const config = JSON.parse(readFileSync(join(ROOT, 'capacitor.config.json'), 'utf8'));
    expect(config.plugins.SplashScreen.backgroundColor).toBe(VERDE_MARCA);
    expect(config.plugins.StatusBar.backgroundColor).toBe(VERDE_MARCA);
  });

  it('main.ts pone la barra de estado en el mismo verde', () => {
    const main = readFileSync(join(ROOT, 'src', 'main.ts'), 'utf8');
    expect(main).toContain(`setBackgroundColor({ color: '${VERDE_MARCA}' })`);
    expect(main).not.toContain('#2196F3');
  });

  it('el verde de marca es el de la app (styles.css)', () => {
    // Oleada 4: las variables viven en src/styles/base.css.
    const css = readFileSync(join(ROOT, 'src', 'styles', 'base.css'), 'utf8');
    expect(css).toContain(VERDE_MARCA);
  });

  it('capacitor.config.json ya no tiene el azul viejo', () => {
    const config = readFileSync(join(ROOT, 'capacitor.config.json'), 'utf8');
    expect(config).not.toContain('#2196F3');
  });
});
