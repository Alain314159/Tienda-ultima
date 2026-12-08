/**
 * Tests del lote A8: resolución de conflictos por el jefe y cierre con
 * ventas tardías.
 * - `resolverConflicto`: 'encargo' limpia la marca; 'fiado' crea el fiado
 *   (sin duplicarlo si la venta ya lo tiene).
 * - `anularVenta` con `permitirPeriodoCerrado`: solo vale para una venta
 *   marcada 'fuera-periodo'; sin la opción, el período cerrado sigue
 *   bloqueando la anulación.
 * - `cerrarPeriodo`: la venta tardía cuenta en el cierre (una sola vez)
 *   y su marca se limpia en la misma transacción.
 * - `ventasPeriodoLista`: la venta tardía cuenta en el período actual.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useFiadosStore } from '../src/stores/useFiadosStore';

const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();
const INI = new Date(Date.now() - 30 * 86400000).toISOString();

async function limpiarDb() {
  await Promise.all([
    db.ventas.clear(),
    db.lotes.clear(),
    db.fiados.clear(),
    db.cierres.clear(),
    db.config.clear(),
    db.cambios.clear(),
  ]);
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await limpiarDb();
  setActivePinia(createPinia());
  const configStore = useConfigStore();
  configStore.cfg.capitalInicial = 100;
  configStore.cfg.periodoInicio = INI;
  // Sin put en db.config: el objeto reactivo de Pinia no se clona en
  // fake-indexeddb y los stores leen el período en memoria igualmente.
});

function ventaBase(id, fecha, extra = {}) {
  return {
    id,
    fecha,
    items: [
      {
        productoId: 'p_1',
        nombre: 'A',
        cantidad: 1,
        precio: 15,
        costo: 10,
        ganancia: 5,
        lotesUsados: [{ loteId: 'l_1', cantidad: 1, costo: 10 }],
      },
    ],
    total: 15,
    ganancia: 5,
    anulada: false,
    ...extra,
  };
}

async function semillarVentaEnConflicto(id, extra = {}) {
  const v = ventaBase(id, HACE(1), { estadoConflicto: 'sin-stock', ...extra });
  await db.lotes.put({
    id: 'l_1',
    productoId: 'p_1',
    cantidadInicial: 10,
    cantidadVendida: 1,
    costo: 10,
    fecha: HACE(2),
  });
  await db.ventas.put(v);
  await useVentasStore().cargarVentas();
  return v;
}

describe('resolverConflicto', () => {
  it('como encargo limpia la marca y la venta sale de la lista', async () => {
    await semillarVentaEnConflicto('v_1');
    const ventas = useVentasStore();
    expect(ventas.ventasEnConflicto).toHaveLength(1);

    await ventas.resolverConflicto('v_1', 'encargo');

    const enDb = await db.ventas.get('v_1');
    expect(enDb.estadoConflicto).toBe(null);
    expect(enDb.resolucionConflicto).toBe('encargo');
    expect(enDb.fechaResolucionConflicto).toBeTruthy();
    expect(ventas.ventasEnConflicto).toHaveLength(0);
  });

  it('como fiado crea el fiado y no lo duplica si ya existe', async () => {
    await semillarVentaEnConflicto('v_1');
    const ventas = useVentasStore();

    await ventas.resolverConflicto('v_1', 'fiado', 'Ana');
    const fiados = await db.fiados.toArray();
    expect(fiados).toHaveLength(1);
    expect(fiados[0]).toMatchObject({ ventaId: 'v_1', cliente: 'Ana', total: 15, estado: 'pendiente' });

    // Segunda resolución no hace nada (la venta ya no está en conflicto).
    await ventas.resolverConflicto('v_1', 'fiado', 'Ana');
    expect(await db.fiados.toArray()).toHaveLength(1);
  });

  it('como fiado sin cliente lanza error y no resuelve', async () => {
    await semillarVentaEnConflicto('v_1');
    await expect(useVentasStore().resolverConflicto('v_1', 'fiado', '  ')).rejects.toThrow(/cliente/i);
    expect((await db.ventas.get('v_1')).estadoConflicto).toBe('sin-stock');
  });
});

describe('anularVenta fuera de período', () => {
  it('sin la opción el período cerrado bloquea; con ella anula y restaura stock', async () => {
    const tardia = ventaBase('v_9', HACE(40), { estadoConflicto: 'fuera-periodo' });
    await db.lotes.put({
      id: 'l_1',
      productoId: 'p_1',
      cantidadInicial: 10,
      cantidadVendida: 1,
      costo: 10,
      fecha: HACE(41),
    });
    await db.ventas.put(tardia);
    await useVentasStore().cargarVentas();
    const ventas = useVentasStore();

    await expect(ventas.anularVenta('v_9', 'Devolución del cliente')).rejects.toThrow(/período ya cerrado/);
    expect((await db.ventas.get('v_9')).anulada).toBe(false);

    await ventas.anularVenta('v_9', 'Devolución del cliente', { permitirPeriodoCerrado: true });
    expect((await db.ventas.get('v_9')).anulada).toBe(true);
    expect((await db.lotes.get('l_1')).cantidadVendida).toBe(0);
  });

  it('la opción no abre la puerta a una venta cerrada sin marca de conflicto', async () => {
    const cerrada = ventaBase('v_8', HACE(40));
    await db.ventas.put(cerrada);
    await useVentasStore().cargarVentas();
    await expect(
      useVentasStore().anularVenta('v_8', 'Error de registro', { permitirPeriodoCerrado: true })
    ).rejects.toThrow(/período ya cerrado/);
  });
});

describe('cierre con ventas tardías', () => {
  it('la venta tardía cuenta en el cierre y su marca se limpia', async () => {
    const tardia = ventaBase('v_t', HACE(40), { estadoConflicto: 'fuera-periodo' });
    const actual = ventaBase('v_a', HACE(1));
    await db.ventas.put(tardia);
    await db.ventas.put(actual);
    await useVentasStore().cargarVentas();
    // Caja primero a propósito (ciclo caja → capital → cierres).
    useCajaStore();
    const cierres = useCierresStore();

    const cierre = await cierres.cerrarPeriodo();

    expect(cierre.ventas).toBe(30);
    expect(cierre.numVentas).toBe(2);
    expect((await db.ventas.get('v_t')).estadoConflicto).toBe(null);
    expect(useVentasStore().ventasEnConflicto).toHaveLength(0);
  });

  it('ventasPeriodoLista incluye la venta tardía', async () => {
    const tardia = ventaBase('v_t', HACE(40), { estadoConflicto: 'fuera-periodo' });
    const actual = ventaBase('v_a', HACE(1));
    await db.ventas.put(tardia);
    await db.ventas.put(actual);
    const ventas = useVentasStore();
    await ventas.cargarVentas();

    expect(ventas.ventasPeriodoLista.map((v) => v.id).sort()).toEqual(['v_a', 'v_t']);
    expect(ventas.ventasPeriodo).toBe(30);
    expect(useFiadosStore).toBeTruthy();
  });
});
