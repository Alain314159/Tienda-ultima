/**
 * UX sin decisión (2026-12-22): comportamiento, no texto de pantalla.
 * Gasto corto, merma con buscador, producto corto, Inventario diario,
 * Ajustes con Mantenimiento al fondo, Hoy en Inicio, repetir
 * compra/gasto, puerta de dinero inicial y fiado segmentado.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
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
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), currentRoute: { value: { name: 'x', query: {} } } }),
  useRoute: () => ({ hash: '', query: {} }),
}));

import { db } from '../src/db';
import { hoyLocal, inicioDiaLocal } from '../src/utils/fecha';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import AppIcon from '../src/components/AppIcon.vue';
import GastoForm from '../src/components/GastoForm.vue';
import MermaAjuste from '../src/components/MermaAjuste.vue';
import AjustesModal from '../src/components/AjustesModal.vue';
import DashboardView from '../src/views/DashboardView.vue';
import InventarioView from '../src/views/InventarioView.vue';
import ComprasView from '../src/views/ComprasView.vue';
import VentasView from '../src/views/VentasView.vue';

const montar = (c) => mount(c, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
const boton = (w, texto) => w.findAll('button').filter((b) => b.text().includes(texto))[0];
async function esperar(cond, ms = 8000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  localStorage.clear();
  await Promise.all(
    [
      'productos',
      'lotes',
      'ventas',
      'compras',
      'ajustes',
      'arqueos',
      'movCaja',
      'cierres',
      'capital',
      'retiros',
      'socios',
      'distribuciones',
      'gastos',
      'asientos',
      'fiados',
      'clientes',
      'turnos',
      'config',
      'cambios',
    ].map((t) => db.table(t).clear())
  );
  const cfg = useConfigStore();
  cfg.cfg.capitalInicial = 1000;
  cfg.cfg.periodoInicio = inicioDiaLocal('2026-09-01').toISOString();
});

describe('1. gasto corto', () => {
  it('concepto + monto registra sin categoría (queda Otros) y sale de caja', async () => {
    const w = montar(GastoForm);
    await flushPromises();
    await w.find('#gasto-concepto').setValue('Bolsas');
    await w.find('#gasto-monto').setValue('50');
    await boton(w, 'Registrar gasto').trigger('click');
    await esperar(() => useGastosStore().gastos.length === 1);
    const g = (await db.gastos.toArray())[0];
    expect(g.categoria).toBe('Otros');
    expect(g.metodoPago).toBe('efectivo');
    expect(g.saleDeCaja).toBe(true);
    expect(await db.movCaja.count()).toBe(1);
    w.unmount();
  });

  it('repetir gasto precarga editable y crea uno nuevo con fecha de hoy', async () => {
    await db.gastos.put({
      id: 'g1',
      fecha: '2026-10-01T12:00:00.000Z',
      categoria: 'Luz',
      concepto: 'Recibo',
      monto: 80,
      nota: '',
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: null,
    });
    await useGastosStore().cargarGastos();
    const w = montar(GastoForm);
    await flushPromises();
    w.vm.repetirGasto('g1');
    await flushPromises();
    expect(w.find('#gasto-concepto').element.value).toBe('Recibo');
    await w.find('#gasto-monto').setValue('90');
    await boton(w, 'Registrar gasto').trigger('click');
    await esperar(() => useGastosStore().gastos.length === 2);
    const nuevo = useGastosStore().gastos.find((g) => g.id !== 'g1');
    expect(nuevo.monto).toBe(90);
    expect(nuevo.fecha.slice(0, 10)).toBe(new Date().toISOString().slice(0, 10));
    w.unmount();
  });
});

describe('2. merma/ajuste con buscador', () => {
  it('buscar, Quitar con motivo por defecto y confirmación de una frase', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Café', precio: 100, unidad: 'und', archivado: false, stockMinimo: 1 });
    await db.lotes.put({
      id: 'l1',
      compraId: 'c1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 10,
      fecha: '2026-10-01T10:00:00.000Z',
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useAjustesStore().cargarAjustes();
    const w = montar(MermaAjuste);
    await flushPromises();
    expect(w.find('#ajuste-motivo').element.value).toBe('merma');
    expect(w.findAll('option').map((o) => o.text())).not.toContain('Vencimiento');
    await w.find('#busq-ajuste').setValue('cafe');
    await w.find('#busq-ajuste').trigger('click');
    await flushPromises();
    await w.find('.drop-item').trigger('click');
    await w.find('#ajuste-cantidad').setValue('3');
    await boton(w, 'Registrar ajuste').trigger('click');
    await flushPromises();
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.msg).not.toContain('\n');
    expect(ui.confirm.msg).toContain('pérdida');
    ui.okConfirm();
    await esperar(() => useAjustesStore().ajustes.length === 1);
    expect(useAjustesStore().ajustes[0].cantidad).toBe(-3);
    expect(useAjustesStore().ajustes[0].motivo).toBe('merma');
    expect(useProductosStore().stock('p1')).toBe(7);
    w.unmount();
  });
});

describe('3+4. producto corto e Inventario diario', () => {
  it('crear pide nombre/precio/favorito con el resto plegado y nace sin stock', async () => {
    await db.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 5,
      cantidadVendida: 0,
      costo: 60,
      fecha: new Date().toISOString(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const w = montar(InventarioView);
    await flushPromises();
    await boton(w, 'Crear producto').trigger('click');
    await flushPromises();
    const detalles = w.findAll('details').filter((d) => d.text().includes('Más datos'));
    expect(detalles.length).toBeGreaterThan(0);
    expect(detalles[0].element.open).toBe(false);
    await w.find('#prod-nombre').setValue('Arroz');
    await w.find('#prod-precio').setValue('250');
    await w.find('#prod-favorito').setValue(true);
    await boton(w, 'Guardar').trigger('click');
    await esperar(() => useProductosStore().productos.length === 1);
    const p = useProductosStore().productos[0];
    expect(p.favorito).toBe(true);
    expect(useProductosStore().stock(p.id)).toBe(0);
    w.unmount();
  });

  it('precio editable en un campo de la fila y CSV/compartir en el menú plegado', async () => {
    await db.productos.put({
      id: 'p1',
      nombre: 'Aceite',
      precio: 100,
      unidad: 'und',
      archivado: false,
      stockMinimo: 1,
    });
    await db.lotes.put({
      id: 'l-aceite',
      productoId: 'p1',
      cantidadInicial: 5,
      cantidadVendida: 0,
      costo: 60,
      fecha: new Date().toISOString(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const w = montar(InventarioView);
    await flushPromises();
    const menu = w.findAll('details').filter((d) => d.text().includes('Más acciones'))[0];
    expect(menu.text()).toContain('Exportar CSV');
    expect(menu.text()).toContain('Compartir precios');
    await w.find('.inv-head').trigger('click');
    await flushPromises();
    await w.find('#precio-p1').setValue('130');
    await boton(w, 'Guardar precio').trigger('click');
    await esperar(() => useProductosStore().productos[0].precio === 130);
    w.unmount();
  });
});

describe('5. Ajustes: Mantenimiento al fondo', () => {
  it('Borrar no está en el menú principal y sí dentro de Mantenimiento', async () => {
    const ui = useUIStore();
    ui.ajustesAbierto = true;
    const w = montar(AjustesModal);
    await flushPromises();
    const filas = w.findAll('.ajustes-menu-row');
    expect(filas[0].text()).toContain('Mi tienda');
    expect(filas[filas.length - 1].text()).toContain('Mantenimiento');
    expect(w.find('[data-accion="borrar-todo"]').exists()).toBe(false);
    await w.find('[data-menu="mantenimiento"]').trigger('click');
    await flushPromises();
    expect(w.find('[data-accion="borrar-todo"]').exists()).toBe(true);
    expect(w.text()).toContain('Almacenamiento local');
    expect(w.text()).toContain('Actualizaciones');
    w.unmount();
  });
});

describe('6+8. Inicio: hoy y puerta de dinero', () => {
  it('resumen de hoy con ventas, gastos, abonos, vencen hoy y arqueo', async () => {
    const hoy = new Date().toISOString();
    await db.ventas.put({ id: 'v1', fecha: hoy, total: 200, ganancia: 50, metodoPago: 'efectivo', items: [] });
    await db.gastos.put({ id: 'g1', fecha: hoy, categoria: 'Luz', concepto: 'Recibo', monto: 30 });
    await db.fiados.put({
      id: 'f1',
      ventaId: 'v0',
      cliente: 'Ana',
      total: 100,
      abonado: 40,
      saldoPendiente: 60,
      fechaVenta: hoy,
      fechaVencimiento: hoyLocal(),
      estado: 'pendiente',
      abonos: [{ id: 'ab1', fecha: hoy, monto: 40 }],
    });
    const w = montar(DashboardView);
    await esperar(() => w.text().includes('Ventas de hoy') && w.text().includes('200'));
    const t = w.text();
    expect(t).toContain('Ganancia de hoy');
    expect(t).toContain('Efectivo en caja');
    expect(t).toContain('Fiados que vencen hoy');
    expect(t).toContain('Arqueo de hoy');
    expect(t).toContain('Sin hacer');
    w.unmount();
  });

  it('caja a 0 sin movimientos pregunta con cuánto empieza y lo registra como aporte del dueño', async () => {
    useConfigStore().cfg.capitalInicial = 0;
    const w = montar(DashboardView);
    await esperar(() => w.text().includes('Efectivo inicial en caja'));
    await w.find('#dinero-inicial').setValue('500');
    await boton(w, 'Registrar efectivo inicial').trigger('click');
    await esperar(() => useCapitalStore().capital.length === 1);
    const aporte = useCapitalStore().capital[0];
    expect(aporte.monto).toBe(500);
    expect(aporte.socioId).toBeNull();
    w.unmount();
  });
});

describe('7+8. Compras: repetir y meter dinero', () => {
  it('repetir precarga y el bloqueo de caja ofrece meter dinero sin perder la compra', async () => {
    useConfigStore().cfg.capitalInicial = 0;
    await db.productos.put({
      id: 'p1',
      nombre: 'Aceite',
      precio: 200,
      unidad: 'und',
      archivado: false,
      stockMinimo: 1,
    });
    await db.compras.put({
      id: 'c1',
      fecha: '2026-10-01T10:00:00.000Z',
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidad: 2,
      costo: 50,
      total: 100,
      anulada: false,
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useComprasStore().cargarCompras();
    await useCajaStore().cargarMovCaja();
    const w = montar(ComprasView);
    await flushPromises();
    await boton(w, 'Repetir').trigger('click');
    await flushPromises();
    expect(w.find('#compra-cantidad').element.value).toBe('2');
    expect(w.find('#compra-costo').element.value).toBe('50');
    await boton(w, 'Registrar compra').trigger('click');
    await esperar(() => w.text().includes('Añadir inversión ahora'));
    expect(w.find('#meter-dinero-monto').element.value).toBe('200'); // cuesta 100 y la caja está en -100 por la compra sembrada
    await boton(w, 'Añadir inversión ahora').trigger('click');
    await esperar(() => useCapitalStore().capital.length === 1);
    expect(w.find('#compra-cantidad').element.value).toBe('2');
    await boton(w, 'Registrar compra').trigger('click');
    await esperar(() => useComprasStore().compras.length === 2);
    w.unmount();
  });
});

describe('9. fiado segmentado', () => {
  it('botones Efectivo/Fiado y vencimiento plegado', async () => {
    await db.productos.put({
      id: 'p1',
      nombre: 'Aceite',
      precio: 200,
      unidad: 'und',
      archivado: false,
      stockMinimo: 1,
    });
    await db.lotes.put({
      id: 'l1',
      compraId: 'c1',
      productoId: 'p1',
      cantidadInicial: 5,
      cantidadVendida: 0,
      costo: 100,
      fecha: '2026-10-01T10:00:00.000Z',
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useVentasStore().cargarVentas();
    const w = montar(VentasView);
    await flushPromises();
    const input = w.find('input[placeholder="Buscar producto por nombre o código..."]');
    await input.setValue('aceite');
    await input.trigger('click');
    await flushPromises();
    const item = w.findAll('.drop-item').filter((b) => b.text().includes('Aceite'))[0];
    expect(item, 'producto en el buscador').toBeTruthy();
    await item.trigger('click');
    await flushPromises();
    const cobrar = boton(w, 'Cobrar venta');
    expect(cobrar, 'botón de cobrar').toBeTruthy();
    await cobrar.trigger('click');
    await flushPromises();
    expect(w.find('#cobro-metodo').exists()).toBe(false);
    const fiado = w.find('[data-metodo="fiado"]');
    expect(fiado.exists()).toBe(true);
    await fiado.trigger('click');
    await flushPromises();
    expect(fiado.attributes('aria-pressed')).toBe('true');
    const venc = w.findAll('details').filter((d) => d.text().includes('vencimiento'))[0];
    expect(venc.element.open).toBe(false);
    w.unmount();
  });
});
