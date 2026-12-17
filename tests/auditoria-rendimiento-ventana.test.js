/**
 * #17 auditoría: ventana del historial de ventas.
 * Abrir Ventas retiene solo las N ventas más recientes; masVendidos y
 * la anulación desde el historial siguen correctos sin cargar la
 * tabla completa, y «mostrar anteriores» amplía la ventana.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';

beforeEach(async () => {
  localStorage.clear();
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.config.clear(),
    db.fiados.clear(),
    db.cambios.clear(),
  ]);
  setActivePinia(createPinia());
});

async function sembrar350() {
  await db.productos.bulkPut([
    { id: 'p_viejo', nombre: 'Viejo', precio: 10, archivado: false },
    { id: 'p_nuevo', nombre: 'Nuevo', precio: 10, archivado: false },
  ]);
  await db.lotes.bulkPut([
    { id: 'l_viejo', productoId: 'p_viejo', cantidadInicial: 1000, cantidadVendida: 0, costo: 5, fecha: '2026-01-01' },
    { id: 'l_nuevo', productoId: 'p_nuevo', cantidadInicial: 1000, cantidadVendida: 0, costo: 5, fecha: '2026-01-01' },
  ]);
  const filas = [];
  for (let i = 0; i < 350; i++) {
    const viejo = i < 150;
    filas.push({
      id: 'v' + i,
      fecha: new Date(Date.now() - (349 - i) * 3600000).toISOString(),
      items: [
        {
          productoId: viejo ? 'p_viejo' : 'p_nuevo',
          nombre: viejo ? 'Viejo' : 'Nuevo',
          precio: 10,
          cantidad: viejo ? 2 : 1,
          ganancia: 5,
        },
      ],
      total: viejo ? 20 : 10,
      ganancia: 5,
      anulada: false,
    });
  }
  await db.ventas.bulkPut(filas);
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
}

describe('ventana del historial (#17)', () => {
  it('retiene solo las 200 más recientes sin cargar la tabla; masVendidos histórico intacto', async () => {
    await sembrar350();
    const store = useVentasStore();
    await store.cargarVentanaVentas();
    expect(store.ventas).toHaveLength(0);
    expect(store.cargado).toBe(false);
    expect(store.ventasVentana).toHaveLength(200);
    expect(store.ventasVentana[0].id).toBe('v349');
    expect(store.totalVentasBD).toBe(350);
    expect(store.hayMasVentasVentana).toBe(true);
    // Viejo: 150 ventas × 2 = 300 (fuera de la ventana); Nuevo: 200 × 1.
    const top = store.masVendidos;
    expect(top.map((t) => t.producto.nombre)).toEqual(['Viejo', 'Nuevo']);
    expect(top[0].cantidadVendida).toBe(300);
  });

  it('cargarMas amplía la ventana hasta cubrir todo', async () => {
    await sembrar350();
    const store = useVentasStore();
    await store.cargarVentanaVentas();
    await store.cargarMasVentasVentana();
    expect(store.ventasVentana).toHaveLength(350);
    expect(store.hayMasVentasVentana).toBe(false);
    expect(store.cargado).toBe(false);
  });

  it('anular desde la ventana funciona y no carga la tabla completa', async () => {
    await sembrar350();
    const store = useVentasStore();
    await store.cargarVentanaVentas();
    await store.anularVenta('v349', 'Error de registro');
    expect((await db.ventas.get('v349')).anulada).toBe(true);
    expect(store.ventasVentana.find((v) => v.id === 'v349').anulada).toBe(true);
    expect(store.ventas).toHaveLength(0);
    expect(store.cargado).toBe(false);
  });
});
