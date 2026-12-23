/**
 * Pedido de Alain (2026-12-23): Inventario abre con «Con existencia».
 * Los demás filtros a un toque y buscar encuentra también agotados.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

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
    DialogContent: { name: 'DialogContent', template: '<div role="dialog"><slot /></div>' },
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

import { db } from '../src/db';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useUIStore } from '../src/stores/useUIStore';
import AppIcon from '../src/components/AppIcon.vue';
import InventarioView from '../src/views/InventarioView.vue';

beforeEach(async () => {
  setActivePinia(createPinia());
  await db.delete();
  await db.open();
  await db.productos.bulkPut([
    { id: 'p1', nombre: 'Arroz con stock', precio: 100, archivado: false },
    { id: 'p2', nombre: 'Frijol agotado', precio: 80, archivado: false },
  ]);
  await db.lotes.put({
    id: 'l1',
    productoId: 'p1',
    cantidadInicial: 10,
    cantidadVendida: 0,
    costo: 60,
    fecha: '2026-12-23T10:00:00.000Z',
  });
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
});

function montar() {
  return mount(InventarioView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
}
function botonFiltro(w, texto) {
  return w.findAll('.chart-toggle button').filter((b) => b.text().trim() === texto)[0];
}

describe('Inventario: filtro por defecto «Con existencia»', () => {
  it('al entrar abre con Con existencia y el agotado no sale', async () => {
    const w = montar();
    await flushPromises();
    expect(useUIStore().filtroStock).toBe('con-existencia');
    expect(botonFiltro(w, 'Con existencia').classes()).toContain('activo');
    expect(w.text()).toContain('Arroz con stock');
    expect(w.text()).not.toContain('Frijol agotado');
    w.unmount();
  });

  it('cambiar a Agotados y a Todos sigue a un toque', async () => {
    const w = montar();
    await flushPromises();
    await botonFiltro(w, 'Agotados').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Frijol agotado');
    expect(w.text()).not.toContain('Arroz con stock');
    await botonFiltro(w, 'Todos').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Frijol agotado');
    expect(w.text()).toContain('Arroz con stock');
    w.unmount();
  });

  it('buscar un agotado con Con existencia puesto lo encuentra', async () => {
    const w = montar();
    await flushPromises();
    await w.find('#busq-prod').setValue('frijol');
    await flushPromises();
    expect(w.text()).toContain('Frijol agotado');
    expect(w.text()).toContain('Buscando en todo el inventario');
    expect(w.text()).not.toContain('Sin productos que coincidan');
    w.unmount();
  });

  it('la alerta de Inicio (agotados desde fuera) no se pisa al entrar', async () => {
    useUIStore().setFiltroStock('agotados', true);
    const w = montar();
    await flushPromises();
    expect(useUIStore().filtroStock).toBe('agotados');
    expect(w.text()).toContain('Frijol agotado');
    w.unmount();
  });
});
