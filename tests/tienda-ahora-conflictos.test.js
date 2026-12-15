/**
 * Tests de la unión 2026-12-10: «Ventas en conflicto» (Lote A8) vive en
 * «La tienda ahora mismo» como bloque destacado (BloqueConflictos).
 * - Sin pendientes, el bloque muestra la línea corta.
 * - Con pendientes, muestra la tarjeta con la venta y las 3 acciones.
 * - Confirmar como encargo y anular desde el bloque resuelven la venta
 *   (flujo A8 intacto, con las mismas acciones y servicios).
 * - SheetMas: un solo botón «La tienda ahora mismo» con el badge del
 *   conteo de conflictos; sin botón «Ventas en conflicto».
 * - /ventas-conflicto tiene vista propia desde la oleada 1
 *   (2026-12-15), registrada siempre; con la llave encendida el
 *   badge sigue viviendo en «La tienda ahora mismo» sin botón propio.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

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
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import BloqueConflictos from '../src/components/BloqueConflictos.vue';
import SheetMas from '../src/components/SheetMas.vue';
import AppIcon from '../src/components/AppIcon.vue';
import router from '../src/router/index';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();
const INI = new Date(Date.now() - 30 * 86400000).toISOString();

let pinia;

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  pinia = createPinia();
  setActivePinia(pinia);
  const configStore = useConfigStore();
  configStore.cfg.capitalInicial = 100;
  configStore.cfg.periodoInicio = INI;
});

function ventaBase(id, fecha, extra = {}) {
  return {
    id,
    fecha,
    items: [
      {
        productoId: 'p_1',
        nombre: 'A',
        cantidad: 1,
        precio: 15,
        costo: 10,
        ganancia: 5,
        lotesUsados: [{ loteId: 'l_1', cantidad: 1, costo: 10 }],
      },
    ],
    total: 15,
    ganancia: 5,
    anulada: false,
    ...extra,
  };
}

/**
 * Escasez real: 1 unidad en el lote y 2 ventas que la reclaman (la
 * situación del lote A8: dos teléfonos vendieron la última unidad). El
 * re-juego asigna la unidad a la más vieja y deja la segunda en
 * 'sin-stock', así la marca sobrevive al re-juego del bloque al montar.
 * (Sin lote, el re-juego no puede juzgar la venta y limpia la marca.)
 */
async function semillarSinStock(id) {
  await db.lotes.put({
    id: 'l_1',
    productoId: 'p_1',
    cantidadInicial: 1,
    cantidadVendida: 1,
    costo: 10,
    fecha: HACE(3),
  });
  await db.ventas.put(ventaBase('v_0', HACE(2)));
  const v = ventaBase(id, HACE(1), { estadoConflicto: 'sin-stock' });
  await db.ventas.put(v);
  await useVentasStore().cargarVentas();
  return v;
}

/**
 * Venta tardía 'fuera-periodo' con lote (como en
 * conflicto-resolucion.test.js): el re-juego la mantiene marcada y la
 * anulación con devolución tiene stock que restaurar.
 */
async function semillarFueraPeriodo(id) {
  const v = ventaBase(id, HACE(40), { estadoConflicto: 'fuera-periodo' });
  await db.lotes.put({
    id: 'l_1',
    productoId: 'p_1',
    cantidadInicial: 10,
    cantidadVendida: 1,
    costo: 10,
    fecha: HACE(41),
  });
  await db.ventas.put(v);
  await useVentasStore().cargarVentas();
  return v;
}

