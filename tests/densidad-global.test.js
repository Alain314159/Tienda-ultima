/**
 * Densidad global (2026-12-24, orden de Alain): botones y todo
 * demasiado grande; ahorrar espacio en toda la app manteniendo el
 * diseño anterior (colores e iconos), el objetivo táctil >= 44 px,
 * las cifras legibles y la cabecera de fuente grande intacta.
 * Medido a 390 px antes: botón 48,8 px, campo 50,6 px, tarjeta
 * 18,4 px de relleno, balance 24 px, barra 66,4 px.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const css = (f) => readFileSync(join(RAIZ, 'src/styles', f), 'utf8');

describe('densidad global: escala única en tokens', () => {
  it('radios y tokens de densidad reducidos', () => {
    const base = css('base.css');
    expect(base).toContain('--r: 1.05rem');
    expect(base).toContain('--r-md: 0.85rem');
    expect(base).toContain('--r-sm: 0.7rem');
    expect(base).toContain('--pad-card: 0.85rem'); // 13,6 px (antes 18,4)
    expect(base).toContain('--mb-card: 0.6rem');
    expect(base).toContain('--ctl-h: 2.875rem'); // 46 px de control
    expect(base).toContain('padding: var(--pad-card)');
  });

  it('botón y campo en 44-48 px, sin achicar la letra del campo', () => {
    const t = css('tarjetas.css');
    expect(t).toContain('min-height: var(--ctl-h);\n  padding: 0.62rem 0.9rem'); // .btn
    expect(t).toContain('min-height: var(--ctl-h);\n  padding: 0.58rem 0.8rem'); // input
    expect(t).toContain('font-size: 1rem'); // 16 px: sin zoom al enfocar
    expect(t).not.toContain('padding: 0.9rem;');
    expect(t).not.toContain('1.0667rem');
  });

  it('tarjetas de cifra compactas pero con la cifra grande', () => {
    const t = css('tarjetas.css');
    expect(t).toContain('padding: 1.05rem 0.95rem'); // balance (antes 1.5/1.3)
    expect(t).toContain('font-size: 2rem'); // cifra principal legible
    expect(t).toContain('padding: 0.8rem 0.55rem'); // stat (antes 1.15/0.7)
    expect(t).toContain('font-size: 1.35rem');
    expect(t).toContain('gap: var(--gap-grid)');
  });

  it('ningún min-height táctil por debajo de 2.75rem (44 px) en src/styles', () => {
    for (const f of readdirSync(join(RAIZ, 'src/styles'))) {
      if (!f.endsWith('.css')) continue;
      for (const m of css(f).matchAll(/min-height:\s*([\d.]+)rem/g)) {
        expect(Number(m[1]), `${f}: min-height ${m[1]}rem`).toBeGreaterThanOrEqual(2.75);
      }
    }
  });

  it('cabecera de fuente grande: topes en px de Inicio (109 px) y objetivos de 44 px', () => {
    const base = css('base.css');
    expect(base).toContain('font-size: min(1.02rem, 23px)');
    expect(base).toContain('min-height: 44px');
    expect(base).toContain('@media (max-width: 359px)');
  });

  it('barra inferior de 58 px con botón de 48 px (valores de Inicio)', () => {
    const nav = css('listas-nav.css');
    expect(nav).toContain('padding: min(0.35rem, 7px) 2px min(0.3rem, 6px);\n  min-height: 48px');
  });
});
