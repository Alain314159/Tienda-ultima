/**
 * Avisos útiles de Inicio (recorte 2026-12-22): solo stock bajo,
 * fiados vencidos y caja sin cerrar. Sin historial: el estado no trae
 * ventas/compras/gastos y ninguna regla los necesita.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { generarRecomendaciones } from '../src/insights';

const AHORA = new Date(2026, 11, 22, 10, 0, 0); // 22 dic 2026

function estado(over = {}) {
  return {
    productos: [],
    stockDe: () => 10,
    fiadosVencidos: { cantidad: 0, total: 0 },
    ultimoCierreFecha: '2026-12-20T12:00:00.000Z',
    cfg: { periodoInicio: '2026-12-01T00:00:00.000Z', umbralDiasCierre: 30 },
    formatMoney: (x) => '$' + x,
    ...over,
  };
}
const prod = (id, over = {}) => ({ id, nombre: id, precio: 10, archivado: false, stockMinimo: 5, ...over });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AHORA);
});
afterEach(() => vi.useRealTimers());

describe('avisos de Inicio: estado sano', () => {
  it('sin problemas no hay avisos', () => {
    expect(generarRecomendaciones(estado({ productos: [prod('p1')] }))).toEqual([]);
  });
});

describe('fiados vencidos', () => {
  it('avisa urgente con cantidad y total, destino Fiados', () => {
    const recs = generarRecomendaciones(estado({ fiadosVencidos: { cantidad: 2, total: 1500 } }));
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ clave: 'fiados-vencidos', nivel: 'urgente', sec: 'fiados' });
    expect(recs[0].titulo).toContain('2 fiados vencidos');
    expect(recs[0].titulo).toContain('$1500');
  });
  it('singular con un fiado', () => {
    const recs = generarRecomendaciones(estado({ fiadosVencidos: { cantidad: 1, total: 200 } }));
    expect(recs[0].titulo).toContain('1 fiado vencido');
  });
});

describe('stock bajo / agotados', () => {
  it('un solo agotado ya avisa (sin umbral de cantidad)', () => {
    const recs = generarRecomendaciones(
      estado({ productos: [prod('p1'), prod('p2')], stockDe: (id) => (id === 'p1' ? 0 : 10) })
    );
    expect(recs.map((r) => r.clave)).toEqual(['revisa-inventario']);
    expect(recs[0].titulo).toContain('1 agotados, 0 bajos');
    expect(recs[0].sec).toBe('inventario');
  });
  it('cuenta bajos por stockMinimo y no cuenta archivados', () => {
    const productos = [prod('p1'), prod('p2', { archivado: true }), prod('p3')];
    const stock = { p1: 3, p2: 0, p3: 10 };
    const recs = generarRecomendaciones(estado({ productos, stockDe: (id) => stock[id] }));
    expect(recs[0].titulo).toContain('0 agotados, 1 bajos');
  });
});

describe('caja sin cerrar', () => {
  it('avisa al pasar el umbral desde el último cierre', () => {
    const recs = generarRecomendaciones(estado({ ultimoCierreFecha: '2026-11-01T12:00:00.000Z' }));
    expect(recs.map((r) => r.clave)).toEqual(['cierre-pendiente']);
    expect(recs[0].sec).toBe('caja');
  });
  it('sin cierres cuenta desde el inicio del período', () => {
    const recs = generarRecomendaciones(
      estado({
        ultimoCierreFecha: null,
        cfg: { periodoInicio: '2026-10-01T00:00:00.000Z', umbralDiasCierre: 30 },
      })
    );
    expect(recs.map((r) => r.clave)).toEqual(['cierre-pendiente']);
  });
  it('recién cerrado no avisa', () => {
    expect(generarRecomendaciones(estado())).toEqual([]);
  });
});

describe('orden y alcance', () => {
  it('urgente primero; como máximo los tres avisos', () => {
    const recs = generarRecomendaciones(
      estado({
        productos: [prod('p1')],
        stockDe: () => 0,
        fiadosVencidos: { cantidad: 1, total: 50 },
        ultimoCierreFecha: '2026-01-01T12:00:00.000Z',
      })
    );
    expect(recs.map((r) => r.clave)).toEqual(['fiados-vencidos', 'cierre-pendiente', 'revisa-inventario']);
  });
});
