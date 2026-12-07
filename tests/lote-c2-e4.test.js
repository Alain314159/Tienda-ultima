/**
 * Tests del lote C2/E4 (cuadre por turno ignora gastos/retiros/aportes/
 * abonos): el efectivo esperado es inicial + ventas en efectivo + abonos
 * + aportes + movCaja de ingresos − gastos de caja − retiros − movCaja
 * de egresos, sin contar dos veces los espejos en movCaja (abonos y
 * gastos de caja ya tienen el suyo: se cuentan por su fuente).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { useTurnosStore } from '../src/stores/useTurnosStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useFiadosStore } from '../src/stores/useFiadosStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useSociosStore } from '../src/stores/useSociosStore';
import { useCajaStore } from '../src/stores/useCajaStore';

const AHORA = () => new Date().toISOString();
const AYER = new Date(Date.now() - 86400000).toISOString();

beforeEach(async () => {
  await Promise.all([
    db.turnos.clear(),
    db.ventas.clear(),
    db.movCaja.clear(),
    db.fiados.clear(),
    db.gastos.clear(),
    db.capital.clear(),
    db.retiros.clear(),
    db.socios.clear(),
    db.asientos.clear(),
  ]);
  setActivePinia(createPinia());
});

/**
 * Turno con de todo, todo fechado DESPUÉS de la apertura salvo lo marcado
 * AYER (que no debe contar):
 * - ventas: 250 efectivo + 150 transferencia + 500 fiado (solo 250 es caja)
 * - abono de fiado 60 (con espejo movCaja 60) + abono de AYER 500 (fuera)
 * - aporte 200 + retiro 50
 * - gasto de caja 80 (con espejo movCaja 80) + gasto de caja 40 SIN espejo
 *   (viejo: se resta por su fuente) + gasto sin caja 999 (no es caja) +
 *   gasto de AYER 500 (fuera)
 * - movCaja genérico: ingreso 30 (arqueo) + egreso 10 (manual)
 *
 * Esperado: 1000 + 250 + 60 + 200 + 30 − 80 − 40 − 50 − 10 = 1360.
 * Si los espejos se contaran dos veces daría 1340 (60 de más, 80 de menos).
 */
function semillarFlujo() {
  useVentasStore().ventas = [
    { id: 'v_1', fecha: AHORA(), items: [], total: 250, ganancia: 0, anulada: false, metodoPago: 'efectivo' },
    { id: 'v_2', fecha: AHORA(), items: [], total: 150, ganancia: 0, anulada: false, metodoPago: 'transferencia' },
    { id: 'v_3', fecha: AHORA(), items: [], total: 500, ganancia: 0, anulada: false, metodoPago: 'fiado' },
  ];
  useGastosStore().gastos = [
    {
      id: 'g_1',
      fecha: AHORA(),
      monto: 80,
      categoria: 'varios',
      concepto: 'con espejo',
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc_g1',
    },
    {
      id: 'g_2',
      fecha: AHORA(),
      monto: 40,
      categoria: 'varios',
      concepto: 'viejo sin espejo',
      metodoPago: 'efectivo',
      saleDeCaja: true,
    },
    {
      id: 'g_3',
      fecha: AHORA(),
      monto: 999,
      categoria: 'varios',
      concepto: 'fuera de caja',
      metodoPago: 'efectivo',
      saleDeCaja: false,
    },
    {
      id: 'g_4',
      fecha: AYER,
      monto: 500,
      categoria: 'varios',
      concepto: 'ayer',
      metodoPago: 'efectivo',
      saleDeCaja: true,
    },
  ];
  useFiadosStore().fiados = [
    {
      id: 'f_1',
      ventaId: 'v_3',
      cliente: 'Cliente',
      total: 500,
      abonado: 60,
      saldoPendiente: 440,
      fechaVenta: AHORA(),
      estado: 'pendiente',
      abonos: [{ id: 'ab_1', fecha: AHORA(), monto: 60, movId: 'mc_ab1' }],
    },
    {
      id: 'f_2',
      ventaId: 'v_vieja',
      cliente: 'Otro',
      total: 500,
      abonado: 500,
      saldoPendiente: 0,
      fechaVenta: AYER,
      estado: 'pagado',
      abonos: [{ id: 'ab_2', fecha: AYER, monto: 500, movId: 'mc_ab2' }],
    },
  ];
  useCapitalStore().capital = [{ id: 'k_1', fecha: AHORA(), monto: 200, nota: 'aporte' }];
  useCapitalStore().retiros = [{ id: 'r_1', fecha: AHORA(), monto: 50, concepto: 'retiro', tipoRetiro: 'ganancia' }];
  useCajaStore().movCaja = [
    { id: 'mc_g1', fecha: AHORA(), tipo: 'egreso', monto: 80, concepto: 'Gasto: varios - con espejo' },
    { id: 'mc_ab1', fecha: AHORA(), tipo: 'ingreso', monto: 60, concepto: 'Abono de fiado: Cliente' },
    { id: 'mc_ab2', fecha: AYER, tipo: 'ingreso', monto: 500, concepto: 'Abono de fiado: Otro' },
    { id: 'mc_arq', fecha: AHORA(), tipo: 'ingreso', monto: 30, concepto: 'Ajuste por arqueo: sobrante' },
    { id: 'mc_man', fecha: AHORA(), tipo: 'egreso', monto: 10, concepto: 'Movimiento manual' },
  ];
}

