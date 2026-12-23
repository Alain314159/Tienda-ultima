/**
 * Carrito reciente primero (Alain 2026-12-23): lo último añadido se
 * ve arriba en Ventas y re-añadir un producto sube su línea al
 * frente. El orden del arreglo es el visible y el persistido
 * (carritoPro): total, cantidades, rebaja y restauración no cambian.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';

async function semillar() {
  const catalogo = [
    { id: 'pa', nombre: 'A', precio: 100 },
    { id: 'pb', nombre: 'B', precio: 200 },
    { id: 'pc', nombre: 'C', precio: 300 },
  ];
  for (const p of catalogo) {
    await db.productos.put({ ...p, archivado: false });
    await db.lotes.put({
      id: 'l-' + p.id,
      productoId: p.id,
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 50,
      fecha: new Date().toISOString(),
    });
  }
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  return Object.fromEntries(useProductosStore().productos.map((p) => [p.nombre, p]));
}

const nombres = (ventas) => ventas.carrito.map((linea) => linea.nombre);

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await Promise.all([db.productos.clear(), db.lotes.clear(), db.ventas.clear(), db.config.clear()]);
  setActivePinia(createPinia());
});

describe('carrito reciente primero', () => {
  it('añadir A, B, C se ve C, B, A y re-añadir A lo sube primero sumando cantidad', async () => {
    const { A, B, C } = await semillar();
    const ventas = useVentasStore();

    ventas.agregarCarrito(A);
    ventas.agregarCarrito(B);
    ventas.agregarCarrito(C);
    expect(nombres(ventas)).toEqual(['C', 'B', 'A']);
    expect(ventas.totalCarrito).toBe(600);

    ventas.agregarCarrito(A);
    expect(nombres(ventas)).toEqual(['A', 'C', 'B']);
    expect(ventas.carrito[0].cant).toBe('2');
    expect(ventas.carrito).toHaveLength(3);
    expect(ventas.totalCarrito).toBe(700);

    // Re-añadir el que ya está primero no duplica ni reordena.
    ventas.agregarCarrito(A);
    expect(nombres(ventas)).toEqual(['A', 'C', 'B']);
    expect(ventas.carrito[0].cant).toBe('3');
    expect(ventas.totalCarrito).toBe(800);
  });

  it('re-añadir un rebajado crea la línea a precio normal primero y la rebajada queda intacta', async () => {
    const { A, B } = await semillar();
    const ventas = useVentasStore();

    ventas.agregarCarrito(B);
    ventas.carrito[0].precio = '150'; // rebaja mayorista sobre B (normal 200)
    ventas.agregarCarrito(A);
    expect(nombres(ventas)).toEqual(['A', 'B']);

    ventas.agregarCarrito(B);
    expect(nombres(ventas)).toEqual(['B', 'A', 'B']);
    expect(ventas.carrito[0]).toMatchObject({ precio: '200', precioNormal: '200', cant: '1' });
    expect(ventas.carrito[2]).toMatchObject({ precio: '150', precioNormal: '200', cant: '1' });
    expect(ventas.totalCarrito).toBe(450);
  });

  it('la venta rápida también entra primero', async () => {
    const { A } = await semillar();
    const ventas = useVentasStore();

    ventas.agregarCarrito(A);
    ventas.agregarVentaRapida('Bolsa', 20);
    expect(nombres(ventas)).toEqual(['Bolsa', 'A']);
    expect(ventas.totalCarrito).toBe(120);
  });

  it('el orden persistido (carritoPro) se restaura tal cual tras un apagón', async () => {
    const { A, B, C } = await semillar();
    const ventas = useVentasStore();
    ventas.agregarCarrito(A);
    ventas.agregarCarrito(B);
    ventas.agregarCarrito(C);
    ventas.agregarCarrito(A);

    // Lo que App.vue guarda en carritoPro y useArranqueApp restaura.
    localStorage.setItem('carritoPro', JSON.stringify(ventas.carrito));
    const restaurado = JSON.parse(localStorage.getItem('carritoPro'));
    expect(restaurado.map((linea) => linea.nombre)).toEqual(['A', 'C', 'B']);
    expect(restaurado[0].cant).toBe('2');

    ventas.carrito = restaurado;
    expect(nombres(ventas)).toEqual(['A', 'C', 'B']);
    expect(ventas.totalCarrito).toBe(700);
  });
});
