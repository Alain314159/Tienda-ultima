import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
const r = (p) => readFileSync(p, 'utf8');
describe('PDF Gemini v7.12.0 verificado', () => {
  it('BUG-01 balance rojo texto blanco pese a .neg', () => {
    const css = r('src/styles/tarjetas.css');
    expect(css).toMatch(/\.balance \{[^}]*color: #fff/);
    expect(css).toMatch(/\.balance\.neg \{[\s\S]*?color: #fff/);
  });
  it('BUG-02 checkbox/radio fuera del ancho de campo', () => {
    const css = r('src/styles/tarjetas.css');
    expect(css).toContain("input:not([type='checkbox']):not([type='radio'])");
    expect(css).toMatch(/input\[type='checkbox'\][\s\S]*?width: 1\.15rem/);
  });
  it('BUG-04 hoja Más opaca con scroll y tope', () => {
    const css = r('src/styles/listas-nav.css');
    expect(css).toMatch(/\.sheet \{[^}]*background: var\(--card\)[^}]*max-height: 88dvh[^}]*overflow-y: auto/);
  });
  it('BUG-05/06/09 volver con padding, Clientes nowrap, sin texto GitHub', () => {
    expect(r('src/components/AjustesModal.vue')).toContain('padding: 0.35rem 0.7rem');
    expect(r('src/components/AjustesModal.vue')).not.toContain('workflows de GitHub');
    expect(r('src/styles/utilidades.css')).toMatch(/u-80b5afd8[\s\S]*?white-space: nowrap/);
  });
  it('BUG-07 aria-expanded dinámico en Venta rápida', () => {
    expect(r('src/views/VentasView.vue')).toContain(':aria-expanded="ventaRapidaAbierta"');
  });
  it('BUG-10 toast abajo sobre barra inferior, no tapado por cabecera', () => {
    const app = r('src/App.vue');
    expect(app).toContain('position="bottom-center"');
    expect(app).not.toContain('position="top-center"');
  });
  it('MEJ-01 crear cliente manual', () => {
    const v = r('src/views/ClientesView.vue');
    expect(v).toContain('Nuevo cliente');
    expect(v).toContain('clientesStore.crearCliente(nuevo.value.nombre');
  });
});
