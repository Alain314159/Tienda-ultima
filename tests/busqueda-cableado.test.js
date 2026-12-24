/**
 * Cableado de la regla única de búsqueda (frente 14, oleada 1
 * pieza 9) en las cinco pantallas: Ventas (store + vista), Compras
 * e Inventario (productosFiltrados), Ajuste/merma y búsqueda global.
 * La lógica vive en utils/buscarProductos (tests/buscar-productos);
 * aquí se prueba que cada pantalla la usa sin cambiar qué se puede
 * vender o comprar.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: passthrough('DialogContent'),
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

import { db } from '../src/db';
import { toastMsg } from '../src/utils/toast';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useUIStore } from '../src/stores/useUIStore';
import VentasView from '../src/views/VentasView.vue';
import GlobalSearch from '../src/components/GlobalSearch.vue';
import AppIcon from '../src/components/AppIcon.vue';
import MermaAjuste from '../src/components/MermaAjuste.vue';
import ComprasView from '../src/views/ComprasView.vue';

async function sembrar(productos, stocks = {}) {
  for (const p of productos) await db.productos.put({ precio: 10, archivado: false, ...p });
  let i = 0;
  for (const [productoId, cant] of Object.entries(stocks)) {
    await db.lotes.put({
      id: 'l_' + ++i,
      productoId,
      cantidadInicial: cant,
      cantidadVendida: 0,
      costo: 5,
      fecha: new Date().toISOString(),
    });
  }
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await Promise.all([db.productos.clear(), db.lotes.clear(), db.ventas.clear(), db.config.clear(), db.ajustes.clear()]);
  setActivePinia(createPinia());
});

describe('Ventas: busquedaVenta (store)', () => {
  it('«aceite 1l» encuentra «Aceite vegetal 1 L» vendible; el agotado va aparte nombrado', async () => {
    await sembrar(
      [
        { id: 'a1', nombre: 'Aceite vegetal 1 L' },
        { id: 'a5', nombre: 'Aceite vegetal 5 L' },
        { id: 'cafe', nombre: 'Café' },
        { id: 'cafe-leche', nombre: 'Café con leche' },
      ],
      { a1: 4, a5: 4, 'cafe-leche': 2 }
    );
    const ventas = useVentasStore();
    const ui = useUIStore();

    ui.busqVenta = 'aceite 1l';
    expect(ventas.listaVenta.map((p) => p.id)).toEqual(['a1']);

    ui.busqVenta = 'cafe';
    expect(ventas.listaVenta.map((p) => p.id)).toEqual(['cafe-leche']);
    expect(ventas.busquedaVenta.agotados.map((p) => p.id)).toEqual(['cafe']);
    expect(ventas.busquedaVenta.exactoAgotado?.id).toBe('cafe');
    expect(ventas.busquedaVenta.total).toBe(1);
    expect(ventas.busquedaVenta.totalAgotados).toBe(1);
  });

  it('contador real y exacto primero aunque se creó el último; Enter gana el exacto', async () => {
    const productos = [];
    const stocks = {};
    for (let i = 1; i <= 24; i++) {
      productos.push({ id: 'p' + i, nombre: 'Arroz variedad ' + i });
      stocks['p' + i] = 1;
    }
    productos.push({ id: 'exacto', nombre: 'Arroz' });
    stocks.exacto = 1;
    await sembrar(productos, stocks);
    const ventas = useVentasStore();
    useUIStore().busqVenta = 'arroz';
    expect(ventas.listaVenta).toHaveLength(20);
    expect(ventas.listaVenta[0].id).toBe('exacto');
    expect(ventas.busquedaVenta.total).toBe(25);
    expect(ventas.busquedaVenta.ganadorEnterId).toBe('exacto');
  });

  it('sin escribir: recientes de ventas primero, solo vendibles, sin sección de agotados', async () => {
    await sembrar(
      [
        { id: 'ajo', nombre: 'Ajo' },
        { id: 'maiz', nombre: 'Maíz' },
        { id: 'zanahoria', nombre: 'Zanahoria' },
        { id: 'agotado', nombre: 'Aaa agotado' },
      ],
      { ajo: 1, maiz: 1, zanahoria: 1 }
    );
    const ventas = useVentasStore();
    ventas.ventas = [
      {
        id: 'v1',
        fecha: '2026-12-20T10:00:00.000Z',
        items: [{ productoId: 'ajo', nombre: 'Ajo', cantidad: 1, precio: 10, costo: 5, ganancia: 5 }],
        total: 10,
        ganancia: 5,
      },
      {
        id: 'v2',
        fecha: '2026-12-22T10:00:00.000Z',
        items: [
          { productoId: 'zanahoria', nombre: 'Zanahoria', cantidad: 1, precio: 10, costo: 5, ganancia: 5 },
          { productoId: 'agotado', nombre: 'Aaa agotado', cantidad: 1, precio: 10, costo: 5, ganancia: 5 },
        ],
        total: 20,
        ganancia: 10,
      },
    ];
    useUIStore().busqVenta = '';
    expect(ventas.listaVenta.map((p) => p.id)).toEqual(['zanahoria', 'ajo', 'maiz']);
    expect(ventas.busquedaVenta.agotados).toEqual([]);
    expect(ventas.busquedaVenta.ganadorEnterId).toBeNull();
  });
});

describe('Inventario: productosFiltrados con la misma regla', () => {
  it('con texto el exacto va primero; sin texto alfabético; archivados y filtro se conservan', async () => {
    await sembrar(
      [
        { id: 'negro', nombre: 'Arroz negro' },
        { id: 'exacto', nombre: 'Arroz' },
        { id: 'arch', nombre: 'Arroz viejo', archivado: true },
        { id: 'ajo', nombre: 'Ajo' },
      ],
      { negro: 3 }
    );
    const productos = useProductosStore();
    const ui = useUIStore();

    // Buscar ignora el filtro por defecto «Con existencia»: el exacto
    // agotado aparece igual (Alain 2026-12-23).
    ui.busqProd = 'arroz';
    expect(productos.productosFiltrados.map((p) => p.id)).toEqual(['exacto', 'negro']);

    ui.mostrarArchivados = true;
    expect(productos.productosFiltrados.map((p) => p.id)).toEqual(['exacto', 'negro', 'arch']);
    ui.mostrarArchivados = false;

    // Sin buscar manda el defecto «Con existencia»: solo el que tiene.
    ui.busqProd = '';
    expect(productos.productosFiltrados.map((p) => p.id)).toEqual(['negro']);

    ui.filtroStock = 'todos';
    expect(productos.productosFiltrados.map((p) => p.id)).toEqual(['ajo', 'exacto', 'negro']);
  });
});

describe('VentasView: Agotados nombrada, contador y Enter ambiguo', () => {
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

  it('buscando «cafe» enseña el parcial con stock y la sección Agotados con Registrar compra', async () => {
    await sembrar(
      [
        { id: 'cafe', nombre: 'Café' },
        { id: 'cafe-leche', nombre: 'Café con leche' },
      ],
      { 'cafe-leche': 2 }
    );
    const { wrapper, router } = await montarVentas();
    const input = wrapper.find('#busq-venta');
    await input.setValue('cafe');
    await input.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('1 resultado');
    expect(wrapper.text()).toContain('Agotados');
    expect(wrapper.text()).toContain('Café · Sin stock');
    const boton = wrapper.findAll('button').find((b) => b.text().trim() === 'Registrar compra');
    expect(boton).toBeTruthy();
    await boton.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('compras');
    expect(router.currentRoute.value.query).toEqual({ producto: 'cafe', volver: 'ventas' });
    wrapper.unmount();
  });

  it('sin vendibles con exacto agotado: ««Café» está agotado», sin crear duplicado y con registrar compra', async () => {
    await sembrar([{ id: 'cafe', nombre: 'Café' }]);
    const { wrapper } = await montarVentas();
    const input = wrapper.find('#busq-venta');
    await input.setValue('cafe');
    await input.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('«Café» está agotado');
    expect(wrapper.text()).toContain('ya existe en el inventario y está agotado');
    expect(wrapper.text()).toContain('Registrar compra de «Café»');
    expect(wrapper.text()).not.toContain('Crear «cafe» como producto nuevo');
    wrapper.unmount();
  });

  it('P1-1: Enter con exacto agotado avisa «está agotado» y no mete el parcial con stock', async () => {
    await sembrar(
      [
        { id: 'cafe', nombre: 'Café' },
        { id: 'cafe-leche', nombre: 'Café con leche' },
      ],
      { 'cafe-leche': 2 }
    );
    const { wrapper } = await montarVentas();
    const ventas = useVentasStore();
    const input = wrapper.find('#busq-venta');
    await input.setValue('cafe');
    await input.trigger('click');
    await input.trigger('keyup.enter');
    await flushPromises();
    expect(ventas.carrito).toHaveLength(0);
    expect(toastMsg).toHaveBeenCalledWith('«Café» está agotado', 'warn');
    wrapper.unmount();
  });

  it('Enter en empate no añade y avisa; Enter con exacto añade el exacto', async () => {
    await sembrar(
      [
        { id: 'blanco', nombre: 'Arroz blanco' },
        { id: 'negro', nombre: 'Arroz negro' },
      ],
      { blanco: 5, negro: 5 }
    );
    const { wrapper } = await montarVentas();
    const ventas = useVentasStore();
    const input = wrapper.find('#busq-venta');
    await input.setValue('arroz');
    await input.trigger('click');
    await input.trigger('keyup.enter');
    await flushPromises();
    expect(ventas.carrito).toHaveLength(0);
    expect(wrapper.text()).toContain('Hay varios parecidos: toca el que quieres');
    expect(wrapper.find('.drop-item.seleccionado').exists()).toBe(true);

    // Con el exacto en el catálogo, Enter añade el exacto.
    await db.productos.put({ id: 'exacto', nombre: 'Arroz', precio: 10, archivado: false });
    await db.lotes.put({
      id: 'l_exacto',
      productoId: 'exacto',
      cantidadInicial: 5,
      cantidadVendida: 0,
      costo: 5,
      fecha: new Date().toISOString(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await flushPromises();
    await input.trigger('keyup.enter');
    await flushPromises();
    expect(ventas.carrito.map((linea) => linea.productoId)).toEqual(['exacto']);
    wrapper.unmount();
  });
});

describe('Compras: misma regla, agotados en la lista principal', () => {
  it('«aceite 1l» encuentra el de 1 L aunque esté agotado, con contador real', async () => {
    await sembrar(
      [
        { id: 'a1', nombre: 'Aceite vegetal 1 L' },
        { id: 'a5', nombre: 'Aceite vegetal 5 L' },
      ],
      { a5: 3 }
    );
    const wrapper = mount(ComprasView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    const input = wrapper.find('#busq-compra');
    await input.setValue('aceite 1l');
    await input.trigger('click');
    await flushPromises();
    const items = wrapper.findAll('.drop-item');
    expect(items).toHaveLength(1);
    expect(items[0].text()).toContain('Aceite vegetal 1 L');
    expect(wrapper.text()).toContain('1 resultado');
    wrapper.unmount();
  });
});

describe('Ajuste/merma: misma regla, agotados en la lista principal', () => {
  it('«aceite 1l» encuentra el de 1 L aunque esté agotado', async () => {
    await sembrar([
      { id: 'a1', nombre: 'Aceite vegetal 1 L' },
      { id: 'a5', nombre: 'Aceite vegetal 5 L' },
    ]);
    const wrapper = mount(MermaAjuste, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    const input = wrapper.find('#busq-ajuste');
    await input.setValue('aceite 1l');
    await input.trigger('click');
    await flushPromises();
    const items = wrapper.findAll('.drop-item');
    expect(items).toHaveLength(1);
    expect(items[0].text()).toContain('Aceite vegetal 1 L');
    expect(wrapper.text()).toContain('1 resultado');
    wrapper.unmount();
  });
});

describe('Búsqueda global: productos por la regla única (nombre + código)', () => {
  async function escribir(wrapper, texto) {
    await wrapper.find('input').setValue(texto);
    await new Promise((r) => setTimeout(r, 300));
    await flushPromises();
  }

  it('«aceite 1l» y el código encuentran el producto; el archivado no sale', async () => {
    const state = {
      productos: [
        { id: 'a1', nombre: 'Aceite vegetal 1 L', codigo: '750123' },
        { id: 'a5', nombre: 'Aceite vegetal 5 L' },
        { id: 'arch', nombre: 'Aceite viejo 1 L', archivado: true },
      ],
      ventas: [],
      gastos: [],
      compras: [],
      fiados: [],
      stockDe: () => 3,
      formatMoney: (v) => '$' + v,
    };
    const wrapper = mount(GlobalSearch, { props: { abierto: true, state } });
    await escribir(wrapper, 'aceite 1l');
    expect(wrapper.text()).toContain('Aceite vegetal 1 L');
    expect(wrapper.text()).not.toContain('Aceite vegetal 5 L');
    expect(wrapper.text()).not.toContain('Aceite viejo');

    await escribir(wrapper, '750123');
    expect(wrapper.text()).toContain('Aceite vegetal 1 L');
    expect(wrapper.text()).toContain('Código 750123');
    wrapper.unmount();
  });
});
