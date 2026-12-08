/**
 * Escaneo de código de barras en Ventas (falta #3 del análisis de
 * mercado, decisión de Alain: DESACTIVADO por defecto y activable
 * desde Ajustes → Ventas e inventario).
 *
 * - El ajuste viene apagado por defecto y el botón de escanear no
 *   aparece con el ajuste apagado.
 * - El campo de código del producto (D4 de la auditoría: existía en el
 *   tipo pero el formulario no dejaba escribirlo) se guarda al crear y
 *   al editar, y se busca por código exacto.
 * - ZXing se mockea: la cámara real no existe en happy-dom; el mock
 *   entrega el callback de lectura para simular códigos leídos.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { ref } from 'vue';
import { toast } from 'vue-sonner';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useUIStore } from '../src/stores/useUIStore';
import AppIcon from '../src/components/AppIcon.vue';
import AjustesModal from '../src/components/AjustesModal.vue';

// A-E3 (lote r11): los modales migraron a reka-ui Dialog; el Dialog real
// no renderiza su contenido en happy-dom (ver tests/accesibilidad.test.js),
// asi que se usa el mismo stub passthrough que alli.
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
import VentasView from '../src/views/VentasView.vue';
import InventarioView from '../src/views/InventarioView.vue';
import { useEscanerCodigo, mensajeErrorCamara } from '../src/composables/useEscanerCodigo';

// ===== ZXing mockeado: sin cámara real en happy-dom =====
const zxingMock = vi.hoisted(() => ({
  decodeFromConstraints: vi.fn(),
  stop: vi.fn(),
  ultimoCallback: null,
  ultimoVideo: null,
  ultimasConstraints: null,
}));

// Clase plana (no vi.fn.): restoreAllMocks() vacía las implementaciones
// de los vi.fn. de la factoría; la clase delega en el vi.fn. de abajo,
// que cada beforeEach reconfigura con mockLectorOk().
vi.mock('@zxing/browser', () => ({
  BrowserMultiFormatReader: class {
    decodeFromConstraints(...args) {
      return zxingMock.decodeFromConstraints(...args);
    }
  },
}));

// Los enums de formatos viven en @zxing/library, no en @zxing/browser.
vi.mock('@zxing/library', () => ({
  BarcodeFormat: { EAN_13: 7, EAN_8: 6, UPC_A: 14, UPC_E: 15, CODE_128: 4, CODE_39: 2 },
  DecodeHintType: { POSSIBLE_FORMATS: 2, TRY_HARDER: 3 },
}));

/** El mock entrega el callback de lectura y unos controles con stop(). */
function mockLectorOk() {
  zxingMock.decodeFromConstraints.mockImplementation(async (constraints, video, cb) => {
    zxingMock.ultimasConstraints = constraints;
    zxingMock.ultimoVideo = video;
    zxingMock.ultimoCallback = cb;
    return { stop: zxingMock.stop };
  });
}

/** Simula que la cámara leyó un código. */
async function simularLectura(codigo) {
  expect(zxingMock.ultimoCallback, 'el lector no está escuchando').not.toBeNull();
  zxingMock.ultimoCallback({ getText: () => codigo });
  await flushPromises();
}

const TABLAS = [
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
];

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  localStorage.clear();
  vi.spyOn(toast, 'success').mockImplementation(() => {});
  vi.spyOn(toast, 'error').mockImplementation(() => {});
  vi.spyOn(toast, 'warning').mockImplementation(() => {});
  window.Notification = Object.assign(vi.fn(), {
    permission: 'granted',
    requestPermission: vi.fn().mockResolvedValue('granted'),
  });
  await Promise.all(TABLAS.map((t) => db.table(t).clear()));
  useConfigStore().cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
  mockLectorOk();
});

async function sembrarProducto(p) {
  await db.productos.put({ archivado: false, stockMinimo: 5, ...p });
}

async function sembrarLote(l) {
  await db.lotes.put({ cantidadVendida: 0, costo: 1, fecha: '2026-10-01T10:00:00.000Z', ...l });
}

async function cargarTodo() {
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useVentasStore().cargarVentas();
}

