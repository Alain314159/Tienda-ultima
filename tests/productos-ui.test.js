/**
 * Tests PROFUNDOS de InventarioView (catálogo) + useProductosStore —
 * Área 2 de la campaña de cobertura profunda (80-90% de la app).
 *
 * HITO 1 (2026-12-06): ProductosView desapareció; toda su funcionalidad
 * (formulario, lista, búsqueda, filtros, archivado) vive en InventarioView.
 * Aquí se ejercita el flujo REAL por el DOM: crear/editar/duplicados,
 * archivado, búsqueda, filtros de stock (4 valores), sugerencias y
 * normalización del nombre, y la pulsación larga (Editar/Archivar).
 * El precio es único por producto: ni empaques ni precios por cantidad.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';

// R3 P1 (revisión final): el formulario y los sheets de InventarioView
// migraron a reka-ui Dialog; el Dialog real no renderiza su contenido en
// happy-dom, así que se usa el mismo stub passthrough que en
// tests/accesibilidad-r11.test.js. Además, el stub reproduce el cierre por
// overlay del Dialog real (clic en .overlay -> update:open false): el test
// de pulsación larga lo necesita.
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
import { useUIStore } from '../src/stores/useUIStore';
import AppIcon from '../src/components/AppIcon.vue';
import InventarioView from '../src/views/InventarioView.vue';

async function montar() {
  const wrapper = mount(InventarioView, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  // Estos tests miran la lista completa: tras entrar (defecto «Con
  // existencia») se pone Todos, salvo filtro puesto desde fuera.
  if (useUIStore().filtroStock === 'con-existencia') useUIStore().setFiltroStock('todos');
  await flushPromises();
  await abrirForm(wrapper);
  return wrapper;
}

/** El formulario está oculto hasta tocar "Crear producto". */
async function abrirForm(w) {
  const btn = w.findAll('button').filter((b) => b.text().includes('Crear producto'))[0];
  await btn.trigger('click');
  await flushPromises();
}

/** Pulsación larga (~500 ms) sobre la cabecera de un producto. */
async function longPress(w, row) {
  await row.trigger('pointerdown', { clientX: 0, clientY: 0 });
  await new Promise((r) => setTimeout(r, 600));
  await flushPromises();
}

function botonSheet(w, texto) {
  return w.findAll('.sheet-btn').filter((b) => b.text().includes(texto))[0];
}

/** Espera hasta 3 s a que se cumpla una condición (store/BD). */
async function esperarCond(cond) {
  const fin = Date.now() + 3000;
  while (!cond() && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
}

async function clickGuardar(w, cond) {
  const btn = w.findAll('button.btn.pri').filter((b) => /Guardar|Actualizar|Guardando/.test(b.text()))[0];
  await btn.trigger('click');
  if (cond) {
    const fin = Date.now() + 3000;
    while (!cond() && Date.now() < fin) {
      await new Promise((r) => setTimeout(r, 25));
      await flushPromises();
    }
  } else {
    await new Promise((r) => setTimeout(r, 200));
    await flushPromises();
  }
}

/** Llena el formulario de producto por el DOM. */
async function llenarForm(w, o = {}) {
  if (o.nombre !== undefined) await w.find('input[placeholder="Nombre del producto"]').setValue(o.nombre);
  if (o.precio !== undefined) await w.find('input[placeholder="Precio de venta"]').setValue(o.precio);
  if (o.stockMin !== undefined) await w.find('input[placeholder="Stock mín."]').setValue(o.stockMin);
  if (o.unidad !== undefined) await w.find('input[placeholder^="Unidad (opcional"]').setValue(o.unidad);
  if (o.nota !== undefined) await w.find('textarea[placeholder^="Nota interna"]').setValue(o.nota);
}

async function sembrarProducto(p) {
  await db.productos.put({ archivado: false, stockMinimo: 5, ...p });
  await useProductosStore().cargarProductos();
}

async function sembrarLote(l) {
  await db.lotes.put({ cantidadVendida: 0, costo: 1, fecha: '2026-10-01T10:00:00.000Z', ...l });
  await useLotesStore().cargarLotes();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  await Promise.all([db.productos.clear(), db.lotes.clear(), db.ventas.clear()]);
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
});

