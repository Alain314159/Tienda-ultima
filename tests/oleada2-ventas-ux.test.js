/**
 * Oleada 2 (Ventas/UX/a11y y decisiones cerradas), 2026-12-15:
 * 9. Botón atrás de Android cubre diálogos locales (formulario de
 *    producto, hoja Editar/Archivar, modal de abono) sin
 *    perder lo tecleado; ficha de cliente vuelve a la lista.
 * 10. Caja lo diario primero (merma/gastos/arqueo sobre socios) y
 *    formulario de socio colapsado si ya hay socios; Resúmenes:
 *    Libro Diario arranca siguiendo al cuadre y queda independiente
 *    al tocar sus fechas (texto coherente) + comparar dos períodos
 *    lado a lado; abonar desde la ficha sin salir; acciones de
 *    fiados con letra legible; crear producto ofrece registrar su
 *    compra (y volver a Ventas si se venía de ahí); etiquetas
 *    TalkBack con nombre; interruptor más cómodo.
 * 11. E8 cerrado: compras solo en efectivo (dicho en la UI).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';

// Mismo stub passthrough de reka-ui que inventario-ui: el Dialog real
// no renderiza su contenido en happy-dom.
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
import { useUIStore } from '../src/stores/useUIStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useFiadosStore } from '../src/stores/useFiadosStore';
import { useClientesStore } from '../src/stores/useClientesStore';
import { useSociosStore } from '../src/stores/useSociosStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import AppIcon from '../src/components/AppIcon.vue';
import InventarioView from '../src/views/InventarioView.vue';
import FiadosView from '../src/views/FiadosView.vue';
import ClientesView from '../src/views/ClientesView.vue';
import CajaView from '../src/views/CajaView.vue';
import ComprasView from '../src/views/ComprasView.vue';
import ResumenesView from '../src/views/ResumenesView.vue';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function esperar(cond, ms = 8000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await pausa(25);
    await flushPromises();
  }
  return cond();
}
function montar(Vista, opciones = {}) {
  return mount(Vista, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    ...opciones,
  });
}
function botonConTexto(w, texto) {
  return w.findAll('button').filter((b) => b.text().includes(texto))[0];
}
function fiado(id, cliente, total, extra = {}) {
  return {
    id,
    ventaId: 'v_' + id,
    cliente,
    total,
    abonado: 0,
    saldoPendiente: total,
    fechaVenta: new Date().toISOString(),
    fechaVencimiento: null,
    estado: 'pendiente',
    abonos: [],
    ...extra,
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
});

describe('punto 9: botón atrás (manejarBotonAtras)', () => {
  it('cierra el diálogo local de encima antes de navegar', () => {
    const ui = useUIStore();
    const cerrados = [];
    ui.registrarDialogoLocal('uno', () => cerrados.push('uno'));
    ui.registrarDialogoLocal('dos', () => cerrados.push('dos'));
    expect(ui.hayModalAbierto).toBe(true);
    expect(ui.manejarBotonAtras('inventario')).toBe('cerrado');
    expect(cerrados).toEqual(['dos']);
  });

  it('el confirm de «descartar lo tecleado» se cancela primero y el diálogo sigue', () => {
    const ui = useUIStore();
    let cerrado = false;
    ui.registrarDialogoLocal('form', () => {
      ui.confirmar({ titulo: 'Descartar', msg: '¿Seguro?', onOk: () => (cerrado = true) });
    });
    expect(ui.manejarBotonAtras('inventario')).toBe('cerrado');
    expect(ui.confirm.activo).toBe(true);
    expect(cerrado).toBe(false);
    // Atrás otra vez: cancela la pregunta, no cierra el formulario.
    expect(ui.manejarBotonAtras('inventario')).toBe('cerrado');
    expect(ui.confirm.activo).toBe(false);
    expect(cerrado).toBe(false);
  });

  it('desde la ficha de cliente vuelve a la lista; en Dashboard minimiza', () => {
    const ui = useUIStore();
    expect(ui.manejarBotonAtras('clientes-detalle')).toBe('clientes');
    expect(ui.manejarBotonAtras('ventas')).toBe('dashboard');
    expect(ui.manejarBotonAtras('dashboard')).toBe('minimizar');
  });
});

describe('punto 9: diálogos locales reales', () => {
  it('formulario de producto con algo tecleado: atrás pide confirmación y no pierde lo escrito', async () => {
    const w = montar(InventarioView);
    await flushPromises();
    await botonConTexto(w, 'Crear producto').trigger('click');
    await flushPromises();
    await w.find('#prod-nombre').setValue('Café nuevo');
    const ui = useUIStore();
    expect(ui.hayDialogoLocal).toBe(true);
    expect(ui.manejarBotonAtras('inventario')).toBe('cerrado');
    await flushPromises();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toContain('Descartar');
    // El formulario sigue abierto con lo tecleado.
    expect(w.find('#prod-nombre').element.value).toBe('Café nuevo');
    // Confirmar el descarte sí lo cierra.
    ui.okConfirm();
    await flushPromises();
    expect(w.find('#prod-nombre').exists()).toBe(false);
    w.unmount();
  });

  it('formulario sin cambios: atrás lo cierra directo; la hoja Editar/Archivar también', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Arroz', precio: 100, stockMinimo: 5, archivado: false });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const w = montar(InventarioView);
    await flushPromises();
    await botonConTexto(w, 'Crear producto').trigger('click');
    await flushPromises();
    const ui = useUIStore();
    expect(ui.manejarBotonAtras('inventario')).toBe('cerrado');
    await flushPromises();
    expect(ui.confirm.activo).toBe(false);
    expect(w.find('#prod-nombre').exists()).toBe(false);
    // Hoja Editar/Archivar (botón ⋯ de la fila).
    await w.find('[aria-label="Opciones de Arroz: editar o archivar"]').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Archivar');
    expect(w.find('[aria-label="Editar Arroz"]').exists()).toBe(true);
    expect(ui.manejarBotonAtras('inventario')).toBe('cerrado');
    await flushPromises();
    expect(w.find('[aria-label="Editar Arroz"]').exists()).toBe(false);
    w.unmount();
  });

  it('modal de abono con monto tecleado: atrás pide confirmación', async () => {
    await db.fiados.put(fiado('f1', 'Juan', 500));
    await useFiadosStore().cargarFiados();
    const w = montar(FiadosView);
    await flushPromises();
    await w.find('[aria-label="Abonar al fiado de Juan"]').trigger('click');
    await flushPromises();
    await w.find('#abono-monto').setValue('200');
    const ui = useUIStore();
    expect(ui.manejarBotonAtras('fiados')).toBe('cerrado');
    await flushPromises();
    expect(ui.confirm.activo).toBe(true);
    expect(w.find('#abono-monto').element.value).toBe('200');
    ui.okConfirm();
    await flushPromises();
    expect(w.find('#abono-monto').exists()).toBe(false);
    w.unmount();
  });

  it('Inventario captura el router en setup (useRouter en un click no navega)', () => {
    const fuente = readFileSync(join(RAIZ, 'src/views/InventarioView.vue'), 'utf8');
    expect(fuente).not.toContain('useRouter().push');
    expect(fuente).toContain('router = useRouter()');
  });

  it('sin escáner de código de barras en Ventas (retirado 2026-12-22)', () => {
    const fuente = readFileSync(join(RAIZ, 'src/views/ventas/useCarritoVentas.ts'), 'utf8');
    const vista = readFileSync(join(RAIZ, 'src/views/VentasView.vue'), 'utf8');
    expect(fuente).not.toContain('useEscanerCodigo');
    expect(vista).not.toContain('escaner-codigo');
    expect(vista).not.toContain('Escanear código');
  });
});

describe('punto 10: crear producto ofrece registrar su compra', () => {
  it('al guardar un producto nuevo aparece la oferta y el producto nace sin stock', async () => {
    const w = montar(InventarioView);
    await flushPromises();
    await botonConTexto(w, 'Crear producto').trigger('click');
    await flushPromises();
    await w.find('#prod-nombre').setValue('Azúcar');
    await w.find('#prod-precio').setValue('250');
    await botonConTexto(w, 'Guardar').trigger('click');
    await esperar(() => w.text().includes('Registrar compra de este producto'));
    expect(w.text()).toContain('quedó creado sin stock');
    const productos = await db.productos.toArray();
    expect(productos).toHaveLength(1);
    expect(await db.lotes.toArray()).toHaveLength(0); // sin stock: no se tocó la regla
    w.unmount();
  });

  it('Compras preselecciona el producto de ?producto= y dice que es solo en efectivo (E8)', async () => {
    await db.productos.put({ id: 'p9', nombre: 'Azúcar', precio: 250, stockMinimo: 5, archivado: false });
    await useProductosStore().cargarProductos();
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/compras', name: 'compras', component: ComprasView },
        { path: '/ventas', name: 'ventas', component: { template: '<div>Ventas</div>' } },
        { path: '/inventario', name: 'inventario', component: { template: '<div>Inventario</div>' } },
      ],
    });
    await router.push({ name: 'compras', query: { producto: 'p9', volver: 'ventas' } });
    await router.isReady();
    const w = montar(ComprasView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true }, plugins: [router] },
    });
    await esperar(() => w.text().includes('Azúcar'));
    expect(w.text()).toContain('solo en efectivo');
    expect(w.find('#compra-cantidad').exists()).toBe(true);
    w.unmount();
  });
});

describe('punto 10: abonar desde la ficha de cliente sin salir', () => {
  it('registra el abono y la ficha se refresca en el sitio', async () => {
    await db.clientes.put({ id: 'c1', nombre: 'María', telefono: '', notas: '', limiteCredito: null });
    await db.fiados.put(fiado('f1', 'María', 500, { clienteId: 'c1' }));
    await useClientesStore().cargarClientes();
    await useFiadosStore().cargarFiados();
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/clientes', name: 'clientes', component: ClientesView },
        { path: '/clientes/:id', name: 'clientes-detalle', component: ClientesView, props: true },
        { path: '/fiados', name: 'fiados', component: { template: '<div>Fiados</div>' } },
      ],
    });
    await router.push({ name: 'clientes-detalle', params: { id: 'c1' } });
    await router.isReady();
    const w = montar(ClientesView, {
      props: { id: 'c1' },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true }, plugins: [router] },
    });
    await esperar(() => w.text().includes('María') && w.text().includes('Abonar'));
    await w.find('[aria-label="Abonar al fiado de María"]').trigger('click');
    await flushPromises();
    await w.find('#abono-monto').setValue('200');
    await botonConTexto(w, 'Registrar abono').trigger('click');
    await esperar(() => w.text().includes('Debe $300.00') || w.text().includes('300'));
    // Sigue en la ficha (no salió a Fiados) y la deuda bajó.
    expect(w.text()).toContain('Historial de fiados');
    const guardado = await db.fiados.get('f1');
    expect(guardado.abonado).toBe(200);
    w.unmount();
  });
});

describe('punto 10: Caja lo diario primero', () => {
  it('merma/gastos/arqueo van sobre socios y el formulario de socio arranca colapsado si ya hay socios', async () => {
    await db.socios.put({
      id: 's1',
      nombre: 'Ana',
      porcentaje: 100,
      aporte: 1000,
      activo: true,
      fecha: new Date().toISOString(),
    });
    await useSociosStore().cargarSocios();
    const w = montar(CajaView);
    await flushPromises();
    await pausa(50);
    await flushPromises();
    const h2s = w.findAll('h2').map((h) => h.text().trim());
    expect(h2s.indexOf('Merma, gastos y arqueo')).toBeLessThan(h2s.findIndex((t) => t.includes('Agregar socio')));
    expect(h2s.indexOf('Merma, gastos y arqueo')).toBeLessThan(h2s.indexOf('Socios'));
    // Colapsado: sin inputs del formulario hasta mostrarlo.
    expect(w.find('#socio-nombre').exists()).toBe(false);
    await botonConTexto(w, 'Mostrar formulario de socio').trigger('click');
    await flushPromises();
    expect(w.find('#socio-nombre').exists()).toBe(true);
    // Etiquetas TalkBack con nombre.
    expect(w.find('[aria-label="Editar socio Ana"]').exists()).toBe(true);
    expect(w.find('[aria-label="Eliminar socio Ana"]').exists()).toBe(true);
    w.unmount();
  });

  it('sin socios el formulario se muestra desplegado', async () => {
    const w = montar(CajaView);
    await flushPromises();
    expect(w.find('#socio-nombre').exists()).toBe(true);
    w.unmount();
  });
});

describe('punto 10: Resúmenes, comparar dos períodos y Libro Diario coherente', () => {
  async function sembrarVentasYGastos() {
    const venta = (id, fecha, total, costo) => ({
      id,
      fecha,
      items: [
        {
          productoId: 'p1',
          nombre: 'Arroz',
          cantidad: 1,
          unidad: '',
          precio: total,
          costo,
          ganancia: total - costo,
          lotesUsados: [],
        },
      ],
      total,
      ganancia: total - costo,
      anulada: false,
    });
    await db.ventas.bulkPut([
      venta('va', '2026-11-10T12:00:00.000Z', 1000, 600),
      venta('vb', '2026-10-10T12:00:00.000Z', 500, 300),
    ]);
    await db.gastos.bulkPut([
      { id: 'ga', fecha: '2026-11-11T12:00:00.000Z', concepto: 'Luz', monto: 100, categoria: 'Servicios' },
      { id: 'gb', fecha: '2026-10-11T12:00:00.000Z', concepto: 'Luz', monto: 50, categoria: 'Servicios' },
    ]);
    await useVentasStore().cargarVentas();
    await useGastosStore().cargarGastos();
  }

  it('compara ventas, costo, ganancia y gastos lado a lado con diferencia', async () => {
    await sembrarVentasYGastos();
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/resumenes', name: 'resumenes', component: ResumenesView }],
    });
    await router.push('/resumenes');
    await router.isReady();
    const w = montar(ResumenesView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true }, plugins: [router] },
    });
    await flushPromises();
    await w.find('#cmp-a-inicio').setValue('2026-11-01');
    await w.find('#cmp-a-fin').setValue('2026-11-30');
    await w.find('#cmp-b-inicio').setValue('2026-10-01');
    await w.find('#cmp-b-fin').setValue('2026-10-31');
    await flushPromises();
    const texto = w.text();
    expect(texto).toContain('Comparar dos períodos');
    expect(texto).toContain('Ventas');
    expect(texto).toContain('$1,000.00');
    expect(texto).toContain('$500.00');
    expect(texto).toContain('Costo de lo vendido');
    expect(texto).toContain('Ganancia neta');
    // Ganancia neta A = 1000-600-100 = 300; B = 500-300-50 = 150.
    expect(texto).toContain('$300.00');
    expect(texto).toContain('$150.00');
    expect(texto).toContain('Gastos');
    w.unmount();
  });

  it('el Libro Diario sigue al cuadre hasta tocar sus fechas; luego es independiente y el texto lo dice', async () => {
    await sembrarVentasYGastos();
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/resumenes', name: 'resumenes', component: ResumenesView }],
    });
    await router.push('/resumenes');
    await router.isReady();
    const w = montar(ResumenesView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true }, plugins: [router] },
    });
    await esperar(() => w.text().includes('Ver libro diario'));
    await botonConTexto(w, 'Ver libro diario').trigger('click');
    await esperar(() => w.text().includes('lo sigue al cambiarlo'));
    expect(w.text()).toContain('lo sigue al cambiarlo');
    const desdeAntes = w.find('#libro-desde').element.value;
    // Tocar la fecha del libro lo desengancha.
    await w.find('#libro-desde').setValue('2026-10-01');
    await w.find('#libro-desde').trigger('change');
    await flushPromises();
    expect(w.text()).toContain('independiente del cuadre');
    // Cambiar el período del cuadre ya no pisa el filtro del libro.
    await botonConTexto(w, 'Mes ant').trigger('click');
    await flushPromises();
    expect(w.find('#libro-desde').element.value).toBe('2026-10-01');
    expect(desdeAntes).not.toBe('2026-10-01');
    // Y se puede volver a enganchar.
    await botonConTexto(w, 'Usar el período del cuadre').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('lo sigue al cambiarlo');
    w.unmount();
  });
});

describe('punto 10: a11y (letra, interruptor, etiquetas con nombre)', () => {
  it('link-btn a 14 px con alto táctil de 44 px e interruptor 52×32', () => {
    // Oleada 4: styles.css quedó en @import por sección.
    const css = [
      'base',
      'tarjetas',
      'listas-nav',
      'avisos-filas',
      'ventas-inventario',
      'cuadre-animaciones',
      'historial-stock',
      'onboarding-paneles',
      'utilidades',
    ]
      .map((n) => readFileSync(join(RAIZ, 'src/styles/' + n + '.css'), 'utf8'))
      .join('\n');
    const linkBtn = css.match(/\.link-btn \{[^}]*font-size[^}]*\}/s)[0];
    expect(linkBtn).toContain('font-size: 0.875rem');
    expect(linkBtn).toContain('min-height: 2.75rem');
    const sw = css.match(/\.switch \{[^}]*\}/s)[0];
    expect(sw).toContain('width: 52px');
    expect(sw).toContain('height: 32px');
  });

  it('no quedan aria-label genéricos Editar/Eliminar/Quitar/Anular en vistas y componentes', () => {
    for (const ruta of [
      'src/views/CajaView.vue',
      'src/views/ComprasView.vue',
      'src/views/VentasView.vue',
      'src/views/InventarioView.vue',
      'src/views/FiadosView.vue',
      'src/views/ClientesView.vue',
    ]) {
      const fuente = readFileSync(join(RAIZ, ruta), 'utf8');
      expect(fuente, ruta).not.toMatch(/aria-label="(Editar|Eliminar|Quitar|Anular)"/);
    }
  });
});
