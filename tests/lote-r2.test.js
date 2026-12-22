/**
 * Tests del lote r2 (B2 — Robustez errores A): H-E4 y H-E3.
 *
 * H-E4: una venta sin `items` en la BD no tumba la app — lectura defensiva
 * en los 4 consumidores (VentasView, useCuadre, libroDiario, insights) +
 * saneado one-shot en `cargarVentas` con cuarentena y aviso visible.
 * H-E3: la regeneración de asientos post-transacción es best-effort — si
 * falla (cuota, fila vieja), el cobro / la compra / la merma siguen siendo
 * éxito y NO se duplican al reintentar.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
// H-E3: la regeneración de asientos falla siempre (simula QuotaExceededError
// en el bulkPut de asientos, o una fila vieja sin items): la operación que
// ya se guardó debe seguir siendo éxito, sin duplicar al reintentar.
vi.mock('../src/stores/recarga', () => ({
  recargarStores: vi.fn().mockResolvedValue(undefined),
  recargarStoresRefs: vi.fn().mockRejectedValue(new Error('QuotaExceededError simulado')),
  recargarTodoStores: vi.fn().mockResolvedValue(undefined),
  asegurarStores: vi.fn().mockResolvedValue(undefined),
  cargarInicioStores: vi.fn().mockResolvedValue(undefined),
  cargarTodoStores: vi.fn().mockResolvedValue(undefined),
}));

import { db } from '../src/db';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useCobro, CLAVE_VENTA_EN_CURSO } from '../src/composables/useCobro';
import { useCuadre } from '../src/composables/useCuadre';
import { generarAsientos } from '../src/services/libroDiario';
import { generarRecomendaciones } from '../src/insights';
import { toastMsg } from '../src/utils/toast';
import { TOAST } from '../src/constants';
import AppIcon from '../src/components/AppIcon.vue';
import VentasView from '../src/views/VentasView.vue';
import ComprasView from '../src/views/ComprasView.vue';
import MermaAjuste from '../src/components/MermaAjuste.vue';

const AHORA = () => new Date().toISOString();
const AHORA_INSIGHTS = new Date(2026, 9, 14, 10, 0, 0); // miércoles 14 oct 2026, 10:00

let warnSpy;

async function limpiarDb() {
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

/** Espera asíncrona sobre la BD (la condición devuelve promesa). */
async function esperarDb(fn, ms = 10000) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return await fn();
}

/** Venta vieja/corrupta: solo id, fecha y total, SIN items. */
function ventaSinItems(id = 'v-mala', total = 500, ganancia = 100) {
  return { id, fecha: AHORA(), total, ganancia };
}