// ============================================================
// SONDA — bugs confirmados por lectura de código, a cazar
// ============================================================
describe('SONDA InventarioView: bugs del flujo real de edición', () => {
  it('editar y VACIAR la unidad la borra de verdad', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarProducto({ id: 'p1', nombre: 'Harina', precio: 30, unidad: 'kg' });

    const w = await montar();
    await longPress(w, w.find('.inv-head'));
    await botonSheet(w, 'Editar').trigger('click');
    await flushPromises();
    await llenarForm(w, { unidad: '' });
    await clickGuardar(w, () => useProductosStore().productos.find((p) => p.id === 'p1')?.unidad === '');

    const p = await db.productos.get('p1');
    expect(p.unidad).toBe('');
    w.unmount();
  });

  it('el formulario ya no ofrece empaques ni precio por cantidad', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    const w = await montar();
    expect(w.text()).not.toContain('Empaques');
    expect(w.text()).not.toContain('Precio por cantidad');
    expect(w.findAll('button').filter((b) => b.text().includes('+ Agregar')).length).toBe(0);
    // El guardado sigue funcionando con solo nombre y precio único
    await llenarForm(w, { nombre: 'Gaseosa Cola', precio: '100' });
    await clickGuardar(w, () => useProductosStore().productos.length === 1);

    const prods = await db.productos.toArray();
    expect(prods.length).toBe(1);
    expect('empaques' in prods[0]).toBe(false);
    expect('preciosEscalonados' in prods[0]).toBe(false);
    w.unmount();
  });

  it('editar la nota refresca la fila de la lista al instante (v-memo)', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarProducto({ id: 'p1', nombre: 'Harina', precio: 30, nota: 'nota vieja' });

    const w = await montar();
    expect(w.text()).toContain('nota vieja');
    await longPress(w, w.find('.inv-head'));
    await botonSheet(w, 'Editar').trigger('click');
    await flushPromises();
    await llenarForm(w, { nota: 'nota nueva' });
    await clickGuardar(w, () => useProductosStore().productos.find((p) => p.id === 'p1')?.nota === 'nota nueva');

    expect(w.text()).toContain('nota nueva');
    expect(w.text()).not.toContain('nota vieja');
    w.unmount();
  });

  it('el stock de la fila ignora los empaques heredados: se muestra en unidades base', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarProducto({
      id: 'p1',
      nombre: 'Refresco',
      precio: 100,
      unidad: 'und',
      empaques: [{ nombre: 'caja', unidades: 24 }],
    });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 53 });

    const w = await montar();
    // 53 unidades tal cual: nada de "2 cajas + 5 und"
    expect(w.text()).toContain('Stock: 53');
    expect(w.text()).not.toContain('cajas');
    w.unmount();
  });
});

// ============================================================
// CREAR + VALIDACIÓN
// ============================================================
describe('InventarioView: crear producto', () => {
  it('crea el producto mínimo y cierra el formulario', async () => {
    const okSpy = vi.spyOn(toast, 'success').mockImplementation(() => {});
    const w = await montar();
    await llenarForm(w, { nombre: 'Gaseosa Cola', precio: '2400' });
    await clickGuardar(w, () => useProductosStore().productos.length === 1);

    const prods = await db.productos.toArray();
    expect(prods.length).toBe(1);
    // Normalización HITO 1: primera en mayúscula, resto en minúscula
    expect(prods[0].nombre).toBe('Gaseosa cola');
    expect(prods[0].precio).toBe(2400);
    expect(prods[0].stockMinimo).toBe(5);
    expect(prods[0].archivado).toBe(false);
    // Tras guardar, el formulario se cierra
    expect(w.find('#prod-nombre').exists()).toBe(false);
    expect(okSpy).toHaveBeenCalled();
    w.unmount();
  });

  it('crea con unidad y nota completos y precio único', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    const w = await montar();
    await llenarForm(w, { nombre: 'Cerveza', precio: '150', unidad: 'und', nota: 'nacional' });
    await clickGuardar(w, () => useProductosStore().productos.length === 1);

    const p = (await db.productos.toArray())[0];
    expect(p.unidad).toBe('und');
    expect(p.nota).toBe('nacional');
    expect(p.precio).toBe(150);
    expect('empaques' in p).toBe(false);
    expect('preciosEscalonados' in p).toBe(false);
    w.unmount();
  });

  it('rechaza sin nombre, precio 0, negativo e Infinity sin escribir nada', async () => {
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    const w = await montar();
    await llenarForm(w, { precio: '100' }); // sin nombre
    await clickGuardar(w);
    await llenarForm(w, { nombre: 'X', precio: '0' });
    await clickGuardar(w);
    await llenarForm(w, { nombre: 'X', precio: '-5' });
    await clickGuardar(w);
    await llenarForm(w, { nombre: 'X', precio: '1e999' });
    await clickGuardar(w);
    expect(errSpy).toHaveBeenCalledTimes(4);
    expect(await db.productos.count()).toBe(0);
    w.unmount();
  });

  it('duplicados: mismo nombre en distinto caso rechazado; editarse a sí mismo permitido', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    const w = await montar();
    await llenarForm(w, { nombre: 'Yogur', precio: '20' });
    await clickGuardar(w, () => useProductosStore().productos.length === 1);

    await abrirForm(w);
    await llenarForm(w, { nombre: 'YOGUR', precio: '25' });
    await clickGuardar(w);
    expect(errSpy).toHaveBeenCalledWith(
      'No se pudo guardar el producto: ya existe un producto con ese nombre.',
      expect.anything()
    );
    expect(await db.productos.count()).toBe(1);

    // Editarse a sí mismo manteniendo el nombre: permitido
    await longPress(w, w.find('.inv-head'));
    await botonSheet(w, 'Editar').trigger('click');
    await flushPromises();
    await llenarForm(w, { precio: '22' });
    await clickGuardar(w, () => useProductosStore().productos[0]?.precio === 22);
    expect(await db.productos.count()).toBe(1);
    expect((await db.productos.toArray())[0].precio).toBe(22);
    w.unmount();
  });
});

