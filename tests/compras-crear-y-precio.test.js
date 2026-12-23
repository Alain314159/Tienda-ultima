/**
 * Mejoras de Compras (2026-12-22, petición de Alain):
 * A) Buscar en Compras un producto que no está → «Crear «nombre»» abre
 *    el formulario existente con el nombre precargado (nace SIN stock
 *    ni coste) y al guardar el flujo continúa solo a la compra de ese
 *    producto (cantidad/costo), sin diálogo intermedio.
 * B) En el formulario cantidad/costo de la compra se ve el precio de
 *    venta y se puede modificar sin perder lo tecleado; se guarda por
 *    la misma vía que Inventario (guardarProducto: productoSchema +
 *    P() con registro en `cambios` para sync).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory, RouterView } from 'vue-router';
import { h } from 'vue';

// Mismo stub passthrough de reka-ui que oleada2/inventario-ui: el
// Dialog real no renderiza su contenido en happy-dom.
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({
    name: nombre,
    props: ['open'],
    template: '<div v-if="open"><slot /></div>',
  });
  return {
    AlertDialogRoot: raiz('AlertDialogRoot'),
    AlertDialogPortal: passthrough('AlertDialogPortal'),
    AlertDialogOverlay: passthrough('AlertDialogOverlay'),
    AlertDialogContent: passthrough('AlertDialogContent'),
    AlertDialogTitle: passthrough('AlertDialogTitle'),
    AlertDialogDescription: passthrough('AlertDialogDescription'),
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: { name: 'DialogContent', template: '<div role="dialog" aria-modal="true"><slot /></div>' },
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { toastMsg } from '../src/utils/toast';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import AppIcon from '../src/components/AppIcon.vue';
import ComprasView from '../src/views/ComprasView.vue';
import InventarioView from '../src/views/InventarioView.vue';

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function esperar(cond, ms = 8000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await pausa(25);
    await flushPromises();
  }
  return cond();
}
function botonConTexto(w, texto) {
  return w.findAll('button').filter((b) => b.text().includes(texto))[0];
}
async function cargarTodo() {
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useComprasStore().cargarCompras();
  await useCajaStore().cargarMovCaja();
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.compras.clear(),
    db.ventas.clear(),
    db.movCaja.clear(),
    db.capital.clear(),
    db.config.clear(),
    db.cambios.clear(),
  ]);
  useConfigStore().cfg.capitalInicial = 1000;
  useConfigStore().cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
  await cargarTodo();
});

describe('A) crear el producto desde la búsqueda de Compras', () => {
  it('sin resultado → crear con nombre precargado → vuelve solo a la compra y se completa', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/compras', name: 'compras', component: ComprasView },
        { path: '/inventario', name: 'inventario', component: InventarioView },
        { path: '/ventas', name: 'ventas', component: { template: '<div>Ventas</div>' } },
      ],
    });
    await router.push('/compras');
    await router.isReady();
    const w = mount(
      { render: () => h(RouterView) },
      { global: { components: { Icon: AppIcon }, plugins: [router], stubs: { teleport: true } } }
    );
    await flushPromises();

    // Buscar algo que no existe: la opción de crearlo lleva su nombre.
    const input = w.find('input[placeholder="Buscar producto..."]');
    await input.trigger('focus');
    await input.setValue('Yogur natural');
    await flushPromises();
    expect(w.text()).toContain('Sin coincidencias');
    const btnCrear = botonConTexto(w, 'Crear «Yogur natural»');
    expect(btnCrear).toBeTruthy();
    await btnCrear.trigger('click');
    await esperar(() => router.currentRoute.value.name === 'inventario');

    // Formulario existente, nombre precargado, sin pedir stock ni coste.
    await esperar(() => w.find('#prod-nombre').exists());
    expect(w.find('#prod-nombre').element.value).toBe('Yogur natural');
    expect(w.find('#prod-precio').exists()).toBe(true);
    expect(w.find('input[placeholder="Cantidad"]').exists()).toBe(false);
    expect(w.find('input[placeholder="Costo por unidad"]').exists()).toBe(false);
    await w.find('#prod-precio').setValue('300');
    await botonConTexto(w, 'Guardar').trigger('click');

    // Al guardar continúa SOLO a la compra (sin diálogo de oferta):
    // ruta Compras, producto seleccionado, cantidad/costo por teclear.
    await esperar(() => router.currentRoute.value.name === 'compras' && w.find('#compra-cantidad').exists());
    expect(w.text()).not.toContain('Registrar compra de este producto');
    expect(w.text()).toContain('Yogur natural');
    const productos = await db.productos.toArray();
    expect(productos).toHaveLength(1);
    expect(productos[0].precio).toBe(300);
    // Nació sin stock: aún no hay lote.
    expect(await db.lotes.count()).toBe(0);

    // Completar la compra: lote y stock quedan creados.
    await w.find('#compra-cantidad').setValue('4');
    await w.find('#compra-costo').setValue('50');
    await botonConTexto(w, 'Registrar compra').trigger('click');
    await esperar(() => useComprasStore().compras.length === 1);
    const compra = (await db.compras.toArray())[0];
    expect(compra.productoId).toBe(productos[0].id);
    expect(compra.cantidad).toBe(4);
    expect(compra.total).toBe(200);
    expect(useLotesStore().stock(productos[0].id)).toBe(4);
    w.unmount();
  });
});

describe('A2) cancelar el alta desde Compras no contamina el siguiente alta', () => {
  it('alta normal en Inventario tras cancelar: se queda en Inventario con la oferta', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/compras', name: 'compras', component: ComprasView },
        { path: '/inventario', name: 'inventario', component: InventarioView },
        { path: '/ventas', name: 'ventas', component: { template: '<div>Ventas</div>' } },
      ],
    });
    await router.push('/compras');
    await router.isReady();
    const w = mount(
      { render: () => h(RouterView) },
      { global: { components: { Icon: AppIcon }, plugins: [router], stubs: { teleport: true } } }
    );
    await flushPromises();
    const input = w.find('input[placeholder="Buscar producto..."]');
    await input.trigger('focus');
    await input.setValue('Yogur natural');
    await flushPromises();
    await botonConTexto(w, 'Crear «Yogur natural»').trigger('click');
    await esperar(() => router.currentRoute.value.name === 'inventario' && w.find('#prod-nombre').exists());
    // Cancelar sin teclear nada más: cierra directo.
    await botonConTexto(w, 'Cancelar').trigger('click');
    await flushPromises();
    // Alta normal: no debe saltar a Compras al guardar.
    await botonConTexto(w, 'Crear producto').trigger('click');
    await flushPromises();
    await w.find('#prod-nombre').setValue('Queso');
    await w.find('#prod-precio').setValue('500');
    await botonConTexto(w, 'Guardar').trigger('click');
    await esperar(() => w.text().includes('Registrar compra de este producto'));
    expect(router.currentRoute.value.name).toBe('inventario');
    w.unmount();
  });
});

describe('B) modificar el precio de venta desde la compra', () => {
  async function montarComprasConProducto() {
    await db.productos.put({
      id: 'p1',
      nombre: 'Aceite',
      precio: 200,
      unidad: 'und',
      nota: 'nota interna',
      codigo: '1234567890123',
      stockMinimo: 7,
      porPeso: false,
      favorito: true,
      archivado: false,
    });
    await cargarTodo();
    const w = mount(ComprasView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    const input = w.find('input[placeholder="Buscar producto..."]');
    await input.trigger('focus');
    await input.setValue('aceite');
    await flushPromises();
    await w.find('.drop-item').trigger('click');
    await flushPromises();
    return w;
  }

  it('muestra el precio actual, guarda el nuevo y no pierde cantidad ni costo', async () => {
    const w = await montarComprasConProducto();
    expect(w.text()).toContain('Precio de venta');
    expect(w.text()).toContain('$200.00');

    await w.find('#compra-cantidad').setValue('10');
    await w.find('#compra-costo').setValue('2');
    await botonConTexto(w, 'Modificar precio de venta').trigger('click');
    await flushPromises();
    // El editor arranca con el precio actual.
    expect(w.find('#compra-precio-venta').element.value).toBe('200');
    await w.find('#compra-precio-venta').setValue('250');
    await db.cambios.clear();
    await botonConTexto(w, 'Guardar precio').trigger('click');
    await esperar(() => w.text().includes('$250.00'));

    // Guardado en BD por la vía de producto, sin borrar otros campos,
    // y con su entrada en `cambios` (sync) como al editar en Inventario.
    const p = await db.productos.get('p1');
    expect(p.precio).toBe(250);
    expect(p.nombre).toBe('Aceite');
    expect(p.unidad).toBe('und');
    expect(p.nota).toBe('nota interna');
    expect(p.codigo).toBe('1234567890123');
    expect(p.stockMinimo).toBe(7);
    expect(p.favorito).toBe(true);
    const cambios = await db.cambios.toArray();
    expect(cambios.some((c) => c.tabla === 'productos' && c.registroId === 'p1')).toBe(true);
    expect(toastMsg).toHaveBeenCalledWith('Precio de venta actualizado');

    // Cantidad y costo tecleados intactos; la compra se completa igual.
    expect(w.find('#compra-cantidad').element.value).toBe('10');
    expect(w.find('#compra-costo').element.value).toBe('2');
    expect(w.find('#compra-precio-venta').exists()).toBe(false);
    await botonConTexto(w, 'Registrar compra').trigger('click');
    await esperar(() => useComprasStore().compras.length === 1);
    const compra = (await db.compras.toArray())[0];
    expect(compra.cantidad).toBe(10);
    expect(compra.total).toBe(20);
    w.unmount();
  });

  it('precio inválido (0, negativo, vacío): validación existente, no guarda y no pierde lo tecleado', async () => {
    const w = await montarComprasConProducto();
    await w.find('#compra-cantidad').setValue('3');
    await w.find('#compra-costo').setValue('5');
    await botonConTexto(w, 'Modificar precio de venta').trigger('click');
    await flushPromises();

    for (const invalido of ['0', '-5', '']) {
      await w.find('#compra-precio-venta').setValue(invalido);
      await botonConTexto(w, 'Guardar precio').trigger('click');
      await pausa(150);
      await flushPromises();
      expect((await db.productos.get('p1')).precio).toBe(200);
      // El editor sigue abierto para corregir y la compra sigue intacta.
      expect(w.find('#compra-precio-venta').exists()).toBe(true);
      expect(w.find('#compra-cantidad').element.value).toBe('3');
      expect(w.find('#compra-costo').element.value).toBe('5');
    }
    expect(toastMsg).toHaveBeenCalledWith(
      'No se pudo actualizar el precio de venta: precio debe ser > 0.',
      'bad',
      '',
      null
    );
    expect(w.text()).toContain('$200.00');
    w.unmount();
  });

  it('cancelar la edición no cambia el precio ni la compra tecleada', async () => {
    const w = await montarComprasConProducto();
    await w.find('#compra-cantidad').setValue('3');
    await w.find('#compra-costo').setValue('5');
    await botonConTexto(w, 'Modificar precio de venta').trigger('click');
    await flushPromises();
    await w.find('#compra-precio-venta').setValue('999');
    await botonConTexto(w, 'Cancelar edición de precio').trigger('click');
    await flushPromises();
    expect((await db.productos.get('p1')).precio).toBe(200);
    expect(w.find('#compra-cantidad').element.value).toBe('3');
    expect(w.find('#compra-costo').element.value).toBe('5');
    expect(w.text()).toContain('$200.00');
    w.unmount();
  });
});
