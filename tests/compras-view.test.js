/**
 * Tests PROFUNDOS de ComprasView — Área 6 de la campaña de cobertura
 * profunda (80-90% de la app).
 *
 * Los casos TOCTOU (anular/editar con ventas de otra pestaña) ya viven en
 * tests/concurrencia.test.js. Aquí el flujo REAL del mostrador: buscar,
 * comprar, resumen en vivo, caja insuficiente, editar y
 * anular felices, y el gate visual de lotes con ventas. Cantidad y costo
 * se registran directos en unidades base: sin empaques ni costo por empaque.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';

import { db } from '../src/db';
import { fmtFH } from '../src/utils/formato';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import AppIcon from '../src/components/AppIcon.vue';
import ComprasView from '../src/views/ComprasView.vue';

async function montar() {
  const wrapper = mount(ComprasView, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  return wrapper;
}

async function esperar(cond, ms = 3000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}

async function sembrarProducto(p) {
  await db.productos.put({ archivado: false, stockMinimo: 5, ...p });
}

async function cargarTodo() {
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useComprasStore().cargarCompras();
  await useCajaStore().cargarMovCaja();
}

/** Busca y selecciona el producto en el formulario de compra. */
async function seleccionarProducto(w, nombre) {
  const input = w.find('input[placeholder="Buscar producto..."]');
  await input.trigger('focus');
  await input.setValue(nombre);
  await flushPromises();
  const items = w.findAll('.drop-item');
  expect(items.length).toBeGreaterThan(0);
  await items[0].trigger('click');
  await flushPromises();
}

async function clickGuardar(w) {
  await w.find('button.btn.pri').trigger('click');
  await new Promise((r) => setTimeout(r, 150));
  await flushPromises();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.compras.clear(),
    db.ventas.clear(),
    db.movCaja.clear(),
    db.capital.clear(),
    db.config.clear(),
  ]);
  useConfigStore().cfg.capitalInicial = 1000;
  useConfigStore().cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
  await cargarTodo();
});

