/**
 * Volumen del motor de avisos recortado (2026-12-22): con miles de
 * productos sigue siendo una pasada lineal sin historial que parsear.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { generarRecomendaciones } from '../src/insights';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 22, 10, 0, 0));
});
afterEach(() => vi.useRealTimers());

describe('avisos: volumen', () => {
  it('5000 productos: un solo aviso de inventario y rápido', () => {
    const productos = Array.from({ length: 5000 }, (_, i) => ({
      id: 'p' + i,
      nombre: 'Producto ' + i,
      precio: 10,
      archivado: false,
      stockMinimo: 5,
    }));
    const t0 = performance.now();
    const recs = generarRecomendaciones({
      productos,
      stockDe: (id) => (Number(id.slice(1)) % 10 === 0 ? 0 : 3),
      fiadosVencidos: { cantidad: 0, total: 0 },
      ultimoCierreFecha: '2026-12-21T12:00:00.000Z',
      cfg: { periodoInicio: '2026-12-01T00:00:00.000Z', umbralDiasCierre: 30 },
      formatMoney: (x) => '$' + x,
    });
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(recs).toHaveLength(1);
    expect(recs[0].titulo).toContain('500 agotados, 4500 bajos');
  });
});
