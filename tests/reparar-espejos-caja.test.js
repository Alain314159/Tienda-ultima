/**
 * Reparación de espejos movCaja al arrancar (hallazgo leyes #7).
 * La ley pura vive en tests/leyes-conservacion.test.js §6; aquí se
 * prueba la aplicación a la BD real: crea/enlaza/corrige espejos con
 * ids deterministas, registra los cambios para sync y es idempotente
 * (segunda corrida: cero escrituras).
 */
import { describe, it, expect } from 'vitest';
import { db } from '../src/db';
import { planReparacionEspejos, repararEspejosCaja } from '../src/services/repararEspejosCaja';
import { saldoCajaFresco } from '../src/services/saldoCaja';

const F = '2026-01-02T00:00:00.000Z';

describe('repararEspejosCaja (BD)', () => {
  it('crea el espejo que falta, enlaza la fuente y registra cambios; repetir no escribe', async () => {
    await db.fiados.put({
      id: 'f1',
      ventaId: 'v1',
      cliente: 'Ana',
      clienteId: null,
      total: 100,
      abonado: 40,
      saldoPendiente: 60,
      fechaVenta: F,
      fechaVencimiento: null,
      estado: 'pendiente',
      abonos: [{ id: 'a1', fecha: F, monto: 40 }],
    });
    await db.gastos.put({
      id: 'g1',
      fecha: F,
      categoria: 'servicios',
      concepto: 'luz',
      monto: 30,
      metodoPago: 'efectivo',
      saleDeCaja: true,
    });
    const cambiosAntes = await db.cambios.count();

    expect(await repararEspejosCaja()).toBe(2);

    const espejoAbono = await db.movCaja.get('mc-a1');
    expect(espejoAbono).toMatchObject({ tipo: 'ingreso', monto: 40, fecha: F });
    const espejoGasto = await db.movCaja.get('mc-gasto-g1');
    expect(espejoGasto).toMatchObject({ tipo: 'egreso', monto: 30, fecha: F });
    expect((await db.fiados.get('f1')).abonos[0].movId).toBe('mc-a1');
    expect((await db.gastos.get('g1')).movId).toBe('mc-gasto-g1');
    // Caja de pantalla: 0 inicial + 40 abono − 30 gasto.
    expect(await saldoCajaFresco(0)).toBe(10);
    // Cada fila reparada quedó registrada para sync (sin duplicar).
    const cambios = await db.cambios.toArray();
    expect(cambios.length).toBeGreaterThan(cambiosAntes);
    const tablasTocadas = new Set(cambios.slice(cambiosAntes).map((c) => c.tabla + ':' + c.registroId));
    expect(tablasTocadas.has('movCaja:mc-a1')).toBe(true);
    expect(tablasTocadas.has('movCaja:mc-gasto-g1')).toBe(true);

    const cambiosTrasPrimera = await db.cambios.count();
    expect(await repararEspejosCaja()).toBe(0);
    expect(await db.cambios.count()).toBe(cambiosTrasPrimera);
    expect(await db.movCaja.count()).toBe(2);
  });

  it('corrige un espejo con otro monto y retira el de un gasto fuera de caja', async () => {
    await db.fiados.put({
      id: 'f1',
      ventaId: 'v1',
      cliente: 'Ana',
      clienteId: null,
      total: 100,
      abonado: 40,
      saldoPendiente: 60,
      fechaVenta: F,
      fechaVencimiento: null,
      estado: 'pendiente',
      abonos: [{ id: 'a1', fecha: F, monto: 40, movId: 'mc-a1' }],
    });
    await db.movCaja.put({ id: 'mc-a1', fecha: F, tipo: 'ingreso', monto: 25, concepto: 'Abono de fiado: Ana' });
    await db.gastos.put({
      id: 'g1',
      fecha: F,
      categoria: 'servicios',
      concepto: 'luz',
      monto: 30,
      metodoPago: 'transferencia',
      saleDeCaja: false,
      movId: 'mc-gasto-g1',
    });
    await db.movCaja.put({
      id: 'mc-gasto-g1',
      fecha: F,
      tipo: 'egreso',
      monto: 30,
      concepto: 'Gasto: servicios - luz',
    });

    expect(await repararEspejosCaja()).toBe(2);
    expect((await db.movCaja.get('mc-a1')).monto).toBe(40);
    expect(await db.movCaja.get('mc-gasto-g1')).toBeUndefined();
    expect((await db.gastos.get('g1')).movId).toBeNull();
    expect(await saldoCajaFresco(0)).toBe(40);
    expect(await repararEspejosCaja()).toBe(0);
  });

  it('con los espejos sanos no escribe nada', async () => {
    await db.gastos.put({
      id: 'g1',
      fecha: F,
      categoria: 'servicios',
      concepto: 'luz',
      monto: 30,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-gasto-g1',
    });
    await db.movCaja.put({
      id: 'mc-gasto-g1',
      fecha: F,
      tipo: 'egreso',
      monto: 30,
      concepto: 'Gasto: servicios - luz',
      nota: '',
    });
    const cambiosAntes = await db.cambios.count();
    expect(await repararEspejosCaja()).toBe(0);
    expect(await db.cambios.count()).toBe(cambiosAntes);
  });

  it('duplicados enlazado+derivado+legado: retira los no elegidos y no toca el espejo ajeno', async () => {
    // g1 con tres espejos candidatos y g2 idéntico con el suyo
    // legítimo: antes el no elegido seguía sumando doble permanente.
    for (const id of ['g1', 'g2']) {
      await db.gastos.put({
        id,
        fecha: F,
        categoria: 'servicios',
        concepto: 'luz',
        monto: 30,
        metodoPago: 'efectivo',
        saleDeCaja: true,
        movId: 'mc-gasto-' + id,
      });
    }
    for (const id of ['mc-gasto-g1', 'mc-gasto-g2', 'mc-legado']) {
      await db.movCaja.put({ id, fecha: F, tipo: 'egreso', monto: 30, concepto: 'Gasto: servicios - luz' });
    }
    // Un segundo espejo derivado para g1 vía enlace viejo compartido:
    // g1 enlaza mc-viejo y su derivado mc-gasto-g1 queda duplicado.
    await db.gastos.put({
      id: 'g1',
      fecha: F,
      categoria: 'servicios',
      concepto: 'luz',
      monto: 30,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-viejo',
    });
    await db.movCaja.put({ id: 'mc-viejo', fecha: F, tipo: 'egreso', monto: 30, concepto: 'Gasto: servicios - luz' });

    // Dos teléfonos con la misma foto planifican lo mismo: misma
    // elección y mismos borrados, así el sync no duplica ni resucita.
    const foto = {
      gastos: await db.gastos.toArray(),
      fiados: await db.fiados.toArray(),
      movCaja: await db.movCaja.toArray(),
    };
    const planA = planReparacionEspejos(foto);
    const planB = planReparacionEspejos(structuredClone(foto));
    expect(planB.movCajaBorrar.sort()).toEqual(planA.movCajaBorrar.sort());
    expect(planA.movCajaBorrar.sort()).toEqual(['mc-gasto-g1', 'mc-legado']);

    expect(await repararEspejosCaja()).toBe(1);
    expect((await db.movCaja.toArray()).map((mv) => mv.id).sort()).toEqual(['mc-gasto-g2', 'mc-viejo']);
    expect(await saldoCajaFresco(0)).toBe(-60);
    // Idempotente también tras retirar duplicados.
    expect(await repararEspejosCaja()).toBe(0);
    expect(await db.movCaja.count()).toBe(2);
  });

  it('gasto fuera de caja con dos espejos: retira ambos', async () => {
    await db.gastos.put({
      id: 'g1',
      fecha: F,
      categoria: 'servicios',
      concepto: 'luz',
      monto: 30,
      metodoPago: 'transferencia',
      saleDeCaja: false,
      movId: 'mc-viejo',
    });
    for (const id of ['mc-viejo', 'mc-gasto-g1']) {
      await db.movCaja.put({ id, fecha: F, tipo: 'egreso', monto: 30, concepto: 'Gasto: servicios - luz' });
    }
    expect(await repararEspejosCaja()).toBe(1);
    expect(await db.movCaja.count()).toBe(0);
    expect((await db.gastos.get('g1')).movId).toBeNull();
    expect(await saldoCajaFresco(0)).toBe(0);
    expect(await repararEspejosCaja()).toBe(0);
  });
});