describe('ComprasView: registrar compra', () => {
  it('compra simple: lote creado, stock y caja al día, historial visible', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und' });
    await cargarTodo();

    const w = await montar();
    await seleccionarProducto(w, 'aceite');
    await w.find('input[placeholder="Cantidad"]').setValue('10');
    await w.find('input[placeholder="Costo por unidad"]').setValue('2');
    await flushPromises();
    // Resumen en vivo
    expect(w.text()).toContain('TOTAL');
    expect(w.text()).toContain('$20.00');

    await clickGuardar(w);
    await esperar(() => useComprasStore().compras.length === 1);

    const c = (await db.compras.toArray())[0];
    expect(c.productoId).toBe('p1');
    expect(c.cantidad).toBe(10);
    expect(c.costo).toBe(2);
    expect(c.total).toBe(20);
    expect(c.anulada).toBe(false);

    const l = (await db.lotes.toArray())[0];
    expect(l.compraId).toBe(c.id);
    expect(l.cantidadInicial).toBe(10);
    expect(l.cantidadVendida).toBe(0);
    expect(l.costo).toBe(2);

    expect(useLotesStore().stock('p1')).toBe(10);
    // La caja paga la compra: 1000 - 20
    expect(useCajaStore().saldoCaja).toBe(980);
    // Historial
    expect(w.text()).toContain('Aceite');
    expect(w.text()).toContain('$20.00');
    // Formulario reseteado al buscador
    expect(w.find('input[placeholder="Buscar producto..."]').exists()).toBe(true);
    w.unmount();
  });

  it('sin selector de empaque: cantidad y costo por unidad van directos', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await sembrarProducto({
      id: 'p1',
      nombre: 'Gaseosa',
      precio: 100,
      unidad: 'und',
      // Empaques heredados de una versión vieja: ya no se ofrecen ni se usan
      empaques: [{ nombre: 'caja', unidades: 24 }],
    });
    await cargarTodo();

    const w = await montar();
    await seleccionarProducto(w, 'gaseosa');
    expect(w.find('select').exists()).toBe(false);
    expect(w.text()).not.toContain('Empaque');
    expect(w.text()).not.toContain('por empaque');
    await w.find('input[placeholder="Cantidad"]').setValue('48');
    await w.find('input[placeholder="Costo por unidad"]').setValue('2');
    await flushPromises();

    // Resumen en vivo: 48 und × $2.00 = TOTAL $96.00, sin conversión
    expect(w.text()).toContain('$2.00');
    expect(w.text()).toContain('$96.00');

    await clickGuardar(w);
    await esperar(() => useComprasStore().compras.length === 1);

    const c = (await db.compras.toArray())[0];
    expect(c.cantidad).toBe(48);
    expect(c.costo).toBe(2);
    expect(c.total).toBe(96);
    expect('empaqueInfo' in c).toBe(false);
    expect(useLotesStore().stock('p1')).toBe(48);
    expect(useCajaStore().saldoCaja).toBe(904);
    w.unmount();
  });

  it('editar una compra vieja con empaqueInfo carga las unidades base', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await sembrarProducto({ id: 'p1', nombre: 'Gaseosa', precio: 100, unidad: 'und' });
    await db.compras.put({
      id: 'c1',
      fecha: '2026-10-01T10:00:00.000Z',
      productoId: 'p1',
      productoNombre: 'Gaseosa',
      cantidad: 48,
      costo: 2,
      total: 96,
      anulada: false,
      empaqueInfo: { nombre: 'caja', unidades: 24, cantidad: 2 },
    });
    await db.lotes.put({
      id: 'l1',
      compraId: 'c1',
      productoId: 'p1',
      productoNombre: 'Gaseosa',
      cantidadInicial: 48,
      cantidadVendida: 0,
      costo: 2,
      fecha: '2026-10-01T10:00:00.000Z',
      empaqueInfo: { nombre: 'caja', unidades: 24, cantidad: 2 },
    });
    await cargarTodo();

    const w = await montar();
    await w.find('button[aria-label^="Editar"]').trigger('click');
    await flushPromises();
    // El formulario muestra las unidades base guardadas, no las cajas
    expect(w.find('input[placeholder="Cantidad"]').element.value).toBe('48');
    expect(w.find('input[placeholder="Costo por unidad"]').element.value).toBe('2');
    expect(w.find('select').exists()).toBe(false);

    await w.find('input[placeholder="Cantidad"]').setValue('50');
    await clickGuardar(w);
    await esperar(() => useComprasStore().compras[0]?.cantidad === 50);
    expect((await db.compras.get('c1')).total).toBe(100);
    w.unmount();
  });

  it('caja insuficiente: la compra se BLOQUEA (W5, 2026-12-09 §8: mismo criterio que el retiro, sin compras a crédito)', async () => {
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200 });
    await cargarTodo();

    const w = await montar();
    await seleccionarProducto(w, 'aceite');
    await w.find('input[placeholder="Cantidad"]').setValue('600'); // 600 × $2 = $1200 > $1000
    await w.find('input[placeholder="Costo por unidad"]').setValue('2');
    await clickGuardar(w);

    // Sin diálogo de confirmación: bloqueo directo con el motivo.
    expect(useUIStore().confirm.activo).toBe(false);
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('Efectivo en caja insuficiente'), expect.anything());
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('$1,200.00'), expect.anything());
    expect(await db.compras.count()).toBe(0);
    // La caja NO queda en negativo: sigue en $1000.
    expect(useCajaStore().saldoCaja).toBe(1000);
    w.unmount();
  });

  it('snapshot viejo no cuela: otra pestaña gastó y la caja real no cubre (b, 2026-12-09)', async () => {
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200 });
    await cargarTodo(); // snapshot: caja $1000

    // Otra pestaña gasta $900 directo en la BD, sin recargar los stores:
    // la caja real queda en $100 y el snapshot sigue diciendo $1000.
    await db.compras.put({
      id: 'c_otra',
      fecha: new Date().toISOString(),
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidad: 9,
      costo: 100,
      total: 900,
      anulada: false,
    });

    const w = await montar();
    await seleccionarProducto(w, 'aceite');
    await w.find('input[placeholder="Cantidad"]').setValue('10'); // 10 × $50 = $500
    await w.find('input[placeholder="Costo por unidad"]').setValue('50');
    await clickGuardar(w);

    // $500 cabe en el snapshot viejo ($1000) pero NO en la caja real ($100).
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('Efectivo en caja insuficiente'), expect.anything());
    expect(await db.compras.count()).toBe(1); // solo la compra de la otra pestaña
    w.unmount();
  });

  it('validaciones: cantidad 0/Infinity y costo negativo/Infinity', async () => {
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200 });
    await cargarTodo();

    const w = await montar();
    await seleccionarProducto(w, 'aceite');
    await w.find('input[placeholder="Cantidad"]').setValue('0');
    await w.find('input[placeholder="Costo por unidad"]').setValue('2');
    await clickGuardar(w);
    await w.find('input[placeholder="Cantidad"]').setValue('1e999');
    await clickGuardar(w);
    await w.find('input[placeholder="Cantidad"]').setValue('5');
    await w.find('input[placeholder="Costo por unidad"]').setValue('-1');
    await clickGuardar(w);
    await w.find('input[placeholder="Costo por unidad"]').setValue('1e999');
    await clickGuardar(w);
    expect(errSpy).toHaveBeenCalledTimes(4);
    expect(await db.compras.count()).toBe(0);
    expect(await db.lotes.count()).toBe(0);
    w.unmount();
  });

  it('cancelar devuelve el formulario al buscador sin escribir', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200 });
    await cargarTodo();
    const w = await montar();
    await seleccionarProducto(w, 'aceite');
    await w.find('input[placeholder="Cantidad"]').setValue('10');
    await w.find('input[placeholder="Costo por unidad"]').setValue('2');
    await w.find('button.btn.ghost').trigger('click');
    await flushPromises();
    expect(w.find('input[placeholder="Buscar producto..."]').exists()).toBe(true);
    expect(await db.compras.count()).toBe(0);
    w.unmount();
  });
});

