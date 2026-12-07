/**
 * Tests de la regeneración incremental por ref (P2-B, 4.4):
 * regenerarAsientosPorRefs() y programarRegeneracionAsientos() con refs.
 *
 * Contrato: tras cada operación, el libro que deja la incremental es
 * IDÉNTICO al que dejaría la reconstrucción completa sobre el mismo
 * estado (mismos ids, mismos campos, mismos totales). La prueba es
 * comparativa: se captura el libro incremental, se corre la completa y
 * se exige igualdad profunda; el estado queda entonces igual al completo
 * y la siguiente operación parte de ahí (varias operaciones seguidas).
 *
 * Además se verifica con statsRegeneracion que la vía incremental es la
 * que corre (y no un fallback silencioso a completa), y que los casos
 * que la incremental no puede resolver caen a la completa con el mismo
 * resultado.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';

import { db } from '../src/db';
import {
  regenerarAsientos,
  regenerarAsientosPorRefs,
  programarRegeneracionAsientos,
  statsRegeneracion,
  CUENTAS,
} from '../src/services/libroDiario';

const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();

async function limpiar() {
  await Promise.all([
    db.ventas.clear(),
    db.compras.clear(),
    db.gastos.clear(),
    db.capital.clear(),
    db.retiros.clear(),
    db.movCaja.clear(),
    db.ajustes.clear(),
    db.lotes.clear(),
    db.socios.clear(),
    db.asientos.clear(),
    db.config.clear(),
  ]);
}

/**
 * Semilla contablemente coherente (como tests/libroDiario.test.js, más
 * socio con aporte y sobrante con su lote origen):
 * - capital inicial 100 (fechaRef = HACE(3), el aporte k_1)
 * - compra c_1 10 x $10 = 100; compra c_2 anulada
 * - venta v_1 6 x $15 = 90, COGS 60; venta v_2 anulada
 * - gasto g_1 8 de caja CON espejo mc_1; gasto g_2 5 fuera de caja
 * - movCaja mc_2: ajuste de arqueo suelto, egreso 3
 * - aporte k_1 50; retiro r_1 1 (ganancia)
 * - merma a_1 -2 (costoPerdida 20); sobrante a_2 +3 valorado 3 x 4 = 12
 * - socio s_1, aporte 40
 */
