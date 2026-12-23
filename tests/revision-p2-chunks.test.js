/**
 * Revisión independiente, P2-4 (chunks dormidos):
 * - La promesa rechazada de cargar* no queda cacheada: se reintenta.
 * - Cobro/abono best-effort: si el chunk de empleados no carga, el
 *   abono se registra igual firmado como jefe y se avisa (el cobro
 *   usa el mismo `empleadoParaFirmar`).
 *
 * Los módulos dormidos se mockean con fábricas que fallan las
 * primeras veces (chunk que no descarga sin internet) y luego
 * cargan: es el fallo real que se quiere reproducir. El orden de
 * los tests importa porque el estado de carga es del módulo.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

const intentos = vi.hoisted(() => ({ turnos: 0, empleado: 0 }));

vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
vi.mock('../src/stores/useTurnosStore', () => {
  intentos.turnos++;
  if (intentos.turnos === 1) throw new Error('chunk turnos no descargó');
  return { useTurnosStore: () => ({ turnos: [], turnoAbierto: null }) };
});
vi.mock('../src/stores/useEmpleadoStore', () => {
  intentos.empleado++;
  // Falla dos veces: el abono (1.ª) y un empleadoParaFirmar (2.ª);
  // a la tercera carga.
  if (intentos.empleado <= 2) throw new Error('chunk empleado no descargó');
  return {
    useEmpleadoStore: () => ({
      empleadoActivo: null,
      haySesionEmpleado: false,
      bloqueado: false,
      revocado: false,
    }),
  };
});
vi.mock('../src/stores/useEquipoStore', () => ({ useEquipoStore: () => ({ empleados: [] }) }));
vi.mock('../src/stores/useAvisosStore', () => ({ useAvisosStore: () => ({ avisos: [] }) }));

import { db } from '../src/db';
import { cargarTurnosDormido, empleadoParaFirmar } from '../src/stores/empleadosDormidos';
import { useFiadosStore } from '../src/stores/useFiadosStore';
import { toastMsg } from '../src/utils/toast';

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.mocked(toastMsg).mockClear();
  await Promise.all([db.fiados.clear(), db.movCaja.clear(), db.cambios.clear(), db.asientos.clear()]);
});

describe('P2-4: la promesa rechazada no queda cacheada', () => {
  it('cargarTurnosDormido rechaza una vez y el reintento carga', async () => {
    await expect(cargarTurnosDormido()).rejects.toThrow(/no descargó|mocking a module/);
    await expect(cargarTurnosDormido()).resolves.toBeUndefined();
    expect(intentos.turnos).toBe(2);
    // Ya cargado: no se vuelve a importar.
    await cargarTurnosDormido();
    expect(intentos.turnos).toBe(2);
  });
});

describe('P2-4: abono best-effort sin chunk de empleados', () => {
  it('registra el abono firmado como jefe y avisa, sin tumbarlo', async () => {
    await db.fiados.put({
      id: 'f1',
      cliente: 'Ana',
      fecha: new Date().toISOString(),
      total: 100,
      abonado: 0,
      saldoPendiente: 100,
      estado: 'pendiente',
      abonos: [],
    });
    const actualizado = await useFiadosStore().registrarAbono('f1', 40);
    expect(actualizado.abonado).toBe(40);
    expect(actualizado.saldoPendiente).toBe(60);
    // Firmado como jefe: sin cobradoPor, con dispositivo.
    expect(actualizado.abonos[0].cobradoPor).toBeUndefined();
    expect(actualizado.abonos[0].dispositivo).toBeTruthy();
    expect(await db.movCaja.count()).toBe(1);
    expect(vi.mocked(toastMsg).mock.calls.flat().join(' ')).toMatch(/firmado como jefe/);
  });

  it('empleadoParaFirmar: sin cargar firma sin saber; al reintentar y cargar, ya sabe', async () => {
    const sinCargar = await empleadoParaFirmar();
    expect(sinCargar.firmaSinSaber).toBe(true);
    expect(sinCargar.empleado.haySesionEmpleado).toBe(false);
    const cargado = await empleadoParaFirmar();
    expect(cargado.firmaSinSaber).toBe(false);
    expect(intentos.empleado).toBe(3);
  });
});
