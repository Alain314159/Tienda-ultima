/**
 * Tests del lote C2/E5+E6 (cuadre por producto):
 * - E5: un ítem sin lotesUsados (o con cantidades que no suman
 *   it.cantidad) ya no desaparece de las filas: se usa el ítem mismo y la
 *   subfila queda marcada "sin desglose FIFO" (también cuando convive con
 *   otro ítem FIFO del mismo costo y precio: son dos subfilas, y el stock
 *   de ese costo se cuenta una sola vez)
 * - E6: el stock mostrado es el ACTUAL (no el del período): en un cuadre
 *   histórico se excluye de los totales; el cuadre de un período cerrado
 *   lee valorInventario del cierre
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { useCuadre } from '../src/composables/useCuadre';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { inicioDiaLocal } from '../src/utils/fecha';

const AHORA = () => new Date().toISOString();
const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  setActivePinia(createPinia());
});

/**
 * P1: lote costo 10 (quedan 4) y lote costo 12 (5 sin vender).
 * Ventas de hoy:
 * - v_1: ítem SIN lotesUsados (2 x 15, costo 20, ganancia 10)
 * - v_2: ítem FIFO correcto (3 x 15 desde l_1, costo 30, ganancia 15)
 * - v_3: ítem con lotesUsados que NO suman (4 x 15, costo 40, ganancia
 *   20; sus lotesUsados solo cubren 2)
 */
