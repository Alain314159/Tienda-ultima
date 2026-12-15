/**
 * Tests del interruptor de costo total en ComprasView (HITO 1b).
 *
 * Apagado (por defecto): como siempre — cantidad + costo por unidad y el
 * total es cantidad × costo. Encendido: cantidad + costo total de todo, la
 * app calcula el costo por unidad (total ÷ cantidad) y lo muestra en el
 * resumen; lo que se guarda en la compra y en el lote es ese costo por
 * unidad calculado, y el total guardado es el que se escribió, exacto
 * (la diferencia de céntimos queda en el costo unitario, nunca en el
 * total: 1000 ÷ 3 → unidad 333.3333 con m() y total 1000).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';

import { db } from '../src/db';
import { m } from '../src/utils/numero';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useConfigStore } from '../src/stores/useConfigStore';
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

async function cargarTodo() {
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useComprasStore().cargarCompras();
  await useCajaStore().cargarMovCaja();
}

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

/** Activa el interruptor de costo total del formulario de compra. */
async function activarCostoTotal(w) {
  const sw = w.find('input[aria-label="Costo total"]');
  expect(sw.exists()).toBe(true);
  await sw.setValue(true);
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

describe('ComprasView: interruptor de costo total', () => {
  it('apagado (por defecto): comportamiento actual sin cambios', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und', archivado: false });
    await cargarTodo();

    const w = await montar();
    await seleccionarProducto(w, 'aceite');
    // El interruptor existe y viene apagado; el campo pide costo por unidad
    const sw = w.find('input[aria-label="Costo total"]');
    expect(sw.exists()).toBe(true);
    expect(sw.element.checked).toBe(false);
    expect(w.find('input[placeholder="Costo por unidad"]').exists()).toBe(true);

    await w.find('input[placeholder="Cantidad"]').setValue('10');
    await w.find('input[placeholder="Costo por unidad"]').setValue('2');
    await flushPromises();
    expect(w.text()).toContain('$20.00');

    await clickGuardar(w);
    await esperar(() => useComprasStore().compras.length === 1);

    const c = (await db.compras.toArray())[0];
    expect(c.cantidad).toBe(10);
    expect(c.costo).toBe(2);
    expect(c.total).toBe(20);
    const l = (await db.lotes.toArray())[0];
    expect(l.costo).toBe(2);
    w.unmount();
  });

  it('encendido con división exacta: 1000 ÷ 4 = 250 por unidad, total 1000', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und', archivado: false });
    await cargarTodo();

    const w = await montar();
    await seleccionarProducto(w, 'aceite');
    await activarCostoTotal(w);
    // El campo ahora pide el costo total
    expect(w.find('input[placeholder="Costo total"]').exists()).toBe(true);
    expect(w.find('input[placeholder="Costo por unidad"]').exists()).toBe(false);

    await w.find('input[placeholder="Cantidad"]').setValue('4');
    await w.find('input[placeholder="Costo total"]').setValue('1000');
    await flushPromises();
    // El costo por unidad calculado se muestra en el resumen junto al total
    expect(w.text()).toContain('$250.00');
    expect(w.text()).toContain('$1,000.00');

    await clickGuardar(w);
    await esperar(() => useComprasStore().compras.length === 1);

    const c = (await db.compras.toArray())[0];
    expect(c.cantidad).toBe(4);
    expect(c.costo).toBe(250);
    expect(c.total).toBe(1000);
    const l = (await db.lotes.toArray())[0];
    expect(l.costo).toBe(250);
    expect(l.cantidadInicial).toBe(4);
    w.unmount();
  });

  it('encendido con división no exacta: 1000 ÷ 3 → unidad m(1000/3), total exactamente 1000', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und', archivado: false });
    await cargarTodo();

    const w = await montar();
    await seleccionarProducto(w, 'aceite');
    await activarCostoTotal(w);

    await w.find('input[placeholder="Cantidad"]').setValue('3');
    await w.find('input[placeholder="Costo total"]').setValue('1000');
    await flushPromises();
    // Resumen: unidad calculada ($333.33 en pantalla) y TOTAL exacto
    expect(w.text()).toContain('$333.33');
    expect(w.text()).toContain('$1,000.00');

    await clickGuardar(w);
    await esperar(() => useComprasStore().compras.length === 1);

    const c = (await db.compras.toArray())[0];
    expect(c.cantidad).toBe(3);
    expect(c.costo).toBe(m(1000 / 3));
    // El total guardado es el que se escribió, exacto: nunca
    // cantidad × costo unitario redondeado (3 × 333.33 = 999.99)
    expect(c.total).toBe(1000);
    const l = (await db.lotes.toArray())[0];
    expect(l.costo).toBe(m(1000 / 3));
    // La caja descuenta el total exacto, no el recalculado
    expect(useCajaStore().saldoCaja).toBe(0);
    w.unmount();
  });

  it('el costo por unidad calculado aparece al poner la cantidad', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und', archivado: false });
    await cargarTodo();

    const w = await montar();
    await seleccionarProducto(w, 'aceite');
    await activarCostoTotal(w);
    await w.find('input[placeholder="Costo total"]').setValue('1000');
    await flushPromises();
    // Sin cantidad todavía no hay resumen (no se puede dividir)
    expect(w.text()).not.toContain('$250.00');

    await w.find('input[placeholder="Cantidad"]').setValue('4');
    await flushPromises();
    expect(w.text()).toContain('Costo por unidad');
    expect(w.text()).toContain('$250.00');
    expect(w.text()).toContain('TOTAL');
    expect(w.text()).toContain('$1,000.00');
    w.unmount();
  });

  it('costo 0 o vacío se rechaza en ambos modos (E11: costo > 0 obligatorio)', async () => {
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und', archivado: false });
    await cargarTodo();

    const w = await montar();
    await seleccionarProducto(w, 'aceite');
    await w.find('input[placeholder="Cantidad"]').setValue('5');

    // Modo por unidad: costo 0 y costo vacío
    await w.find('input[placeholder="Costo por unidad"]').setValue('0');
    await clickGuardar(w);
    expect(errSpy).toHaveBeenLastCalledWith('El costo por unidad debe ser mayor que 0', expect.anything());
    await w.find('input[placeholder="Costo por unidad"]').setValue('');
    await clickGuardar(w);
    expect(errSpy).toHaveBeenLastCalledWith('El costo por unidad debe ser mayor que 0', expect.anything());

    // Modo costo total: total 0 y total vacío
    await activarCostoTotal(w);
    await w.find('input[placeholder="Costo total"]').setValue('0');
    await clickGuardar(w);
    expect(errSpy).toHaveBeenLastCalledWith('El costo total debe ser mayor que 0', expect.anything());
    await w.find('input[placeholder="Costo total"]').setValue('');
    await clickGuardar(w);
    expect(errSpy).toHaveBeenLastCalledWith('El costo total debe ser mayor que 0', expect.anything());

    expect(errSpy).toHaveBeenCalledTimes(4);
    expect(await db.compras.count()).toBe(0);
    expect(await db.lotes.count()).toBe(0);
    w.unmount();
  });

  it('editar una compra vieja abre el formulario en modo por unidad', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und', archivado: false });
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
    await db.lotes.put({
      id: 'l1',
      compraId: 'c1',
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 2,
      fecha: '2026-10-01T10:00:00.000Z',
    });
    await cargarTodo();

    const w = await montar();
    await w.find('button[aria-label^="Editar"]').trigger('click');
    await flushPromises();
    expect(w.find('input[aria-label="Costo total"]').element.checked).toBe(false);
    expect(w.find('input[placeholder="Costo por unidad"]').element.value).toBe('2');
    w.unmount();
  });
});
