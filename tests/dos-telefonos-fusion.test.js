/**
 * Frente dos teléfonos (z13/z14/z17, 50-frentes 31/8/9): fusión
 * semántica al sincronizar.
 *
 * - Fiados: abonos concurrentes en los dos teléfonos no se pierden;
 *   la suma de abonos cuadra con los espejos de caja.
 * - Cierres: el cierre doble no suma (ni ganancia ni sobrantes),
 *   tampoco sin rango completo.
 * - Stock: el contador del lote solo sube tras sync, hasta cubrir
 *   el consumo registrado; solo baja si una anulación lo explica.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, obtenerCambiosDesde, obtenerEstadoCompleto, validarFilaRemota } from '../src/sync/motor';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import { sumaGananciaCierresDe, idsCierresEnConflictoSolape } from '../src/services/cierres';
import { useCierresStore } from '../src/stores/useCierresStore';

const A = new TiendaProDB('DosTelA');
const B = new TiendaProDB('DosTelB');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };

const limpiar = async (ctx) => {
  for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
  await ctx.db.cambios.clear();
  await ctx.db.descartes.clear();
};
const pausa = () => new Promise((r) => setTimeout(r, 5));
beforeEach(() => Promise.all([limpiar(ctxA), limpiar(ctxB)]));
afterAll(async () => {
  await A.delete();
  await B.delete();
});

const FECHA = '2026-12-20T10:00:00.000Z';
function fiadoBase(total = 1000, abonos = []) {
  const abonado = abonos.reduce((s, a) => s + a.monto, 0);
  return {
    id: 'f1',
    ventaId: 'v1',
    cliente: 'María',
    total,
    abonado,
    saldoPendiente: Math.max(0, total - abonado),
    fechaVenta: FECHA,
    estado: total - abonado <= 0.01 ? 'pagado' : 'pendiente',
    abonos,
  };
}
const abono = (id, monto) => ({ id, fecha: FECHA, registradaEn: FECHA, monto, movId: 'mc-' + id });
const espejo = (id, monto) => ({
  id: 'mc-' + id,
  fecha: FECHA,
  tipo: 'ingreso',
  monto,
  concepto: 'Abono de fiado: María',
  metodoPago: 'efectivo',
});
async function sembrarFiadoEnAmbos(total = 1000, abonos = []) {
  await ctxA.seg.sinRegistrar(() => A.fiados.put(fiadoBase(total, abonos)));
  await ctxB.seg.sinRegistrar(() => B.fiados.put(fiadoBase(total, abonos)));
}
const sumaCaja = async (db) => (await db.movCaja.toArray()).reduce((s, x) => s + x.monto, 0);

describe('fiados: abonos concurrentes no se pierden', () => {
  it('cada teléfono cobra un abono distinto y al sincronizar quedan los dos, dinero cuadrado', async () => {
    await sembrarFiadoEnAmbos(1000);
    await A.fiados.put(fiadoBase(1000, [abono('aA', 300)]));
    await A.movCaja.put(espejo('aA', 300));
    await pausa();
    await B.fiados.put(fiadoBase(1000, [abono('aB', 200)]));
    await B.movCaja.put(espejo('aB', 200));

    const res = await aplicarRemotas(ctxA, (await obtenerCambiosDesde(ctxB, 0)).filas, 'wifi');
    const enA = await A.fiados.get('f1');
    expect(enA.abonos.map((a) => a.id).sort()).toEqual(['aA', 'aB']);
    expect(enA.abonado).toBe(500);
    expect(enA.saldoPendiente).toBe(500);
    expect(enA.estado).toBe('pendiente');
    // Dinero cuadra: lo abonado es lo que entró en caja.
    expect(await sumaCaja(A)).toBe(enA.abonado);
    expect(res.avisos.join(' ')).toMatch(/abonos cobrados en los dos teléfonos/);

    // La fusión viaja de vuelta y B converge al mismo contenido.
    await aplicarRemotas(ctxB, (await obtenerCambiosDesde(ctxA, 0)).filas, 'wifi');
    const enB = await B.fiados.get('f1');
    expect(enB.abonos.map((a) => a.id).sort()).toEqual(['aA', 'aB']);
    expect(enB.abonado).toBe(500);
    expect(enB.saldoPendiente).toBe(500);
    expect(await sumaCaja(B)).toBe(500);

    // Eco: sincronizar otra vez no cambia nada (sin ping-pong).
    const eco = await aplicarRemotas(ctxA, await obtenerEstadoCompleto(ctxB), 'wifi');
    expect(eco.aplicados).toBe(0);
    expect((await A.fiados.get('f1')).abonado).toBe(500);
  });

  it('sobrepago: los dos cobran el saldo entero, queda pagado y el exceso a favor', async () => {
    await sembrarFiadoEnAmbos(500);
    await A.fiados.put(fiadoBase(500, [abono('aA', 500)]));
    await A.movCaja.put(espejo('aA', 500));
    await pausa();
    await B.fiados.put(fiadoBase(500, [abono('aB', 500)]));
    await B.movCaja.put(espejo('aB', 500));

    const res = await aplicarRemotas(ctxA, (await obtenerCambiosDesde(ctxB, 0)).filas, 'wifi');
    const enA = await A.fiados.get('f1');
    // Asignación con tope (frente 31): abonado no pasa del total y el
    // exceso va a abonosExceso, así la fila pasa la validación remota
    // de siempre y un teléfono sin actualizar la acepta (OTA mixta).
    expect(enA.abonado).toBe(500);
    expect(enA.abonos.reduce((s, a) => s + a.monto, 0)).toBe(500);
    expect(enA.abonosExceso.reduce((s, a) => s + a.monto, 0)).toBe(500);
    expect(enA.saldoPendiente).toBe(0);
    expect(enA.estado).toBe('pagado');
    expect(await sumaCaja(A)).toBe(1000);
    expect(res.avisos.join(' ')).toMatch(/sobran 500 a favor/);
    expect(
      validarFilaRemota({
        tabla: 'fiados',
        id: 'f1',
        datos: enA,
        borrado: false,
        ts: Date.now(),
        dispositivo: 'dev_aaa',
      })
    ).toBe(null);

    // La fila con exceso viaja, el otro teléfono converge y re-fusionar
    // no duplica el exceso (idempotente).
    await aplicarRemotas(ctxB, (await obtenerCambiosDesde(ctxA, 0)).filas, 'wifi');
    const enB = await B.fiados.get('f1');
    expect(enB.abonado).toBe(500);
    expect(enB.abonosExceso.reduce((s, a) => s + a.monto, 0)).toBe(500);
    expect(enB.estado).toBe('pagado');
    expect(await sumaCaja(B)).toBe(1000);
    const eco = await aplicarRemotas(ctxA, await obtenerEstadoCompleto(ctxB), 'wifi');
    expect(eco.aplicados).toBe(0);
    expect((await A.fiados.get('f1')).abonosExceso.reduce((s, a) => s + a.monto, 0)).toBe(500);
  });

  it('corrección de un abono compartido gana y el abono exclusivo del otro se conserva', async () => {
    await sembrarFiadoEnAmbos(1000, [abono('a1', 300)]);
    // B cobra otro abono; después A corrige a1 a 0 (anulado).
    await B.fiados.put(fiadoBase(1000, [abono('a1', 300), abono('a2', 200)]));
    await B.movCaja.put(espejo('a2', 200));
    await pausa();
    await A.fiados.put(fiadoBase(1000, [{ ...abono('a1', 0), anulado: true }]));

    await aplicarRemotas(ctxB, (await obtenerCambiosDesde(ctxA, 0)).filas, 'wifi');
    const enB = await B.fiados.get('f1');
    expect(enB.abonos).toHaveLength(2);
    expect(enB.abonos.find((a) => a.id === 'a1').monto).toBe(0);
    expect(enB.abonado).toBe(200);
    expect(enB.saldoPendiente).toBe(800);
  });
});

function ventaQueUsaLote(id, cant, extra = {}) {
  return {
    id,
    fecha: FECHA,
    items: [
      {
        productoId: 'p1',
        nombre: 'Café',
        cantidad: cant,
        precio: 10,
        costo: 5,
        ganancia: 5 * cant,
        lotesUsados: [{ loteId: 'l1', cantidad: cant, costo: 5 }],
      },
    ],
    total: 10 * cant,
    ganancia: 5 * cant,
    ...extra,
  };
}
const lote = (vendida, extra = {}) => ({
  id: 'l1',
  productoId: 'p1',
  productoNombre: 'Café',
  cantidadInicial: 10,
  cantidadVendida: vendida,
  costo: 5,
  fecha: FECHA,
  ...extra,
});

describe('stock: el contador del lote solo sube tras sync', () => {
  it('ventas concurrentes del mismo lote suman en el contador y el stock no resucita', async () => {
    await ctxA.seg.sinRegistrar(() => A.lotes.put(lote(0)));
    await ctxB.seg.sinRegistrar(() => B.lotes.put(lote(0)));
    await A.ventas.put(ventaQueUsaLote('vA', 3));
    await A.lotes.put(lote(3));
    await pausa();
    await B.ventas.put(ventaQueUsaLote('vB', 4));
    await B.lotes.put(lote(4));

    const res = await aplicarRemotas(ctxA, (await obtenerCambiosDesde(ctxB, 0)).filas, 'wifi');
    const enA = await A.lotes.get('l1');
    expect(enA.cantidadVendida).toBe(7);
    expect(enA.cantidadInicial - enA.cantidadVendida).toBe(3);
    expect(res.avisos.join(' ')).toMatch(/quedaron en 7/);

    await aplicarRemotas(ctxB, (await obtenerCambiosDesde(ctxA, 0)).filas, 'wifi');
    expect((await B.lotes.get('l1')).cantidadVendida).toBe(7);
    const eco = await aplicarRemotas(ctxA, await obtenerEstadoCompleto(ctxB), 'wifi');
    expect(eco.avisos.join(' ')).not.toMatch(/quedaron en/);
    expect((await A.lotes.get('l1')).cantidadVendida).toBe(7);
  });

  it('una fila ganadora con contador menor no lo baja sin anulación que lo explique', async () => {
    await A.lotes.put(lote(5));
    await pausa();
    await B.lotes.put(lote(2, { nota: 'editado en B' }));
    await aplicarRemotas(ctxA, (await obtenerCambiosDesde(ctxB, 0)).filas, 'wifi');
    const enA = await A.lotes.get('l1');
    expect(enA.nota).toBe('editado en B');
    expect(enA.cantidadVendida).toBe(5);
  });

  it('anular la venta en el otro teléfono sí restaura el contador', async () => {
    await ctxA.seg.sinRegistrar(async () => {
      await A.lotes.put(lote(3));
      await A.ventas.put(ventaQueUsaLote('v1', 3));
    });
    await ctxB.seg.sinRegistrar(async () => {
      await B.lotes.put(lote(3));
      await B.ventas.put(ventaQueUsaLote('v1', 3));
    });
    await B.ventas.put(ventaQueUsaLote('v1', 3, { anulada: true }));
    await B.lotes.put(lote(0));
    const res = await aplicarRemotas(ctxA, (await obtenerCambiosDesde(ctxB, 0)).filas, 'wifi');
    expect((await A.lotes.get('l1')).cantidadVendida).toBe(0);
    expect(res.avisos.join(' ')).not.toMatch(/quedaron en/);
  });

  it('el contador nunca pasa del inicial: el exceso es venta sin stock', async () => {
    await ctxA.seg.sinRegistrar(() => A.lotes.put(lote(0)));
    await ctxB.seg.sinRegistrar(() => B.lotes.put(lote(0)));
    await A.ventas.put(ventaQueUsaLote('vA', 8));
    await A.lotes.put(lote(8));
    await pausa();
    await B.ventas.put(ventaQueUsaLote('vB', 8));
    await B.lotes.put(lote(8));
    const res = await aplicarRemotas(ctxA, (await obtenerCambiosDesde(ctxB, 0)).filas, 'wifi');
    expect((await A.lotes.get('l1')).cantidadVendida).toBe(10);
    expect(res.avisos.join(' ')).toMatch(/sin existencia|sin stock/);
  });
});

describe('cierres: el doble no suma', () => {
  const cierre = (id, extra = {}) => ({ id, periodo: 'Período 1 al 31', ganancia: 100, ...extra });

  it('dos cierres viejos sin rango del mismo período no suman ninguno', () => {
    const cierres = [cierre('cA', { fecha: FECHA }), cierre('cB', { fecha: FECHA, ganancia: 140 })];
    expect(idsCierresEnConflictoSolape(cierres)).toEqual(new Set(['cA', 'cB']));
    expect(sumaGananciaCierresDe(cierres)).toBe(0);
  });

  it('cierres sin rango de períodos distintos sí suman', () => {
    const cierres = [cierre('cA'), cierre('cB', { periodo: 'Período 1 al 28', ganancia: 50 })];
    expect(sumaGananciaCierresDe(cierres)).toBe(150);
  });

  it('cierre instantáneo dentro de otro período es solape; en el borde, encadenado', () => {
    const grande = cierre('cA', {
      periodoInicio: '2026-12-01T00:00:00.000Z',
      periodoFin: '2026-12-31T00:00:00.000Z',
    });
    const dentro = cierre('cB', {
      periodo: 'otro',
      periodoInicio: '2026-12-15T00:00:00.000Z',
      periodoFin: '2026-12-15T00:00:00.000Z',
      ganancia: 40,
    });
    expect(sumaGananciaCierresDe([grande, dentro])).toBe(0);
    const borde = { ...dentro, periodoInicio: grande.periodoFin, periodoFin: grande.periodoFin };
    expect(sumaGananciaCierresDe([grande, borde])).toBe(140);
  });

  it('los sobrantes del cierre en conflicto tampoco suman', () => {
    setActivePinia(createPinia());
    const store = useCierresStore();
    const base = {
      periodoInicio: '2026-12-01T00:00:00.000Z',
      periodoFin: '2026-12-31T00:00:00.000Z',
      fecha: '2026-12-31T00:00:00.000Z',
      sobrantes: 50,
    };
    store.cierres = [
      { ...base, id: 'cA', periodo: 'x', ganancia: 100 },
      { ...base, id: 'cB', periodo: 'x', ganancia: 140 },
    ];
    expect(store.sumaSobrantesCierres).toBe(0);
    store.cierres = [store.cierres[0], { ...store.cierres[1], descartadoPorSolape: 'cA' }];
    expect(store.sumaSobrantesCierres).toBe(50);
  });
});
