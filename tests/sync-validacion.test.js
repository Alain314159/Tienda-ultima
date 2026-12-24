/**
 * Tests de validación de contenido en sync (1.8).
 *
 * Cada fila remota se valida antes de aplicarse (montos finitos y >= 0
 * donde aplica, fechas en rango 2000–2100, ids válidos, marca temporal no
 * futura). Lo inválido se descarta a `descartes` con motivo
 * 'remoto-invalido' en vez de aplicarse, y no se ofrece para restaurar.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, validarFilaRemota } from '../src/sync/motor';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';

const A = new TiendaProDB('SyncValidacionA');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };

const limpiar = async (ctx) => {
  for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
  await ctx.db.cambios.clear();
  await ctx.db.descartes.clear();
  await ctx.db.syncMeta.clear();
};

beforeEach(() => limpiar(ctxA));
afterAll(async () => {
  await A.delete();
});

const fila = (tabla, id, datos, extra = {}) => ({
  tabla,
  id,
  datos,
  borrado: false,
  ts: 1000,
  dispositivo: 'dev_zzz',
  ...extra,
});

describe('validarFilaRemota', () => {
  it('acepta una fila válida', () => {
    expect(
      validarFilaRemota(
        fila('ventas', 'v1', {
          fecha: '2026-11-27T12:00:00.000Z',
          total: 100,
          ganancia: 20,
          items: [{ nombre: 'Arroz', precio: 100, cantidad: 1, costo: 80 }],
        })
      )
    ).toBe(null);
  });

  it('rechaza montos negativos y no finitos', () => {
    expect(
      validarFilaRemota(
        fila('ventas', 'v1', {
          fecha: '2026-11-27',
          total: -5,
          ganancia: 0,
          items: [{ nombre: 'X', precio: 1, cantidad: 1, costo: 1 }],
        })
      )
    ).toMatch(/monto/);
    expect(
      validarFilaRemota(
        fila('ventas', 'v1', {
          fecha: '2026-11-27',
          total: Infinity,
          ganancia: 0,
          items: [{ nombre: 'X', precio: 1, cantidad: 1, costo: 1 }],
        })
      )
    ).toMatch(/monto/);
    expect(
      validarFilaRemota(fila('gastos', 'g1', { fecha: '2026-11-27', categoria: 'Luz', concepto: 'Recibo', monto: -1 }))
    ).toMatch(/monto/);
    expect(
      validarFilaRemota(
        fila('ventas', 'v1', {
          fecha: '2026-11-27',
          total: 10,
          items: [{ nombre: 'X', precio: -1, cantidad: 1, costo: 1 }],
        })
      )
    ).toMatch(/ítem/);
  });

  it('rechaza fechas inválidas o fuera de rango', () => {
    expect(
      validarFilaRemota(
        fila('ventas', 'v1', {
          fecha: 'basura',
          total: 10,
          ganancia: 0,
          items: [{ nombre: 'X', precio: 10, cantidad: 1, costo: 1 }],
        })
      )
    ).toMatch(/fecha/);
    expect(
      validarFilaRemota(
        fila('ventas', 'v1', {
          fecha: '9999-01-01',
          total: 10,
          ganancia: 0,
          items: [{ nombre: 'X', precio: 10, cantidad: 1, costo: 1 }],
        })
      )
    ).toMatch(/fecha/);
    expect(
      validarFilaRemota(
        fila('ventas', 'v1', {
          fecha: '1969-01-01',
          total: 10,
          ganancia: 0,
          items: [{ nombre: 'X', precio: 10, cantidad: 1, costo: 1 }],
        })
      )
    ).toMatch(/fecha/);
  });

  it('rechaza id vacío, marca temporal futura o negativa', () => {
    expect(validarFilaRemota(fila('productos', '', { nombre: 'X' }))).toMatch(/id/);
    expect(validarFilaRemota(fila('productos', 'p1', { nombre: 'X' }, { ts: Date.now() + 48 * 3600_000 }))).toMatch(
      /futuro/
    );
    expect(validarFilaRemota(fila('productos', 'p1', { nombre: 'X' }, { ts: -5 }))).toMatch(/marca temporal/);
  });

  it('una lápida solo necesita tabla, id y marca válidos', () => {
    expect(validarFilaRemota(fila('productos', 'p1', null, { borrado: true, ts: 500 }))).toBe(null);
    expect(validarFilaRemota(fila('productos', 'p1', null, { borrado: true, ts: -1 }))).toMatch(/marca temporal/);
  });

  it('rechaza porcentaje fuera de 0–100 y nombre vacío', () => {
    expect(validarFilaRemota(fila('socios', 's1', { nombre: 'Ana', porcentaje: 150, aporte: 10 }))).toMatch(
      /porcentaje/
    );
    expect(validarFilaRemota(fila('productos', 'p1', { nombre: '   ' }))).toMatch(/nombre/);
  });
});

describe('validarFilaRemota: coherencia entre campos (P1-B)', () => {
  const ventaValida = (extra = {}) => ({
    fecha: '2026-11-27T12:00:00.000Z',
    total: 300,
    ganancia: 60,
    items: [
      { nombre: 'Arroz', precio: 100, cantidad: 2, costo: 140, ganancia: 60 },
      { nombre: 'Café', precio: 100, cantidad: 1, costo: 100, ganancia: 0 },
    ],
    ...extra,
  });

  it('rechaza datos.id distinto del id de la fila', () => {
    expect(validarFilaRemota(fila('productos', 'p1', { id: 'p2', nombre: 'X', precio: 1 }))).toMatch(/id incoherente/);
    // Sin id dentro de datos no se puede comprobar: no se rechaza.
    expect(validarFilaRemota(fila('productos', 'p1', { nombre: 'X', precio: 1 }))).toBe(null);
    expect(validarFilaRemota(fila('productos', 'p1', { id: 'p1', nombre: 'X', precio: 1 }))).toBe(null);
  });

  it('rechaza lotes con cantidadVendida mayor que cantidadInicial', () => {
    expect(
      validarFilaRemota(
        fila('lotes', 'l1', {
          productoId: 'p1',
          fecha: '2026-11-27',
          cantidadInicial: 10,
          cantidadVendida: 11,
          costo: 5,
        })
      )
    ).toMatch(/vendida mayor/);
    expect(
      validarFilaRemota(
        fila('lotes', 'l1', {
          productoId: 'p1',
          fecha: '2026-11-27',
          cantidadInicial: 10,
          cantidadVendida: 10,
          costo: 5,
        })
      )
    ).toBe(null);
  });

  it('rechaza ventas con total o ganancia incoherentes con los ítems', () => {
    expect(validarFilaRemota(fila('ventas', 'v1', ventaValida({ total: 299 })))).toMatch(/total incoherente/);
    expect(validarFilaRemota(fila('ventas', 'v1', ventaValida({ ganancia: 61 })))).toMatch(/ganancia incoherente/);
    expect(validarFilaRemota(fila('ventas', 'v1', ventaValida()))).toBe(null);
  });

  it('los ítems anulados no cuentan en el total de la venta', () => {
    const v = ventaValida();
    v.items[1].anulado = true;
    // Solo queda el Arroz: total 200, ganancia 60.
    v.total = 200;
    v.ganancia = 60;
    expect(validarFilaRemota(fila('ventas', 'v1', v))).toBe(null);
    v.total = 300;
    expect(validarFilaRemota(fila('ventas', 'v1', v))).toMatch(/total incoherente/);
  });

  it('rechaza compras con total distinto de cantidad por costo', () => {
    expect(
      validarFilaRemota(
        fila('compras', 'c1', { fecha: '2026-11-27', productoId: 'p1', cantidad: 4, costo: 25, total: 99 })
      )
    ).toMatch(/total incoherente/);
    expect(
      validarFilaRemota(
        fila('compras', 'c1', { fecha: '2026-11-27', productoId: 'p1', cantidad: 4, costo: 25, total: 100 })
      )
    ).toBe(null);
  });

  it('rechaza cierres con bruta o ganancia incoherentes y período invertido', () => {
    const cierre = {
      periodo: 'Noviembre',
      fechaCierre: '2026-11-27T12:00:00.000Z',
      periodoInicio: '2026-11-01T00:00:00.000Z',
      periodoFin: '2026-11-27T12:00:00.000Z',
      ventas: 1000,
      cogs: 600,
      gananciaBruta: 400,
      gastos: 100,
      mermas: 50,
      ganancia: 250,
    };
    expect(validarFilaRemota(fila('cierres', 'ci1', cierre))).toBe(null);
    expect(validarFilaRemota(fila('cierres', 'ci1', { ...cierre, gananciaBruta: 399 }))).toMatch(
      /ganancia bruta incoherente/
    );
    expect(validarFilaRemota(fila('cierres', 'ci1', { ...cierre, ganancia: 249 }))).toMatch(/ganancia incoherente/);
    expect(validarFilaRemota(fila('cierres', 'ci1', { ...cierre, periodoInicio: '2026-11-28T00:00:00.000Z' }))).toMatch(
      /periodoFin anterior/
    );
  });

  it('acepta un cierre con diferencias de cobro restadas en la ganancia', () => {
    // Bruta 400 − gastos 100 − mermas 50 − diferencias 70 = 180. Sin
    // restar la diferencia en la coherencia, este cierre válido se
    // rechazaba en el otro teléfono y nunca llegaba.
    const cierre = {
      periodo: 'Diciembre',
      fechaCierre: '2026-12-23T12:00:00.000Z',
      periodoInicio: '2026-12-01T00:00:00.000Z',
      periodoFin: '2026-12-23T12:00:00.000Z',
      ventas: 1000,
      cogs: 600,
      gananciaBruta: 400,
      gastos: 100,
      mermas: 50,
      diferenciasCobro: 70,
      ganancia: 180,
    };
    expect(validarFilaRemota(fila('cierres', 'ci2', cierre))).toBe(null);
    // La misma ganancia sin declarar la diferencia sigue incoherente.
    const { diferenciasCobro: _sin, ...sinDiferencia } = cierre;
    expect(validarFilaRemota(fila('cierres', 'ci2', sinDiferencia))).toMatch(/ganancia incoherente/);
  });

  it('rechaza turnos con diferencia incoherente y acepta el turno abierto', () => {
    const turno = {
      estado: 'cerrado',
      fechaApertura: '2026-11-27T08:00:00.000Z',
      fechaCierre: '2026-11-27T18:00:00.000Z',
      efectivoInicial: 100,
      ventas: 500,
      efectivoEsperado: 600,
      efectivoContado: 590,
      diferencia: -10,
    };
    expect(validarFilaRemota(fila('turnos', 't1', turno))).toBe(null);
    expect(validarFilaRemota(fila('turnos', 't1', { ...turno, diferencia: -9 }))).toMatch(/diferencia incoherente/);
    // Turno abierto: efectivoContado null, sin fechaCierre: no se puede comprobar, no se rechaza.
    expect(
      validarFilaRemota(
        fila('turnos', 't1', {
          estado: 'abierto',
          fechaApertura: '2026-11-27T08:00:00.000Z',
          efectivoInicial: 100,
          efectivoContado: null,
        })
      )
    ).toBe(null);
  });

  it('rechaza distribuciones con monto distinto de montoTotal por porcentaje', () => {
    expect(
      validarFilaRemota(
        fila('distribuciones', 'd1', {
          fecha: '2026-11-27',
          concepto: 'Reparto',
          montoTotal: 1000,
          porcentaje: 60,
          monto: 599,
        })
      )
    ).toMatch(/monto incoherente/);
    expect(
      validarFilaRemota(
        fila('distribuciones', 'd1', {
          fecha: '2026-11-27',
          concepto: 'Reparto',
          montoTotal: 1000,
          porcentaje: 60,
          monto: 600,
        })
      )
    ).toBe(null);
  });

  it('una fila sin obligatorios no pasa (puertas tanda 1)', () => {
    // Antes una venta sin total/ganancia y un cierre solo con fecha
    // entraban y el dinero desaparecía en silencio vía n()→0.
    expect(
      validarFilaRemota(
        fila('ventas', 'v1', { fecha: '2026-11-27', items: [{ nombre: 'X', precio: 1, cantidad: 1, costo: 1 }] })
      )
    ).toMatch(/falta campo obligatorio/);
    expect(validarFilaRemota(fila('cierres', 'ci1', { fechaCierre: '2026-11-27' }))).toMatch(/falta campo obligatorio/);
    expect(validarFilaRemota(fila('productos', 'p1', { nombre: 'X' }))).toMatch(/falta campo obligatorio "precio"/);
  });
});

describe('aplicarRemotas descarta lo inválido', () => {
  it('una venta con total negativo no se aplica y queda en descartes', async () => {
    const r = await aplicarRemotas(
      ctxA,
      [
        fila('ventas', 'v1', {
          fecha: '2026-11-27',
          total: -50,
          ganancia: 0,
          items: [{ nombre: 'X', precio: 1, cantidad: 1, costo: 1 }],
        }),
      ],
      'nube'
    );
    expect(r.aplicados).toBe(0);
    expect(r.descartes).toBe(1);
    expect(await A.ventas.count()).toBe(0);
    const d = await A.descartes.toArray();
    expect(d).toHaveLength(1);
    expect(d[0].motivo).toBe('remoto-invalido');
    expect(d[0].tabla).toBe('ventas');
  });

  it('una fila válida se aplica y una inválida del mismo lote no', async () => {
    const r = await aplicarRemotas(
      ctxA,
      [
        fila('productos', 'p1', { nombre: 'Arroz', precio: 10 }),
        fila('productos', 'p2', { nombre: 'Café', precio: -3 }),
        fila('gastos', 'g1', { fecha: '2026-11-27', categoria: 'Luz', concepto: 'Recibo', monto: 5 }),
      ],
      'nube'
    );
    expect(r.aplicados).toBe(2);
    expect(r.descartes).toBe(1);
    expect(await A.productos.get('p1')).toBeTruthy();
    expect(await A.productos.get('p2')).toBeUndefined();
    expect(await A.gastos.get('g1')).toBeTruthy();
  });

  it('una lápida con ts futuro no borra la fila local', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Arroz' });
    const r = await aplicarRemotas(
      ctxA,
      [fila('productos', 'p1', null, { borrado: true, ts: Date.now() + 48 * 3600_000 })],
      'nube'
    );
    expect(r.aplicados).toBe(0);
    expect(r.descartes).toBe(1);
    expect(await A.productos.get('p1')).toBeTruthy();
  });

  it('una venta con total incoherente con sus ítems va a descartes como remoto-invalido', async () => {
    const r = await aplicarRemotas(
      ctxA,
      [
        fila('ventas', 'v1', {
          fecha: '2026-11-27',
          total: 999,
          ganancia: 0,
          items: [{ nombre: 'Arroz', precio: 100, cantidad: 1, costo: 80, ganancia: 20 }],
        }),
      ],
      'nube'
    );
    expect(r.aplicados).toBe(0);
    expect(r.descartes).toBe(1);
    expect(await A.ventas.count()).toBe(0);
    const d = await A.descartes.toArray();
    expect(d[0].motivo).toBe('remoto-invalido');
    expect(d[0].datos.motivo).toMatch(/total incoherente/);
  });
});
