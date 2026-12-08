/**
 * Tests del lote C2/M1 (gananciaBrutaPeriodo y el cierre son dos fuentes
 * de verdad): invariante de ganancia bruta.
 *
 * Para un juego de ventas coherente (con ítem anulado, venta anulada e
 * ítems sin lotesUsados), la ganancia bruta debe ser LA MISMA se mire
 * como se mire:
 *   Σ v.ganancia == Σ (it.precio × cantidad − it.costo)
 *   cabecera del cuadre (bruta) == suma de las filas del cuadre
 *   gananciaBrutaPeriodo (store) == gananciaBruta del cierre
 *
 * Si alguna pata diverge, hay dos fuentes de verdad: el test lo caza.
 * (Antes del fix E5 la segunda fallaba: los ítems sin lotesUsados no
 * llegaban a las filas pero sí a la cabecera.)
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useCuadre } from '../src/composables/useCuadre';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCierresStore } from '../src/stores/useCierresStore';

const AHORA = () => new Date().toISOString();
const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();

beforeEach(async () => {
  await Promise.all([db.cierres.clear(), db.config.clear(), db.fiados.clear(), db.cambios.clear()]);
  vi.clearAllMocks();
  setActivePinia(createPinia());
  useCajaStore(); // ciclo desfavorable primero (ídem cierres.test.js)
  useConfigStore().cfg.periodoInicio = HACE(30);
});

/**
 * Ventas coherentes (como las dejaría el cobro + una anulación por ítem):
 * - v_1: A 2×15 (costo 20, ganancia 10, sin lotesUsados) + B 1×20 ANULADO
 *   (costo 12, ganancia 8): total 30, ganancia 10
 * - v_2: A 3×15 FIFO (costo 30, ganancia 15): total 45, ganancia 15
 * - v_3: ANULADA (total 500, ganancia 100): no cuenta en nada
 * - v_4: C 4×15 con lotesUsados incompletos (costo 40, ganancia 20):
 *   total 60, ganancia 20
 * Σ v.ganancia = 45; Σ (precio×cant − costo) = 10 + 15 + 20 = 45.
 */
function semillar() {
  const productosStore = useProductosStore();
  const lotesStore = useLotesStore();
  const ventasStore = useVentasStore();
  useComprasStore().compras = [];
  useAjustesStore().ajustes = [];
  useGastosStore().gastos = [];

  productosStore.productos = [
    { id: 'p_1', nombre: 'Prod A', precio: 15, archivado: false },
    { id: 'p_2', nombre: 'Prod C', precio: 15, archivado: false },
  ];
  lotesStore.lotes = [
    { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 5, costo: 10, fecha: HACE(20) },
    { id: 'l_2', productoId: 'p_2', cantidadInicial: 10, cantidadVendida: 4, costo: 10, fecha: HACE(20) },
  ];
  ventasStore.ventas = [
    {
      id: 'v_1',
      fecha: AHORA(),
      items: [
        { productoId: 'p_1', nombre: 'Prod A', cantidad: 2, precio: 15, costo: 20, ganancia: 10 },
        {
          productoId: 'p_1',
          nombre: 'Prod B',
          cantidad: 1,
          precio: 20,
          costo: 12,
          ganancia: 8,
          lotesUsados: [],
          anulado: true,
        },
      ],
      total: 30,
      ganancia: 10,
      anulada: false,
    },
    {
      id: 'v_2',
      fecha: AHORA(),
      items: [
        {
          productoId: 'p_1',
          nombre: 'Prod A',
          cantidad: 3,
          precio: 15,
          costo: 30,
          ganancia: 15,
          lotesUsados: [{ loteId: 'l_1', cantidad: 3, costo: 10 }],
        },
      ],
      total: 45,
      ganancia: 15,
      anulada: false,
    },
    { id: 'v_3', fecha: AHORA(), items: [], total: 500, ganancia: 100, anulada: true },
    {
      id: 'v_4',
      fecha: AHORA(),
      items: [
        {
          productoId: 'p_2',
          nombre: 'Prod C',
          cantidad: 4,
          precio: 15,
          costo: 40,
          ganancia: 20,
          lotesUsados: [{ loteId: 'l_2', cantidad: 2, costo: 10 }],
        },
      ],
      total: 60,
      ganancia: 20,
      anulada: false,
    },
  ];
}

/** Σ (precio × cantidad − costo) de los ítems no anulados de ventas no anuladas. */
function gananciaPorItems(ventas) {
  return ventas
    .filter((v) => !v.anulada)
    .reduce(
      (s, v) =>
        s +
        v.items
          .filter((item) => !item.anulado)
          .reduce((ss, item) => ss + (item.precio * item.cantidad - item.costo), 0),
      0
    );
}

describe('invariante de ganancia bruta (M1)', () => {
  it('Σ v.ganancia == Σ (precio×cantidad − costo) en ventas no anuladas', () => {
    semillar();
    const ventas = useVentasStore().ventas;
    const porVenta = ventas.filter((v) => !v.anulada).reduce((s, v) => s + v.ganancia, 0);
    expect(porVenta).toBe(45);
    expect(gananciaPorItems(ventas)).toBe(45);
    expect(porVenta).toBe(gananciaPorItems(ventas));
  });

  it('cabecera del cuadre == suma de sus filas (ingresos, costo y ganancia)', () => {
    semillar();
    const { rep, setHoy, generarReporte } = useCuadre();
    setHoy();
    generarReporte();

    const r = rep.resultado;
    const filas = r.cuadre.reduce(
      (acc, f) => {
        acc.ingresos += f.ingresos;
        acc.costo += f.costo;
        acc.ganancia += f.ganancia;
        return acc;
      },
      { ingresos: 0, costo: 0, ganancia: 0 }
    );
    expect(r.ingresos).toBe(135);
    expect(r.cogs).toBe(90);
    expect(r.bruta).toBe(45);
    expect(filas.ingresos).toBe(r.ingresos);
    expect(filas.costo).toBe(r.cogs);
    expect(filas.ganancia).toBe(r.bruta);
    // Y la cabecera coincide con la suma por ítems (misma fuente).
    expect(r.bruta).toBe(gananciaPorItems(useVentasStore().ventas));
  });

  it('gananciaBrutaPeriodo (store) == gananciaBruta del cierre', async () => {
    semillar();
    const ventasStore = useVentasStore();
    // Se captura ANTES de cerrar: el cierre avanza periodoInicio y el
    // período nuevo ya no contiene estas ventas (gananciaBrutaPeriodo
    // pasa a 0 por diseño, no por error).
    const brutaAntes = ventasStore.gananciaBrutaPeriodo;
    expect(brutaAntes).toBe(45);

    const cierre = await useCierresStore().cerrarPeriodo();
    expect(cierre.gananciaBruta).toBe(45);
    expect(cierre.gananciaBruta).toBe(brutaAntes);
    // Sin gastos ni mermas, la neta del cierre es la bruta.
    expect(cierre.ganancia).toBe(45);
  });
});
