/**
 * Tests del lote A8, diseño §4.2: el precio del carrito queda congelado
 * al entrar el producto; si el jefe cambia el catálogo mientras tanto,
 * el empleado cobra el precio anterior y la venta queda marcada
 * (`precioAnterior: true`) para el aviso discreto del jefe en Ventas.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useCobro } from '../src/composables/useCobro';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { contarVentasPrecioAnterior } from '../src/services/conflictos';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

async function limpiarDb() {
  await Promise.all([db.productos.clear(), db.lotes.clear(), db.ventas.clear(), db.config.clear()]);
}

async function semillar() {
  await db.productos.put({ id: 'p_1', nombre: 'Refresco', precio: 15 });
  await db.lotes.put({
    id: 'l_1',
    productoId: 'p_1',
    cantidadInicial: 10,
    cantidadVendida: 0,
    costo: 10,
    fecha: new Date().toISOString(),
  });
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await limpiarDb();
  setActivePinia(createPinia());
});

describe('precio congelado al cobrar', () => {
  it('marca precioAnterior cuando el catálogo cambió después de meter al carrito', async () => {
    await semillar();
    const ventas = useVentasStore();
    // El empleado mete el producto a 15; el jefe lo sube a 20 antes de cobrar.
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 2, precio: 15, unidad: 'u' }];
    await db.productos.put({ id: 'p_1', nombre: 'Refresco', precio: 20 });

    await useCobro().procesarVenta();

    const ventasDb = await db.ventas.toArray();
    expect(ventasDb).toHaveLength(1);
    expect(ventasDb[0].total).toBe(30); // cobra el precio anterior (2 x 15)
    expect(ventasDb[0].precioAnterior).toBe(true);
  });

  it('no marca cuando el precio no cambió', async () => {
    await semillar();
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 2, precio: 15, unidad: 'u' }];

    await useCobro().procesarVenta();

    const ventasDb = await db.ventas.toArray();
    expect(ventasDb).toHaveLength(1);
    expect(ventasDb[0].precioAnterior).toBeUndefined();
  });

  it('la venta rápida no se marca (no tiene catálogo)', async () => {
    await semillar();
    const ventas = useVentasStore();
    ventas.carrito = [
      { productoId: 'rapida_1', nombre: 'Cosa suelta', cant: 1, precio: 50, unidad: 'u', ventaRapida: true, costo: 0 },
    ];

    await useCobro().procesarVenta();

    const ventasDb = await db.ventas.toArray();
    expect(ventasDb).toHaveLength(1);
    expect(ventasDb[0].precioAnterior).toBeUndefined();
  });

  it('contarVentasPrecioAnterior solo cuenta el período actual', () => {
    const ventas = [
      { id: 'v1', fecha: '2026-12-05T10:00:00.000Z', precioAnterior: true, anulada: false },
      { id: 'v2', fecha: '2026-12-06T10:00:00.000Z', precioAnterior: true, anulada: false },
      { id: 'v3', fecha: '2026-11-20T10:00:00.000Z', precioAnterior: true, anulada: false },
      { id: 'v4', fecha: '2026-12-06T10:00:00.000Z', anulada: false },
      { id: 'v5', fecha: '2026-12-06T10:00:00.000Z', precioAnterior: true, anulada: true },
    ];
    expect(contarVentasPrecioAnterior(ventas, '2026-12-01T00:00:00.000Z')).toBe(2);
  });
});