async function semillar() {
  await db.ventas.bulkPut([
    {
      id: 'v_1',
      fecha: HACE(1),
      items: [{ productoId: 'p_1', nombre: 'A', cantidad: 6, precio: 15, costo: 60, ganancia: 30, lotesUsados: [] }],
      total: 90,
      ganancia: 30,
      anulada: false,
    },
    {
      id: 'v_2',
      fecha: HACE(1),
      items: [{ productoId: 'p_1', nombre: 'A', cantidad: 1, precio: 15, costo: 10, ganancia: 5, lotesUsados: [] }],
      total: 15,
      ganancia: 5,
      anulada: true,
    },
  ]);
  await db.compras.bulkPut([
    {
      id: 'c_1',
      fecha: HACE(2),
      productoId: 'p_1',
      productoNombre: 'A',
      cantidad: 10,
      costo: 10,
      total: 100,
      anulada: false,
    },
    {
      id: 'c_2',
      fecha: HACE(1),
      productoId: 'p_1',
      productoNombre: 'A',
      cantidad: 1,
      costo: 1,
      total: 1,
      anulada: true,
    },
  ]);
  await db.gastos.bulkPut([
    {
      id: 'g_1',
      fecha: HACE(1),
      categoria: 'Luz',
      concepto: 'Recibo',
      monto: 8,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc_1',
    },
    {
      id: 'g_2',
      fecha: HACE(1),
      categoria: 'Internet',
      concepto: 'Transferido',
      monto: 5,
      metodoPago: 'transferencia',
      saleDeCaja: false,
    },
  ]);
  await db.movCaja.bulkPut([
    { id: 'mc_1', fecha: HACE(1), tipo: 'egreso', monto: 8, concepto: 'Gasto: Recibo', metodoPago: 'efectivo' },
    { id: 'mc_2', fecha: HACE(1), tipo: 'egreso', monto: 3, concepto: 'Ajuste por arqueo' },
  ]);
  await db.capital.bulkPut([{ id: 'k_1', fecha: HACE(3), monto: 50, nota: 'aporte' }]);
  await db.retiros.bulkPut([{ id: 'r_1', fecha: HACE(1), monto: 1, concepto: 'premio', tipoRetiro: 'ganancia' }]);
  await db.ajustes.bulkPut([
    {
      id: 'a_1',
      fecha: HACE(1),
      productoId: 'p_1',
      productoNombre: 'A',
      cantidad: -2,
      motivo: 'rotura',
      costoPerdida: 20,
    },
    {
      id: 'a_2',
      fecha: HACE(1),
      productoId: 'p_1',
      productoNombre: 'A',
      cantidad: 3,
      motivo: 'hallado',
      costoPerdida: 0,
    },
  ]);
  await db.lotes.bulkPut([
    {
      id: 'l_1',
      compraId: 'c_1',
      productoId: 'p_1',
      cantidadInicial: 10,
      cantidadVendida: 8,
      costo: 10,
      fecha: HACE(2),
    },
    {
      id: 'l_2',
      compraId: 'aj-a_2',
      productoId: 'p_1',
      cantidadInicial: 3,
      cantidadVendida: 0,
      costo: 4,
      fecha: HACE(1),
    },
  ]);
  await db.socios.bulkPut([{ id: 's_1', fecha: HACE(5), nombre: 'Ana', aporte: 40, porcentaje: 50, activo: true }]);
  await db.config.put({ key: 'cfg', value: { capitalInicial: 100, periodoInicio: HACE(30) } });
}

/** Libro actual ordenado por id (comparación profunda). */
async function libroActual() {
  return (await db.asientos.toArray()).sort((a, b) => (a.id < b.id ? -1 : 1));
}

/**
 * El libro que dejó la incremental tiene que ser el mismo que dejaría la
 * completa sobre el mismo estado. La completa corre DESPUÉS de capturar
 * el incremental, así que un asiento que falte o sobre se detecta.
 */
async function assertIgualACompleta() {
  const incremental = await libroActual();
  await regenerarAsientos();
  expect(incremental).toEqual(await libroActual());
}

/** Ejecuta la incremental por refs y exige que NO caiga a completa. */
async function incrementalSinFallback(refs) {
  const antes = { ...statsRegeneracion };
  await regenerarAsientosPorRefs(refs);
  expect(statsRegeneracion.incremental).toBe(antes.incremental + 1);
  expect(statsRegeneracion.fallback).toBe(antes.fallback);
  await assertIgualACompleta();
}

beforeEach(async () => {
  await limpiar();
  await semillar();
  await regenerarAsientos();
});

afterEach(async () => {
  // Dejar que expire cualquier ventana programada por el test.
  await new Promise((r) => setTimeout(r, 400));
  await limpiar();
});

