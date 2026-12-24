/**
 * Superficie de ventas en espera (frente 45) en VentasView: poner en
 * espera, contador «En espera (n)», lista, recuperar y hoja de
 * reconciliación cuando el stock ya no alcanza.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import VentasView from '../src/views/VentasView.vue';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { guardarEsperas } from '../src/stores/ventas/espera';

const esperarGuarda = () => new Promise((r) => setTimeout(r, 400));

async function montarConCafe(stock = 10) {
  await db.productos.put({ id: 'pa', nombre: 'Café', precio: 100, archivado: false });
  await db.lotes.put({
    id: 'l-pa',
    productoId: 'pa',
    cantidadInicial: stock,
    cantidadVendida: 0,
    costo: 40,
    fecha: new Date().toISOString(),
  });
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  const wrapper = mount(VentasView, { global: { stubs: { teleport: true } } });
  await flushPromises();
  return wrapper;
}

function boton(wrapper, texto) {
  return wrapper.findAll('button').find((b) => b.text().includes(texto));
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await Promise.all([db.productos.clear(), db.lotes.clear(), db.ventas.clear(), db.config.clear()]);
  setActivePinia(createPinia());
});

describe('VentasView: ventas en espera', () => {
  it('poner en espera vacía el carrito, deja «En espera (1)» y recuperar la trae', async () => {
    const wrapper = await montarConCafe();
    const ventas = useVentasStore();
    ventas.agregarCarrito(useProductosStore().productos[0]);
    await flushPromises();

    const poner = boton(wrapper, 'Poner en espera');
    expect(poner).toBeTruthy();
    await poner.trigger('click');
    await flushPromises();
    expect(ventas.carrito).toHaveLength(0);
    expect(wrapper.text()).toContain('En espera (1)');

    await esperarGuarda();
    await boton(wrapper, 'En espera (1)').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Ventas en espera (1)');
    expect(wrapper.text()).toContain('1 × Café');

    await boton(wrapper, 'Café').trigger('click');
    await flushPromises();
    expect(ventas.carrito.map((i) => i.nombre)).toEqual(['Café']);
    expect(ventas.esperas).toHaveLength(0);
    wrapper.unmount();
  });

  it('recuperar con stock insuficiente abre la hoja y «Dejar 2» decide', async () => {
    guardarEsperas([
      {
        id: 'e1',
        creadaEn: new Date().toISOString(),
        items: [{ productoId: 'pa', nombre: 'Café', cant: '5', precio: '100', precioNormal: '100' }],
      },
    ]);
    const wrapper = await montarConCafe(2);
    const ventas = useVentasStore();
    ventas.refrescarEsperas();
    await flushPromises();

    await boton(wrapper, 'En espera (1)').trigger('click');
    await flushPromises();
    await boton(wrapper, 'Café').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Revisar antes de cobrar');
    expect(wrapper.text()).toContain('quedan 2 y la venta lleva 5');
    expect(ventas.carrito[0].cant).toBe('5'); // nada recortado solo

    await boton(wrapper, 'Dejar 2').trigger('click');
    await flushPromises();
    expect(ventas.carrito[0].cant).toBe('2');
    expect(wrapper.text()).not.toContain('Revisar antes de cobrar');
    wrapper.unmount();
  });

  it('precio de hoy distinto: aviso fijo con lo pactado y botón para usar el de hoy', async () => {
    guardarEsperas([
      {
        id: 'e1',
        creadaEn: new Date().toISOString(),
        items: [
          {
            productoId: 'pa',
            nombre: 'Café',
            cant: '1',
            precio: '80',
            precioNormal: '80',
            precioCatalogoAlAparcar: '80',
          },
        ],
      },
    ]);
    const wrapper = await montarConCafe();
    const ventas = useVentasStore();
    ventas.refrescarEsperas();
    await flushPromises();
    await boton(wrapper, 'En espera (1)').trigger('click');
    await flushPromises();
    await boton(wrapper, 'Café').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('El precio de hoy es otro: pactado $80.00, hoy $100.00');
    expect(ventas.carrito[0].precio).toBe('80'); // defecto: lo pactado

    await boton(wrapper, 'Usar precio de hoy').trigger('click');
    await flushPromises();
    expect(ventas.carrito[0].precio).toBe('100');
    wrapper.unmount();
  });
});
