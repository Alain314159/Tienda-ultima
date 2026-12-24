/**
 * P3 revisión salida a errores: ListaAbonosFiado en Clientes con
 * permitir-corregir apagado en variante empleado, como en Fiados.
 * La llave de cuentas se mockea encendida solo en este archivo
 * (en la app va apagada, ADR-0015, y la variante no existe).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

import { db } from '../src/db';
import { useClientesStore } from '../src/stores/useClientesStore';
import { useFiadosStore } from '../src/stores/useFiadosStore';
import AppIcon from '../src/components/AppIcon.vue';
import ClientesView from '../src/views/ClientesView.vue';

beforeEach(async () => {
  setActivePinia(createPinia());
  document.body.innerHTML = '';
  await Promise.all([db.clientes.clear(), db.fiados.clear(), db.movCaja.clear(), db.config.clear()]);
  const ahora = new Date().toISOString();
  await db.clientes.put({ id: 'c1', nombre: 'María', telefono: '', notas: '', creadoEn: ahora });
  await db.fiados.put({
    id: 'f1',
    ventaId: 'v1',
    cliente: 'María',
    clienteId: 'c1',
    total: 1000,
    abonado: 400,
    saldoPendiente: 600,
    fechaVenta: ahora,
    fechaVencimiento: null,
    estado: 'pendiente',
    abonos: [{ id: 'ab1', fecha: ahora, monto: 400, movId: 'mc1', nota: '' }],
  });
  await useClientesStore().cargarClientes();
  await useFiadosStore().cargarFiados();
});

async function montarFicha(props = {}) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/clientes', name: 'clientes', component: ClientesView },
      { path: '/clientes/:id', name: 'clientes-detalle', component: ClientesView },
    ],
  });
  await router.push('/clientes/c1');
  await router.isReady();
  const w = mount(ClientesView, {
    props: { id: 'c1', ...props },
    attachTo: document.body,
    global: { components: { Icon: AppIcon }, plugins: [router], stubs: { teleport: true } },
  });
  await flushPromises();
  await vi.waitFor(() => expect(w.text()).toContain('Historial de fiados'));
  const ver = w.findAll('button').find((b) => (b.attributes('title') || '').includes('Ver abonos'));
  if (ver) {
    await ver.trigger('click');
    await flushPromises();
  }
  return w;
}

describe('Clientes: corregir abono según variante', () => {
  it('variante empleado no ofrece Corregir en la ficha', async () => {
    const w = await montarFicha({ varianteEmpleado: true });
    expect(w.text()).toContain('$400.00');
    expect(w.findAll('button').filter((b) => b.attributes('title') === 'Corregir')).toHaveLength(0);
    w.unmount();
  });

  it('dueño sí ofrece Corregir en la ficha', async () => {
    const w = await montarFicha();
    expect(w.findAll('button').filter((b) => b.attributes('title') === 'Corregir').length).toBeGreaterThan(0);
    w.unmount();
  });
});
