/**
 * Tests PROFUNDOS de InventarioView — Área 5 de la campaña de cobertura
 * profunda (80-90% de la app).
 *
 * Valoración del inventario, agrupación expandible por producto y share
 * sheet. La Merma / Ajuste y los "Últimos ajustes" salieron de esta vista
 * en el HITO 1 (2026-12-06): su lógica intacta vive en
 * src/components/MermaAjuste.vue y se prueba en tests/merma-ajuste.test.js.
 * El formulario de producto y la lista con filtros viven aquí desde que
 * Inventario absorbió a Productos: se prueban en tests/productos-ui.test.js.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

// R3 P1 (revisión final): los sheets de InventarioView migraron a reka-ui
// Dialog; el Dialog real no renderiza su contenido en happy-dom, así que se
// usa el mismo stub passthrough que en tests/accesibilidad-r11.test.js.
// Además, el stub reproduce el cierre por overlay del Dialog real (clic en
// .overlay -> update:open false): los tests de cierre lo necesitan.
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({
    name: nombre,
    props: ['open'],
    template: '<div v-if="open" @click="alClick"><slot /></div>',
    methods: {
      alClick(e) {
        const t = e.target;
        if (t && t.closest && t.closest('.overlay')) this.$emit('update:open', false);
      },
    },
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

import { db } from '../src/db';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useUIStore } from '../src/stores/useUIStore';
import AppIcon from '../src/components/AppIcon.vue';
import InventarioView from '../src/views/InventarioView.vue';

async function montar() {
  const wrapper = mount(InventarioView, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  return wrapper;
}

async function sembrarProducto(p) {
  await db.productos.put({ archivado: false, stockMinimo: 5, ...p });
}

async function sembrarLote(l) {
  await db.lotes.put({ cantidadVendida: 0, costo: 1, fecha: '2026-10-01T10:00:00.000Z', ...l });
}

async function cargarTodo() {
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useAjustesStore().cargarAjustes();
}

/** Dos lotes FIFO: 10 und @ $1 (viejo) + 10 und @ $3 (nuevo). */
async function sembrarInventarioBase() {
  await sembrarProducto({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und' });
  await sembrarLote({ id: 'lA', productoId: 'p1', cantidadInicial: 10, costo: 1, fecha: '2026-10-01T10:00:00.000Z' });
  await sembrarLote({ id: 'lB', productoId: 'p1', cantidadInicial: 10, costo: 3, fecha: '2026-10-05T10:00:00.000Z' });
  await cargarTodo();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  // Limpieza TOTAL (6.1): sin ella, filas de otros tests (cambios,
  // descartes, syncMeta, pasivos, auditorias…) contaminan los conteos y
  // los fallos dependen del orden de ejecución.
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
  await cargarTodo();
});

// ============================================================
// INVENTARIO AGRUPADO + RESUMEN
// ============================================================
describe('InventarioView: resumen y agrupación', () => {
  it('balance: valor, unidades y lotes activos; grupos expandibles con sus lotes', async () => {
    await sembrarInventarioBase();
    await sembrarProducto({ id: 'p2', nombre: 'Vacio sin lotes', precio: 10 });
    await sembrarProducto({ id: 'p3', nombre: 'Archivado con lote', precio: 10, archivado: true });
    await sembrarLote({ id: 'lC', productoId: 'p3', cantidadInicial: 5, costo: 1 });
    await cargarTodo();

    const w = await montar();
    // Balance: 40 + 5 = 45 · 25 unidades · 3 lotes activos
    expect(w.text()).toContain('$45.00');
    expect(w.text()).toContain('25 unidades');
    expect(w.text()).toContain('3 lotes');

    // Al entrar manda «Con existencia» (Alain 2026-12-23): el vacío
    // queda fuera hasta tocar Todos; archivados fuera siempre.
    expect(w.findAll('.inv-group').length).toBe(1);
    await w
      .findAll('.chart-toggle button')
      .filter((b) => b.text() === 'Todos')[0]
      .trigger('click');
    await flushPromises();
    const grupos = w.findAll('.inv-group');
    expect(grupos.length).toBe(2);
    expect(grupos[0].text()).toContain('Aceite');
    expect(grupos.map((g) => g.text()).join(' ')).toContain('Vacio sin lotes');
    expect(grupos.map((g) => g.text()).join(' ')).not.toContain('Archivado con lote');

    // Expandir Aceite: lotes con quedan/total y valor
    await w.find('.inv-head').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('10/10');
    expect(w.text()).toContain('10.00'); // 10 × $1
    expect(w.text()).toContain('30.00'); // 10 × $3
    w.unmount();
  });

  it('inventario vacío muestra el vacío explícito', async () => {
    const w = await montar();
    expect(w.text()).toContain('Aún no hay productos');
    expect(w.text()).toContain('$0.00');
    w.unmount();
  });

  it('la vista ya no trae la tarjeta Merma/Ajuste ni Últimos ajustes', async () => {
    await sembrarInventarioBase();
    const w = await montar();
    expect(w.text()).not.toContain('Merma / Ajuste');
    expect(w.text()).not.toContain('Últimos ajustes');
    expect(w.text()).not.toContain('Registrar Ajuste');
    w.unmount();
  });

  it('share sheet: se abre desde el botón y se cierra', async () => {
    await sembrarInventarioBase();
    const w = await montar();
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Compartir precios'))[0]
      .trigger('click'); // en el menú «Más acciones»
    await flushPromises();
    expect(useUIStore().shareSheetAbierto).toBe(true);
    expect(w.text()).toContain('Compartir precios');
    expect(w.text()).toContain('Compartir existencia');

    // Cerrar por el overlay
    await w.find('.overlay').trigger('click');
    await flushPromises();
    expect(useUIStore().shareSheetAbierto).toBe(false);
    w.unmount();
  });
});
