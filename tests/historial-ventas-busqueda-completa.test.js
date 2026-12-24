/**
 * Búsqueda del historial de ventas completa: con texto se recorre todo
 * el historial (no solo la ventana de 200 recientes), sin afirmar
 * «sin coincidencias» antes de terminar, reteniendo solo las
 * coincidencias. Y desde Agotados no se crea un duplicado del exacto:
 * se ofrece registrar su compra.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import VentasView from '../src/views/VentasView.vue';
import { useConfigStore } from '../src/stores/useConfigStore';
import { crearPredicadoHistorialVentas } from '../src/services/buscarHistorialVentas';

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.config.clear(),
    db.fiados.clear(),
    db.cambios.clear(),
    db.cierres.clear(),
  ]);
  setActivePinia(createPinia());
});

function venta(id, fecha, nombre, total = 10) {
  return {
    id,
    fecha,
    items: [{ productoId: 'p_' + nombre, nombre, precio: total, cantidad: 1, ganancia: 5 }],
    total,
    ganancia: 5,
    anulada: false,
  };
}

/** 350 ventas: las 150 viejas son de «Café molido», fuera de la ventana de 200. */
async function sembrar350() {
  const filas = [];
  for (let i = 0; i < 350; i++) {
    const fecha = new Date(Date.now() - (349 - i) * 3600000).toISOString();
    filas.push(i < 150 ? venta('v' + i, fecha, 'Café molido', 20) : venta('v' + i, fecha, 'Arroz', 10));
  }
  await db.ventas.bulkPut(filas);
  const store = useVentasStore();
  await store.cargarVentanaVentas();
  return store;
}

describe('búsqueda completa del historial de ventas', () => {
  it('encuentra ventas anteriores a la ventana de 200 sin cargar la tabla', async () => {
    const store = await sembrar350();
    expect(store.ventasVentana).toHaveLength(200);
    expect(store.ventasVentana.some((v) => v.items[0].nombre === 'Café molido')).toBe(false);

    const resultados = await store.buscarHistorialVentas('cafe molido');
    expect(resultados).toHaveLength(150);
    expect(resultados[0].id).toBe('v149');
    expect(resultados[149].id).toBe('v0');
    expect(store.busquedaHistorial.completa).toBe(true);
    expect(store.busquedaHistorial.buscando).toBe(false);
    // Streaming: ni la tabla completa ni más filas que las coincidencias.
    expect(store.ventas).toHaveLength(0);
    expect(store.cargado).toBe(false);
    expect(store.ventasVentana).toHaveLength(200);
  });

  it('sin coincidencias solo tras recorrer todo; también busca por total antiguo', async () => {
    const store = await sembrar350();
    await db.ventas.put(venta('v_total', '2020-01-02T10:00:00.000Z', 'Panela', 1234));

    expect(await store.buscarHistorialVentas('zzz')).toEqual([]);
    expect(store.busquedaHistorial.completa).toBe(true);

    const porTotal = await store.buscarHistorialVentas('1234');
    expect(porTotal.map((v) => v.id)).toEqual(['v_total']);
  });

  it('una venta sin fecha indexable tampoco queda fuera de la búsqueda', async () => {
    const store = await sembrar350();
    await db.ventas.put({ ...venta('v_sin_fecha', null, 'Queso criollo', 50) });

    const resultados = await store.buscarHistorialVentas('queso');
    expect(resultados.map((v) => v.id)).toEqual(['v_sin_fecha']);
  });

  it('una consulta nueva cancela la anterior y su resultado no pisa el vigente', async () => {
    const store = await sembrar350();
    const primera = store.buscarHistorialVentas('arroz');
    const segunda = store.buscarHistorialVentas('cafe');
    expect(await primera).toBeNull();
    expect(await segunda).toHaveLength(150);
    expect(store.busquedaHistorial.consulta).toBe('cafe');
    expect(store.busquedaHistorial.completa).toBe(true);
  });

  it('anular una venta encontrada fuera de la ventana funciona y refresca la búsqueda', async () => {
    const store = await sembrar350();
    useConfigStore().cfg.periodoInicio = new Date(Date.now() - 400 * 3600000).toISOString();
    await store.buscarHistorialVentas('cafe molido');
    await store.anularVenta('v149', 'Error de registro');
    expect((await db.ventas.get('v149')).anulada).toBe(true);
    expect(store.busquedaHistorial.resultados.find((v) => v.id === 'v149').anulada).toBe(true);
    expect(store.ventas).toHaveLength(0);
    expect(store.cargado).toBe(false);
  });

  it('rendimiento básico: 1.000 ventas en streaming y predicado sobre 20.000 filas', async () => {
    const filas = [];
    for (let i = 0; i < 1000; i++) {
      const fecha = new Date(Date.now() - (999 - i) * 60000).toISOString();
      filas.push(venta('v' + i, fecha, i === 0 ? 'Café molido' : 'Arroz variedad ' + (i % 40)));
    }
    await db.ventas.bulkPut(filas);
    const store = useVentasStore();
    await store.cargarVentanaVentas();

    const t0 = performance.now();
    const resultados = await store.buscarHistorialVentas('cafe molido');
    const ms = performance.now() - t0;
    console.log(`  buscar en 1.000 ventas: ${ms.toFixed(0)} ms`);
    expect(resultados.map((v) => v.id)).toEqual(['v0']);
    expect(store.ventas).toHaveLength(0);
    expect(ms).toBeLessThan(5000);

    // El predicado que recorre cada fila: nombres repetidos se pliegan
    // una vez (caché) y una búsqueda por nombre no formatea fecha/total.
    const coincide = crearPredicadoHistorialVentas('cafe molido');
    const t1 = performance.now();
    let encontradas = 0;
    for (let i = 0; i < 20000; i++) {
      if (coincide(venta('x' + i, '2026-01-01T10:00:00.000Z', i % 1000 === 0 ? 'Café molido' : 'Arroz'))) encontradas++;
    }
    const msPredicado = performance.now() - t1;
    console.log(`  predicado sobre 20.000 filas: ${msPredicado.toFixed(0)} ms`);
    expect(encontradas).toBe(20);
    expect(msPredicado).toBeLessThan(2000);
  });
});

