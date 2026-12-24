/**
 * Tests del LOTE UX-1 (navegación / búsqueda / encabezados):
 * - E14: BottomNav marca "Más" al venir de una sección del menú Más +
 *   encabezado con el nombre de la sección en cada vista.
 * - E16: filas con id ref-<id> (socios y gastos en Caja, fiados) y la
 *   búsqueda global indexa compras y fiados.
 * - E17: paginación "Mostrar más" por grupo + texto unificado.
 * - M10a: acceso rápido a cobrar fiados en el Inicio.
 * - M10b: búsqueda global con conteo, enlace "Ver todos en Inventario"
 *   y mínimo de 2 caracteres.
 * - P17: Fiados "X pendientes (Y vencidos)" y badge "Sin cierre" para
 *   el grupo __antiguos__.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { ref } from 'vue';

const mockPush = vi.hoisted(() => vi.fn());
const mockReplace = vi.hoisted(() => vi.fn());
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace, currentRoute: { value: { name: 'dashboard' } } }),
  useRoute: () => ({ hash: '', query: {} }),
}));

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useFiadosStore } from '../src/stores/useFiadosStore';
import { useHistorial } from '../src/composables/useHistorial';
import AppIcon from '../src/components/AppIcon.vue';
import BottomNav from '../src/components/BottomNav.vue';
import GlobalSearch from '../src/components/GlobalSearch.vue';
import DashboardView from '../src/views/DashboardView.vue';
import FiadosView from '../src/views/FiadosView.vue';
import CajaView from '../src/views/CajaView.vue';
import VentasView from '../src/views/VentasView.vue';
import ComprasView from '../src/views/ComprasView.vue';
import InventarioView from '../src/views/InventarioView.vue';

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
import ResumenesView from '../src/views/ResumenesView.vue';
import TurnosEmpleadosView from '../src/views/TurnosEmpleadosView.vue';

beforeEach(async () => {
  setActivePinia(createPinia());
  mockPush.mockClear();
  mockReplace.mockClear();
  localStorage.clear();
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.gastos.clear(),
    db.fiados.clear(),
    db.cierres.clear(),
    db.movCaja.clear(),
    db.arqueos.clear(),
    db.asientos.clear(),
    db.socios.clear(),
    db.capital.clear(),
    db.retiros.clear(),
    db.distribuciones.clear(),
    db.config.clear(),
  ]);
  useConfigStore().cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
});

function montar(componente, props = {}) {
  return mount(componente, {
    props,
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
}

async function esperar(cond, ms = 5000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}

describe('E14: BottomNav marca "Más" desde las secciones del menú Más', () => {
  // ADR-0015: turnos-empleados ya no es sección (cuentas desactivadas).
  // Oleada 1: Fiados salió a la barra y Compras entró en la hoja.
  it.each(['caja', 'resumenes', 'compras', 'clientes'])('sec=%s marca Más como activo con el sheet cerrado', (sec) => {
    const w = montar(BottomNav, { sec, masActivo: false });
    const botones = w.findAll('button');
    const mas = botones.filter((b) => b.text().trim() === 'Más')[0];
    expect(mas.classes()).toContain('activo');
    w.unmount();
  });

  it('en Inicio/Ventas/Fiados/Inventario, Más no queda marcado si el sheet está cerrado', () => {
    for (const sec of ['dashboard', 'ventas', 'fiados', 'inventario']) {
      const w = montar(BottomNav, { sec, masActivo: false });
      const mas = w.findAll('button').filter((b) => b.text().trim() === 'Más')[0];
      expect(mas.classes()).not.toContain('activo');
      w.unmount();
    }
  });
});

describe('E14: cada vista tiene encabezado con el nombre de la sección', () => {
  it.each([
    [DashboardView, 'Inicio'],
    [VentasView, 'Ventas'],
    [ComprasView, 'Compras'],
    [InventarioView, 'Inventario'],
    [CajaView, 'Caja'],
    [FiadosView, 'Fiados'],
    [ResumenesView, 'Resúmenes'],
    [TurnosEmpleadosView, 'Turnos y empleados'],
  ])('%s muestra su nombre en h1.view-title', async (Vista, nombre) => {
    const w = montar(Vista);
    await flushPromises();
    await new Promise((r) => setTimeout(r, 150));
    await flushPromises();
    const h1 = w.find('h1.view-title');
    expect(h1.exists()).toBe(true);
    expect(h1.text().trim()).toBe(nombre);
    w.unmount();
  });
});

describe('E16: filas con id ref-<id> y búsqueda global de compras y fiados', () => {
  const estadoBase = {
    productos: [],
    ventas: [],
    socios: [],
    gastos: [],
    compras: [{ id: 'c1', productoNombre: 'Arroz', total: 100 }],
    fiados: [
      { id: 'f1', cliente: 'María', total: 50, abonado: 10, saldoPendiente: 40, estado: 'pendiente' },
      { id: 'f2', cliente: 'Pedro', total: 30, abonado: 30, saldoPendiente: 0, estado: 'pagado' },
    ],
    stockDe: () => 0,
    formatMoney: (v) => '$' + v,
  };

  async function montarBusqueda(termino) {
    const w = montar(GlobalSearch, { abierto: true, state: estadoBase });
    await flushPromises();
    await w.find('input').setValue(termino);
    // R4 P12: debounce (200 ms) antes de leer los resultados.
    await new Promise((r) => setTimeout(r, 300));
    await flushPromises();
    return w;
  }

  it('una compra aparece como resultado tipo "compra" y navega a Compras', async () => {
    const w = await montarBusqueda('arr');
    expect(w.text()).toContain('Arroz');
    expect(w.text()).toContain('compra');
    const item = w.findAll('.drop-item').filter((d) => d.text().includes('Arroz'))[0];
    await item.trigger('click');
    expect(w.emitted('ir')).toEqual([['compras', 'c1']]);
    w.unmount();
  });

  it('un fiado pendiente aparece como resultado tipo "fiado" y navega a Fiados', async () => {
    const w = await montarBusqueda('mar');
    expect(w.text()).toContain('María');
    expect(w.text()).toContain('fiado');
    expect(w.text()).toContain('Debe $40');
    const item = w.findAll('.drop-item').filter((d) => d.text().includes('María'))[0];
    await item.trigger('click');
    expect(w.emitted('ir')).toEqual([['fiados', 'f1']]);
    w.unmount();
  });

  it('un fiado pagado no se indexa', async () => {
    const w = await montarBusqueda('ped');
    expect(w.text()).toContain('Sin resultados');
    w.unmount();
  });

  it('las filas de fiados llevan id ref-<id>', async () => {
    await db.fiados.put({
      id: 'f1',
      ventaId: 'v1',
      cliente: 'María',
      total: 50,
      abonado: 10,
      saldoPendiente: 40,
      fechaVenta: '2026-12-01T10:00:00.000Z',
      fechaVencimiento: '2026-12-20',
      estado: 'pendiente',
      abonos: [],
    });
    await useFiadosStore().cargarFiados();
    const w = montar(FiadosView);
    await flushPromises();
    expect(w.find('#ref-f1').exists()).toBe(true);
    w.unmount();
  });

  it('las filas de socios y de gastos en Caja llevan id ref-<id>', async () => {
    await db.socios.put({
      id: 'so1',
      nombre: 'Ana',
      porcentaje: 50,
      aporte: 100,
      fecha: '2026-09-01T10:00:00.000Z',
      activo: true,
    });
    await db.gastos.put({
      id: 'g1',
      fecha: '2026-12-01T10:00:00.000Z',
      categoria: 'Luz',
      concepto: 'Pago de luz',
      monto: 25,
      metodoPago: 'efectivo',
      saleDeCaja: true,
    });
    const w = montar(CajaView);
    await esperar(() => w.find('#ref-so1').exists());
    expect(w.find('#ref-so1').exists()).toBe(true);
    expect(w.find('#ref-g1').exists()).toBe(true);
    w.unmount();
  });
});

describe('E17: paginación "Mostrar más" por grupo y texto unificado', () => {
  it('mostrarMasGrupo avanza solo su grupo, no los demás', () => {
    const actual = ref(Array.from({ length: 45 }, (_, i) => ({ id: 'a' + i, fecha: '2026-12-01T12:00:00.000Z' })));
    const hist = useHistorial(() => actual.value);
    expect(hist.itemsMostradosGrupo(actual.value, 'actual')).toHaveLength(20);
    expect(hist.itemsMostradosGrupo(actual.value, 'cie1')).toHaveLength(20);
    hist.mostrarMasGrupo('actual');
    expect(hist.itemsMostradosGrupo(actual.value, 'actual')).toHaveLength(40);
    expect(hist.itemsMostradosGrupo(actual.value, 'cie1')).toHaveLength(20);
    expect(hist.restantesGrupo(actual.value, 'actual')).toBe(5);
    expect(hist.restantesGrupo(actual.value, 'cie1')).toBe(25);
    hist.reset();
    expect(hist.itemsMostradosGrupo(actual.value, 'actual')).toHaveLength(20);
  });

  it('etiquetaMostrarMas es el texto único del botón', () => {
    const hist = useHistorial(() => []);
    expect(hist.etiquetaMostrarMas(25)).toBe('Mostrar más (25 restantes)');
    expect(hist.etiquetaMostrarMas(5)).toBe('Mostrar más (5 restantes)');
    expect(hist.etiquetaMostrarMas(0)).toBe('Mostrar más (0 restantes)');
  });

  it('Ventas, Compras y Caja usan el texto unificado (sin los textos viejos)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join, dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
    for (const archivo of ['src/views/VentasView.vue', 'src/views/ComprasView.vue', 'src/views/CajaView.vue']) {
      const src = readFileSync(join(raiz, archivo), 'utf8');
      expect(src).toContain('etiquetaMostrarMas');
      expect(src).not.toContain('Mostrar 20 mas');
      expect(src).not.toContain('Math.min(20,');
    }
  });
});

describe('M10a: acceso rápido a cobrar fiados en el Inicio', () => {
  it('hay 5 accesos y el quinto es "Cobrar fiados" hacia Fiados', async () => {
    const w = montar(DashboardView);
    await flushPromises();
    const fila = w.find('.quick-row');
    const textos = fila.findAll('button').map((b) => b.text().trim());
    expect(textos).toEqual(['Nueva venta', 'Nueva compra', 'Nuevo gasto', 'Registrar arqueo', 'Cobrar fiados']);
    await fila.findAll('button')[4].trigger('click');
    // Oleada 1: entre secciones se navega con replace.
    expect(mockReplace).toHaveBeenCalledWith({ name: 'fiados' });
    w.unmount();
  });
});

describe('M10b: búsqueda global con conteo, "Ver todos" y mínimo de 2 caracteres', () => {
  it('con 1 carácter pide 2 como mínimo en vez de "Sin resultados"', async () => {
    const w = montar(GlobalSearch, {
      abierto: true,
      state: { productos: [], ventas: [], socios: [], gastos: [], compras: [], fiados: [] },
    });
    await flushPromises();
    await w.find('input').setValue('a');
    // R4 P12: debounce (200 ms) antes de leer el aviso.
    await new Promise((r) => setTimeout(r, 300));
    await flushPromises();
    expect(w.text()).toContain('Escribe al menos 2 caracteres para buscar');
    expect(w.text()).not.toContain('Sin resultados');
    w.unmount();
  });

  it('con resultados muestra el conteo y el enlace "Ver todos en Inventario"', async () => {
    const w = montar(GlobalSearch, {
      abierto: true,
      state: {
        productos: [],
        ventas: [],
        socios: [],
        gastos: [],
        compras: [{ id: 'c1', productoNombre: 'Arroz', total: 100 }],
        fiados: [],
        stockDe: () => 0,
        formatMoney: (v) => '$' + v,
      },
    });
    await flushPromises();
    await w.find('input').setValue('arr');
    // R4 P12: la búsqueda corre con debounce (200 ms): esperar a que el
    // valor con debounce se propague antes de leer el conteo.
    await new Promise((r) => setTimeout(r, 300));
    await flushPromises();
    expect(w.text()).toContain('1 resultado');
    expect(w.text()).toContain('Ver todos en Inventario');
    const enlace = w.findAll('button').filter((b) => b.text().includes('Ver todos en Inventario'))[0];
    await enlace.trigger('click');
    expect(w.emitted('ir')).toEqual([['inventario', 'busq:arr']]);
    w.unmount();
  });

  it('sin escribir, el aviso indica el mínimo de 2 caracteres', async () => {
    const w = montar(GlobalSearch, { abierto: true, state: {} });
    await flushPromises();
    expect(w.text()).toContain('Busca productos, clientes');
    w.unmount();
  });
});

describe('P17: Fiados "X pendientes (Y vencidos)" y badge "Sin cierre"', () => {
  it('el encabezado desglosa vencidos dentro de pendientes', async () => {
    const base = {
      ventaId: 'v1',
      total: 50,
      abonado: 10,
      saldoPendiente: 40,
      fechaVenta: '2026-12-01T10:00:00.000Z',
      estado: 'pendiente',
      abonos: [],
    };
    await db.fiados.bulkPut([
      { ...base, id: 'f1', cliente: 'Vencida', fechaVencimiento: '2026-01-01' },
      { ...base, id: 'f2', cliente: 'Al día', fechaVencimiento: '2999-01-01' },
      { ...base, id: 'f3', cliente: 'Pagada', estado: 'pagado', abonado: 50, saldoPendiente: 0 },
    ]);
    await useFiadosStore().cargarFiados();
    const w = montar(FiadosView);
    await flushPromises();
    const sub = w.find('.balance .sub').text().replace(/\s+/g, ' ');
    // R3 P8: plurales de verdad (1 pendiente / 2 pendientes).
    expect(sub).toContain('2 pendientes (1 vencido)');
    expect(sub).toContain('1 pagado');
    // La sección Pendientes solo cuenta los no vencidos (sin duplicar).
    expect(w.text()).toContain('Pendientes (1)');
    expect(w.text()).toContain('Vencidos (1)');
    w.unmount();
  });

  it('Ventas y Compras muestran "Sin cierre" en el grupo __antiguos__', async () => {
    const { readFileSync } = await import('node:fs');
    const { join, dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
    for (const archivo of ['src/views/VentasView.vue', 'src/views/ComprasView.vue']) {
      const src = readFileSync(join(raiz, archivo), 'utf8');
      // H-M4: el ternario ganó una tercera rama (__fecha-invalida__ → '⚠ Revisar');
      // el badge de __antiguos__ sigue siendo 'Sin cierre', no 'CERRADO'.
      expect(src).toContain(`g.cierre.id === '__antiguos__'
              ? 'Sin cierre'
              : g.cierre.id === '__fecha-invalida__'
                ? '⚠ Revisar'
                : 'CERRADO'`);
    }
    // Y el grupo existe: registros sin cierre se agrupan bajo __antiguos__.
    const items = ref([{ id: 'v1', fecha: '2026-08-20T12:00:00.000Z' }]);
    const hist = useHistorial(() => items.value);
    const g = hist.agruparActual();
    expect(g.cerrados[0].cierre.id).toBe('__antiguos__');
  });
});
