/**
 * Cabecera superior con fuente grande (oleada restantes 2026-12-24,
 * zona D): a 2x la cabecera desbordaba a 390 px (la barra inferior ya
 * estaba corregida con topes en px; la superior no). Mismo recurso:
 * medidas de cromo con min(rem, px), flex-wrap a dos filas y objetivos
 * >= 44 px, sin perder búsqueda/Claro/Ajustes, el chip de sync con su
 * fecha ni el selector de tienda. Y contraste del aviso: los tintes
 * blancos translúcidos sobre el azul daban 3,5-3,6:1 (falla AA) y el
 * aviso ámbar empezaba en 3,19:1; ahora tintes oscuros y ámbar oscuro.
 * La medida real en navegador vive en cabecera-fuente-grande.spec.ts.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (...p) => readFileSync(join(ROOT, ...p), 'utf8');

const base = leer('src', 'styles', 'base.css');
const cabecera = base.slice(
  base.indexOf('.header {'),
  base.indexOf('/* ============================================ LAYOUT')
);

describe('cabecera con fuente grande (1x/1,5x/2x)', () => {
  it('una fila: nombre, sesión e icono buscar (Alain 2026-12-27)', () => {
    expect(cabecera).toMatch(/\.header \{[^}]*flex-wrap: wrap/s);
    expect(cabecera).toMatch(/\.hbrand \{[^}]*flex: 1 1 auto/s);
    expect(cabecera).toContain('.header .h-btn-icono');
    const app = leer('src', 'App.vue');
    expect(app).not.toContain('<span>Buscar</span>');
    expect(app).not.toContain('<span>Ajustes</span>');
    expect(app).toContain('aria-label="Buscar"');
  });

  it('las medidas de cromo llevan tope en px (no escalan enteras con rem)', () => {
    expect(cabecera).toContain('margin: 0 min(0.6rem, 10px)');
    // Densidad 2026-12-24: mismo tope en px, menos aire (120 -> 109 px).
    expect(cabecera).toContain('padding: min(0.35rem, 6px) min(0.7rem, 11px)');
    expect(cabecera).toContain('font-size: min(0.98rem, 21px)');
    expect(cabecera).toContain('font-size: min(0.75rem, 15px)');
    expect(cabecera).toContain('width: min(1.05rem, 19px) !important');
  });

  it('todos los objetivos de la cabecera miden al menos 44 px', () => {
    for (const selector of ['.selector-tiendas', '.sync-ind', '.h-btn']) {
      const bloque = cabecera.slice(cabecera.indexOf(`\n${selector} {`));
      expect(bloque.slice(0, bloque.indexOf('}')), selector).toContain('min-height: 44px');
      expect(bloque.slice(0, bloque.indexOf('}')), selector).toContain('min-width: 44px');
    }
    const avisos = leer('src', 'styles', 'avisos-filas.css');
    expect(avisos).toMatch(/\.banner-btn \{[^}]*min-height: 44px/s);
    const historial = leer('src', 'styles', 'historial-stock.css');
    expect(historial).toMatch(/\.safe-mode-banner \.btn\.u-3dcdb356\.u-3dcdb356,[^}]*min-height: 44px/s);
  });

  it('el nombre de tienda y la fecha de sync envuelven, no se cortan', () => {
    expect(cabecera).toMatch(/\.selector-tiendas-nombre \{[^}]*overflow-wrap: anywhere/s);
    expect(cabecera).not.toMatch(/\.selector-tiendas-nombre \{[^}]*text-overflow: ellipsis/s);
    expect(cabecera).toMatch(/\.sync-ind \{[^}]*max-width: min\(62%, 250px\)/s);
    expect(cabecera).toMatch(/\.sync-txt \{[^}]*overflow-wrap: anywhere/s);
  });
});

describe('contraste de la cabecera y del aviso', () => {
  it('sin tintes blancos translúcidos bajo el texto blanco (3,5:1)', () => {
    expect(cabecera).not.toContain('rgba(255, 255, 255, 0.14)');
    expect(cabecera).not.toContain('rgba(255, 255, 255, 0.16)');
    expect(cabecera).not.toContain('rgba(255, 255, 255, 0.22)');
    expect(cabecera).not.toContain('rgba(255, 255, 255, 0.3)');
    expect(cabecera).toContain('background: rgba(15, 23, 42, 0.2)');
  });

  it('el aviso ámbar de sync y el banner de modo seguro llegan a AA', () => {
    const sync = leer('src', 'components', 'SyncIndicador.vue');
    expect(sync).toContain('background: rgb(146 64 14 / 55%)');
    expect(sync).not.toContain('rgb(245 158 11 / 35%)');
    const historial = leer('src', 'styles', 'historial-stock.css');
    expect(historial).toContain('linear-gradient(135deg, #b45309 0%, #92400e 100%)');
    expect(historial).not.toContain('linear-gradient(135deg, #d97706');
  });

  it('los avisos superiores envuelven y su letra lleva tope', () => {
    const historial = leer('src', 'styles', 'historial-stock.css');
    expect(historial).toMatch(/\.safe-mode-banner \{[^}]*flex-wrap: wrap/s);
    expect(historial).toMatch(/\.multi-tab-warn \{[^}]*flex-wrap: wrap/s);
    expect(historial).toContain('font-size: min(0.85rem, 17px)');
    expect(historial).toContain('font-size: min(0.82rem, 16px)');
  });
});