describe('VentasView: historial completo y agotados sin duplicado', () => {
  async function montarVentas() {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/ventas', name: 'ventas', component: { template: '<div />' } },
        { path: '/compras', name: 'compras', component: { template: '<div />' } },
        { path: '/inventario', name: 'inventario', component: { template: '<div />' } },
      ],
    });
    await router.push('/ventas');
    await router.isReady();
    const wrapper = mount(VentasView, { global: { plugins: [router], stubs: { teleport: true } } });
    await flushPromises();
    return { wrapper, router };
  }

  it('buscando no dice «sin coincidencias» y al terminar encuentra lo anterior a la ventana', async () => {
    await sembrar350();
    const { wrapper } = await montarVentas();
    const input = wrapper.find('#busq-hist-ventas');
    await input.setValue('cafe molido');
    // Aún en la espera/recorrido: nunca un vacío falso.
    expect(wrapper.text()).toContain('Buscando en todo el historial…');
    expect(wrapper.text()).not.toContain('Sin coincidencias');

    await vi.waitFor(
      () => {
        expect(wrapper.text()).toContain('150 ventas encontradas en todo el historial.');
      },
      { timeout: 10000, interval: 50 }
    );
    expect(wrapper.text()).toContain('Café molido');
    expect(wrapper.text()).not.toContain('Mostrar ventas anteriores');

    await input.setValue('zzz');
    expect(wrapper.text()).toContain('Buscando en todo el historial…');
    expect(wrapper.text()).not.toContain('Sin coincidencias');
    await vi.waitFor(
      () => {
        expect(wrapper.text()).toContain('Sin coincidencias en todo el historial.');
      },
      { timeout: 10000, interval: 50 }
    );
    wrapper.unmount();
  });

  it('exacto agotado: sin crear duplicado, registrar compra lleva a Compras con ese producto', async () => {
    await db.productos.bulkPut([
      { id: 'cafe', nombre: 'Café', precio: 250, archivado: false },
      { id: 'cafe-leche', nombre: 'Café con leche', precio: 300, archivado: false },
    ]);
    await db.lotes.put({
      id: 'l1',
      productoId: 'cafe-leche',
      cantidadInicial: 2,
      cantidadVendida: 0,
      costo: 100,
      fecha: new Date().toISOString(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const { wrapper, router } = await montarVentas();
    const input = wrapper.find('#busq-venta');
    await input.setValue('cafe');
    await input.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('«Café» ya existe en el inventario y está agotado');
    expect(wrapper.text()).not.toContain('Crear «cafe» como producto nuevo');
    const boton = wrapper.findAll('button').find((b) => b.text().trim() === 'Registrar compra de «Café»');
    expect(boton).toBeTruthy();
    await boton.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('compras');
    expect(router.currentRoute.value.query).toEqual({ producto: 'cafe', volver: 'ventas' });
    wrapper.unmount();
  });

  it('con agotados parciales y un nombre distinto sí se puede crear el producto nuevo', async () => {
    await db.productos.put({ id: 'cafe-leche', nombre: 'Café con leche', precio: 300, archivado: false });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const { wrapper } = await montarVentas();
    const input = wrapper.find('#busq-venta');
    await input.setValue('cafe');
    await input.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Agotados');
    expect(wrapper.text()).toContain('Crear «cafe» como producto nuevo');
    wrapper.unmount();
  });
});