describe('regenerarAsientosPorRefs: equivalencia con la completa', () => {
  it('la semilla genera 13 asientos y la incremental sin refs es la completa', async () => {
    // capitalInicial + aporteInicial + aporte + compra + venta + costo +
    // gasto x2 + retiro + merma + sobrante + ajusteCaja = 12 (las
    // anuladas v_2/c_2 y el espejo mc_1 no generan asiento).
    expect(await db.asientos.count()).toBe(12);
    const antes = { ...statsRegeneracion };
    await regenerarAsientosPorRefs([]);
    expect(statsRegeneracion.completa).toBe(antes.completa + 1);
    expect(statsRegeneracion.incremental).toBe(antes.incremental);
  });

  it('venta nueva: solo sus asientos (venta + costo)', async () => {
    await db.ventas.put({
      id: 'v_3',
      fecha: HACE(0),
      items: [{ productoId: 'p_1', nombre: 'A', cantidad: 2, precio: 15, costo: 20, ganancia: 10, lotesUsados: [] }],
      total: 30,
      ganancia: 10,
      anulada: false,
    });
    await incrementalSinFallback([{ tabla: 'ventas', id: 'v_3' }]);
    const libro = await libroActual();
    expect(libro.find((a) => a.id === 'venta:v_3').monto).toBe(30);
    expect(libro.find((a) => a.id === 'costo:v_3').monto).toBe(20);
  });

  it('anular una venta quita sus dos asientos; editarla los actualiza', async () => {
    await db.ventas.update('v_1', { anulada: true });
    await incrementalSinFallback([{ tabla: 'ventas', id: 'v_1' }]);
    expect((await libroActual()).find((a) => a.refId === 'v_1')).toBeUndefined();

    await db.ventas.put({
      id: 'v_1',
      fecha: HACE(1),
      items: [{ productoId: 'p_1', nombre: 'A', cantidad: 6, precio: 15, costo: 60, ganancia: 30, lotesUsados: [] }],
      total: 120,
      ganancia: 60,
      anulada: false,
    });
    await incrementalSinFallback([{ tabla: 'ventas', id: 'v_1' }]);
    expect((await libroActual()).find((a) => a.id === 'venta:v_1').monto).toBe(120);
  });

  it('compra nueva y compra anulada', async () => {
    await db.compras.put({
      id: 'c_3',
      fecha: HACE(0),
      productoId: 'p_1',
      productoNombre: 'A',
      cantidad: 5,
      costo: 8,
      total: 40,
      anulada: false,
    });
    await incrementalSinFallback([{ tabla: 'compras', id: 'c_3' }]);
    await db.compras.update('c_1', { anulada: true });
    await incrementalSinFallback([{ tabla: 'compras', id: 'c_1' }]);
    expect((await libroActual()).find((a) => a.id === 'compra:c_1')).toBeUndefined();
    expect((await libroActual()).find((a) => a.id === 'compra:c_3').monto).toBe(40);
  });

  it('gasto nuevo con espejo: el gasto entra y el movCaja espejo no duplica', async () => {
    const movId = 'mc_3';
    await db.movCaja.put({
      id: movId,
      fecha: HACE(0),
      tipo: 'egreso',
      monto: 7,
      concepto: 'Gasto: Agua',
      metodoPago: 'efectivo',
    });
    await db.gastos.put({
      id: 'g_3',
      fecha: HACE(0),
      categoria: 'Agua',
      concepto: 'Recibo',
      monto: 7,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId,
    });
    await incrementalSinFallback([
      { tabla: 'gastos', id: 'g_3' },
      { tabla: 'movCaja', id: movId },
    ]);
    const libro = await libroActual();
    expect(libro.find((a) => a.id === 'gasto:g_3').monto).toBe(7);
    expect(libro.find((a) => a.refId === movId)).toBeUndefined();
  });

  it('gasto editado que deja de salir de caja: su espejo se borra y no genera ajuste', async () => {
    // g_1 pasa a fuera de caja y su espejo mc_1 se borra (como hace GastoForm).
    await db.movCaja.delete('mc_1');
    await db.gastos.update('g_1', { saleDeCaja: false, movId: null });
    await incrementalSinFallback([
      { tabla: 'gastos', id: 'g_1' },
      { tabla: 'movCaja', id: 'mc_1' },
    ]);
    const libro = await libroActual();
    expect(libro.find((a) => a.id === 'gasto:g_1').cuentaHaber).toBe(CUENTAS.FUERA_CAJA);
    expect(libro.find((a) => a.refId === 'mc_1')).toBeUndefined();
  });

  it('eliminar un gasto con su movId conocido sigue siendo incremental', async () => {
    await db.gastos.delete('g_1');
    await db.movCaja.delete('mc_1');
    await incrementalSinFallback([
      { tabla: 'gastos', id: 'g_1', movId: 'mc_1' },
      { tabla: 'movCaja', id: 'mc_1' },
    ]);
    expect((await libroActual()).find((a) => a.id === 'gasto:g_1')).toBeUndefined();
  });

  it('eliminar un gasto SIN su movId cae a completa (con el mismo resultado)', async () => {
    await db.gastos.delete('g_1');
    await db.movCaja.delete('mc_1');
    const antes = { ...statsRegeneracion };
    await regenerarAsientosPorRefs([{ tabla: 'gastos', id: 'g_1' }]);
    expect(statsRegeneracion.fallback).toBe(antes.fallback + 1);
    await assertIgualACompleta();
    expect((await libroActual()).find((a) => a.id === 'gasto:g_1')).toBeUndefined();
  });

  it('merma nueva y sobrante nuevo con su lote origen', async () => {
    await db.ajustes.put({
      id: 'a_3',
      fecha: HACE(0),
      productoId: 'p_1',
      productoNombre: 'A',
      cantidad: -1,
      motivo: 'roto',
      costoPerdida: 10,
    });
    await incrementalSinFallback([{ tabla: 'ajustes', id: 'a_3' }]);
    expect((await libroActual()).find((a) => a.id === 'merma:a_3').monto).toBe(10);

    await db.ajustes.put({
      id: 'a_4',
      fecha: HACE(0),
      productoId: 'p_1',
      productoNombre: 'A',
      cantidad: 2,
      motivo: 'hallado',
      costoPerdida: 0,
    });
    await db.lotes.put({
      id: 'l_4',
      compraId: 'aj-a_4',
      productoId: 'p_1',
      cantidadInicial: 2,
      cantidadVendida: 0,
      costo: 6,
      fecha: HACE(0),
    });
    await incrementalSinFallback([
      { tabla: 'ajustes', id: 'a_4' },
      { tabla: 'lotes', id: 'l_4' },
    ]);
    expect((await libroActual()).find((a) => a.id === 'sobrante:a_4').monto).toBe(12);
  });

  it('editar el lote origen de un sobrante revalora su asiento', async () => {
    await db.lotes.update('l_2', { costo: 5 });
    await incrementalSinFallback([{ tabla: 'lotes', id: 'l_2' }]);
    expect((await libroActual()).find((a) => a.id === 'sobrante:a_2').monto).toBe(15); // 3 x 5
  });

  it('retiro, aporte y socio nuevos; socio eliminado', async () => {
    await db.retiros.put({ id: 'r_2', fecha: HACE(0), monto: 2, concepto: 'premio', tipoRetiro: 'ganancia' });
    await incrementalSinFallback([{ tabla: 'retiros', id: 'r_2' }]);
    await db.capital.put({ id: 'k_2', fecha: HACE(0), monto: 25, nota: 'aporte' });
    await incrementalSinFallback([{ tabla: 'capital', id: 'k_2' }]);
    await db.socios.put({ id: 's_2', fecha: HACE(0), nombre: 'Luis', aporte: 10, porcentaje: 10, activo: true });
    await incrementalSinFallback([{ tabla: 'socios', id: 's_2' }]);
    expect((await libroActual()).find((a) => a.id === 'aporteInicial:s_2').monto).toBe(10);

    // Eliminar socio con aporte conservado como capital (como hace el store).
    await db.socios.delete('s_2');
    await db.capital.put({ id: 'k_3', fecha: HACE(0), monto: 10, nota: 'Aporte conservado (socio eliminado): Luis' });
    await incrementalSinFallback([
      { tabla: 'socios', id: 's_2' },
      { tabla: 'capital', id: 'k_3' },
    ]);
    const libro = await libroActual();
    expect(libro.find((a) => a.id === 'aporteInicial:s_2')).toBeUndefined();
    expect(libro.find((a) => a.id === 'aporte:k_3').monto).toBe(10);
  });

  it('ajuste de arqueo suelto (movCaja sin gasto) genera su asiento', async () => {
    await db.movCaja.put({ id: 'mc_9', fecha: HACE(0), tipo: 'ingreso', monto: 4, concepto: 'Ajuste por arqueo' });
    await incrementalSinFallback([{ tabla: 'movCaja', id: 'mc_9' }]);
    const asiento = (await libroActual()).find((a) => a.id === 'ajusteCaja:mc_9');
    expect(asiento.monto).toBe(4);
    expect(asiento.cuentaDebe).toBe(CUENTAS.CAJA);
  });

  it('un registro más viejo que todo lo anterior mueve la fecha del capital inicial', async () => {
    // fechaRef de la semilla es HACE(3) (el aporte k_1). Una venta de
    // HACE(10) la mueve: el asiento de capital inicial debe cambiar con
    // ella, sin reconstruir el resto.
    const fechaVieja = HACE(10);
    await db.ventas.put({
      id: 'v_vieja',
      fecha: fechaVieja,
      items: [{ productoId: 'p_1', nombre: 'A', cantidad: 1, precio: 15, costo: 10, ganancia: 5, lotesUsados: [] }],
      total: 15,
      ganancia: 5,
      anulada: false,
    });
    await incrementalSinFallback([{ tabla: 'ventas', id: 'v_vieja' }]);
    expect((await libroActual()).find((a) => a.id === 'capitalInicial:cfg').fecha).toBe(fechaVieja);
  });

  it('cambiar el capital inicial por ref cfg actualiza solo su asiento', async () => {
    await db.config.put({ key: 'cfg', value: { capitalInicial: 250, periodoInicio: HACE(30) } });
    await incrementalSinFallback([{ tabla: 'cfg', id: 'cfg' }]);
    expect((await libroActual()).find((a) => a.id === 'capitalInicial:cfg').monto).toBe(250);
  });

  it('varias operaciones seguidas: el libro incremental coincide siempre con la completa', async () => {
    // Venta, compra, gasto con espejo, merma, retiro y anulación, una
    // detrás de otra, comparando tras cada paso.
    await db.ventas.put({
      id: 'v_9',
      fecha: HACE(0),
      items: [{ productoId: 'p_1', nombre: 'A', cantidad: 1, precio: 20, costo: 10, ganancia: 10, lotesUsados: [] }],
      total: 20,
      ganancia: 10,
      anulada: false,
    });
    await incrementalSinFallback([{ tabla: 'ventas', id: 'v_9' }]);

    await db.compras.put({
      id: 'c_9',
      fecha: HACE(0),
      productoId: 'p_1',
      productoNombre: 'A',
      cantidad: 2,
      costo: 9,
      total: 18,
      anulada: false,
    });
    await incrementalSinFallback([{ tabla: 'compras', id: 'c_9' }]);

    await db.movCaja.put({
      id: 'mc_9',
      fecha: HACE(0),
      tipo: 'egreso',
      monto: 3,
      concepto: 'Gasto: Taxi',
      metodoPago: 'efectivo',
    });
    await db.gastos.put({
      id: 'g_9',
      fecha: HACE(0),
      categoria: 'Transporte',
      concepto: 'Taxi',
      monto: 3,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc_9',
    });
    await incrementalSinFallback([
      { tabla: 'gastos', id: 'g_9' },
      { tabla: 'movCaja', id: 'mc_9' },
    ]);

    await db.ajustes.put({
      id: 'a_9',
      fecha: HACE(0),
      productoId: 'p_1',
      productoNombre: 'A',
      cantidad: -1,
      motivo: 'roto',
      costoPerdida: 10,
    });
    await incrementalSinFallback([{ tabla: 'ajustes', id: 'a_9' }]);

    await db.retiros.put({ id: 'r_9', fecha: HACE(0), monto: 5, concepto: 'premio', tipoRetiro: 'ganancia' });
    await incrementalSinFallback([{ tabla: 'retiros', id: 'r_9' }]);

    await db.ventas.update('v_9', { anulada: true });
    await incrementalSinFallback([{ tabla: 'ventas', id: 'v_9' }]);

    const libro = await libroActual();
    expect(libro.find((a) => a.refId === 'v_9')).toBeUndefined();
    expect(libro.find((a) => a.id === 'compra:c_9').monto).toBe(18);
    expect(libro.find((a) => a.id === 'gasto:g_9').monto).toBe(3);
    expect(libro.find((a) => a.id === 'merma:a_9').monto).toBe(10);
    expect(libro.find((a) => a.id === 'retiro:r_9').monto).toBe(5);
  });
});

