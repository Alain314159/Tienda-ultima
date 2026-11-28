/**
 * Tests del cuadre por turno (useTurnosStore):
 * - abrirTurno: crea un turno abierto con el efectivo inicial; solo uno a la vez
 * - cerrarTurno: ventas del turno, efectivo esperado, diferencia contra lo contado
 * - las ventas anuladas y las de antes de la apertura no cuentan
 * - el cierre de turno NO crea movimientos de caja ni asientos: el cierre de
 *   período cuenta las ventas una sola vez (regresión crítica)
 * - resumenAbierto: ventas y esperado en vivo mientras el turno está abierto
 * - setPeriodoTurno (useCuadre): el cuadre del turno usa el rango apertura→cierre
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { useTurnosStore } from '../src/stores/useTurnosStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCuadre } from '../src/composables/useCuadre';

const AHORA = () => new Date().toISOString();
const AYER = new Date(Date.now() - 86400000).toISOString();

function venta(id, fecha, total, anulada = false) {
  return { id, fecha, items: [], total, ganancia: 0, anulada };
}

beforeEach(async () => {
  await Promise.all([db.turnos.clear(), db.ventas.clear(), db.movCaja.clear(), db.asientos.clear()]);
  setActivePinia(createPinia());
  useCajaStore();
});

describe('abrirTurno', () => {
  it('crea un turno abierto con el efectivo inicial y el vendedor', async () => {
    const turnos = useTurnosStore();
    const t = await turnos.abrirTurno(1000, 'Ana');
    expect(t.id).toMatch(/^t_/);
    expect(t.estado).toBe('abierto');
    expect(t.efectivoInicial).toBe(1000);
    expect(t.vendedor).toBe('Ana');
    expect(t.fechaApertura).toBeTruthy();
    expect(t.fechaCierre).toBeNull();
    expect(turnos.turnoAbierto?.id).toBe(t.id);
    // Persistido: al recargar se lee el mismo turno
    await turnos.cargarTurnos();
    expect(turnos.turnos).toHaveLength(1);
  });

  it('no deja abrir un segundo turno mientras hay uno abierto', async () => {
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000);
    await expect(turnos.abrirTurno(500)).rejects.toThrow('Ya hay un turno abierto');
    expect(turnos.turnos).toHaveLength(1);
  });

  it('rechaza un efectivo inicial negativo', async () => {
    const turnos = useTurnosStore();
    await expect(turnos.abrirTurno(-100)).rejects.toThrow('no es válido');
    expect(turnos.turnos).toHaveLength(0);
  });
});

describe('resumenAbierto y cerrarTurno', () => {
  /** Dos ventas válidas (250 + 150) fechadas DESPUÉS de abrir el turno. */
  function semillarVentasValidas() {
    useVentasStore().ventas = [venta('v_1', AHORA(), 250), venta('v_2', AHORA(), 150)];
  }

  it('resumenAbierto muestra ventas y esperado en vivo', async () => {
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000, 'Ana');
    semillarVentasValidas();
    const r = turnos.resumenAbierto;
    expect(r).not.toBeNull();
    expect(r.ventas).toBe(400);
    expect(r.numVentas).toBe(2);
    expect(r.efectivoEsperado).toBe(1400); // 1000 inicial + 400 ventas
    expect(turnos.resumenAbierto?.turno.vendedor).toBe('Ana');
  });

  it('resumenAbierto es null sin turno abierto', () => {
    expect(useTurnosStore().resumenAbierto).toBeNull();
  });

  it('cerrarTurno guarda ventas, esperado y diferencia (faltante)', async () => {
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000, 'Ana');
    semillarVentasValidas();
    const cerrado = await turnos.cerrarTurno(1350, 'cierre de prueba');
    expect(cerrado.estado).toBe('cerrado');
    expect(cerrado.fechaCierre).toBeTruthy();
    expect(cerrado.ventas).toBe(400);
    expect(cerrado.numVentas).toBe(2);
    expect(cerrado.efectivoEsperado).toBe(1400);
    expect(cerrado.efectivoContado).toBe(1350);
    expect(cerrado.diferencia).toBe(-50); // falta 50
    expect(cerrado.nota).toBe('cierre de prueba');
    expect(turnos.turnoAbierto).toBeNull();
    expect(turnos.turnosCerrados).toHaveLength(1);
  });

  it('cerrarTurno con sobrante da diferencia positiva', async () => {
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000);
    semillarVentasValidas();
    const cerrado = await turnos.cerrarTurno(1450);
    expect(cerrado.diferencia).toBe(50); // sobran 50
  });

  it('cerrarTurno exacto da diferencia cero', async () => {
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000);
    semillarVentasValidas();
    const cerrado = await turnos.cerrarTurno(1400);
    expect(cerrado.diferencia).toBe(0);
  });

  it('excluye ventas anuladas y ventas anteriores a la apertura', async () => {
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000);
    useVentasStore().ventas = [
      venta('v_1', AHORA(), 250), // cuenta
      venta('v_2', AHORA(), 150, true), // anulada: no cuenta
      venta('v_3', AYER, 999), // antes de la apertura: no cuenta
    ];
    const cerrado = await turnos.cerrarTurno(1250);
    expect(cerrado.ventas).toBe(250);
    expect(cerrado.numVentas).toBe(1);
    expect(cerrado.efectivoEsperado).toBe(1250);
    expect(cerrado.diferencia).toBe(0);
  });

  it('cerrarTurno sin turno abierto lanza error', async () => {
    await expect(useTurnosStore().cerrarTurno(1000)).rejects.toThrow('No hay ningún turno abierto');
  });

  it('cerrarTurno rechaza un efectivo contado negativo', async () => {
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000);
    await expect(turnos.cerrarTurno(-5)).rejects.toThrow('no es válido');
    expect(turnos.turnoAbierto).not.toBeNull(); // el turno sigue abierto
  });

  it('REGRESIÓN: cerrar el turno NO mueve la caja ni genera asientos', async () => {
    const turnos = useTurnosStore();
    const caja = useCajaStore();
    await turnos.abrirTurno(1000);
    semillarVentasValidas();
    const cajaAntes = caja.saldoCaja;
    await turnos.cerrarTurno(1350); // falta 50
    // La diferencia queda guardada en el turno; la caja no se toca: el
    // cierre de período cuenta estas ventas una sola vez, y si el dueño
    // quiere ajustar la caja lo hace con un arqueo.
    expect(await db.movCaja.count()).toBe(0);
    expect(caja.movCaja).toHaveLength(0);
    expect(await db.asientos.count()).toBe(0);
    expect(caja.saldoCaja).toBe(cajaAntes);
  });

  it('tras cerrar se puede abrir otro turno', async () => {
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000);
    semillarVentasValidas();
    await turnos.cerrarTurno(1400);
    const segundo = await turnos.abrirTurno(1400, 'Luis');
    expect(segundo.estado).toBe('abierto');
    expect(segundo.vendedor).toBe('Luis');
    expect(turnos.turnos).toHaveLength(2);
  });
});

describe('integración con el cuadre por período (useCuadre)', () => {
  it('setPeriodoTurno pone el cuadre en el rango apertura→cierre del turno', async () => {
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000, 'Ana');
    useVentasStore().ventas = [venta('v_1', AHORA(), 250)];
    const cerrado = await turnos.cerrarTurno(1250);

    const { rep, setPeriodoTurno } = useCuadre();
    setPeriodoTurno(cerrado);
    expect(rep.isoInicio).toBe(cerrado.fechaApertura);
    expect(rep.isoFin).toBe(cerrado.fechaCierre);
    expect(rep.periodoActivo).toBe('turno-' + cerrado.id);
  });

  it('setPeriodoTurno de un turno abierto usa hasta ahora', async () => {
    const turnos = useTurnosStore();
    const abierto = await turnos.abrirTurno(500);
    const { rep, setPeriodoTurno } = useCuadre();
    setPeriodoTurno(abierto);
    expect(rep.isoInicio).toBe(abierto.fechaApertura);
    expect(rep.isoFin).not.toBeNull();
    expect(new Date(rep.isoFin).getTime()).toBeGreaterThanOrEqual(new Date(abierto.fechaApertura).getTime());
  });
});
