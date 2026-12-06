/**
 * Tests del lote C2/M7 (el cierre con turno abierto avisa pero no
 * bloquea): cerrarPeriodo() en el store bloquea si hay un turno abierto
 * salvo confirmación explícita, y no deja ni cierre ni avance de período
 * a medias.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useTurnosStore } from '../src/stores/useTurnosStore';

const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();
const INI = HACE(30);

beforeEach(async () => {
  await Promise.all([
    db.cierres.clear(),
    db.config.clear(),
    db.turnos.clear(),
    db.ventas.clear(),
    db.fiados.clear(),
    db.cambios.clear(),
  ]);
  setActivePinia(createPinia());
  useCajaStore(); // ciclo desfavorable primero (ídem cierres.test.js)
  useConfigStore().cfg.periodoInicio = INI;
  useVentasStore().ventas = [
    {
      id: 'v_1',
      fecha: HACE(1),
      items: [{ productoId: 'p_1', nombre: 'A', cantidad: 2, precio: 15, costo: 20, ganancia: 10 }],
      total: 30,
      ganancia: 10,
      anulada: false,
    },
  ];
});

describe('cerrarPeriodo con turno abierto (M7)', () => {
  it('bloquea sin confirmación explícita: ni cierre ni avance de período', async () => {
    const cierres = useCierresStore();
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000, 'Ana');
    expect(turnos.turnoAbierto).not.toBeNull();

    await expect(cierres.cerrarPeriodo()).rejects.toThrow(/turno abierto/i);
    expect(await db.cierres.count()).toBe(0);
    expect(useConfigStore().cfg.periodoInicio).toBe(INI);
    expect(turnos.turnoAbierto).not.toBeNull(); // el turno sigue abierto
    expect(cierres._cerrando).toBe(false); // el flag no queda trabado
  });

  it('con turnoAbiertoConfirmado cierra el período y el turno sigue abierto', async () => {
    const cierres = useCierresStore();
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000, 'Ana');

    const cierre = await cierres.cerrarPeriodo({ turnoAbiertoConfirmado: true });
    expect(cierre).toBeTruthy();
    expect(cierre.gananciaBruta).toBe(10);
    expect(await db.cierres.count()).toBe(1);
    expect(useConfigStore().cfg.periodoInicio).not.toBe(INI);
    expect(turnos.turnoAbierto).not.toBeNull();
  });

  it('sin turno abierto cierra sin pedir confirmación', async () => {
    const cierres = useCierresStore();
    expect(useTurnosStore().turnoAbierto).toBeNull();

    const cierre = await cierres.cerrarPeriodo();
    expect(cierre).toBeTruthy();
    expect(cierre.gananciaBruta).toBe(10);
    expect(await db.cierres.count()).toBe(1);
  });
});