// ============================================================
// EDITAR — preserva lo que el formulario no edita
// ============================================================
describe('InventarioView: editar producto', () => {
  it('preserva id, codigo y fechaCreacion del original', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarProducto({
      id: 'p1',
      nombre: 'Viejo nombre',
      precio: 10,
      codigo: 'ABC-123',
      fechaCreacion: '2026-01-01T00:00:00.000Z',
    });

    const w = await montar();
    await longPress(w, w.find('.inv-head'));
    await botonSheet(w, 'Editar').trigger('click');
    await flushPromises();
    // Prefill completo
    expect(w.find('input[placeholder="Nombre del producto"]').element.value).toBe('Viejo nombre');
    expect(w.find('input[placeholder="Precio de venta"]').element.value).toBe('10');
    await llenarForm(w, { nombre: 'Nombre nuevo', precio: '15' });
    await clickGuardar(w, () => useProductosStore().productos.find((p) => p.id === 'p1')?.nombre === 'Nombre nuevo');

    const p = await db.productos.get('p1');
    expect(p.id).toBe('p1');
    expect(p.codigo).toBe('ABC-123');
    expect(p.fechaCreacion).toBe('2026-01-01T00:00:00.000Z');
    expect(p.precio).toBe(15);
    expect(await db.productos.count()).toBe(1); // sin duplicar
    w.unmount();
  });
});