describe('ComprasView: editar y eliminar', () => {
  async function sembrarCompra(vendida = 0) {
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und' });
    await db.compras.put({
      id: 'c1',
      fecha: '2026-10-01T10:00:00.000Z',
      productoId: 'p1',
      productoNombre: 'Aceite',
      productoUnidad: 'und',
      cantidad: 10,
      costo: 2,
      total: 20,
      anulada: false,
    });
    await db.lotes.put({
      id: 'l1',
      compraId: 'c1',
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidadInicial: 10,
      cantidadVendida: vendida,
      costo: 2,
      fecha: '2026-10-01T10:00:00.000Z',
    });
    await cargarTodo();
  }

  it('editar compra sin ventas: compra y lote actualizados en espejo', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarCompra();

    const w = await montar();
    await w.find('button[aria-label^="Editar"]').trigger('click');
    await flushPromises();
    expect(w.find('input[placeholder="Cantidad"]').element.value).toBe('10');
    expect(w.find('input[placeholder="Costo por unidad"]').element.value).toBe('2');

    await w.find('input[placeholder="Cantidad"]').setValue('15');
    await w.find('input[placeholder="Costo por unidad"]').setValue('3');
    await clickGuardar(w);
    await esperar(() => useComprasStore().compras[0]?.cantidad === 15);

    const c = await db.compras.get('c1');
    expect(c.cantidad).toBe(15);
    expect(c.costo).toBe(3);
    expect(c.total).toBe(45);
    const l = await db.lotes.get('l1');
    expect(l.cantidadInicial).toBe(15);
    expect(l.costo).toBe(3);
    expect(useLotesStore().stock('p1')).toBe(15);
    expect(useCajaStore().saldoCaja).toBe(955); // 1000 - 45
    w.unmount();
  });

  it('con ventas encima: botones de editar y anular DESAPARECEN', async () => {
    await sembrarCompra(3); // 3 unidades vendidas del lote

    const w = await montar();
    expect(w.find('button[aria-label^="Editar"]').exists()).toBe(false);
    expect(w.find('button[aria-label^="Anular"]').exists()).toBe(false);
    // El historial sigue mostrando la compra
    expect(w.text()).toContain('Aceite');
    w.unmount();
  });

  it('anular compra sin ventas: confirmación → compra anulada en el historial, lote fuera, stock a 0', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await sembrarCompra();

    const w = await montar();
    await w.find('button[aria-label^="Anular"]').trigger('click');
    await flushPromises();
    // FIX-A (R1 P-NUEVO): anular una compra también pide el motivo antes de la confirmación.
    const ui = useUIStore();
    expect(ui.prompt.activo).toBe(true);
    expect(ui.prompt.titulo).toBe('Motivo de la anulación');
    ui.prompt.value = 'error de registro';
    ui.okPrompt();
    await flushPromises();
    expect(useUIStore().confirm.titulo).toBe('Anular compra');
    useUIStore().okConfirm();
    await esperar(() => useComprasStore().compras[0]?.anulada === true);

    // P6: la compra NO se borra — queda en el historial como anulada
    expect(await db.compras.count()).toBe(1);
    expect((await db.compras.get('c1')).anulada).toBe(true);
    expect((await db.compras.get('c1')).motivoAnulacion).toBe('error de registro');
    expect((await db.compras.get('c1')).fechaAnulacion).toBeTruthy();
    expect(await db.lotes.count()).toBe(0);
    expect(useLotesStore().stock('p1')).toBe(0);
    expect(useCajaStore().saldoCaja).toBe(1000);
    // La fila anulada se marca visualmente y ya no ofrece anular/editar
    expect(w.find('.item.anulada').exists()).toBe(true);
    expect(w.find('button[aria-label^="Anular"]').exists()).toBe(false);
    expect(w.find('button[aria-label^="Editar"]').exists()).toBe(false);
    w.unmount();
  });
});