async function montarVentas() {
  const w = mount(VentasView, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  return w;
}

async function montarAjustes() {
  const ui = useUIStore();
  ui.ajustesAbierto = true;
  const w = mount(AjustesModal, {
    props: { otraPestana: false },
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  return w;
}

async function irASeccion(w, seccion) {
  await w.find(`[data-menu="${seccion}"]`).trigger('click');
  await flushPromises();
  return w.find(`[data-seccion="${seccion}"]`);
}

// ============================================================
// AJUSTE: apagado por defecto
// ============================================================
describe('escanerCodigoActivo: apagado por defecto', () => {
  it('el valor por defecto del ajuste es false', () => {
    expect(useConfigStore().cfg.escanerCodigoActivo).toBe(false);
  });

  it('cargar una config guardada sin el campo lo deja apagado (migración)', async () => {
    const config = useConfigStore();
    await db.config.put({ key: 'cfg', value: { nombre: 'Tienda Pro' } });
    await config.cargarCfg();
    expect(config.cfg.escanerCodigoActivo).toBe(false);
  });
});

// ============================================================
// CÓDIGO DE PRODUCTO (D4): editable y guardado
// ============================================================
describe('código de producto', () => {
  it('guardarProducto guarda el código al crear', async () => {
    const store = useProductosStore();
    await store.guardarProducto({ nombre: 'Aceite', precio: 200, codigo: '7501234567890' });
    expect(store.productos).toHaveLength(1);
    expect(store.productos[0].codigo).toBe('7501234567890');
  });

  it('guardarProducto guarda el código al editar y vaciarlo lo borra', async () => {
    const store = useProductosStore();
    await store.guardarProducto({ nombre: 'Aceite', precio: 200, codigo: '7501234567890' });
    const id = store.productos[0].id;
    await store.guardarProducto({ editId: id, nombre: 'Aceite', precio: 250, codigo: ' 7509999999999 ' });
    expect(store.productos[0].codigo).toBe('7509999999999');
    expect(store.productos[0].precio).toBe(250);
    await store.guardarProducto({ editId: id, nombre: 'Aceite', precio: 250, codigo: '' });
    expect(store.productos[0].codigo).toBe('');
  });

  it('el schema rechaza un código de más de 50 caracteres', async () => {
    const store = useProductosStore();
    await expect(store.guardarProducto({ nombre: 'Aceite', precio: 200, codigo: 'x'.repeat(51) })).rejects.toThrow(
      'Código demasiado largo'
    );
  });

  it('buscarPorCodigo: exacto, sin espacios y sin distinguir mayúsculas', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200, codigo: '7501234567890' });
    await sembrarProducto({ id: 'p2', nombre: 'Arroz', precio: 100, codigo: 'ABC-123' });
    await sembrarProducto({ id: 'p3', nombre: 'Viejo', precio: 50, codigo: '7500000000000', archivado: true });
    await useProductosStore().cargarProductos();
    const store = useProductosStore();
    expect(store.buscarPorCodigo('7501234567890')?.id).toBe('p1');
    expect(store.buscarPorCodigo(' 7501234567890 ')?.id).toBe('p1');
    expect(store.buscarPorCodigo('abc-123')?.id).toBe('p2');
    expect(store.buscarPorCodigo('7500000000000')).toBeUndefined();
    expect(store.buscarPorCodigo('no-existe')).toBeUndefined();
    expect(store.buscarPorCodigo('')).toBeUndefined();
    expect(store.buscarPorCodigo('   ')).toBeUndefined();
  });
});

// ============================================================
// AJUSTES: interruptor en Ventas e inventario
// ============================================================
describe('AjustesModal: escáner de código de barras', () => {
  it('la sección Ventas e inventario tiene el interruptor, apagado por defecto', async () => {
    const w = await montarAjustes();
    const sec = await irASeccion(w, 'ventas');
    expect(sec.text()).toContain('Escanear código de barras al vender');
    const interruptor = sec.find('input[aria-label="Escanear código de barras al vender"]');
    expect(interruptor.exists()).toBe(true);
    expect(interruptor.element.checked).toBe(false);
    w.unmount();
  });

  it('encender el interruptor pone cfg.escanerCodigoActivo en true', async () => {
    const w = await montarAjustes();
    const sec = await irASeccion(w, 'ventas');
    const interruptor = sec.find('input[aria-label="Escanear código de barras al vender"]');
    await interruptor.setValue(true);
    await flushPromises();
    expect(useConfigStore().cfg.escanerCodigoActivo).toBe(true);
    w.unmount();
  });
});

