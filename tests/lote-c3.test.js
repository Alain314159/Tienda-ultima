/**
 * Tests del lote C3 (contabilidad / modelo de datos, 2026-12-06):
 * - P13: «Pagos fuera de caja» es PASIVO (cuenta por pagar: el gasto lo
 *   pagó alguien por fuera y la tienda se lo debe), NO patrimonio. El
 *   balance general ya no lo suma al patrimonio: Activo = Pasivo +
 *   Patrimonio.
 * - P15: la tabla `pasivos` se queda (ver el segundo describe): existe y
 *   se sincroniza, pero no genera asientos ni tiene pantalla ni flujo.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db, ESQUEMAS_POR_VERSION } from '../src/db';
import { generarAsientos, balanceGeneral, regenerarAsientos } from '../src/services/libroDiario';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';

const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();

/** Libro mínimo con un solo gasto pagado por fuera de la caja.
 * FIX-A (R1 E7): el método es 'efectivo' pagado del bolsillo del
 * dueño: un gasto por transferencia acredita Banco (cuenta de la
 * tienda), no «Pagos fuera de caja». */
function libroConGastoFueraCaja(montoGasto) {
  return {
    capitalInicial: 100,
    ventas: [],
    compras: [],
    gastos: [
      {
        id: 'g_fc',
        fecha: HACE(1),
        categoria: 'Internet',
        concepto: 'Pagado por fuera',
        monto: montoGasto,
        metodoPago: 'efectivo',
        saleDeCaja: false,
      },
    ],
    capital: [],
    retiros: [],
    movCaja: [],
    ajustes: [],
    lotes: [],
    socios: [],
    fiados: [],
  };
}

describe('P13: «Pagos fuera de caja» es pasivo, no patrimonio', () => {
  it('el gasto fuera de caja va al pasivo y NO suma al patrimonio', () => {
    const bg = balanceGeneral(generarAsientos(libroConGastoFueraCaja(20)));

    // Activo: solo la caja con el capital inicial (el gasto no tocó la caja)
    expect(bg.caja).toBe(100);
    expect(bg.totalActivo).toBe(100);
    // Pasivo: los 20 que la tienda debe a quien pagó el gasto
    expect(bg.fueraCaja).toBe(20);
    expect(bg.totalPasivo).toBe(20);
    // Patrimonio: capital 100 + resultado (-20 de gasto) - retiros 0 = 80.
    // Antes del lote C3 daba 100 (80 + 20 del fuera de caja).
    expect(bg.resultado).toBe(-20);
    expect(bg.totalPatrimonio).toBe(80);
    // La identidad nueva: Activo = Pasivo + Patrimonio
    expect(bg.totalPasivo + bg.totalPatrimonio).toBe(bg.totalActivo);
    expect(bg.cuadra).toBe(true);
  });

  it('sin gastos fuera de caja el pasivo es 0 y el patrimonio cuadra solo', () => {
    const bg = balanceGeneral(generarAsientos({ ...libroConGastoFueraCaja(20), gastos: [] }));

    expect(bg.fueraCaja).toBe(0);
    expect(bg.totalPasivo).toBe(0);
    expect(bg.totalPatrimonio).toBe(100);
    expect(bg.totalActivo).toBe(100);
    expect(bg.cuadra).toBe(true);
  });

  it('el gasto de caja NO genera pasivo (solo el de fuera de caja)', () => {
    const d = libroConGastoFueraCaja(20);
    d.gastos[0].saleDeCaja = true;
    d.gastos[0].movId = 'mc_1';
    d.movCaja = [{ id: 'mc_1', fecha: HACE(1), tipo: 'egreso', monto: 20, concepto: 'Gasto: Pagado por fuera' }];
    const bg = balanceGeneral(generarAsientos(d));

    expect(bg.fueraCaja).toBe(0);
    expect(bg.totalPasivo).toBe(0);
    expect(bg.caja).toBe(80);
    expect(bg.totalPatrimonio).toBe(80);
    expect(bg.cuadra).toBe(true);
  });
});

describe('P13: regeneración persistida', () => {
  beforeEach(async () => {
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
      db.fiados.clear(),
      db.asientos.clear(),
      db.config.clear(),
    ]);
    setActivePinia(createPinia());
  });

  it('el libro regenerado en BD clasifica el fuera de caja como pasivo', async () => {
    await db.config.put({ key: 'cfg', value: { capitalInicial: 100 } });
    await db.gastos.put({
      id: 'g_fc',
      fecha: HACE(1),
      categoria: 'Internet',
      concepto: 'Pagado por fuera',
      monto: 20,
      // FIX-A (R1 E7): 'efectivo' del bolsillo del dueño = fuera de caja;
      // por transferencia acreditaría Banco (cuenta de la tienda).
      metodoPago: 'efectivo',
      saleDeCaja: false,
    });

    await regenerarAsientos();
    const bg = balanceGeneral(await db.asientos.toArray());

    expect(bg.totalPasivo).toBe(20);
    expect(bg.totalPatrimonio).toBe(80);
    expect(bg.cuadra).toBe(true);
  });
});

describe('P15: la tabla `pasivos` se queda (no se elimina en este lote)', () => {
  beforeEach(async () => {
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
      db.fiados.clear(),
      db.pasivos.clear(),
      db.asientos.clear(),
      db.config.clear(),
    ]);
    setActivePinia(createPinia());
  });

  it('pasivos existe en el esquema vigente y vuelve a sincronizar (oleada calma 2026-12-24)', () => {
    const vigente = Math.max(...Object.keys(ESQUEMAS_POR_VERSION).map(Number));
    expect(ESQUEMAS_POR_VERSION[vigente]).toHaveProperty('pasivos');
    expect(TABLAS_SINCRONIZABLES).toContain('pasivos');
  });

  it('una deuda vieja sin pagos no genera asientos (su alta nunca acreditó el pasivo)', async () => {
    await db.config.put({ key: 'cfg', value: { capitalInicial: 100 } });
    await regenerarAsientos();
    const sinPasivos = (await db.asientos.toArray()).map((a) => a.id).sort();

    // Una deuda vieja sin pagos embebidos no toca el libro: el asiento
    // nace del gasto devengado al registrarla y de cada pago.
    await db.pasivos.put({
      id: 'pas_1',
      fecha: HACE(1),
      acreedor: 'Suplidor X',
      monto: 50,
      pagado: false,
      vencimiento: HACE(-1),
    });
    await regenerarAsientos();
    const conPasivos = (await db.asientos.toArray()).map((a) => a.id).sort();

    expect(conPasivos).toEqual(sinPasivos);
    expect(await db.pasivos.count()).toBe(1);
  });
});