describe('ComprasView: búsqueda en el historial', () => {
  async function sembrarCompras() {
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und' });
    await sembrarProducto({ id: 'p2', nombre: 'Arroz', precio: 100, unidad: 'kg' });
    await db.compras.put({
      id: 'c1',
      fecha: '2026-10-01T10:00:00.000Z',
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidad: 10,
      costo: 2,
      total: 20,
      anulada: false,
    });
    await db.compras.put({
      id: 'c2',
      fecha: '2026-10-02T11:00:00.000Z',
      productoId: 'p2',
      productoNombre: 'Arroz',
      cantidad: 5,
      costo: 3,
      total: 15,
      anulada: false,
    });
    await cargarTodo();
  }

  function inputHistorial(w) {
    const input = w.find('input[placeholder="Buscar en historial..."]');
    expect(input.exists()).toBe(true);
    return input;
  }

  it('filtra por nombre de producto, insensible a mayúsculas', async () => {
    await sembrarCompras();
    const w = await montar();

    await inputHistorial(w).setValue('ACEITE');
    await flushPromises();
    expect(w.text()).toContain('Aceite');
    expect(w.text()).not.toContain('Arroz');

    // Limpiar la búsqueda muestra todo de nuevo
    await inputHistorial(w).setValue('');
    await flushPromises();
    expect(w.text()).toContain('Aceite');
    expect(w.text()).toContain('Arroz');
    w.unmount();
  });

  it('filtra por la fecha mostrada en el historial', async () => {
    await sembrarCompras();
    const w = await montar();

    // La fecha tal como se muestra en la fila (dd/mm/aa), sin la hora
    const fechaArroz = fmtFH('2026-10-02T11:00:00.000Z').split(' ')[0];
    expect(fechaArroz).not.toBe('');
    await inputHistorial(w).setValue(fechaArroz);
    await flushPromises();
    expect(w.text()).toContain('Arroz');
    expect(w.text()).not.toContain('Aceite');
    w.unmount();
  });

  it('sin coincidencias muestra el estado vacío', async () => {
    await sembrarCompras();
    const w = await montar();

    await inputHistorial(w).setValue('xyz');
    await flushPromises();
    expect(w.text()).toContain('Sin coincidencias en el historial.');
    expect(w.text()).not.toContain('Aceite');
    expect(w.text()).not.toContain('Arroz');
    w.unmount();
  });
});