// ============================================================
// VENTAS: botón visible solo con el ajuste activado
// ============================================================
describe('VentasView: botón de escanear', () => {
  it('con el ajuste apagado no aparece el botón de escanear', async () => {
    const w = await montarVentas();
    expect(useConfigStore().cfg.escanerCodigoActivo).toBe(false);
    expect(w.find('[data-accion="escanear-codigo"]').exists()).toBe(false);
    expect(w.text()).not.toContain('Escanear código');
    w.unmount();
  });

  it('con el ajuste encendido aparece el botón de escanear', async () => {
    useConfigStore().cfg.escanerCodigoActivo = true;
    const w = await montarVentas();
    const btn = w.find('[data-accion="escanear-codigo"]');
    expect(btn.exists()).toBe(true);
    expect(btn.text()).toContain('Escanear código');
    w.unmount();
  });

  it('escanear un código del catálogo mete el producto al carrito y sigue escuchando', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200, codigo: '7501234567890' });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 10, costo: 40 });
    await cargarTodo();
    useConfigStore().cfg.escanerCodigoActivo = true;
    const w = await montarVentas();

    await w.find('[data-accion="escanear-codigo"]').trigger('click');
    await flushPromises();
    // R3 P1: el escáner ya es un diálogo reka-ui (sin role/aria-label
    // caseros): se comprueba por su título y su descripción.
    expect(w.text()).toContain('Escanear código');
    expect(w.text()).toContain('Apunta la cámara al código de barras del producto (EAN-13, UPC o Code128)');
    // Cámara trasera y lector 1D: el mock recibe las constraints.
    expect(zxingMock.ultimasConstraints).toMatchObject({ video: { facingMode: 'environment' } });

    await simularLectura('7501234567890');
    expect(useVentasStore().carrito).toHaveLength(1);
    expect(useVentasStore().carrito[0].nombre).toBe('Aceite');
    // Tras agregar, el escáner sigue abierto para el siguiente producto.
    expect(w.text()).toContain('Apunta la cámara al código de barras del producto (EAN-13, UPC o Code128)');
    expect(zxingMock.decodeFromConstraints.mock.calls.length).toBe(2);
    w.unmount();
  });

  it('un código que no existe avisa claro y NO rompe la venta', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200, codigo: '7501234567890' });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 10, costo: 40 });
    await cargarTodo();
    useConfigStore().cfg.escanerCodigoActivo = true;
    const w = await montarVentas();

    await w.find('[data-accion="escanear-codigo"]').trigger('click');
    await flushPromises();
    await simularLectura('0000000000000');
    expect(useVentasStore().carrito).toHaveLength(0);
    expect(w.text()).toContain('No hay ningún producto con el código 0000000000000');
    expect(w.text()).toContain('Seguir escaneando');
    // La venta sigue: el buscador normal funciona después del aviso.
    expect(w.find('input[placeholder="Buscar producto por nombre o código..."]').exists()).toBe(true);
    // Seguir escaneando reabre la cámara.
    const llamadasAntes = zxingMock.decodeFromConstraints.mock.calls.length;
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Seguir escaneando'))[0]
      .trigger('click');
    await flushPromises();
    expect(zxingMock.decodeFromConstraints.mock.calls.length).toBe(llamadasAntes + 1);
    expect(w.text()).not.toContain('No hay ningún producto con el código');
    w.unmount();
  });

  it('si la cámara se deniega, avisa y no rompe nada', async () => {
    zxingMock.decodeFromConstraints.mockRejectedValueOnce(new DOMException('Permission denied', 'NotAllowedError'));
    useConfigStore().cfg.escanerCodigoActivo = true;
    const w = await montarVentas();
    await w.find('[data-accion="escanear-codigo"]').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('La cámara está bloqueada para la app');
    expect(useVentasStore().carrito).toHaveLength(0);
    // El modal sigue ahí con Cerrar: nada se rompió.
    expect(w.findAll('button').filter((b) => b.text().trim() === 'Cerrar').length).toBeGreaterThan(0);
    w.unmount();
  });
});

