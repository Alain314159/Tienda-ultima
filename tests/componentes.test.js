/**
 * Tests de comportamiento de componentes clave:
 *  - GlobalSearch.vue: búsqueda global con MiniSearch (fuzzy/prefijo, exclusiones, emisión de navegación)
 */
import { describe, it, expect, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

import { createPinia, setActivePinia } from 'pinia';
import { db } from '../src/db';
import VentasView from '../src/views/VentasView.vue';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import GlobalSearch from '../src/components/GlobalSearch.vue';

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

// ===== GlobalSearch.vue =====
function estadoBase() {
  return {
    productos: [
      { id: 'p1', nombre: 'Coca Cola 2L' },
      { id: 'p2', nombre: 'Pan de molde' },
      { id: 'p3', nombre: 'Leche entera' },
      { id: 'pX', nombre: 'Coca zero', archivado: true },
    ],
    ventas: [
      { id: 'v1', items: [{ nombre: 'Coca Cola 2L' }, { nombre: 'Pan de molde' }], total: 250 },
      { id: 'v2', items: [{ nombre: 'Leche entera' }], total: 90, anulada: true },
    ],
    gastos: [{ id: 'g1', concepto: 'Pago electricidad', categoria: 'Servicios', monto: 1200 }],
    stockDe: () => 12,
    formatMoney: (v) => '$' + Number(v).toFixed(2),
  };
}

function montarBusqueda(abierto = true, state = estadoBase()) {
  return mount(GlobalSearch, { props: { abierto, state } });
}

async function escribir(wrapper, texto) {
  await wrapper.find('input').setValue(texto);
  // R4 P12: la búsqueda corre con debounce (200 ms): esperar a que el
  // valor con debounce se propague antes de leer los resultados.
  await new Promise((r) => setTimeout(r, 300));
  await flushPromises();
}

describe('GlobalSearch.vue', () => {
  it('renderiza solo cuando abierto', () => {
    expect(montarBusqueda(false).find('.modal-box').exists()).toBe(false);
    expect(montarBusqueda(true).find('.modal-box').exists()).toBe(true);
  });

  it('sin query muestra la ayuda; con menos de 2 caracteres pide 2 (M10b, LOTE UX-1)', async () => {
    const w = montarBusqueda(true);
    expect(w.text()).toContain('Busca productos, clientes, ventas, gastos, compras y fiados');

    await escribir(w, 'c');
    expect(w.findAll('.drop-item')).toHaveLength(0);
    // M10b: con 1 carácter ya no dice "Sin resultados" (parecía que no
    // había nada): indica el mínimo de 2 caracteres.
    expect(w.text()).toContain('Escribe al menos 2 caracteres para buscar');
    expect(w.text()).not.toContain('Sin resultados');
  });

  it('encuentra productos por prefijo y muestra stock formateado', async () => {
    const w = montarBusqueda(true);
    await escribir(w, 'coc');
    const items = w.findAll('.drop-item');
    expect(items.length).toBeGreaterThanOrEqual(1);
    expect(w.text()).toContain('Coca Cola 2L');
    expect(w.text()).toContain('Stock 12');
    // el archivado no aparece
    expect(w.text()).not.toContain('Coca zero');
  });

  it('búsqueda difusa tolera un error de tipeo (fuzzy de MiniSearch)', async () => {
    const w = montarBusqueda(true);
    // MiniSearch se carga bajo demanda (import() dinámico): los microtask
    // flush no bastan — vi.waitFor sondea hasta que el índice se construye.
    // 'electricidad' tiene 12 letras: tolerancia ~2 ediciones
    await escribir(w, 'electicidad');
    await vi.waitFor(() => expect(w.text()).toContain('Servicios: Pago electricidad'), { timeout: 10000 });
  });

  it('mientras MiniSearch carga, la subcadena sigue funcionando (degradación suave)', async () => {
    const w = montarBusqueda(true);
    // Sin esperas: el módulo puede no estar aún, pero la búsqueda por
    // subcadena exacta debe devolver resultados igualmente
    await escribir(w, 'coca');
    expect(w.text()).toContain('Coca Cola 2L');
  });

  it('subcadena también matchea (comportamiento previo preservado)', async () => {
    const w = montarBusqueda(true);
    await escribir(w, 'molde');
    expect(w.text()).toContain('Pan de molde');
  });

  it('las ventas anuladas quedan excluidas de los resultados', async () => {
    const w = montarBusqueda(true);
    await escribir(w, 'leche');
    const texto = w.text();
    // el producto "Leche entera" sí aparece
    expect(texto).toContain('Leche entera');
    // pero la venta anulada v2 (que contenía leche) no debe listarse como venta
    const tipos = w.findAll('.badge').map((b) => b.text());
    expect(tipos).not.toContain('venta');
  });

  it('los resultados emiten ir con sección y refId al pulsarlos', async () => {
    const w = montarBusqueda(true);
    await escribir(w, 'coc');
    const item = w.findAll('.drop-item')[0];
    await item.trigger('click');
    const eventos = w.emitted('ir');
    expect(eventos).toBeTruthy();
    const [sec, refId] = eventos[0];
    expect(sec).toBe('inventario');
    expect(refId).toBe('p1');
    // limpia el query tras navegar
    expect(w.find('input').element.value).toBe('');
  });

  it('los gastos también son encontrables', async () => {
    const w = montarBusqueda(true);
    await escribir(w, 'electricidad');
    expect(w.text()).toContain('Servicios: Pago electricidad');
    // Sin socios en la búsqueda (ADR-0016): ningún resultado de socio.
    await escribir(w, 'maria');
    expect(w.text()).not.toContain('Maria Lopez');
  });

  // A-E3 (lote r11): GlobalSearch es un Dialog de reka-ui; el cierre por
  // fuera ya no es un @click.self en .modal sino la senal update:open
  // del dialogo (Escape o click fuera). El stub de DialogRoot emite esa
  // senal y el componente debe traducirla a 'cerrar'.
  it('cerrar emite cerrar cuando el dialogo se cierra (Escape o click fuera)', async () => {
    const w = montarBusqueda(true);
    await w.findComponent({ name: 'DialogRoot' }).vm.$emit('update:open', false);
    expect(w.emitted('cerrar')).toHaveLength(1);
  });
});

describe('VentasView.vue (regresión v-memo expansión)', () => {
  it('clic en el encabezado de una venta expande el detalle con botones de anulación por ítem', async () => {
    setActivePinia(createPinia());
    const ventasStore = useVentasStore();
    const configStore = useConfigStore();
    const productosStore = useProductosStore();

    configStore.cfg.periodoInicio = new Date(Date.now() - 30 * 86400000).toISOString();
    productosStore.productos = [{ id: 'p_1', nombre: 'A', precio: 25, archivado: false }];
    const venta = {
      id: 'v_multi',
      fecha: new Date().toISOString(),
      items: [
        { productoId: 'p_1', nombre: 'A', cantidad: 3, precio: 25, costo: 45, ganancia: 30, lotesUsados: [] },
        { productoId: 'p_1', nombre: 'A', cantidad: 2, precio: 10, costo: 8, ganancia: 12, lotesUsados: [] },
      ],
      total: 95,
      ganancia: 42,
      anulada: false,
    };
    ventasStore.ventas = [venta];
    // La venta vive también en la BD, no solo en memoria: VentasView carga
    // la ventana del historial y los productos desde IndexedDB al montar
    // (cargarVentanaVentas / asegurarProductos) y esa recarga pisa la
    // siembra en memoria. Antes el
    // test ganaba la carrera porque la BD estaba fría; con la limpieza global
    // de tests/setup.js (P1-D) la BD ya está abierta y la recarga llega antes
    // de la aserción. Sembrar en BD deja el test autocontenido.
    await db.ventas.put(venta);
    await db.productos.put({ id: 'p_1', nombre: 'A', precio: 25, archivado: false });
    await db.config.put({ key: 'cfg', value: { periodoInicio: configStore.cfg.periodoInicio } });

    const wrapper = mount(VentasView, { global: { stubs: { teleport: true } } });
    // #17: el historial ya no sale de `ventas` en memoria sino de la
    // ventana que se carga async desde la BD al montar; un solo
    // flushPromises no basta para esa lectura (orderBy + each).
    await vi.waitFor(() => expect(wrapper.findAll('.item .info').length).toBeGreaterThan(0), { timeout: 5000 });

    // El detalle NO está renderizado antes del clic (v-if)
    expect(wrapper.find('.venta-items-expand').exists()).toBe(false);

    // Clic en el encabezado de la venta
    const info = wrapper.findAll('.item .info')[0];
    expect(info).toBeTruthy();
    await info.trigger('click');
    await flushPromises();

    // REGRESIÓN v-memo: el item debe re-renderizarse y mostrar el detalle
    const expand = wrapper.find('.venta-items-expand');
    expect(expand.exists()).toBe(true);
    // Ambos ítems con sus botones accesibles: Quitar (anulación por
    // ítem) y, desde la oleada de devoluciones, Devolver y Cambiar.
    const botones = expand.findAll('button');
    expect(botones.length).toBe(6);
    for (const etiqueta of ['Quitar', 'Devolver', 'Cambiar']) {
      // Oleada 7.11: iconos en fila; la palabra corta va en title.
      expect(botones.filter((b) => b.attributes('title') === etiqueta)).toHaveLength(2);
    }
    wrapper.unmount();
  });
});
