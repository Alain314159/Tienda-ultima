/**
 * Sincronización de turnos (cuadre por turno) entre dispositivos.
 *
 * Los turnos viajan como las demás tablas (desde que el usuario pidió que
 * TODO se sincronice): abrir o cerrar un turno deja su entrada en `cambios`
 * (el gancho de Dexie lo registra solo), el motor lo empuja y lo aplica con
 * la regla «gana el más reciente por (ts, dispositivo)», y un cierre viejo
 * nunca reabre un turno ya cerrado. `modoEmpleado` NO viaja: es config del
 * dispositivo, como el resto de ajustes.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, obtenerCambiosDesde, obtenerEstadoCompleto, validarFilaRemota } from '../src/sync/motor';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

const A = new TiendaProDB('SyncTurnosA');
const B = new TiendaProDB('SyncTurnosB');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };

// En orden: primero los datos (los borrados dejan lápidas) y al final el registro.
const limpiar = async (ctx) => {
  for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
  await ctx.db.cambios.clear();
  await ctx.db.descartes.clear();
};

beforeEach(() => Promise.all([limpiar(ctxA), limpiar(ctxB)]));
afterAll(async () => {
  await A.delete();
  await B.delete();
});

const turnoAbierto = (id, extra = {}) => ({
  id,
  fechaApertura: '2026-11-28T08:00:00.000Z',
  fechaCierre: null,
  estado: 'abierto',
  vendedor: 'Ana',
  efectivoInicial: 1000,
  ...extra,
});

const turnoCerrado = (id, extra = {}) => ({
  ...turnoAbierto(id),
  estado: 'cerrado',
  fechaCierre: '2026-11-28T16:00:00.000Z',
  ventas: 5000,
  numVentas: 12,
  efectivoEsperado: 6000,
  efectivoContado: 5950,
  diferencia: -50,
  nota: '',
  ...extra,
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

describe('turnos en la lista de tablas sincronizables', () => {
  it("'turnos' viaja y 'config' y 'asientos' no", () => {
    expect(TABLAS_SINCRONIZABLES).toContain('turnos');
    expect(TABLAS_SINCRONIZABLES).not.toContain('config');
    expect(TABLAS_SINCRONIZABLES).not.toContain('asientos');
  });

  it('abrir y cerrar un turno dejan su entrada en `cambios`', async () => {
    await A.turnos.put(turnoAbierto('t1'));
    await A.turnos.put(turnoCerrado('t1'));
    const entradas = (await A.cambios.toArray()).filter((c) => c.tabla === 'turnos');
    expect(entradas).toHaveLength(2);
    expect(entradas[0]).toMatchObject({ registroId: 't1', tipo: 'put', propagar: 1 });
    expect(entradas[1].ts).toBeGreaterThan(entradas[0].ts);
  });

  it('un cambio en config (modoEmpleado) no deja entrada', async () => {
    await A.config.put({ key: 'modoEmpleado', value: true });
    expect(await A.cambios.count()).toBe(0);
  });
});

describe('turnos entre dos dispositivos', () => {
  it('un turno abierto en A aparece en B tras la primera unión', async () => {
    await A.turnos.put(turnoAbierto('t1'));
    const res = await aplicarRemotas(ctxB, await obtenerEstadoCompleto(ctxA), 'prueba');
    expect(res.aplicados).toBe(1);
    expect(res.tablas).toEqual(['turnos']);
    const enB = await B.turnos.get('t1');
    expect(enB).toMatchObject({ estado: 'abierto', efectivoInicial: 1000, vendedor: 'Ana' });
  });

  it('cerrar el turno en A se propaga a B con sus cifras', async () => {
    await A.turnos.put(turnoAbierto('t1'));
    await aplicarRemotas(ctxB, await obtenerEstadoCompleto(ctxA), 'prueba');
    await A.turnos.put(turnoCerrado('t1'));
    const { filas } = await obtenerCambiosDesde(ctxA, 0);
    const res = await aplicarRemotas(ctxB, filas, 'prueba');
    expect(res.aplicados).toBe(1);
    expect(await B.turnos.get('t1')).toMatchObject({
      estado: 'cerrado',
      ventas: 5000,
      numVentas: 12,
      efectivoEsperado: 6000,
      efectivoContado: 5950,
      diferencia: -50,
    });
  });

  it('un cierre más reciente gana sobre un cierre más viejo', async () => {
    // B cierra primero (marca vieja) y A cierra después con otro contado.
    await B.turnos.put(turnoCerrado('t1', { efectivoContado: 5900, diferencia: -100 }));
    await A.turnos.put(turnoAbierto('t1'));
    await A.turnos.put(turnoCerrado('t1', { efectivoContado: 5950, diferencia: -50 }));
    const { filas } = await obtenerCambiosDesde(ctxA, 0);
    // La fila de A es más nueva que la de B: al aplicarla en B, gana A.
    const res = await aplicarRemotas(ctxB, filas, 'prueba');
    expect(res.aplicados).toBe(1);
    expect(res.descartes).toBe(1);
    expect(await B.turnos.get('t1')).toMatchObject({ efectivoContado: 5950, diferencia: -50 });
    // La versión que perdió queda guardada en `descartes`.
    expect(await B.descartes.count()).toBe(1);
  });

  it('un cierre viejo no pisa un cierre más nuevo ni reabre el turno', async () => {
    await A.turnos.put(turnoAbierto('t1'));
    await A.turnos.put(turnoCerrado('t1'));
    // Llega una copia vieja del turno abierto (ts 1000, anterior al cierre).
    const res = await aplicarRemotas(ctxA, [fila('turnos', 't1', turnoAbierto('t1'), { ts: 1000 })], 'prueba');
    expect(res.aplicados).toBe(0);
    expect(res.ignorados).toBe(1);
    expect((await A.turnos.get('t1')).estado).toBe('cerrado');
  });

  it('cerrar en B y luego en A: el último cierre es el que queda en los dos', async () => {
    await A.turnos.put(turnoAbierto('t1'));
    await aplicarRemotas(ctxB, await obtenerEstadoCompleto(ctxA), 'prueba');
    // B cierra con 5950; A cierra después con 6000 (marca mayor).
    await B.turnos.put(turnoCerrado('t1', { efectivoContado: 5950, diferencia: -50 }));
    // Sin esta pausa, los dos cierres pueden caer en el mismo milisegundo:
    // empatan en ts y el desempate («gana el dispositivo mayor») deja el
    // cierre de B (dev_zzz) por encima del de A. La pausa garantiza que el
    // cierre de A tenga una marca estrictamente mayor, que es lo que el
    // test quiere comprobar (el último cierre es el que queda).
    await new Promise((r) => setTimeout(r, 25));
    await A.turnos.put(turnoCerrado('t1', { efectivoContado: 6000, diferencia: 0 }));
    const { filas } = await obtenerCambiosDesde(ctxA, 0);
    await aplicarRemotas(ctxB, filas, 'prueba');
    expect(await B.turnos.get('t1')).toMatchObject({ efectivoContado: 6000, diferencia: 0 });
    // Y al revés: lo de B ya no vuelve a A como más nuevo.
    const vuelta = await obtenerCambiosDesde(ctxB, 0);
    const res = await aplicarRemotas(ctxA, vuelta.filas, 'prueba');
    expect((await A.turnos.get('t1')).efectivoContado).toBe(6000);
    expect(res.aplicados).toBe(0);
  });
});

describe('validarFilaRemota de turnos', () => {
  it('acepta un turno abierto y uno cerrado (diferencia negativa incluida)', () => {
    expect(validarFilaRemota(fila('turnos', 't1', turnoAbierto('t1')))).toBe(null);
    expect(validarFilaRemota(fila('turnos', 't1', turnoCerrado('t1')))).toBe(null);
  });

  it('rechaza montos negativos y fechas fuera de rango', () => {
    expect(validarFilaRemota(fila('turnos', 't1', turnoAbierto('t1', { efectivoInicial: -5 })))).toMatch(/monto/);
    expect(validarFilaRemota(fila('turnos', 't1', turnoCerrado('t1', { efectivoContado: -1 })))).toMatch(/monto/);
    expect(validarFilaRemota(fila('turnos', 't1', turnoAbierto('t1', { fechaApertura: 'basura' })))).toMatch(/fecha/);
    expect(validarFilaRemota(fila('turnos', 't1', turnoCerrado('t1', { fechaCierre: '9999-01-01' })))).toMatch(/fecha/);
  });
});