// ============================================================
// COMPOSABLE: lectura ZXing y errores de cámara
// ============================================================
describe('useEscanerCodigo', () => {
  function montarComposable() {
    const video = ref(document.createElement('video'));
    const alDetectar = vi.fn();
    const alFalloCamara = vi.fn();
    const esc = useEscanerCodigo({
      video,
      estaEscaneando: () => true,
      alDetectar,
      alFalloCamara,
    });
    return { video, alDetectar, alFalloCamara, esc };
  }

  it('abrirEscaner pide la cámara trasera y entrega el código leído', async () => {
    const { alDetectar, esc } = montarComposable();
    await esc.abrirEscaner();
    expect(esc.activo.value).toBe(true);
    expect(zxingMock.ultimasConstraints).toMatchObject({ video: { facingMode: 'environment' } });
    expect(zxingMock.ultimoVideo).toBeInstanceOf(HTMLVideoElement);
    zxingMock.ultimoCallback({ getText: () => ' 7501234567890 ' });
    expect(alDetectar).toHaveBeenCalledWith('7501234567890');
    expect(zxingMock.stop).toHaveBeenCalled();
    expect(esc.activo.value).toBe(false);
  });

  it('un frame sin código no dispara nada', async () => {
    const { alDetectar, esc } = montarComposable();
    await esc.abrirEscaner();
    zxingMock.ultimoCallback(undefined);
    zxingMock.ultimoCallback({ getText: () => '   ' });
    expect(alDetectar).not.toHaveBeenCalled();
    expect(esc.activo.value).toBe(true);
    esc.detenerEscaner();
  });

  it('doble apertura a la vez solo crea un lector (R4 P7: guarda de reentrada)', async () => {
    const { esc } = montarComposable();
    // Doble toque en «Seguir escaneando»: las dos llamadas corren a la
    // vez (el import de ZXing es asíncrono) y solo una debe llegar a
    // decodeFromConstraints; antes se creaban dos lectores y el primer
    // stream quedaba sin referencia.
    const p1 = esc.abrirEscaner();
    const p2 = esc.abrirEscaner();
    await Promise.all([p1, p2]);
    expect(zxingMock.decodeFromConstraints.mock.calls.length).toBe(1);
    expect(esc.activo.value).toBe(true);
    // Y una tercera llamada con el escáner ya activo tampoco reabre.
    await esc.abrirEscaner();
    expect(zxingMock.decodeFromConstraints.mock.calls.length).toBe(1);
    esc.detenerEscaner();
    // Tras detener sí se puede reabrir (el flujo normal de Ventas).
    await esc.abrirEscaner();
    expect(zxingMock.decodeFromConstraints.mock.calls.length).toBe(2);
    esc.detenerEscaner();
  });

  it('detenerEscaner para la lectura y apaga la cámara', async () => {
    const { esc } = montarComposable();
    await esc.abrirEscaner();
    esc.detenerEscaner();
    expect(zxingMock.stop).toHaveBeenCalled();
    expect(esc.activo.value).toBe(false);
  });

  it('mensajeErrorCamara traduce cada fallo a lenguaje claro', () => {
    expect(mensajeErrorCamara(new DOMException('x', 'NotAllowedError'))).toContain('bloqueada');
    expect(mensajeErrorCamara(new DOMException('x', 'NotFoundError'))).toContain('No se encontró una cámara');
    expect(mensajeErrorCamara(new DOMException('x', 'NotReadableError'))).toContain('Otra aplicación');
    // happy-dom no trae getUserMedia: un error genérico cae en ese aviso.
    expect(mensajeErrorCamara(new Error('raro'))).toContain('Este teléfono no permite abrir la cámara');
  });
});

// ============================================================
// INVENTARIO: campo de código en el formulario
// ============================================================
describe('InventarioView: campo de código en el formulario', () => {
  it('crear un producto con código lo guarda', async () => {
    const w = mount(InventarioView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Crear producto'))[0]
      .trigger('click');
    await flushPromises();
    const inputCodigo = w.find('#prod-codigo');
    expect(inputCodigo.exists()).toBe(true);
    await w.find('#prod-nombre').setValue('Aceite');
    await w.find('#prod-precio').setValue('200');
    await inputCodigo.setValue('7501234567890');
    const btn = w.findAll('button.btn.pri').filter((b) => /Guardar|Actualizar/.test(b.text()))[0];
    await btn.trigger('click');
    // El guardado es asíncrono (import dinámico del schema + Dexie): un
    // solo flushPromises no basta; esperar a que aparezca en el store.
    const fin = Date.now() + 3000;
    while (useProductosStore().productos.length === 0 && Date.now() < fin) {
      await new Promise((r) => setTimeout(r, 25));
      await flushPromises();
    }
    const store = useProductosStore();
    expect(store.productos).toHaveLength(1);
    expect(store.productos[0].codigo).toBe('7501234567890');
    w.unmount();
  });
});
