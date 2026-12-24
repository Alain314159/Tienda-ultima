/**
 * Tests del lote UX-2 (E15, E18, E19, resto de P19-etiquetas, P20, P21).
 *
 * - E15: recomendaciones sin destino no parecen botones ni son clicables.
 * - E18: pista visible de la pulsación larga en Inventario.
 * - E19: vacío de búsqueda de Ventas/Compras con botón «Crear producto
 *   en Inventario» (?crear=1&nombre=…).
 * - P19: «Período actual desde …» en la fila de estadísticas, hoja
 *   «Compartir precios», «Fuera de caja», candado del lote con ventas
 *   con title y toast. («Actualizar cuadre», aporte inicial y suma de %
 *   ya estaban hechos: se verifican en sus tests de origen, no aquí.)
 * - P20: quitar una línea sin confirmar (cubierto en ventas-ui.test.js),
 *   estados vacíos con explicación y «Sin coincidencias» vs «Sin stock».
 * - P21: sentence case, tildes, abreviatura «7d», «Margen (período)».
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

const mockPush = vi.hoisted(() => vi.fn());
const mockReplace = vi.hoisted(() => vi.fn());
const routeQuery = vi.hoisted(() => ({}));
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace, currentRoute: { value: { name: 'dashboard' } } }),
  useRoute: () => ({ hash: '', query: routeQuery }),
}));

// R3 P1 (revisión final): los sheets de InventarioView migraron a reka-ui
// Dialog; el Dialog real no renderiza su contenido en happy-dom, así que se
// usa el mismo stub passthrough que en tests/accesibilidad-r11.test.js.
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
    DialogContent: { name: 'DialogContent', template: '<div role="dialog" aria-modal="true"><slot /></div>' },
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useInsightsStore } from '../src/stores/useInsightsStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useHistorial } from '../src/composables/useHistorial';
import AppIcon from '../src/components/AppIcon.vue';
import DashboardView from '../src/views/DashboardView.vue';
import VentasView from '../src/views/VentasView.vue';
import ComprasView from '../src/views/ComprasView.vue';
import InventarioView from '../src/views/InventarioView.vue';
import CajaView from '../src/views/CajaView.vue';
import FiadosView from '../src/views/FiadosView.vue';
import ResumenesView from '../src/views/ResumenesView.vue';

const PERIODO_INI = '2026-09-01T00:00:00.000Z';
const AHORA = () => new Date().toISOString();

async function montar(componente) {
  const w = mount(componente, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  return w;
}

async function sembrarProducto(p) {
  await db.productos.put({ archivado: false, stockMinimo: 5, ...p });
}

async function sembrarLote(l) {
  await db.lotes.put({ cantidadVendida: 0, costo: 1, fecha: '2026-10-01T10:00:00.000Z', ...l });
}

async function cargarVentas() {
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useVentasStore().cargarVentas();
}

async function cargarCompras() {
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useComprasStore().cargarCompras();
  await useCajaStore().cargarMovCaja();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  mockPush.mockClear();
  mockReplace.mockClear();
  for (const k of Object.keys(routeQuery)) delete routeQuery[k];
  localStorage.clear();
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.gastos.clear(),
    db.cierres.clear(),
    db.movCaja.clear(),
    db.capital.clear(),
    db.socios.clear(),
    db.arqueos.clear(),
    db.asientos.clear(),
    db.config.clear(),
    db.fiados.clear(),
  ]);
  useConfigStore().cfg.periodoInicio = PERIODO_INI;
  useConfigStore().cfg.capitalInicial = 1000;
});

// ============================================================
// E15: recomendaciones sin destino
// ============================================================
describe('E15: recomendaciones sin destino no parecen botones', () => {
  it('la fila sin destino lleva .rec-sin-destino y su clic no navega; la con destino sí navega', async () => {
    const insights = useInsightsStore();
    insights.recomendaciones = [
      {
        clave: 'caja-negativa',
        nivel: 'info',
        icono: 'zap',
        titulo: 'Buena semana',
        detalle: 'Empieza bien la semana registrando cada movimiento',
        sec: null,
      },
      {
        clave: 'revisa-inventario',
        nivel: 'atencion',
        icono: 'alert',
        titulo: 'Revisa inventario',
        detalle: 'Hay productos agotados',
        sec: 'ventas',
      },
    ];
    const w = await montar(DashboardView);
    const filas = w.findAll('.rec-row');
    expect(filas.length).toBe(2);
    expect(filas[0].classes()).toContain('rec-sin-destino');
    expect(filas[1].classes()).not.toContain('rec-sin-destino');

    await filas[0].trigger('click');
    await flushPromises();
    expect(mockPush).not.toHaveBeenCalled();

    await filas[1].trigger('click');
    await flushPromises();
    // Oleada 1: entre secciones se navega con replace (pila de atrás propia).
    expect(mockReplace).toHaveBeenCalledWith({ name: 'ventas' });
    w.unmount();
  });
});

// ============================================================
// E18: pista de pulsación larga
// ============================================================
describe('E18: pista visible de la pulsación larga en Inventario', () => {
  it('muestra el texto exacto sobre la lista', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200 });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 10 });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const w = await montar(InventarioView);
    expect(w.text()).toContain('Mantén pulsado un producto para editarlo o archivarlo');
    w.unmount();
  });
});

// ============================================================
// E19: crear producto desde el vacío de búsqueda
// ============================================================
describe('E19: vacío de búsqueda con botón «Crear producto en Inventario»', () => {
  it('Ventas: exacto agotado no crea duplicado; registrar compra navega a Compras', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Fantasma', precio: 10 });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 5, cantidadVendida: 5 });
    await cargarVentas();
    const w = await montar(VentasView);
    const input = w.find('input[placeholder="Buscar producto por nombre o código..."]');
    await input.trigger('focus');
    await input.setValue('fantasma');
    await flushPromises();
    // Existe exacto sin stock: crear sería un duplicado y queda
    // cerrado; se ofrece registrar su compra para reponerlo.
    expect(w.text()).toContain('Agotados');
    expect(w.text()).toContain('· Sin stock');
    expect(w.text()).toContain('ya existe en el inventario y está agotado');
    expect(w.text()).not.toContain('Sin coincidencias');
    expect(w.findAll('button').filter((b) => b.text().includes('como producto nuevo'))).toHaveLength(0);
    const btn = w.findAll('button').filter((b) => b.text().trim() === 'Registrar compra de «Fantasma»');
    expect(btn.length).toBe(1);
    await btn[0].trigger('click');
    await flushPromises();
    expect(mockPush).toHaveBeenCalledWith({
      name: 'compras',
      query: { producto: 'p1', volver: 'ventas' },
    });
    w.unmount();
  });

  it('Ventas: sin ninguna coincidencia el texto es «Sin coincidencias» y el botón también está', async () => {
    await cargarVentas();
    const w = await montar(VentasView);
    const input = w.find('input[placeholder="Buscar producto por nombre o código..."]');
    await input.trigger('focus');
    await input.setValue('zzz');
    await flushPromises();
    expect(w.text()).toContain('Sin coincidencias');
    expect(w.text()).toContain('Crear producto en Inventario');
    w.unmount();
  });

  it('Compras: el botón navega a Inventario con ?crear=1&nombre=…', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200 });
    await cargarCompras();
    const w = await montar(ComprasView);
    const input = w.find('input[placeholder="Buscar producto..."]');
    await input.trigger('focus');
    await input.setValue('zzz');
    await flushPromises();
    expect(w.text()).toContain('Sin coincidencias');
    // 2026-12-22: en Compras el botón lleva el nombre buscado.
    const btn = w.findAll('button').filter((b) => b.text().includes('Crear «zzz»'));
    expect(btn.length).toBe(1);
    await btn[0].trigger('click');
    await flushPromises();
    expect(mockPush).toHaveBeenCalledWith({
      name: 'inventario',
      query: { crear: '1', nombre: 'zzz', origen: 'compras' },
    });
    w.unmount();
  });

  it('Inventario: ?crear=1&nombre=… abre el formulario con el nombre ya escrito', async () => {
    routeQuery.crear = '1';
    routeQuery.nombre = 'Arroz';
    const w = await montar(InventarioView);
    expect(w.text()).toContain('Agregar producto');
    expect(w.find('#prod-nombre').element.value).toBe('Arroz');
    expect(mockReplace).toHaveBeenCalledWith({ name: 'inventario', query: {} });
    w.unmount();
  });
});

// ============================================================
// P19: etiquetas
// ============================================================
describe('P19: etiquetas', () => {
  it('Dashboard: solo hoy, sin etiqueta ni tarjetas del período', async () => {
    const w = await montar(DashboardView);
    expect(w.text()).not.toContain('Período actual desde');
    expect(w.text()).toContain('Ventas de hoy');
    expect(w.text()).toContain('Inversión:');
    w.unmount();
  });

  it('Inventario: la hoja es «Compartir precios» con «Copiar lista de precios» y «Compartir existencia»', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200 });
    await useProductosStore().cargarProductos();
    const w = await montar(InventarioView);
    expect(w.text()).toContain('Compartir precios');
    expect(w.text()).not.toContain('Compartir lista');
    useUIStore().shareSheetAbierto = true;
    await flushPromises();
    expect(w.text()).toContain('Compartir lista de precios');
    expect(w.text()).toContain('Copiar lista de precios');
    expect(w.text()).toContain('Compartir existencia');
    w.unmount();
  });

  it('Caja: el gasto fuera de caja se etiqueta «Pagado fuera de caja» (no «Sin caja»)', async () => {
    await db.gastos.put({
      id: 'g1',
      fecha: AHORA(),
      categoria: 'Luz',
      concepto: 'Recibo',
      monto: 100,
      metodoPago: 'efectivo',
      saleDeCaja: false,
    });
    await useGastosStore().cargarGastos();
    await useCapitalStore().cargarCapital();
    const w = await montar(CajaView);
    expect(w.text()).toContain('Pagado fuera de caja');
    expect(w.text()).not.toContain('Sin caja');
    w.unmount();
  });

  it('Compras: el lote con ventas no se edita ni anula; ofrece Corregir costo (oleada 2)', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200 });
    await db.compras.put({
      id: 'c1',
      fecha: AHORA(),
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidad: 10,
      costo: 2,
      total: 20,
      anulada: false,
    });
    await sembrarLote({ id: 'l1', productoId: 'p1', compraId: 'c1', cantidadInicial: 10, cantidadVendida: 3 });
    await cargarCompras();
    const w = await montar(ComprasView);
    // Sin candado mudo: editar/anular desaparecen y queda la vía
    // guiada de corregir solo el costo total ya vendido.
    expect(w.find('[aria-label="Editar compra de Aceite"]').exists()).toBe(false);
    expect(w.find('[aria-label="Anular compra de Aceite"]').exists()).toBe(false);
    const corregir = w.find('[aria-label="Corregir costo de la compra de Aceite"]');
    expect(corregir.exists()).toBe(true);
    expect(corregir.text()).toContain('Corregir costo');
    w.unmount();
  });
});

// ============================================================
// P20: estados vacíos con explicación
// ============================================================
describe('P20: estados vacíos con explicación + acción', () => {
  it('Ventas: «Aún no hay ventas. Registra la primera desde el buscador de arriba.»', async () => {
    await cargarVentas();
    const w = await montar(VentasView);
    expect(w.text()).toContain('Aún no hay ventas. Registra la primera desde el buscador de arriba.');
    w.unmount();
  });

  it('Ventas: la búsqueda del historial sin resultados dice «Sin coincidencias en todo el historial.»', async () => {
    await db.ventas.put({
      id: 'v1',
      fecha: AHORA(),
      items: [{ productoId: 'p1', nombre: 'Jabón', cantidad: 1, precio: 100, costo: 60 }],
      total: 100,
      ganancia: 40,
      anulada: false,
    });
    await cargarVentas();
    const w = await montar(VentasView);
    await w.find('input[placeholder="Buscar en historial..."]').setValue('zzz');
    await flushPromises();
    expect(w.text()).toContain('Sin coincidencias en todo el historial.');
    w.unmount();
  });

  it('Compras: «Aún no hay compras. Registra la primera desde el buscador de arriba.»', async () => {
    await cargarCompras();
    const w = await montar(ComprasView);
    expect(w.text()).toContain('Aún no hay compras. Registra la primera desde el buscador de arriba.');
    w.unmount();
  });

  it('Inventario: «Aún no hay productos. Crea el primero con el botón de arriba.»', async () => {
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const w = await montar(InventarioView);
    expect(w.text()).toContain('Aún no hay productos. Crea el primero con el botón de arriba.');
    w.unmount();
  });

  it('Caja: cierres y movimientos vacíos explican, sin bloque de socios', async () => {
    await useCapitalStore().cargarCapital();
    await useGastosStore().cargarGastos();
    const w = await montar(CajaView);
    expect(w.text()).not.toContain('Sin socios registrados');
    expect(w.text()).toContain('Movimiento del dueño');
    expect(w.text()).toContain('Aún no hay cierres de período.');
    expect(w.text()).toContain('Aún no hay movimientos en caja.');
    w.unmount();
  });

  it('Fiados: el vacío explica de dónde salen los fiados', async () => {
    const w = await montar(FiadosView);
    expect(w.text()).toContain('Sin fiados pendientes. Los fiados se crean al cobrar una venta como fiado.');
    w.unmount();
  });

  it('Libro diario: el vacío explica cómo ver el primer asiento', async () => {
    const w = await montar(ResumenesView);
    await new Promise((r) => setTimeout(r, 200));
    await flushPromises();
    const btn = w.findAll('button').filter((b) => b.text().includes('Ver diagnóstico'));
    expect(btn.length).toBe(1);
    await btn[0].trigger('click');
    await flushPromises();
    expect(w.text()).toContain(
      'Sin movimientos aún. Registra una venta, una compra o un gasto para ver el primer asiento.'
    );
    w.unmount();
  });
});

// ============================================================
// P21: coherencia visual y de texto
// ============================================================
describe('P21: sentence case, tildes y abreviaturas', () => {
  it('Ventas: sentence case en títulos y botones', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Pan', precio: 25 });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 10 });
    await cargarVentas();
    const w = await montar(VentasView);
    const txt = w.text();
    expect(txt).toContain('Nueva venta');
    expect(txt).not.toContain('Nueva Venta');
    expect(txt).toContain('Historial de ventas');
    expect(txt).not.toContain('Historial de Ventas');
    // «Cobrar venta» solo se renderiza con el carrito lleno.
    const input = w.find('input[placeholder="Buscar producto por nombre o código..."]');
    await input.trigger('focus');
    await input.setValue('pan');
    await flushPromises();
    await w.findAll('.drop-item')[0].trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Cobrar venta');
    expect(w.text()).not.toContain('Cobrar Venta');
    w.unmount();
  });

  it('Compras: sentence case en títulos y botones', async () => {
    await cargarCompras();
    const w = await montar(ComprasView);
    const txt = w.text();
    expect(txt).toContain('Registrar compra');
    expect(txt).not.toContain('Registrar Compra');
    expect(txt).toContain('Historial de compras');
    expect(txt).not.toContain('Historial de Compras');
    w.unmount();
  });

  it('Caja: sentence case en títulos y botones', async () => {
    await useCapitalStore().cargarCapital();
    const w = await montar(CajaView);
    // El botón de cierre dice «Cargando tus números…» hasta que la
    // carga de Caja termina: esperar su texto real, no el de carga.
    await vi.waitFor(() => expect(w.text()).toContain('Cerrar período y empezar nuevo'), { timeout: 10000 });
    const txt = w.text();
    expect(txt).toContain('Movimiento del dueño');
    expect(txt).not.toContain('Agregar socio');
    expect(txt).toContain('Arqueo de caja');
    expect(txt).not.toContain('Arqueo de Caja');
    expect(txt).toContain('Cerrar período');
    expect(txt).not.toContain('Cerrar Período');
    expect(txt).toContain('Historial de cierres');
    expect(txt).not.toContain('Historial de Cierres');
    // Modal de meter dinero: sentence case.
    useUIStore().aporteAbierto = true;
    await flushPromises();
    expect(w.text()).toContain('Añadir inversión');
    expect(w.text()).not.toContain('Meter Dinero');
    w.unmount();
  });

  it('Resúmenes: sentence case y «Período actual desde …»', async () => {
    const w = await montar(ResumenesView);
    await new Promise((r) => setTimeout(r, 200));
    await flushPromises();
    const txt = w.text();
    expect(txt).toContain('Cuadre por período');
    expect(txt).not.toContain('Cuadre por Período');
    expect(txt).toContain('Libro diario');
    expect(txt).not.toContain('Libro Diario');
    expect(txt).toContain('Ver diagnóstico');
    expect(txt).not.toContain('Ver Libro Diario');
    expect(txt).toContain('Período actual desde');
    expect(txt).not.toContain('Periodo actual');
    w.unmount();
  });

  it('Dashboard: sin margen del período; el «7d» de gráficos vive en Resúmenes', async () => {
    const w = await montar(DashboardView);
    expect(w.text()).not.toContain('Margen (período)');
    // Sin gráficos en Inicio (2026-12-22): ni 7d ni Sem aquí.
    expect(w.findAll('button').filter((b) => b.text().trim() === '7d').length).toBe(0);
    expect(w.findAll('button').filter((b) => b.text().trim() === 'Sem').length).toBe(0);
    w.unmount();
  });

  it('«Mostrar más» es la etiqueta única del paginador (sin «Mostrar 20 más»)', () => {
    const items = Array.from({ length: 25 }, (_, i) => ({
      id: 'v' + i,
      fecha: AHORA(),
    }));
    const hist = useHistorial(() => items);
    expect(hist.etiquetaMostrarMas(5)).toBe('Mostrar más (5 restantes)');
  });

  it('GastoForm: «Categoría» con tilde en etiqueta y opción', async () => {
    await useCapitalStore().cargarCapital();
    const w = await montar(CajaView);
    const btn = w.findAll('button').filter((b) => b.text().includes('Registrar gasto'));
    expect(btn.length).toBeGreaterThan(0);
    await btn[0].trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Categoría');
    expect(w.text()).not.toContain('Categoria');
    expect(w.find('#gasto-categoria option[value=""]').text()).toBe('Sin categoría (se guarda como Otros)');
    w.unmount();
  });
});
