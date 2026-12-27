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
    expect(base).toContain('--r: 0.9rem');
    expect(base).toContain('--r-md: 0.75rem');
    expect(base).toContain('--r-sm: 0.6rem');
    expect(base).toContain('--pad-card: 0.7rem'); // 11,2 px (Alain 2026-12-27: sigue inmenso)
    expect(base).toContain('--mb-card: 0.45rem');
    expect(base).toContain('--ctl-h: 2.75rem'); // 44 px de control
    expect(base).toContain('padding: var(--pad-card)');
  });

  it('botón y campo en 44-48 px, sin achicar la letra del campo', () => {
    const t = css('tarjetas.css');
    expect(t).toContain('min-height: var(--ctl-h);\n  padding: 0.5rem 0.75rem'); // .btn
    expect(t).toContain('min-height: var(--ctl-h);\n  padding: 0.5rem 0.7rem'); // input
    expect(t).toContain('font-size: 1rem'); // 16 px: sin zoom al enfocar
    expect(t).not.toContain('padding: 0.9rem;');
    expect(t).not.toContain('1.0667rem');
  });

  it('tarjetas de cifra compactas pero con la cifra grande', () => {
    const t = css('tarjetas.css');
    expect(t).toContain('padding: 0.8rem 0.8rem'); // balance
    expect(t).toContain('font-size: 1.7rem'); // cifra principal legible
    expect(t).toContain('padding: 0.6rem 0.45rem'); // stat
    expect(t).toContain('font-size: 1.2rem');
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
    expect(base).toContain('font-size: min(0.98rem, 21px)');
    expect(base).toContain('min-height: 44px');
    expect(base).toContain('@media (max-width: 359px)');
  });

  it('carrito: Cantidad y Precio misma fila y altura 44 (Alain 2026-12-27)', () => {
    const o = css('onboarding-paneles.css');
    expect(o).toContain('align-items: start !important');
    expect(o).toContain('height: 44px !important');
    expect(css('densidad-pantallas.css')).not.toContain('min-height: 47px');
  });

  it('barra inferior compacta con botón de 46 px', () => {
    const nav = css('listas-nav.css');
    expect(nav).toContain('padding: min(0.3rem, 6px) 2px min(0.25rem, 5px);\n  min-height: 46px');
  });
});
