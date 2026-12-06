/**
 * Tests del lote C2/M5 (gananciaItem existe dos veces): el store delega
 * en el servicio FIFO — una sola fuente de verdad. El gananciaItem del
 * store y el de services/fifo.ts deben dar LO MISMO para los mismos
 * lotes, incluido el caso sin stock (0) y el carrito completo.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { gananciaItem as gananciaItemServicio } from '../src/services/fifo';

beforeEach(() => {
  setActivePinia(createPinia());
});

function semillarLotes() {
  useLotesStore().lotes = [
    {
      id: 'l_1',
      productoId: 'p_1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 10,
      fecha: '2026-01-01T12:00:00.000Z',
    },
    {
      id: 'l_2',
      productoId: 'p_1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 12,
      fecha: '2026-01-05T12:00:00.000Z',
    },
  ];
}

describe('gananciaItem: store delega en el servicio (M5)', () => {
  it('el store y el servicio coinciden (FIFO 6 x 15 con costo 60)', () => {
    semillarLotes();
    const ventas = useVentasStore();
    const item = { productoId: 'p_1', nombre: 'Prod A', cant: '6', precio: '15' };
    expect(ventas.gananciaItem(item)).toBe(30);
    expect(ventas.gananciaItem(item)).toBe(gananciaItemServicio(item, useLotesStore().lotes));
  });

  it('el store y el servicio coinciden al cruzar lotes (12 x 15: 10x10 + 2x12)', () => {
    semillarLotes();
    const ventas = useVentasStore();
    const item = { productoId: 'p_1', nombre: 'Prod A', cant: '12', precio: '15' };
    // Costo FIFO: 10x10 + 2x12 = 124; ganancia 180 − 124 = 56
    expect(ventas.gananciaItem(item)).toBe(56);
    expect(ventas.gananciaItem(item)).toBe(gananciaItemServicio(item, useLotesStore().lotes));
  });

  it('sin stock ambos dan 0', () => {
    semillarLotes();
    const ventas = useVentasStore();
    const item = { productoId: 'p_1', nombre: 'Prod A', cant: '99', precio: '15' };
    expect(ventas.gananciaItem(item)).toBe(0);
    expect(gananciaItemServicio(item, useLotesStore().lotes)).toBe(0);
  });

  it('gananciaCarrito suma los ítems con la misma regla', () => {
    semillarLotes();
    const ventas = useVentasStore();
    ventas.carrito = [
      { productoId: 'p_1', nombre: 'Prod A', cant: '6', precio: '15' },
      { productoId: 'p_1', nombre: 'Prod A', cant: '1', precio: '15' },
    ];
    expect(ventas.gananciaCarrito).toBe(35); // 30 + 5
  });
});