// ============================================================
// LISTA — búsqueda, filtros, badges, archivado, expansión de lotes
// ============================================================
describe('InventarioView: lista y filtros', () => {
  it('búsqueda filtra por nombre (insensible) y por código', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Yogur natural', precio: 20, codigo: 'YB-1' });
    await sembrarProducto({ id: 'p2', nombre: 'Refresco', precio: 100, codigo: 'RB-2' });

    const w = await montar();
    await w.find('input[placeholder="Buscar..."]').setValue('yog');
    await flushPromises();
    expect(w.findAll('.inv-group').length).toBe(1);
    expect(w.text()).toContain('Yogur natural');

    await w.find('input[placeholder="Buscar..."]').setValue('rb-2');
    await flushPromises();
    expect(w.findAll('.inv-group').length).toBe(1);
    expect(w.text()).toContain('Refresco');

    await w.find('input[placeholder="Buscar..."]').setValue('zzz');
    await flushPromises();
    expect(w.text()).toContain('Sin productos');
    w.unmount();
  });

  it('al entrar manda Con existencia y Todos muestra también los de stock 0', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Con stock', precio: 20 });
    await sembrarProducto({ id: 'p2', nombre: 'Agotado', precio: 20 });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 10 });

    const w = await montar();
    expect(w.findAll('.inv-group').length).toBe(2);
    const activo = w.findAll('.chart-toggle button').filter((b) => b.classes().includes('activo'))[0];
    expect(activo.text()).toBe('Todos');
    w.unmount();
  });

  it('filtro Con existencia oculta los agotados', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Con stock', precio: 20 });
    await sembrarProducto({ id: 'p2', nombre: 'Agotado', precio: 20 });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 10 });

    const w = await montar();
    await w
      .findAll('.chart-toggle button')
      .filter((b) => b.text().includes('Con existencia'))[0]
      .trigger('click');
    await flushPromises();
    expect(w.findAll('.inv-group').length).toBe(1);
    expect(w.text()).toContain('Con stock');
    // El botón del filtro se llama "Agotados": mirar solo los grupos
    expect(
      w
        .findAll('.inv-group')
        .map((g) => g.text())
        .join(' ')
    ).not.toContain('Agotado');
    w.unmount();
  });

  it('filtro Agotados (desde dashboard) muestra solo agotados y Todos lo quita', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Con stock', precio: 20 });
    await sembrarProducto({ id: 'p2', nombre: 'Agotado', precio: 20 });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 10 });

    useUIStore().setFiltroStock('agotados', true);
    const w = await montar();
    expect(w.findAll('.inv-group').length).toBe(1);
    expect(w.text()).toContain('Agotado');
    expect(w.text()).not.toContain('Con stock');

    await w
      .findAll('.chart-toggle button')
      .filter((b) => b.text() === 'Todos')[0]
      .trigger('click');
    await flushPromises();
    expect(w.findAll('.inv-group').length).toBe(2);
    w.unmount();
  });

  it('filtro Stock bajo muestra solo los que están al límite', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Al limite', precio: 20, stockMinimo: 5 });
    await sembrarProducto({ id: 'p2', nombre: 'Holgado', precio: 20, stockMinimo: 2 });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 4 });
    await sembrarLote({ id: 'l2', productoId: 'p2', cantidadInicial: 50 });

    useUIStore().setFiltroStock('bajos', true);
    const w = await montar();
    expect(w.findAll('.inv-group').length).toBe(1);
    expect(w.text()).toContain('Al limite');
    w.unmount();
  });

  it('badges de estado: AGOTADO / BAJO / OK / ARCHIVADO', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Sin lotes', precio: 1 });
    await sembrarProducto({ id: 'p2', nombre: 'Al limite', precio: 1, stockMinimo: 5 });
    await sembrarProducto({ id: 'p3', nombre: 'Holgado', precio: 1, stockMinimo: 2 });
    await sembrarProducto({ id: 'p4', nombre: 'Viejo', precio: 1, archivado: true });
    await sembrarLote({ id: 'l2', productoId: 'p2', cantidadInicial: 4 });
    await sembrarLote({ id: 'l3', productoId: 'p3', cantidadInicial: 50 });

    const w = await montar();
    const txt = w.text();
    expect(txt).toContain('AGOTADO');
    expect(txt).toContain('BAJO');
    expect(txt).toContain('OK');
    // archivado no se ve por defecto
    expect(txt).not.toContain('Viejo');

    await w
      .findAll('button')
      .filter((b) => b.text().includes('Ver archivados'))[0]
      .trigger('click');
    await flushPromises();
    expect(w.text()).toContain('ARCHIVADO');
    w.unmount();
  });

  it('expandir un producto muestra sus lotes con Quedan X/Y y el valor total', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Harina', precio: 30, unidad: 'kg' });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 10, cantidadVendida: 4, costo: 2 });

    const w = await montar();
    await w.find('.inv-head').trigger('click'); // expandir
    await flushPromises();
    const txt = w.text();
    expect(txt).toContain('6/10');
    expect(txt).toContain('kg');
    expect(txt).toContain('12.00'); // 6 * $2
    w.unmount();
  });

  it('expandir un producto sin lotes muestra el vacío explícito', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Recien creado', precio: 30 });
    const w = await montar();
    await w.find('.inv-head').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Sin mercancía comprada (stock 0)');
    w.unmount();
  });
});