describe('programarRegeneracionAsientos con refs', () => {
  it('3 ventas en la misma ventana comparten UNA regeneración incremental', async () => {
    for (const [id, total] of [
      ['v_n1', 10],
      ['v_n2', 20],
      ['v_n3', 30],
    ]) {
      await db.ventas.put({
        id,
        fecha: HACE(0),
        items: [
          {
            productoId: 'p_1',
            nombre: 'A',
            cantidad: 1,
            precio: total,
            costo: 5,
            ganancia: total - 5,
            lotesUsados: [],
          },
        ],
        total,
        ganancia: total - 5,
        anulada: false,
      });
    }
    const antes = { ...statsRegeneracion };
    const p1 = programarRegeneracionAsientos(20, [{ tabla: 'ventas', id: 'v_n1' }]);
    const p2 = programarRegeneracionAsientos(20, [{ tabla: 'ventas', id: 'v_n2' }]);
    const p3 = programarRegeneracionAsientos(20, [{ tabla: 'ventas', id: 'v_n3' }]);
    expect(p2).toBe(p1);
    expect(p3).toBe(p1);
    await p1;
    // Una sola vuelta incremental con los 3 refs acumulados.
    expect(statsRegeneracion.incremental).toBe(antes.incremental + 1);
    expect(statsRegeneracion.completa).toBe(antes.completa);
    await assertIgualACompleta();
  });

  it('sin refs sigue siendo completa', async () => {
    const antes = { ...statsRegeneracion };
    await programarRegeneracionAsientos(10);
    expect(statsRegeneracion.completa).toBe(antes.completa + 1);
    expect(statsRegeneracion.incremental).toBe(antes.incremental);
  });

  it('un cambio que llega mientras corre una incremental no se pierde', async () => {
    await db.ventas.put({
      id: 'v_a',
      fecha: HACE(0),
      items: [{ productoId: 'p_1', nombre: 'A', cantidad: 1, precio: 10, costo: 6, ganancia: 4, lotesUsados: [] }],
      total: 10,
      ganancia: 4,
      anulada: false,
    });
    const p1 = programarRegeneracionAsientos(5, [{ tabla: 'ventas', id: 'v_a' }]);
    await new Promise((r) => setTimeout(r, 15));
    await db.ventas.put({
      id: 'v_b',
      fecha: HACE(0),
      items: [{ productoId: 'p_1', nombre: 'A', cantidad: 1, precio: 20, costo: 12, ganancia: 8, lotesUsados: [] }],
      total: 20,
      ganancia: 8,
      anulada: false,
    });
    const p2 = programarRegeneracionAsientos(5, [{ tabla: 'ventas', id: 'v_b' }]);
    await p2;
    await p1;
    await new Promise((r) => setTimeout(r, 100));
    const libro = await libroActual();
    expect(libro.find((a) => a.id === 'venta:v_a').monto).toBe(10);
    expect(libro.find((a) => a.id === 'venta:v_b').monto).toBe(20);
    await assertIgualACompleta();
  });
});