function estadoInsightsBase(over = {}) {
  return {
    ventas: [],
    compras: [],
    gastos: [],
    ajustes: [],
    productos: [],
    lotes: [],
    cierres: [],
    movCaja: [],
    saldoCaja: 0,
    cfg: {
      periodoInicio: '2026-09-01T00:00:00.000Z',
      umbralDiasCierre: 999,
      umbralFaltantesMes: 3,
      umbralSobrantesMes: 3,
      umbralDescuentoPct: 20,
      umbralSinMovimientoDias: 60,
    },
    formatMoney: (x) => '$' + x,
    formatNum: (x) => String(x),
    stockDe: () => 0,
    ...over,
  };
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  localStorage.clear();
  await limpiarDb();
  useConfigStore().cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ============================================================
// H-E4 — venta sin items: saneado + cuarentena
// ============================================================
describe('H-E4: cargarVentas sanea y pone en cuarentena', () => {
  it('venta sin items queda con items [] en memoria y en la lista de cuarentena', async () => {
    await db.ventas.put(ventaSinItems());
    await db.ventas.put({
      id: 'v-buena',
      fecha: AHORA(),
      items: [
        {
          productoId: 'p1',
          nombre: 'X',
          cantidad: 1,
          precio: 90,
          costo: 60,
          ganancia: 30,
          lotesUsados: [],
        },
      ],
      total: 90,
      ganancia: 30,
    });

    const ventas = useVentasStore();
    await ventas.cargarVentas();

    expect(ventas.ventas).toHaveLength(2);
    expect(ventas.ventas.find((v) => v.id === 'v-mala').items).toEqual([]);
    expect(ventas.ventasEnCuarentena.map((v) => v.id)).toEqual(['v-mala']);
    // Total y ganancia intactos: la venta sigue contando.
    expect(ventas.ventasTotal).toBe(590);
    expect(ventas.gananciaBrutaPeriodo).toBe(130);
    expect(warnSpy).toHaveBeenCalled();
  });

  it('sin ventas malas la cuarentena queda vacía', async () => {
    await db.ventas.put({
      id: 'v-buena',
      fecha: AHORA(),
      items: [],
      total: 10,
      ganancia: 0,
    });
    const ventas = useVentasStore();
    await ventas.cargarVentas();
    expect(ventas.ventasEnCuarentena).toEqual([]);
  });
});

// ============================================================
// H-E4 — VentasView renderiza con la venta mala + aviso visible
// ============================================================
describe('H-E4: VentasView con venta sin items', () => {
  it('renderiza el historial con el total y muestra el aviso de cuarentena', async () => {
    await db.ventas.put(ventaSinItems());
    await useVentasStore().cargarVentas();

    const w = mount(VentasView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();

    expect(w.text()).toContain('$500.00');
    expect(w.text()).toContain('sin detalle de productos');
    // Sin desglose: el nombre del resumen queda vacío, pero la fila existe.
    expect(w.findAll('.item').length).toBeGreaterThan(0);
    w.unmount();
  });

  it('la búsqueda del historial no lanza con la venta mala', async () => {
    await db.ventas.put(ventaSinItems());
    await useVentasStore().cargarVentas();

    const w = mount(VentasView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    const input = w.find('input[placeholder="Buscar en historial..."]');
    await input.setValue('500');
    await flushPromises();
    expect(w.text()).toContain('$500.00');
    w.unmount();
  });
});

// ============================================================
// H-E4 — useCuadre genera el cuadre con la venta mala
// ============================================================
describe('H-E4: useCuadre con venta sin items', () => {
  it('generarReporte: ingresos intactos, COGS 0, sin lanzar', async () => {
    const ventas = useVentasStore();
    // Directo en el store (sin pasar por cargarVentas): prueba la lectura
    // defensiva del cuadre, no solo el saneado.
    ventas.ventas = [ventaSinItems()];
    const { rep, setHoy, generarReporte } = useCuadre();
    setHoy();

    generarReporte();

    expect(rep.resultado).not.toBeNull();
    expect(rep.resultado.ingresos).toBe(500);
    expect(rep.resultado.cogs).toBe(0);
    expect(rep.resultado.numVentas).toBe(1);
  });
});

// ============================================================
// H-E4 — libroDiario genera asientos con la venta mala
// ============================================================
describe('H-E4: libroDiario con venta sin items', () => {
  it('asiento de venta con el total, sin asiento de costo, sin lanzar', () => {
    const datos = {
      capitalInicial: 0,
      ventas: [ventaSinItems()],
      compras: [],
      gastos: [],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: [],
      lotes: [],
      socios: [],
      fiados: [],
    };
    const asientos = generarAsientos(datos);
    const ids = asientos.map((a) => a.id);
    expect(ids).toContain('venta:v-mala');
    expect(ids).not.toContain('costo:v-mala');
    expect(asientos.find((a) => a.id === 'venta:v-mala').monto).toBe(500);
  });
});

// ============================================================
// H-E4 — insights no lanza con la venta mala
// ============================================================
describe('H-E4: insights con venta sin items', () => {
  it('generarRecomendaciones no lanza y no inventa reglas sobre la venta mala', () => {
    vi.useFakeTimers();
    vi.setSystemTime(AHORA_INSIGHTS);
    const venta = {
      id: 'v-mala',
      fecha: new Date(2026, 9, 14, 12).toISOString(),
      total: 100,
      ganancia: 30,
      anulada: false,
    };
    const recs = generarRecomendaciones(estadoInsightsBase({ ventas: [venta] }));
    expect(Array.isArray(recs)).toBe(true);
    // Sin items no hay ventas bajo costo ni descuentos que señalar.
    expect(recs.map((r) => r.clave).join(' ')).not.toMatch(/bajo-costo|descuentos/);
  });
});

// ============================================================
// H-E3 — cobro: regeneración fallida no duplica la venta
// ============================================================
describe('H-E3: useCobro con regeneración fallida', () => {
  it('la venta se guarda una sola vez, éxito con toast, clave limpiada', async () => {
    await db.productos.put({ id: 'p_1', nombre: 'Refresco', precio: 15, archivado: false });
    await db.lotes.put({
      id: 'l_1',
      productoId: 'p_1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 10,
      fecha: AHORA(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();

    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 6, precio: 15, unidad: 'u' }];

    const { procesarVenta } = useCobro();
    await procesarVenta();

    const ventasDb = await db.ventas.toArray();
    expect(ventasDb).toHaveLength(1);
    expect(ventasDb[0].total).toBe(90);
    expect((await db.lotes.get('l_1')).cantidadVendida).toBe(6);
    // Éxito aunque la regeneración falló: nada de toast de error, carrito
    // limpio y clave de idempotencia limpiada (no hay reintento que duplique).
    expect(toastMsg).toHaveBeenCalledWith('Venta exitosa: $90.00');
    expect(toastMsg.mock.calls.some((c) => c[1] === TOAST.BAD)).toBe(false);
    expect(ventas.carrito).toHaveLength(0);
    expect(localStorage.getItem(CLAVE_VENTA_EN_CURSO)).toBeNull();
    expect(useUIStore().cobroAbierto).toBe(false);
    expect(warnSpy).toHaveBeenCalled();
  });
});

// ============================================================
// H-E3 — compra: regeneración fallida no duplica la compra
// ============================================================
describe('H-E3: ComprasView con regeneración fallida', () => {
  async function montarCompras() {
    const w = mount(ComprasView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    return w;
  }

  it('la compra se guarda una sola vez y el formulario se resetea', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und', archivado: false });
    useConfigStore().cfg.capitalInicial = 1000;
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useComprasStore().cargarCompras();
    await useCajaStore().cargarMovCaja();

    const w = await montarCompras();
    const input = w.find('input[placeholder="Buscar producto..."]');
    await input.trigger('focus');
    await input.setValue('aceite');
    await flushPromises();
    await w.findAll('.drop-item')[0].trigger('click');
    await flushPromises();
    await w.find('input[placeholder="Cantidad"]').setValue('10');
    await w.find('input[placeholder="Costo por unidad"]').setValue('2');
    await flushPromises();

    await w.find('button.btn.pri').trigger('click');
    await new Promise((r) => setTimeout(r, 150));
    await flushPromises();

    const comprasDb = await db.compras.toArray();
    expect(comprasDb).toHaveLength(1);
    expect(comprasDb[0].total).toBe(20);
    expect(await db.lotes.toArray()).toHaveLength(1);
    // Éxito aunque la regeneración falló: formulario reseteado al buscador
    // (antes quedaba intacto para reintentar y duplicar) y sin error.
    expect(w.find('input[placeholder="Buscar producto..."]').exists()).toBe(true);
    expect(toastMsg).toHaveBeenCalledWith('Compra $20.00');
    expect(toastMsg.mock.calls.some((c) => c[1] === TOAST.BAD)).toBe(false);
    expect(warnSpy).toHaveBeenCalled();
    w.unmount();
  });
});

// ============================================================
// H-E3 — merma/sobrante: regeneración fallida no duplica el ajuste
// ============================================================
describe('H-E3: MermaAjuste con regeneración fallida', () => {
  async function montarMerma() {
    const w = mount(MermaAjuste, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    return w;
  }

  async function sembrarInventarioBase() {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und', archivado: false });
    await db.lotes.put({
      id: 'lA',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 1,
      fecha: '2026-10-01T00:00:00.000Z',
    });
    await db.lotes.put({
      id: 'lB',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 3,
      fecha: '2026-10-05T00:00:00.000Z',
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useAjustesStore().cargarAjustes();
  }

  async function llenarAjuste(w, { productoId, cantidad, motivo, costoSobrante } = {}) {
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

  async function clickAjuste(w) {
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Registrar ajuste'))[0]
      .trigger('click');
    await new Promise((r) => setTimeout(r, 150));
    await flushPromises();
    const ui = useUIStore();
    if (ui.confirm.activo) {
      ui.okConfirm();
      await flushPromises();
    }
  }

  it('merma: un solo ajuste, FIFO consumido una sola vez, formulario reseteado', async () => {
    await sembrarInventarioBase();
    const w = await montarMerma();
    await llenarAjuste(w, { productoId: 'p1', cantidad: '-5', motivo: 'robo' });
    await clickAjuste(w);

    await esperarDb(async () => (await db.ajustes.count()) === 1);
    const ajustesDb = await db.ajustes.toArray();
    expect(ajustesDb).toHaveLength(1);
    expect(ajustesDb[0].cantidad).toBe(-5);
    expect(ajustesDb[0].costoPerdida).toBe(5);
    // Sin doble consumo FIFO: 5, no 10.
    expect((await db.lotes.get('lA')).cantidadVendida).toBe(5);
    expect(w.find('#busq-ajuste').exists()).toBe(true);
    expect(toastMsg).toHaveBeenCalledWith('Merma registrada · pérdida $5.00');
    expect(toastMsg.mock.calls.some((c) => c[1] === TOAST.BAD)).toBe(false);
    expect(warnSpy).toHaveBeenCalled();
    w.unmount();
  });

  it('sobrante: un solo ajuste y un solo lote nuevo', async () => {
    await sembrarInventarioBase();
    const w = await montarMerma();
    await llenarAjuste(w, { productoId: 'p1', cantidad: '8', motivo: 'sobrante', costoSobrante: '2' });
    await clickAjuste(w);

    await esperarDb(async () => (await db.ajustes.count()) === 1);
    const ajustesDb = await db.ajustes.toArray();
    expect(ajustesDb).toHaveLength(1);
    expect(ajustesDb[0].cantidad).toBe(8);
    const lotesDb = await db.lotes.toArray();
    expect(lotesDb).toHaveLength(3);
    const loteNuevo = lotesDb.find((l) => l.id !== 'lA' && l.id !== 'lB');
    expect(loteNuevo.cantidadInicial).toBe(8);
    expect(loteNuevo.costo).toBe(2);
    expect(toastMsg).toHaveBeenCalledWith('Sobrante registrado');
    expect(toastMsg.mock.calls.some((c) => c[1] === TOAST.BAD)).toBe(false);
    expect(warnSpy).toHaveBeenCalled();
    w.unmount();
  });
});

// ============================================================
// H-E4 — RENDIMIENTO: el saneado y los consumidores no se degradan
// con muchas ventas (una mala entre 500 buenas)
// ============================================================
describe('H-E4: rendimiento con 500 ventas (1 sin items)', () => {
  function ventaBuena(i) {
    return {
      id: 'v-' + i,
      fecha: AHORA(),
      items: [
        {
          productoId: 'p1',
          nombre: 'X',
          cantidad: 1,
          precio: 10,
          costo: 6,
          ganancia: 4,
          lotesUsados: [],
        },
      ],
      total: 10,
      ganancia: 4,
    };
  }

  it('cargarVentas: 500 ventas en < 2 s, cuarentena solo con la mala', async () => {
    const filas = [];
    for (let i = 0; i < 499; i++) filas.push(ventaBuena(i));
    filas.push(ventaSinItems('v-mala', 500, 100));
    await db.ventas.bulkPut(filas);

    const ventas = useVentasStore();
    const t0 = performance.now();
    await ventas.cargarVentas();
    const ms = performance.now() - t0;
    console.info('[perf r2] cargarVentas 500 ventas: ' + ms.toFixed(1) + ' ms');

    expect(ventas.ventasEnCuarentena.map((v) => v.id)).toEqual(['v-mala']);
    expect(ventas.ventasTotal).toBe(499 * 10 + 500);
    // Umbral generoso (fake-indexeddb en VM lenta): el saneado es un
    // paseo lineal O(n) con un Array.isArray por fila, sin relecturas.
    expect(ms).toBeLessThan(2000);
  });

  it('cuadre + libro: 500 ventas en < 3 s cada uno, ingresos intactos', async () => {
    const lista = [];
    for (let i = 0; i < 499; i++) lista.push(ventaBuena(i));
    lista.push(ventaSinItems('v-mala', 500, 100));

    const ventas = useVentasStore();
    ventas.ventas = lista;
    const { rep, setHoy, generarReporte } = useCuadre();
    setHoy();

    const t0 = performance.now();
    generarReporte();
    const msCuadre = performance.now() - t0;
    console.info('[perf r2] generarReporte 500 ventas: ' + msCuadre.toFixed(1) + ' ms');
    expect(rep.resultado).not.toBeNull();
    expect(rep.resultado.ingresos).toBe(499 * 10 + 500);
    expect(rep.resultado.cogs).toBe(499 * 6);
    expect(msCuadre).toBeLessThan(3000);

    const t1 = performance.now();
    const asientos = generarAsientos({
      capitalInicial: 0,
      ventas: lista,
      compras: [],
      gastos: [],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: [],
      lotes: [],
      socios: [],
      fiados: [],
    });
    const msLibro = performance.now() - t1;
    console.info('[perf r2] generarAsientos 500 ventas: ' + msLibro.toFixed(1) + ' ms');
    expect(asientos.map((a) => a.id)).toContain('venta:v-mala');
    expect(asientos.map((a) => a.id)).not.toContain('costo:v-mala');
    expect(msLibro).toBeLessThan(3000);
  });
});