function montarBloque() {
  return mount(BloqueConflictos, {
    global: { plugins: [pinia], components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
}

/**
 * El onMounted del bloque encadena Dexie (asegurar + re-juego + cargar):
 * fake-indexeddb no se resuelve solo con flushPromises, hay que esperar
 * de verdad a que deje de decir «Revisando conflictos…».
 */
async function esperarBloque(w, ms = 3000) {
  const ini = Date.now();
  while (Date.now() - ini < ms) {
    if (!w.text().includes('Revisando conflictos…')) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('el bloque no terminó de cargar: ' + w.text());
}

async function esperarHasta(fn, ms = 3000) {
  const ini = Date.now();
  while (Date.now() - ini < ms) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('no llegó el estado esperado');
}

function boton(w, texto) {
  const b = w.findAll('button').find((x) => x.text().includes(texto));
  expect(b?.exists(), `falta el botón «${texto}»`).toBe(true);
  return b;
}

describe('BloqueConflictos en «La tienda ahora mismo»', () => {
  it('sin pendientes muestra la línea corta y ninguna acción', async () => {
    const w = montarBloque();
    await esperarBloque(w);
    expect(w.text()).toContain('Sin ventas en conflicto.');
    expect(w.find('.card-alerta').exists()).toBe(false);
    expect(w.findAll('button')).toHaveLength(0);
    w.unmount();
  });

  it('con pendientes muestra la tarjeta, la venta y las 3 acciones', async () => {
    await semillarSinStock('v_1');
    const w = montarBloque();
    await esperarBloque(w);
    expect(w.find('.card-alerta').exists()).toBe(true);
    expect(w.text()).toContain('Ventas en conflicto (1)');
    expect(w.text()).toContain('Sin stock');
    expect(w.text()).toContain('Jefe');
    expect(w.text()).toContain('A x1');
    boton(w, 'Confirmar como encargo');
    boton(w, 'Confirmar como fiado');
    boton(w, 'Anular y devolver');
    w.unmount();
  });

  it('confirmar como encargo desde el bloque resuelve la venta', async () => {
    await semillarSinStock('v_1');
    const w = montarBloque();
    await esperarBloque(w);
    expect(useVentasStore().ventasEnConflicto).toHaveLength(1);

    await boton(w, 'Confirmar como encargo').trigger('click');
    // El diálogo de confirmación es del store real: aceptar ejecuta onOk.
    useUIStore().okConfirm();
    await esperarHasta(() => useVentasStore().ventasEnConflicto.length === 0);

    expect((await db.ventas.get('v_1')).estadoConflicto).toBe(null);
    expect(w.text()).toContain('Sin ventas en conflicto.');
    w.unmount();
  });

  it('anular y devolver desde el bloque anula la venta', async () => {
    await semillarFueraPeriodo('v_9');
    const w = montarBloque();
    await esperarBloque(w);
    expect(useVentasStore().ventasEnConflicto).toHaveLength(1);

    await boton(w, 'Anular y devolver').trigger('click');
    // PIN apagado en tests: pedirPin ejecuta directo. Motivo obligatorio.
    const ui = useUIStore();
    ui.prompt.value = 'Devolución del cliente';
    ui.okPrompt();
    await flushPromises();
    ui.okConfirm();
    await esperarHasta(() => useVentasStore().ventasEnConflicto.length === 0);

    expect((await db.ventas.get('v_9')).anulada).toBe(true);
    w.unmount();
  });
});

describe('SheetMas unido: un solo botón con el badge', () => {
  it('el badge del conteo vive en «La tienda ahora mismo», sin botón propio de conflictos', async () => {
    const w = mount(SheetMas, {
      props: { abierto: true, sec: 'tienda-ahora', conflictos: 3 },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    expect(w.text()).toContain('La tienda ahora mismo');
    expect(w.text()).not.toContain('Ventas en conflicto');
    const botonTienda = w.findAll('button').find((b) => b.text().includes('La tienda ahora mismo'));
    expect(botonTienda.find('.badge.out').text()).toBe('3');
    w.unmount();
  });

  it('sin conflictos no hay badge', async () => {
    const w = mount(SheetMas, {
      props: { abierto: true, sec: 'tienda-ahora', conflictos: 0 },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    expect(w.find('.badge.out').exists()).toBe(false);
    w.unmount();
  });
});

describe('ruta /ventas-conflicto (oleada 1)', () => {
  it('es una vista propia, no una redirección', async () => {
    const ruta = router.getRoutes().find((r) => r.path === '/ventas-conflicto');
    expect(ruta).toBeDefined();
    expect(ruta.redirect).toBeUndefined();
    await router.push('/ventas-conflicto');
    expect(router.currentRoute.value.path).toBe('/ventas-conflicto');
    expect(router.currentRoute.value.name).toBe('ventas-conflicto');
  });

  it('/tienda-ahora sigue siendo su propia ruta', () => {
    expect(router.resolve('/tienda-ahora').name).toBe('tienda-ahora');
  });
});
