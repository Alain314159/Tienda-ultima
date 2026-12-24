/**
 * Tests de la oleada P1-C (ventas, UX y accesibilidad):
 * - Historial de ventas: búsqueda por fecha y por total
 * - Sobrante/merma con costo 0: confirmación explícita
 * - Elementos clicables con role/tabindex/teclado
 * - Modal de cobro como diálogo accesible (role, autofocus, pie fijo)
 * - Botón atrás: umbrales + cobro con datos tecleados
 * - Calculadora de billetes: denominaciones 1 y 5
 * - Errores en lenguaje claro (mensajeErrorClaro)
 * - Cuadre que se regenera al cambiar de período + Libro diario filtrable
 * - Toast con «Deshacer» tras limpiar el carrito
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';

// Patrón del repo (ver tests/cuadre.test.js): el vi.mock de setup.js no
// llega a los archivos de test; cada archivo que espía toastMsg lo
// declara aquí.
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { mensajeErrorClaro } from '../src/utils/errorClaro';
import { teclaActiva } from '../src/utils/teclado';
import { useCobro } from '../src/composables/useCobro';
import { useCuadre } from '../src/composables/useCuadre';
import { useUIStore } from '../src/stores/useUIStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { toastMsg } from '../src/utils/toast';
import { fmtFH } from '../src/utils/formato';
import { inicioDiaLocal } from '../src/utils/fecha';
import AppIcon from '../src/components/AppIcon.vue';
import VentasView from '../src/views/VentasView.vue';
import MermaAjuste from '../src/components/MermaAjuste.vue';
import ResumenesView from '../src/views/ResumenesView.vue';

// ResumenesView navega con useRoute (?turno=) — mock sin query.
const mockPush = vi.fn();
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mockPush, replace: vi.fn(), currentRoute: { value: { name: 'resumenes' } } }),
  useRoute: () => ({ hash: '', query: {} }),
}));

const AHORA = () => new Date().toISOString();
const AYER = () => new Date(Date.now() - 86400000).toISOString();

async function limpiarTodo() {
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
      'pasivos',
      'auditorias',
      'config',
      'cambios',
      'descartes',
      'syncMeta',
    ].map((t) => db.table(t).clear())
  );
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  localStorage.clear();
  await limpiarTodo();
});

// ============================================================
// 8. Errores en lenguaje claro
// ============================================================
describe('mensajeErrorClaro', () => {
  it('traduce el timeout del watchdog', () => {
    expect(mensajeErrorClaro(new Error('Operacion "venta" tardo mas de 15s. Puede haber quedado a medias.'))).toContain(
      'tardó demasiado'
    );
  });

  it('traduce archivo inválido y JSON roto', () => {
    expect(mensajeErrorClaro(new Error('Archivo invalido'))).toContain('no es un respaldo válido');
    expect(mensajeErrorClaro(new SyntaxError('Unexpected token < in JSON at position 0'))).toContain('no se pudo leer');
  });

  it('traduce falta de espacio y base no disponible', () => {
    expect(mensajeErrorClaro(new Error('QuotaExceededError: The quota has been exceeded.'))).toContain(
      'No hay espacio suficiente'
    );
    expect(mensajeErrorClaro(new Error('DatabaseClosedError: db closed'))).toContain(
      'base de datos no está disponible'
    );
  });

  it('traduce errores de red y deja pasar el español claro', () => {
    expect(mensajeErrorClaro(new Error('Failed to fetch'))).toContain('No hay conexión');
    expect(mensajeErrorClaro(new Error('El stock de "Pan" cambió mientras se procesaba la operación.'))).toContain(
      'El stock de "Pan" cambió'
    );
    expect(mensajeErrorClaro(new Error('La venta ya está anulada'))).toBe('La venta ya está anulada');
  });

  it('lo técnico desconocido va al genérico, sin volcar el original', () => {
    const msg = mensajeErrorClaro(new TypeError("Cannot read properties of undefined (reading 'x')"));
    expect(msg).toBe('No se pudo completar la operación. Inténtalo de nuevo.');
    expect(mensajeErrorClaro(new Error(''))).toBe('No se pudo completar la operación. Inténtalo de nuevo.');
  });
});

// ============================================================
// 3. Teclado en elementos clicables
// ============================================================
describe('teclaActiva', () => {
  it('Enter y Espacio disparan la acción; otras teclas no', () => {
    const fn = vi.fn();
    const enter = new KeyboardEvent('keydown', { key: 'Enter' });
    teclaActiva(enter, fn);
    expect(fn).toHaveBeenCalledTimes(1);
    const espacio = new KeyboardEvent('keydown', { key: ' ', cancelable: true });
    teclaActiva(espacio, fn);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(espacio.defaultPrevented).toBe(true);
    teclaActiva(new KeyboardEvent('keydown', { key: 'a' }), fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

// ============================================================
// 6. Calculadora de billetes: denominaciones 1 y 5
// ============================================================
describe('useCobro: denominaciones', () => {
  it('incluye monedas de 1 y 5 y el conteo las suma', async () => {
    const { denominaciones, cobroModal, calcBilletes } = useCobro();
    expect(denominaciones).toEqual([1, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]);
    cobroModal.total = 100;
    cobroModal.billetes = { 5: 2, 1: 3 }; // 10 + 3 = 13
    calcBilletes();
    expect(cobroModal.totalContado).toBe(13);
    expect(cobroModal.falta).toBe(87);
  });
});

// ============================================================
// 5. Cerrar cobro con datos tecleados
// ============================================================
describe('ui.cerrarCobro', () => {
  it('sin datos cierra directo; con datos pide confirmación', async () => {
    const ui = useUIStore();
    ui.cobroAbierto = true;
    ui.cobroConDatos = false;
    ui.cerrarCobro();
    expect(ui.cobroAbierto).toBe(false);
    expect(ui.confirm.activo).toBe(false);

    ui.cobroAbierto = true;
    ui.cobroConDatos = true;
    ui.cerrarCobro();
    expect(ui.cobroAbierto).toBe(true);
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toContain('Descartar cobro');
    ui.okConfirm();
    expect(ui.cobroAbierto).toBe(false);
  });

  it('useCobro marca cobroConDatos al teclear recibido y lo resetea al cerrar', async () => {
    const ui = useUIStore();
    const { cobroModal } = useCobro();
    ui.cobroAbierto = true;
    cobroModal.recibido = '100';
    await nextTick();
    expect(ui.cobroConDatos).toBe(true);
    cobroModal.recibido = '';
    cobroModal.totalContado = 0;
    await nextTick();
    expect(ui.cobroConDatos).toBe(false);
    cobroModal.recibido = '50';
    await nextTick();
    expect(ui.cobroConDatos).toBe(true);
    ui.cobroAbierto = false;
    await nextTick();
    expect(ui.cobroConDatos).toBe(false);
  });
});

// ============================================================
// 1. Historial de ventas: fecha y total + 3. grupos del historial
// ============================================================
describe('VentasView: historial busca por fecha y total', () => {
  async function montarVentas() {
    const w = mount(VentasView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    return w;
  }

  async function sembrar() {
    await db.productos.put({ id: 'p1', nombre: 'Pan', precio: 1234, archivado: false, stockMinimo: 5 });
    await db.productos.put({ id: 'p2', nombre: 'Leche', precio: 50, archivado: false, stockMinimo: 5 });
    await db.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 10,
      fecha: AHORA(),
    });
    await db.lotes.put({
      id: 'l2',
      productoId: 'p2',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 10,
      fecha: AHORA(),
    });
    await db.ventas.put({
      id: 'v1',
      fecha: AHORA(),
      items: [{ productoId: 'p1', nombre: 'Pan', cantidad: 1, precio: 1234, costo: 10, ganancia: 1224 }],
      total: 1234,
      ganancia: 1224,
      anulada: false,
    });
    await db.ventas.put({
      id: 'v2',
      fecha: AYER(),
      items: [{ productoId: 'p2', nombre: 'Leche', cantidad: 1, precio: 50, costo: 10, ganancia: 40 }],
      total: 50,
      ganancia: 40,
      anulada: false,
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useVentasStore().cargarVentas();
  }

  it('por total (con formato y crudo) y por fecha', async () => {
    await sembrar();
    const w = await montarVentas();
    const input = w.find('#busq-hist-ventas');
    // (#7, lote N1: la fila «Más vendidos» de arriba también muestra
    // nombres de productos; el filtro del historial solo se comprueba
    // dentro de la tarjeta del historial, no en toda la vista)
    const historial = () => w.findAll('.card').filter((c) => c.text().includes('Historial de ventas'))[0];

    await input.setValue('1234');
    await flushPromises();
    expect(w.text()).toContain('Pan');
    expect(historial().text()).not.toContain('Leche');

    await input.setValue('1,234');
    await flushPromises();
    expect(w.text()).toContain('Pan');

    // Fecha de ayer (la venta de Leche): solo ella pasa el filtro; está
    // en el grupo cerrado «Anteriores», colapsado hasta expandirlo.
    const fechaAyer = fmtFH(AYER()).split(' ')[0];
    await input.setValue(fechaAyer);
    await flushPromises();
    expect(historial().text()).not.toContain('Pan');
    expect(w.text()).toContain('Anteriores al primer cierre');
    w.unmount();
  });

  it('grupo cerrado del historial: role=button; al buscar se abre solo y Enter lo cierra y reabre', async () => {
    await sembrar();
    const w = await montarVentas();
    const input = w.find('#busq-hist-ventas');
    await input.setValue('leche');
    await flushPromises();
    const grupo = w.find('.hist-head-click');
    expect(grupo.exists()).toBe(true);
    expect(grupo.attributes('role')).toBe('button');
    expect(grupo.attributes('tabindex')).toBe('0');
    // Oleada historial (2026-12-24): buscar recorre todo el historial
    // y los períodos cerrados con coincidencias se abren al terminar,
    // sin tocar nada: la coincidencia se ve directamente.
    expect(grupo.attributes('aria-expanded')).toBe('true');
    const historial = () => w.findAll('.card').filter((c) => c.text().includes('Historial de ventas'))[0];
    expect(historial().text()).toContain('Leche');
    await grupo.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(grupo.attributes('aria-expanded')).toBe('false');
    expect(historial().text()).not.toContain('Leche');
    await grupo.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(grupo.attributes('aria-expanded')).toBe('true');
    expect(historial().text()).toContain('Leche');
    w.unmount();
  });

  it('resultado del buscador: role=button y Enter agrega al carrito', async () => {
    await sembrar();
    const w = await montarVentas();
    const input = w.find('input[placeholder="Buscar producto por nombre o código..."]');
    await input.trigger('focus');
    await input.setValue('pan');
    await flushPromises();
    const item = w.find('.drop-item');
    expect(item.exists()).toBe(true);
    expect(item.attributes('role')).toBe('button');
    expect(item.attributes('tabindex')).toBe('0');
    await item.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(useVentasStore().carrito).toHaveLength(1);
    expect(useVentasStore().carrito[0].nombre).toBe('Pan');
    w.unmount();
  });
});

// ============================================================
// 10. Deshacer tras limpiar el carrito
// ============================================================
describe('VentasView: deshacer limpiar carrito', () => {
  it('el toast ofrece Deshacer y restaura el carrito', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Pan', precio: 25, archivado: false, stockMinimo: 5 });
    await db.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 10,
      fecha: AHORA(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p1', nombre: 'Pan', cant: 2, precio: '25', unidad: 'und' }];

    const w = mount(VentasView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    const btn = w.findAll('button').filter((b) => b.text().includes('Limpiar carrito'));
    expect(btn.length).toBeGreaterThan(0);
    await btn[0].trigger('click');
    await flushPromises();
    expect(useUIStore().confirm.activo).toBe(true);
    useUIStore().okConfirm();
    await flushPromises();
    expect(ventas.carrito).toHaveLength(0);

    const llamada = toastMsg.mock.calls.find((c) => c[0] === 'Carrito vaciado');
    expect(llamada).toBeDefined();
    expect(llamada[2]).toBe('Deshacer');
    expect(typeof llamada[3]).toBe('function');
    llamada[3]();
    expect(ventas.carrito).toHaveLength(1);
    expect(ventas.carrito[0].nombre).toBe('Pan');
    expect(ventas.carrito[0].cant).toBe(2);
    w.unmount();
  });
});

// ============================================================
// 4. Modal de cobro como diálogo accesible
// ============================================================
describe('VentasView: modal de cobro accesible', () => {
  it('role=dialog, aria-modal, pie fijo y foco en el diálogo (teclado solo al tocar recibido)', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Pan', precio: 25, archivado: false, stockMinimo: 5 });
    await db.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 10,
      fecha: AHORA(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    useVentasStore().carrito = [{ productoId: 'p1', nombre: 'Pan', cant: 1, precio: '25', unidad: 'und' }];

    const w = mount(VentasView, {
      attachTo: document.body,
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    useUIStore().cobroAbierto = true;
    await flushPromises();
    await new Promise((r) => setTimeout(r, 50));
    await flushPromises();

    const box = w.find('.modal-box');
    expect(box.attributes('role')).toBe('dialog');
    expect(box.attributes('aria-modal')).toBe('true');
    expect(box.attributes('aria-label')).toBe('Cobrar venta');
    const pie = w.find('.cobro-pie');
    expect(pie.exists()).toBe(true);
    expect(pie.text()).toContain('Confirmar pago');
    // Oleada 1 ventas: el foco va al diálogo, no al campo (el teclado
    // solo sale al tocar «Dinero recibido»; los chips son el camino).
    expect(document.activeElement?.classList.contains('cobro-box')).toBe(true);
    expect(document.activeElement?.id).not.toBe('cobro-recibido');
    w.unmount();
    document.body.innerHTML = '';
  });
});

// ============================================================
// 2. Sobrante/merma con costo 0: confirmación explícita
// ============================================================
describe('MermaAjuste: costo 0 exige confirmación explícita', () => {
  async function montar() {
    const w = mount(MermaAjuste, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    return w;
  }

  async function llenar(w, { productoId, cantidad, motivo, costoSobrante } = {}) {
    if (productoId) {
      const prod = await db.productos.get(productoId);
      const buscador = w.find('#busq-ajuste');
      if (buscador.exists()) {
        await buscador.setValue(prod?.nombre || '');
        await buscador.trigger('click');
        await flushPromises();
        const item = w.findAll('.drop-item').filter((d) => d.text().includes(prod?.nombre || ''))[0];
        if (item) await item.trigger('click');
        await flushPromises();
      }
    } else if (productoId === '') {
      const cambiar = w.findAll('button').filter((b) => b.text().trim() === 'Cambiar')[0];
      if (cambiar) await cambiar.trigger('click');
      await flushPromises();
    }
    if (cantidad !== undefined) {
      const esSobrante = String(cantidad).trim().startsWith('+') || Number(cantidad) > 0;
      const tipoBtn = w
        .findAll('button')
        .filter((b) => b.text().includes(esSobrante ? 'Añadir (sobrante)' : 'Quitar (merma)'))[0];
      if (tipoBtn) await tipoBtn.trigger('click');
      await w.find('#ajuste-cantidad').setValue(String(cantidad).replace(/^[+-]/, ''));
    }
    if (motivo) await w.find('#ajuste-motivo').setValue(motivo);
    if (costoSobrante !== undefined && w.find('#ajuste-costo').exists()) {
      await w.find('#ajuste-costo').setValue(costoSobrante);
    }
  }

  it('sobrante con costo vacío (0) abre confirmación «con costo 0»', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, archivado: false, stockMinimo: 5 });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useAjustesStore().cargarAjustes();
    const w = await montar();
    await llenar(w, { productoId: 'p1', cantidad: '+2', motivo: 'sobrante', costoSobrante: '' });
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Registrar ajuste'))[0]
      .trigger('click');
    await flushPromises();
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toBe('Confirmar ajuste con costo 0');
    expect(ui.confirm.msg).toContain('sin costo');
    ui.confirm.activo = false;
    w.unmount();
  });

  it('merma sobre lote de costo 0 avisa pérdida $0', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, archivado: false, stockMinimo: 5 });
    await db.lotes.put({
      id: 'l0',
      productoId: 'p1',
      cantidadInicial: 5,
      cantidadVendida: 0,
      costo: 0,
      fecha: AHORA(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useAjustesStore().cargarAjustes();
    const w = await montar();
    await llenar(w, { productoId: 'p1', cantidad: '-1', motivo: 'merma' });
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Registrar ajuste'))[0]
      .trigger('click');
    await flushPromises();
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toBe('Confirmar ajuste con costo 0');
    expect(ui.confirm.msg).toContain('pérdida de');
    ui.confirm.activo = false;
    w.unmount();
  });

  it('sobrante con costo > 0 keeps el título normal', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, archivado: false, stockMinimo: 5 });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useAjustesStore().cargarAjustes();
    const w = await montar();
    await llenar(w, { productoId: 'p1', cantidad: '+2', motivo: 'sobrante', costoSobrante: '10' });
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Registrar ajuste'))[0]
      .trigger('click');
    await flushPromises();
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toBe('Confirmar ajuste de inventario');
    expect(ui.confirm.msg).not.toContain('sin costo');
    ui.confirm.activo = false;
    w.unmount();
  });
});

// ============================================================
// 9. Cuadre que se regenera + Libro diario filtrable
// ============================================================
describe('useCuadre: regeneración al cambiar de período', () => {
  function semillar() {
    useProductosStore().productos = [{ id: 'p_1', nombre: 'Prod A', precio: 15, archivado: false }];
    useLotesStore().lotes = [
      { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 6, costo: 10, fecha: AHORA() },
    ];
    useVentasStore().ventas = [
      {
        id: 'v_1',
        fecha: AHORA(),
        items: [
          {
            productoId: 'p_1',
            nombre: 'Prod A',
            cantidad: 6,
            precio: 15,
            costo: 60,
            ganancia: 30,
            lotesUsados: [{ loteId: 'l_1', cantidad: 6, costo: 10 }],
          },
        ],
        total: 90,
        ganancia: 30,
        anulada: false,
      },
    ];
    useComprasStore().compras = [];
    useAjustesStore().ajustes = [];
    useGastosStore().gastos = [];
  }

  it('setHoy genera el cuadre sin pulsar Generar', async () => {
    semillar();
    const { rep, setHoy } = useCuadre();
    expect(rep.resultado).toBeNull();
    setHoy();
    expect(rep.resultado).not.toBeNull();
    expect(rep.resultado.numVentas).toBe(1);
    expect(rep.resultado.ingresos).toBe(90);
  });

  it('regenerarCuadre no hace nada si aún no hay cuadre', async () => {
    semillar();
    const { rep, regenerarCuadre } = useCuadre();
    regenerarCuadre();
    expect(rep.resultado).toBeNull();
  });

  it('regenerarCuadre actualiza el cuadre ya generado', async () => {
    semillar();
    const { rep, setHoy, regenerarCuadre } = useCuadre();
    setHoy();
    expect(rep.resultado.ingresos).toBe(90);
    useVentasStore().ventas = [];
    regenerarCuadre();
    expect(rep.resultado.ingresos).toBe(0);
    expect(rep.resultado.numVentas).toBe(0);
  });
});

describe('ResumenesView: Libro diario filtrable por período (HITO 2: movido de la vieja Reportes)', () => {
  async function montar() {
    const w = mount(ResumenesView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    await new Promise((r) => setTimeout(r, 200));
    await flushPromises();
    // El Libro diario es expandible (HITO 2)
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Ver diagnóstico'))[0]
      .trigger('click');
    await flushPromises();
    return w;
  }

  async function sembrar() {
    const config = useConfigStore();
    config.cfg.capitalInicial = 1000;
    config.cfg.periodoInicio = inicioDiaLocal('2026-09-01').toISOString();
    await db.config.put({
      key: 'cfg',
      value: { capitalInicial: 1000, periodoInicio: inicioDiaLocal('2026-09-01').toISOString() },
    });
    // HITO 2: ResumenesView regenera los asientos al entrar (E9), así que
    // las ventas se siembran como FUENTE (no como asientos sueltos: la
    // regeneración los borraría). Octubre $100 y noviembre $200.
    await db.ventas.bulkPut([
      {
        id: 'v_oct',
        fecha: '2026-10-01T10:00:00.000Z',
        items: [{ productoId: 'p_1', nombre: 'A', cantidad: 1, precio: 100, costo: 40, ganancia: 60, lotesUsados: [] }],
        total: 100,
        ganancia: 60,
        anulada: false,
      },
      {
        id: 'v_nov',
        fecha: '2026-11-15T10:00:00.000Z',
        items: [
          { productoId: 'p_1', nombre: 'A', cantidad: 1, precio: 200, costo: 80, ganancia: 120, lotesUsados: [] },
        ],
        total: 200,
        ganancia: 120,
        anulada: false,
      },
    ]);
    await useVentasStore().cargarVentas();
    await useCajaStore().cargarTodo();
    await useCierresStore().cargarTodo();
  }

  /** Nº de asientos de venta visibles en «Últimos asientos». */
  function contarVentas(w) {
    return w.text().split('Venta de 1 artículo(s)').length - 1;
  }

  it('el filtro deja solo los asientos del rango y se puede limpiar', async () => {
    await sembrar();
    const w = await montar();
    // W3 (2026-12-09): el libro arranca en el período del cuadre (hoy),
    // así que las ventas de oct/nov no se ven hasta limpiar el filtro.
    expect(contarVentas(w)).toBe(0);
    const limpiarInicio = w.findAll('button').filter((b) => b.text().includes('Ver todo el historial'));
    expect(limpiarInicio.length).toBeGreaterThan(0);
    await limpiarInicio[0].trigger('click');
    await flushPromises();
    expect(contarVentas(w)).toBe(2);

    await w.find('#libro-desde').setValue('2026-11-01');
    await w.find('#libro-desde').trigger('change');
    await flushPromises();
    expect(contarVentas(w)).toBe(1);
    expect(w.text()).toContain('Ver todo el historial');

    await w.find('#libro-desde').setValue('2026-12-01');
    await w.find('#libro-desde').trigger('change');
    await flushPromises();
    expect(w.text()).toContain('Sin movimientos en ese período');

    const limpiar = w.findAll('button').filter((b) => b.text().includes('Ver todo el historial'));
    expect(limpiar.length).toBeGreaterThan(0);
    await limpiar[0].trigger('click');
    await flushPromises();
    expect(contarVentas(w)).toBe(2);
    w.unmount();
  });
});