// ============================================================
// SUGERENCIAS Y NORMALIZACIÓN DEL NOMBRE (HITO 1)
// ============================================================
describe('InventarioView: sugerencias y normalización', () => {
  it('el input del nombre lleva spellcheck y autocorrector', async () => {
    const w = await montar();
    const input = w.find('#prod-nombre');
    expect(input.attributes('spellcheck')).toBe('true');
    expect(input.attributes('autocorrect')).toBe('on');
    expect(input.attributes('autocapitalize')).toBe('sentences');
    w.unmount();
  });

  it('al escribir aparecen sugerencias de productos existentes; tocar una la aplica', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Aceite de oliva', precio: 100 });
    await sembrarProducto({ id: 'p2', nombre: 'Aceite vegetal', precio: 80 });
    await sembrarProducto({ id: 'p3', nombre: 'Harina', precio: 30 });

    const w = await montar();
    expect(w.find('.sugerencias').exists()).toBe(false);
    await w.find('input[placeholder="Nombre del producto"]').setValue('acei');
    await flushPromises();
    expect(w.text()).toContain('¿Quisiste decir…?');
    expect(w.text()).toContain('Aceite de oliva');
    expect(w.text()).toContain('Aceite vegetal');
    // La caja de sugerencias solo trae los parecidos (la lista de abajo
    // sí muestra a Harina: por eso se mira solo .sugerencias)
    expect(w.find('.sugerencias').text()).not.toContain('Harina');

    await w
      .findAll('.sugerencia')
      .filter((b) => b.text() === 'Aceite vegetal')[0]
      .trigger('click');
    await flushPromises();
    expect(w.find('input[placeholder="Nombre del producto"]').element.value).toBe('Aceite vegetal');
    // El duplicado exacto ya no se sugiere (lo rechaza el guardado)
    expect(w.find('.sugerencias').exists()).toBe(false);
    w.unmount();
  });

  it('las sugerencias no bloquean: se puede guardar un nombre parecido', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await sembrarProducto({ id: 'p1', nombre: 'Aceite de oliva', precio: 100 });

    const w = await montar();
    await llenarForm(w, { nombre: 'Aceite de coco', precio: '90' });
    await clickGuardar(w, () => useProductosStore().productos.length === 2);
    expect(await db.productos.count()).toBe(2);
    w.unmount();
  });

  it('normaliza el nombre al guardar: primera en mayúscula, resto en minúscula', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    const w = await montar();
    await llenarForm(w, { nombre: 'gASEOSA COLA', precio: '100' });
    await clickGuardar(w, () => useProductosStore().productos.length === 1);
    expect((await db.productos.toArray())[0].nombre).toBe('Gaseosa cola');
    w.unmount();
  });
});

// ============================================================
// PULSACIÓN LARGA (HITO 1)
// ============================================================
describe('InventarioView: pulsación larga', () => {
  it('abre el sheet con Editar y Archivar; Editar abre el formulario prellenado', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await sembrarProducto({ id: 'p1', nombre: 'Harina', precio: 30 });

    const w = await montar();
    await longPress(w, w.find('.inv-head'));
    expect(botonSheet(w, 'Editar').exists()).toBe(true);
    expect(botonSheet(w, 'Archivar').exists()).toBe(true);

    await botonSheet(w, 'Editar').trigger('click');
    await flushPromises();
    expect(w.find('#prod-nombre').exists()).toBe(true);
    expect(w.find('input[placeholder="Nombre del producto"]').element.value).toBe('Harina');
    expect(w.find('input[placeholder="Precio de venta"]').element.value).toBe('30');
    w.unmount();
  });

  it('la pulsación larga NO expande el grupo', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Harina', precio: 30 });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 10 });

    const w = await montar();
    await longPress(w, w.find('.inv-head'));
    expect(w.find('.inv-lotes').exists()).toBe(false);
    // Cerrar el sheet y pulsar corto: ahí sí expande
    await w.find('.overlay').trigger('click');
    await flushPromises();
    await w.find('.inv-head').trigger('click');
    await flushPromises();
    expect(w.find('.inv-lotes').exists()).toBe(true);
    w.unmount();
  });

  it('una pulsación corta (soltar antes de 500 ms) no abre el sheet', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Harina', precio: 30 });

    const w = await montar();
    const row = w.find('.inv-head');
    await row.trigger('pointerdown', { clientX: 0, clientY: 0 });
    await row.trigger('pointerup');
    await new Promise((r) => setTimeout(r, 600));
    await flushPromises();
    expect(botonSheet(w, 'Editar')).toBeUndefined();
    w.unmount();
  });
});