describe('efectivo esperado con flujo completo (E4)', () => {
  it('resumenAbierto: 1360 con abonos, aportes, gastos, retiros y movCaja', async () => {
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000, 'Ana');
    semillarFlujo();

    const r = turnos.resumenAbierto;
    expect(r).not.toBeNull();
    expect(r.ventas).toBe(900); // 250 + 150 + 500 (todos los métodos)
    expect(r.numVentas).toBe(3);
    expect(r.ventasEfectivo).toBe(250);
    expect(r.abonos).toBe(60);
    expect(r.aportes).toBe(200);
    expect(r.gastosCaja).toBe(120); // 80 con espejo + 40 sin espejo (el de 999 no es caja)
    expect(r.retiros).toBe(50);
    expect(r.movIngresos).toBe(30); // solo el arqueo: el espejo del abono no se duplica
    expect(r.movEgresos).toBe(10); // solo el manual: el espejo del gasto no se duplica
    expect(r.efectivoEsperado).toBe(1360);
  });

  it('cerrarTurno guarda el esperado con el flujo y su desglose', async () => {
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000, 'Ana');
    semillarFlujo();

    const cerrado = await turnos.cerrarTurno(1360);
    expect(cerrado.efectivoEsperado).toBe(1360);
    expect(cerrado.diferencia).toBe(0);
    expect(cerrado.abonos).toBe(60);
    expect(cerrado.aportes).toBe(200);
    expect(cerrado.gastosCaja).toBe(120);
    expect(cerrado.retiros).toBe(50);
    expect(cerrado.movIngresos).toBe(30);
    expect(cerrado.movEgresos).toBe(10);
  });

  it('sin movimientos extra, el esperado sigue siendo inicial + ventas en efectivo', async () => {
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000);
    useVentasStore().ventas = [
      { id: 'v_1', fecha: AHORA(), items: [], total: 250, ganancia: 0, anulada: false, metodoPago: 'efectivo' },
    ];
    const r = turnos.resumenAbierto;
    expect(r.efectivoEsperado).toBe(1250);
    expect(r.abonos).toBe(0);
    expect(r.aportes).toBe(0);
    expect(r.gastosCaja).toBe(0);
    expect(r.retiros).toBe(0);
    expect(r.movIngresos).toBe(0);
    expect(r.movEgresos).toBe(0);
  });

  it('el aporte conservado de un socio eliminado no suma dos veces', async () => {
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000);
    // Socio creado ANTES del turno (su aporte ya está en el inicial) y
    // eliminado DURANTE el turno: el MovCapital conservado no es dinero
    // nuevo, solo reclasificación.
    useSociosStore().socios = [
      { id: 'so_1', nombre: 'Viejo', porcentaje: 50, aporte: 500, fecha: AYER, activo: false },
    ];
    useCapitalStore().capital = [
      {
        id: 'k_c',
        fecha: AHORA(),
        monto: 500,
        nota: 'Aporte conservado (socio eliminado): Viejo',
        socioId: 'so_1',
        socioEliminado: true,
      },
    ];
    expect(turnos.resumenAbierto.efectivoEsperado).toBe(1000);
    expect(turnos.resumenAbierto.aportes).toBe(0);
  });
});
