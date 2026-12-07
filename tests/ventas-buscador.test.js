/**
 * Tests del buscador de Ventas que SE CIERRA al añadir (petición del
 * usuario 2026-12-01, revierte MEJORAS 2.1): agregarCarrito limpia el
 * texto de búsqueda y colapsa el desplegable, dejando la venta lista.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useUIStore } from '../src/stores/useUIStore';

async function limpiarDb() {
  await Promise.all([db.productos.clear(), db.lotes.clear(), db.ventas.clear(), db.config.clear()]);
}

async function semillar() {
  await db.productos.put({ id: 'p_1', nombre: 'Refresco', precio: 15, archivado: false });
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

describe('agregarCarrito cierra el buscador al seleccionar', () => {
  it('limpia el texto de búsqueda y pone focusVenta en false', async () => {
    await semillar();
    const ventas = useVentasStore();
    const ui = useUIStore();
    const productos = useProductosStore();
    ui.busqVenta = 'refr';
    ui.focusVenta = true;

    ventas.agregarCarrito(productos.productos[0]);

    expect(ventas.carrito).toHaveLength(1);
    expect(ui.busqVenta).toBe('');
    expect(ui.focusVenta).toBe(false);
  });

  it('añadir el mismo producto otra vez suma cantidad (la búsqueda ya estaba cerrada)', async () => {
    await semillar();
    const ventas = useVentasStore();
    const ui = useUIStore();
    const p = useProductosStore().productos[0];
    ui.busqVenta = 'refr';

    ventas.agregarCarrito(p);
    expect(ui.busqVenta).toBe('');
    expect(ui.focusVenta).toBe(false);

    ventas.agregarCarrito(p);

    expect(ventas.carrito).toHaveLength(1);
    expect(ventas.carrito[0].cant).toBe('2');
  });

  it('el producto añadido sigue visible en la lista (sin texto, lista completa)', async () => {
    await semillar();
    const ventas = useVentasStore();
    const ui = useUIStore();
    const p = useProductosStore().productos[0];
    ui.busqVenta = 'refr';

    ventas.agregarCarrito(p);

    expect(ventas.listaVenta.map((x) => x.id)).toContain('p_1');
  });

  it('sin stock sigue lanzando el error (el flujo de error no cambia)', async () => {
    await semillar();
    const ventas = useVentasStore();
    const ui = useUIStore();
    await db.lotes.put({
      id: 'l_2',
      productoId: 'p_2',
      cantidadInicial: 0,
      cantidadVendida: 0,
      costo: 1,
      fecha: new Date().toISOString(),
    });
    await db.productos.put({ id: 'p_2', nombre: 'Agotado', precio: 5, archivado: false });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const sinStock = useProductosStore().productos.find((x) => x.id === 'p_2');

    expect(() => ventas.agregarCarrito(sinStock)).toThrow(/Sin stock/);
  });
});