function semillarE5() {
  const productosStore = useProductosStore();
  const lotesStore = useLotesStore();
  const ventasStore = useVentasStore();
  useComprasStore().compras = [];
  useAjustesStore().ajustes = [];
  useGastosStore().gastos = [];

  productosStore.productos = [{ id: 'p_1', nombre: 'Prod A', precio: 15, archivado: false }];
  lotesStore.lotes = [
    { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 6, costo: 10, fecha: HACE(20) },
    { id: 'l_2', productoId: 'p_1', cantidadInicial: 5, cantidadVendida: 0, costo: 12, fecha: HACE(5) },
  ];
  ventasStore.ventas = [
    {
      id: 'v_1',
      fecha: AHORA(),
      items: [{ productoId: 'p_1', nombre: 'Prod A', cantidad: 2, precio: 15, costo: 20, ganancia: 10 }],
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
    {
      id: 'v_3',
      fecha: AHORA(),
      items: [
        {
          productoId: 'p_1',
          nombre: 'Prod A',
          cantidad: 4,
          precio: 15,
          costo: 40,
          ganancia: 20,
          lotesUsados: [{ loteId: 'l_1', cantidad: 2, costo: 10 }],
        },
      ],
      total: 60,
      ganancia: 20,
      anulada: false,
    },
  ];
}

describe('E5: ítems sin lotesUsados', () => {
  it('la venta sin lotesUsados aparece en las filas con el ítem mismo', () => {
    semillarE5();
    const { rep, setHoy, generarReporte } = useCuadre();
    setHoy();
    generarReporte();

    // Cabecera: las 3 ventas cuentan (ingresos 135, COGS 90, bruta 45)
    expect(rep.resultado.ingresos).toBe(135);
    expect(rep.resultado.cogs).toBe(90);
    expect(rep.resultado.bruta).toBe(45);

    const p1 = rep.resultado.cuadre.find((x) => x.id === 'p_1');
    expect(p1.ventas).toBe(9); // 2 + 3 + 4: nada se pierde
    expect(p1.ingresos).toBe(135);
    expect(p1.costo).toBe(90);
    expect(p1.ganancia).toBe(45);

    // Dos subfilas (10, 15): una FIFO y una sin desglose (v_1 + v_3)
    const fifo = p1.subfilas.find((x) => !x.sinDesglose);
    const sin = p1.subfilas.find((x) => x.sinDesglose);
    expect(fifo).toBeTruthy();
    expect(fifo.cantVend).toBe(3);
    expect(fifo.ingresos).toBe(45);
    expect(fifo.costoVend).toBe(30);
    expect(sin).toBeTruthy();
    expect(sin.cantVend).toBe(6); // 2 sin lotes + 4 con lotes incompletos
    expect(sin.ingresos).toBe(90);
    expect(sin.costoVend).toBe(60);
    expect(sin.ganancia).toBe(30);
  });

  it('el stock de un costo con dos subfilas se cuenta una sola vez', () => {
    semillarE5();
    const { rep, setHoy, generarReporte } = useCuadre();
    setHoy();
    generarReporte();

    const p1 = rep.resultado.cuadre.find((x) => x.id === 'p_1');
    // Stock real: 4 (costo 10) + 5 (costo 12) = 9, no 13
    expect(p1.stockFinal).toBe(9);
    expect(p1.valorInv).toBe(100); // 4x10 + 5x12
    const conStock10 = p1.subfilas.filter((x) => x.costo === 10 && x.stockActual > 0);
    expect(conStock10).toHaveLength(1);
    expect(conStock10[0].stockActual).toBe(4);
  });
});

/** Venta de enero (rango histórico) + stock actual de hoy. */
function semillarHistorico() {
  const productosStore = useProductosStore();
  const lotesStore = useLotesStore();
  const ventasStore = useVentasStore();
  useComprasStore().compras = [];
  useAjustesStore().ajustes = [];
  useGastosStore().gastos = [];

  productosStore.productos = [{ id: 'p_1', nombre: 'Prod A', precio: 15, archivado: false }];
  lotesStore.lotes = [
    {
      id: 'l_1',
      productoId: 'p_1',
      cantidadInicial: 10,
      cantidadVendida: 6,
      costo: 10,
      fecha: '2026-01-05T12:00:00.000Z',
    },
  ];
  ventasStore.ventas = [
    {
      id: 'v_1',
      fecha: '2026-01-15T12:00:00.000Z',
      items: [
        {
          productoId: 'p_1',
          nombre: 'Prod A',
          cantidad: 6,
          precio: 15,
          costo: 60,
          ganancia: 30,
          lotesUsados: [{ loteId: 'l_1', cantidad: 6, costo: 10 }],
        },
      ],
      total: 90,
      ganancia: 30,
      anulada: false,
    },
  ];
}

describe('E6: stock actual en cuadres históricos', () => {
  it('rango histórico: totales sin stock ni valor, pero la fila muestra el actual', () => {
    semillarHistorico();
    const { rep, generarReporte } = useCuadre();
    rep.fechaInicio = '2026-01-10';
    rep.fechaFin = '2026-01-20';
    rep.isoInicio = null;
    rep.isoFin = null;
    rep.periodoActivo = null;
    generarReporte();

    const r = rep.resultado;
    expect(r.esHistorico).toBe(true);
    expect(r.valorInventarioCierre).toBeNull();
    expect(r.ingresos).toBe(90); // las ventas del período sí cuentan
    expect(r.totales.stockFinal).toBe(0); // excluido
    expect(r.totales.valorInv).toBe(0); // excluido
    // ...pero la fila sigue mostrando el stock ACTUAL (etiquetado en la vista)
    const p1 = r.cuadre.find((x) => x.id === 'p_1');
    expect(p1.stockFinal).toBe(4);
    expect(p1.valorInv).toBe(40);
  });

  it('cuadre de un período cerrado: el valor total es el del cierre', () => {
    semillarHistorico();
    const cierresStore = useCierresStore();
    cierresStore.cierres = [
      {
        id: 'cie_1',
        periodo: 'Período 1 al 31 de ene',
        periodoInicio: inicioDiaLocal('2026-01-01').toISOString(),
        periodoFin: '2026-01-31T23:59:59.000Z',
        fecha: '2026-01-31T23:59:59.000Z',
        ganancia: 30,
        valorInventario: 777,
      },
    ];
    const { rep, setPeriodoCierre } = useCuadre();
    setPeriodoCierre(cierresStore.cierres[0]);

    const r = rep.resultado;
    expect(r.esHistorico).toBe(true);
    expect(r.valorInventarioCierre).toBe(777);
    expect(r.totales.valorInv).toBe(777); // del cierre, no el actual (40)
    expect(r.totales.stockFinal).toBe(0); // unidades no guardadas en el cierre
    expect(r.ingresos).toBe(90);
  });

  it('rango actual: el stock sí entra en los totales', () => {
    semillarE5();
    const { rep, setHoy, generarReporte } = useCuadre();
    setHoy();
    generarReporte();

    expect(rep.resultado.esHistorico).toBe(false);
    expect(rep.resultado.valorInventarioCierre).toBeNull();
    expect(rep.resultado.totales.stockFinal).toBe(9);
    expect(rep.resultado.totales.valorInv).toBe(100);
  });

  it('editar las fechas a mano tras elegir un cierre no hereda su valor', () => {
    semillarHistorico();
    const cierresStore = useCierresStore();
    cierresStore.cierres = [
      {
        id: 'cie_1',
        periodo: 'Período 1 al 31 de ene',
        periodoInicio: inicioDiaLocal('2026-01-01').toISOString(),
        periodoFin: '2026-01-31T23:59:59.000Z',
        fecha: '2026-01-31T23:59:59.000Z',
        ganancia: 30,
        valorInventario: 777,
      },
    ];
    const { rep, setPeriodoCierre, generarReporte } = useCuadre();
    setPeriodoCierre(cierresStore.cierres[0]);
    expect(rep.resultado.totales.valorInv).toBe(777);

    // La vista pone periodoActivo a null al editar fechas a mano.
    rep.periodoActivo = null;
    rep.fechaInicio = '2026-01-10';
    rep.fechaFin = '2026-01-20';
    rep.isoInicio = null;
    rep.isoFin = null;
    generarReporte();
    expect(rep.resultado.valorInventarioCierre).toBeNull();
    expect(rep.resultado.totales.valorInv).toBe(0);
  });
});
