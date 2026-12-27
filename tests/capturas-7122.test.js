import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
const r = (p) => readFileSync(p, 'utf8');

// Orden de Alain 2026-12-27 (capturas): venta rápida icono, contadora
// comprimida con 10.000/20.000, inversión/ganancia sin caja blanquecina.
describe('capturas Alain 2026-12-27', () => {
  it('venta rápida es icono junto al buscador, sin botón grande', () => {
    const v = r('src/views/VentasView.vue');
    expect(v).toContain('search-con-rapida');
    expect(v).toContain('venta-rapida-icono');
    expect(v).toContain('title="Venta rápida"');
    expect(v).not.toContain("ventaRapidaAbierta ? 'Ocultar' : 'Venta rápida'");
  });
  it('denominaciones incluyen 10000 y 20000', async () => {
    const { DENOMINACIONES, totalBilletes, limpiarConteo } = await import('../src/utils/billetes.ts');
    expect(DENOMINACIONES).toContain(10000);
    expect(DENOMINACIONES).toContain(20000);
    expect(totalBilletes({ 10000: 2, 20000: 1 })).toBe(40000);
    expect(limpiarConteo({ 20000: 3 })).toEqual({ 20000: 3 });
  });
  it('contadora comprimida: filas bajas', () => {
    const css = r('src/styles/historial-stock.css');
    expect(css).toMatch(/\.denom-row \{[^}]*margin-bottom: 0\.22rem/);
    expect(css).toMatch(/\.denom-row input \{[^}]*min-height: 36px/);
  });
  it('sacos inversión/ganancia sin fondo blanquecino', () => {
    const css = r('src/styles/tarjetas.css');
    const bloque = css.match(/\.balance \.saco \{([^}]*)\}/)[1];
    expect(bloque).toContain('background: transparent');
    expect(bloque).not.toContain('rgba(255, 255, 255, 0.16)');
  });
});
