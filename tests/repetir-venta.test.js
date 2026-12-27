/**
 * Repetir una venta desde el historial (oleada repetir): precarga el
 * carrito editable a precio actual, avisa si el precio cambió o si el
 * stock no alcanza (sin recortar en silencio), no sobrescribe un
 * carrito en curso sin confirmación y no hereda cliente ni método de
 * pago de la venta original.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { toastMsg } from '../src/utils/toast';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useCarritoVentas } from '../src/views/ventas/useCarritoVentas';
import HistorialVentaItem from '../src/components/HistorialVentaItem.vue';
import VentasView from '../src/views/VentasView.vue';

async function sembrar(productos, stocks = {}) {
  for (const p of productos) await db.productos.put({ archivado: false, ...p });
  let i = 0;
  for (const [productoId, cant] of Object.entries(stocks)) {
    await db.lotes.put({
      id: 'l_' + ++i,
      productoId,
      cantidadInicial: cant,
      cantidadVendida: 0,
      costo: 40,
      fecha: new Date().toISOString(),
    });
  }
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
}

function venta(items, extra = {}) {
  return {
    id: 'v1',
    fecha: new Date().toISOString(),
    items,
    total: items.reduce((s, linea) => s + linea.precio * linea.cantidad, 0),
    ganancia: 0,
    metodoPago: 'efectivo',
    ...extra,
  };
}

const item = (productoId, nombre, cantidad, precio, extra = {}) => ({
  productoId,
  nombre,
  cantidad,
  precio,
  costo: 40 * cantidad,
  ganancia: 0,
  ...extra,
});

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.fiados.clear(),
    db.config.clear(),
    db.ajustes.clear(),
  ]);
  setActivePinia(createPinia());
});

describe('prepararRepeticionVenta: precio actual, stock y omisiones con aviso', () => {
  it('carga a precio actual y avisa en el plan y en la línea si cambió', async () => {
    await sembrar([{ id: 'a', nombre: 'Arroz', precio: 120 }], { a: 10 });
    const ventas = useVentasStore();
    const plan = ventas.prepararRepeticionVenta(venta([item('a', 'Arroz', 2, 100)]));

    expect(plan.lineas).toHaveLength(1);
    expect(plan.lineas[0]).toMatchObject({ productoId: 'a', precio: '120', precioNormal: '120', cant: '2' });
    expect(plan.total).toBe(240);
    expect(plan.avisos.join('\n')).toContain('se cobró $100.00');
    expect(plan.avisos.join('\n')).toContain('precio actual es $120.00');
    expect(plan.lineas[0].avisoRepeticion).toContain('precio actual $120.00');
    // Preparar no toca el carrito.
    expect(ventas.carrito).toHaveLength(0);
  });

  it('sin cambio de precio no hay aviso y el precio acordado viejo no se hereda', async () => {
    await sembrar([{ id: 'a', nombre: 'Arroz', precio: 100 }], { a: 10 });
    const ventas = useVentasStore();
    // Original con rebaja acordada: normal 100, cobrado 80.
    const plan = ventas.prepararRepeticionVenta(
      venta([item('a', 'Arroz', 1, 80, { precioOriginal: 100, descuento: 20 })])
    );
    expect(plan.lineas[0].precio).toBe('100');
    expect(plan.lineas[0].descuento).toBeUndefined();
    expect(plan.avisos.join('\n')).toContain('se cobró $80.00');

    const igual = ventas.prepararRepeticionVenta(venta([item('a', 'Arroz', 1, 100)]));
    expect(igual.avisos).toEqual([]);
    expect(igual.lineas[0].avisoRepeticion).toBeUndefined();
  });

  it('stock insuficiente: deja lo que hay y lo avisa, nunca en silencio', async () => {
    await sembrar([{ id: 'a', nombre: 'Arroz', precio: 100, unidad: 'lb' }], { a: 2 });
    const ventas = useVentasStore();
    const plan = ventas.prepararRepeticionVenta(venta([item('a', 'Arroz', 5, 100)]));

    expect(plan.lineas[0].cant).toBe('2');
    expect(plan.total).toBe(200);
    expect(plan.avisos.join('\n')).toContain('stock insuficiente');
    expect(plan.avisos.join('\n')).toContain('llevaba 5 lb y hay 2 lb');
    expect(plan.lineas[0].avisoRepeticion).toContain('se cargaron 2 lb de 5 lb');
  });

  it('sin stock, archivado, fuera del catálogo y anulado: no entran y se dice por qué', async () => {
    await sembrar(
      [
        { id: 'a', nombre: 'Arroz', precio: 100 },
        { id: 'b', nombre: 'Frijol', precio: 50, archivado: true },
        { id: 'c', nombre: 'Aceite', precio: 200 },
      ],
      { b: 5, c: 3 }
    );
    const ventas = useVentasStore();
    const plan = ventas.prepararRepeticionVenta(
      venta([
        item('a', 'Arroz', 1, 100),
        item('b', 'Frijol', 1, 50),
        item('x', 'Ya no existe', 1, 10),
        item('c', 'Aceite', 1, 200, { anulado: true, motivoAnulacion: 'Devolución del cliente' }),
      ])
    );
    expect(plan.lineas).toHaveLength(0);
    const texto = plan.avisos.join('\n');
    expect(texto).toContain('«Arroz» no tiene stock');
    expect(texto).toContain('«Frijol» está archivado');
    expect(texto).toContain('«Ya no existe» ya no está en el catálogo');
    expect(texto).toContain('Un producto anulado de la venta original no se cargará');
  });

  it('junta dos líneas del mismo producto y suma contra el stock una sola vez', async () => {
    await sembrar([{ id: 'a', nombre: 'Arroz', precio: 100 }], { a: 3 });
    const ventas = useVentasStore();
    const plan = ventas.prepararRepeticionVenta(venta([item('a', 'Arroz', 2, 90), item('a', 'Arroz', 2, 100)]));
    expect(plan.lineas).toHaveLength(1);
    expect(plan.lineas[0].cant).toBe('3');
    expect(plan.avisos.join('\n')).toContain('stock insuficiente');
    expect(plan.avisos.join('\n')).toContain('se cobró $90.00');
  });

  it('venta rápida: conserva precio y costo por unidad, con aviso', async () => {
    await sembrar([], {});
    const ventas = useVentasStore();
    const plan = ventas.prepararRepeticionVenta(
      venta([item('rapida_vieja', 'Entrega', 2, 50, { ventaRapida: true, costo: 30 })])
    );
    expect(plan.lineas[0]).toMatchObject({
      nombre: 'Entrega',
      precio: '50',
      cant: '2',
      ventaRapida: true,
      costo: '15',
    });
    expect(plan.lineas[0].productoId).not.toBe('rapida_vieja');
    expect(plan.avisos.join('\n')).toContain('venta rápida (no está en el catálogo)');
  });

  it('aplicar precarga un carrito editable como cualquier otro', async () => {
    await sembrar([{ id: 'a', nombre: 'Arroz', precio: 100 }], { a: 10 });
    const ventas = useVentasStore();
    ventas.aplicarRepeticionVenta(ventas.prepararRepeticionVenta(venta([item('a', 'Arroz', 2, 100)])));
    expect(ventas.totalCarrito).toBe(200);
    ventas.cambiarCant(ventas.carrito[0], 1);
    expect(ventas.carrito[0].cant).toBe('3');
    ventas.carrito[0].precio = '90';
    ventas.validarPrecio(ventas.carrito[0], '100');
    expect(ventas.totalCarrito).toBe(270);
  });
});

describe('repetirVenta: confirmación, carrito en curso y cliente', () => {
  it('sin avisos y sin carrito en curso carga directo', async () => {
    await sembrar([{ id: 'a', nombre: 'Arroz', precio: 100 }], { a: 10 });
    const ventas = useVentasStore();
    const ui = useUIStore();
    await useCarritoVentas().repetirVenta(venta([item('a', 'Arroz', 2, 100)]));
    expect(ui.confirm.activo).toBe(false);
    expect(ventas.carrito).toHaveLength(1);
    expect(ventas.totalCarrito).toBe(200);
  });

  it('con carrito en curso avisa antes de reemplazar y Deshacer lo restaura', async () => {
    await sembrar(
      [
        { id: 'a', nombre: 'Arroz', precio: 100 },
        { id: 'b', nombre: 'Frijol', precio: 50 },
      ],
      { a: 10, b: 10 }
    );
    const ventas = useVentasStore();
    const ui = useUIStore();
    ventas.agregarCarrito(useProductosStore().productos.find((p) => p.id === 'b'));

    await useCarritoVentas().repetirVenta(venta([item('a', 'Arroz', 2, 100)]));
    // Aún no se tocó el carrito en curso.
    expect(ventas.carrito.map((linea) => linea.nombre)).toEqual(['Frijol']);
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.msg).toContain('Ya hay un carrito en curso (1 producto por $50.00)');
    expect(ui.confirm.textoOk).toBe('Reemplazar carrito');

    ui.okConfirm();
    expect(ventas.carrito.map((linea) => linea.nombre)).toEqual(['Arroz']);
    const llamada = toastMsg.mock.calls.find((c) => c[2] === 'Deshacer');
    expect(llamada).toBeTruthy();
    llamada[3]();
    expect(ventas.carrito.map((linea) => linea.nombre)).toEqual(['Frijol']);
  });

  it('cancelar la confirmación deja el carrito en curso intacto', async () => {
    await sembrar([{ id: 'a', nombre: 'Arroz', precio: 120 }], { a: 10 });
    const ventas = useVentasStore();
    const ui = useUIStore();
    ventas.carrito = [{ productoId: 'a', nombre: 'Arroz', precio: '120', precioNormal: '120', cant: '1' }];

    await useCarritoVentas().repetirVenta(venta([item('a', 'Arroz', 2, 100)]));
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.msg).toContain('precio actual es $120.00');
    // No se confirma: el carrito sigue como estaba.
    expect(ventas.carrito[0].cant).toBe('1');
    expect(ventas.totalCarrito).toBe(120);
  });

  it('venta fiada: nombra al cliente y avisa que no se copiará', async () => {
    await sembrar([{ id: 'a', nombre: 'Arroz', precio: 100 }], { a: 10 });
    await db.fiados.put({
      id: 'f1',
      ventaId: 'v1',
      cliente: 'María Pérez',
      clienteId: null,
      total: 200,
      abonado: 0,
      saldoPendiente: 200,
      fechaVenta: new Date().toISOString(),
      estado: 'pendiente',
      abonos: [],
    });
    const ventas = useVentasStore();
    const ui = useUIStore();
    await useCarritoVentas().repetirVenta(venta([item('a', 'Arroz', 2, 100)], { metodoPago: 'fiado' }));

    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.msg).toContain('La venta original fue fiada a María Pérez');
    expect(ui.confirm.msg).toContain('El cliente y el método de pago no se copiarán');
    expect(ventas.carrito).toHaveLength(0);
    ui.okConfirm();
    expect(ventas.totalCarrito).toBe(200);
  });

  it('si nada se puede cargar, lo dice y no modifica el carrito', async () => {
    await sembrar([{ id: 'a', nombre: 'Arroz', precio: 100 }], {});
    const ventas = useVentasStore();
    const ui = useUIStore();
    ventas.carrito = [{ productoId: 'a', nombre: 'Arroz', precio: '100', precioNormal: '100', cant: '1' }];

    await useCarritoVentas().repetirVenta(venta([item('a', 'Arroz', 2, 100)]));
    expect(ui.confirm.titulo).toBe('No se puede repetir esta venta');
    expect(ui.confirm.msg).toContain('no tiene stock');
    expect(ui.confirm.msg).toContain('El carrito actual no se modificó');
    ui.okConfirm();
    expect(ventas.carrito).toHaveLength(1);
    expect(ventas.carrito[0].cant).toBe('1');
  });
});

describe('HistorialVentaItem: botón Repetir', () => {
  it('se ofrece también en período cerrado y emite; en anulada no', async () => {
    const v = venta([item('a', 'Arroz', 1, 100)]);
    const w = mount(HistorialVentaItem, { props: { venta: v, expandida: false, editable: false } });
    const boton = w.findAll('button').find((b) => b.attributes('title') === 'Repetir');
    expect(boton).toBeTruthy();
    await boton.trigger('click');
    expect(w.emitted('repetir')).toHaveLength(1);

    const anulada = mount(HistorialVentaItem, {
      props: { venta: { ...v, anulada: true }, expandida: false, editable: true, mostrarAnular: true },
    });
    expect(anulada.findAll('button').some((b) => b.attributes('title') === 'Repetir')).toBe(false);
    expect(anulada.text()).toContain('ANULADA');
  });

  it('superficie 390 px: Cambiar no se solapa con Repetir (captura 05-cambio-historial)', () => {
    // La fila expandida (precio + Quitar/Devolver/Cambiar) desbordaba
    // sobre la fila Repetir/Anular: sin envolver, el flex no
    // encoge bajo su contenido. Superficie: clases en el DOM montado
    // y reglas que envuelven/encogen en historial-stock.css.
    const v = venta([item('a', 'Arroz oleada', 1, 100)]);
    const w = mount(HistorialVentaItem, {
      props: { venta: v, expandida: true, editable: true, mostrarAnular: true },
    });
    const fila = w.find('.hist-item-fila');
    expect(fila.exists()).toBe(true);
    expect(fila.find('.hist-item-nombre').text()).toContain('Arroz oleada');
    const acciones = fila.find('.hist-item-acciones');
    expect(acciones.findAll('button').map((b) => b.attributes('title'))).toEqual(['Quitar', 'Devolver', 'Cambiar']);
    expect(
      w
        .find('.hist-venta-acciones')
        .findAll('button')
        .map((b) => b.attributes('title'))
    ).toEqual(['Repetir', 'Anular']);

    const css = readFileSync(resolve(__dirname, '..', 'src/styles/historial-stock.css'), 'utf8');
    const regla = (selector) => {
      const m = css.match(new RegExp('\\.' + selector + '\\s*\\{([^}]*)\\}'));
      expect(m, 'falta la regla .' + selector).toBeTruthy();
      return m[1];
    };
    expect(regla('hist-item-fila')).toContain('flex-wrap: nowrap');
    expect(regla('hist-item-nombre')).toContain('min-width: 0');
    expect(regla('hist-item-nombre')).toContain('text-overflow: ellipsis');
    expect(regla('hist-item-acciones')).toContain('flex-wrap: nowrap');
    expect(regla('hist-item-acciones')).toContain('min-width: 0');
    expect(regla('hist-venta-acciones')).toContain('flex-shrink: 0');
  });
});

describe('VentasView: repetir desde el historial', () => {
  it('Repetir precarga el carrito y el aviso de precio queda visible en la línea', async () => {
    await sembrar([{ id: 'a', nombre: 'Arroz', precio: 120 }], { a: 10 });
    await db.ventas.put(venta([item('a', 'Arroz', 2, 100)]));
    await useVentasStore().cargarVentanaVentas();
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/ventas', name: 'ventas', component: { template: '<div />' } },
        { path: '/compras', name: 'compras', component: { template: '<div />' } },
        { path: '/inventario', name: 'inventario', component: { template: '<div />' } },
        { path: '/ventas/abonos', name: 'ventas-abonos', component: { template: '<div />' } },
      ],
    });
    await router.push('/ventas');
    await router.isReady();
    const wrapper = mount(VentasView, { global: { plugins: [router], stubs: { teleport: true } } });
    await flushPromises();

    const boton = wrapper.findAll('button').find((b) => b.attributes('title') === 'Repetir');
    expect(boton).toBeTruthy();
    await boton.trigger('click');
    await flushPromises();

    // Precio cambió: primero el aviso con confirmación.
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.msg).toContain('precio actual es $120.00');
    ui.okConfirm();
    await flushPromises();

    const ventas = useVentasStore();
    expect(ventas.carrito).toHaveLength(1);
    expect(ventas.totalCarrito).toBe(240);
    expect(wrapper.text()).toContain('Al repetir: precio actual $120.00');
    expect(wrapper.text()).toContain('TOTAL $240.00');
  });
});