// ============================================================
// ARCHIVAR / RESTAURAR — con las reglas de negocio reales
// ============================================================
describe('InventarioView: archivar y restaurar', () => {
  it('bloquea archivar con stock > 0 (toast, sin confirmación)', async () => {
    const errSpy = vi.spyOn(toast, 'error').mockImplementation(() => {});
    await sembrarProducto({ id: 'p1', nombre: 'Con stock', precio: 20 });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 5 });

    const w = await montar();
    await longPress(w, w.find('.inv-head'));
    await botonSheet(w, 'Archivar').trigger('click');
    await flushPromises();
    expect(errSpy).toHaveBeenCalledWith('No archivar con stock > 0', expect.anything());
    expect((await db.productos.get('p1')).archivado).toBe(false);
    w.unmount();
  });

  it('con stock 0: confirmación → archivado, sale de la lista, Ver archivados lo muestra y Restaurar lo devuelve', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await sembrarProducto({ id: 'p1', nombre: 'Vacío', precio: 20 });

    const w = await montar();
    await longPress(w, w.find('.inv-head'));
    await botonSheet(w, 'Archivar').trigger('click');
    await flushPromises();
    useUIStore().okConfirm();
    await esperarCond(() => useProductosStore().productos.find((p) => p.id === 'p1')?.archivado === true);
    expect(useProductosStore().productos.find((p) => p.id === 'p1')?.archivado).toBe(true);

    // Fuera de la lista activa
    expect(w.findAll('.inv-group').length).toBe(0);

    // Ver archivados
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Ver archivados'))[0]
      .trigger('click');
    await flushPromises();
    expect(w.findAll('.inv-group').length).toBe(1);

    // Restaurar (pulsación larga → Restaurar)
    await longPress(w, w.find('.inv-head'));
    await botonSheet(w, 'Restaurar').trigger('click');
    await esperarCond(() => useProductosStore().productos.find((p) => p.id === 'p1')?.archivado === false);
    expect((await db.productos.get('p1')).archivado).toBe(false);
    expect(w.findAll('.inv-group').length).toBe(1);
    w.unmount();
  });
});

// ============================================================
// STORE — precio único y formato de stock
// ============================================================
describe('useProductosStore: precio único y formatStock', () => {
  it('guardarProducto NO persiste escalones ni empaques heredados en un alta', async () => {
    const s = useProductosStore();
    await s.guardarProducto({
      nombre: 'Mayorista',
      precio: 100,
      // Campos de una versión vieja: el store debe ignorarlos
      preciosEscalonados: [{ min: 12, precio: 85 }],
      empaques: [{ nombre: 'caja', unidades: 24 }],
    });
    const p = await db.productos.get(s.productos[0].id);
    expect(p.precio).toBe(100);
    expect('preciosEscalonados' in p).toBe(false);
    expect('empaques' in p).toBe(false);
  });

  it('formatStock ignora los empaques heredados: cantidad tal cual', async () => {
    await sembrarProducto({
      id: 'p1',
      nombre: 'Gaseosa',
      precio: 100,
      unidad: 'und',
      empaques: [
        { nombre: 'caja', unidades: 24 },
        { nombre: 'bandeja', unidades: 30 },
      ],
    });
    const s = useProductosStore();
    // Antes: "1 bandeja + 23 und". Ahora: unidades base, sin descomponer
    expect(s.formatStock('p1', 53)).toBe('53');
    expect(s.formatStock('p1', 54)).toBe('54');
    expect(s.formatStock('p1', 53.5)).toBe('53.5');
    expect(s.formatStock('p1', 0.5)).toBe('0.5');
  });

  it('formatStock sin empaques respeta fracciones tal cual', async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Queso', precio: 100, unidad: 'kg' });
    const s = useProductosStore();
    expect(s.formatStock('p1', 2.5)).toBe('2.5');
    expect(s.formatStock('p1', 7)).toBe('7');
  });

  it("productosFiltrados: 'con-existencia' oculta los agotados y 'todos' no filtra", async () => {
    await sembrarProducto({ id: 'p1', nombre: 'Con stock', precio: 20 });
    await sembrarProducto({ id: 'p2', nombre: 'Agotado', precio: 20 });
    await sembrarLote({ id: 'l1', productoId: 'p1', cantidadInicial: 10 });

    const s = useProductosStore();
    useUIStore().setFiltroStock('con-existencia');
    expect(s.productosFiltrados.map((p) => p.id)).toEqual(['p1']);
    useUIStore().setFiltroStock('todos');
    expect(s.productosFiltrados.map((p) => p.id).sort()).toEqual(['p1', 'p2']);
    // Limpiar vuelve a «Con existencia», el defecto (Alain 2026-12-23).
    useUIStore().limpiarFiltroStock();
    expect(s.productosFiltrados.map((p) => p.id)).toEqual(['p1']);
  });
});
