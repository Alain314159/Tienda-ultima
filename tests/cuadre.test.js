/**
 * Tests del composable de cuadre (useCuadre):
 * - selectores de período (hoy/semana/mes anterior/año/cierre/mes/actual)
 * - generarReporte: P&G (ingresos, COGS, bruta, mermas, gastos, neta),
 *   subfilas por (producto, costo, precio), filas solo-stock, archivados,
 *   totales y márgenes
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
import { toastMsg } from '../src/utils/toast';
import { TOAST } from '../src/constants';
import { hoyLocal, diaLocal, inicioDiaLocal } from '../src/utils/fecha';

const AHORA = () => new Date().toISOString();
const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();

/** Datos coherentes: P1 con lote costo 10 (quedan 4) y lote costo 12 (5 sin vender),
 *  venta de 6 x 15 con FIFO desde el lote 10, compra de 10 x 10 (total 100),
 *  gasto de 8, merma de 20. P2 archivado con stock, P3 archivado sin stock. */
function semillarDatos() {
  const productosStore = useProductosStore();
  const lotesStore = useLotesStore();
  const ventasStore = useVentasStore();
  const comprasStore = useComprasStore();
  const ajustesStore = useAjustesStore();
  const gastosStore = useGastosStore();

  productosStore.productos = [
    { id: 'p_1', nombre: 'Prod A', precio: 15, archivado: false },
    { id: 'p_2', nombre: 'Prod B (archivado)', precio: 7, archivado: true },
    { id: 'p_3', nombre: 'Prod C (archivado sin stock)', precio: 3, archivado: true },
  ];
  lotesStore.lotes = [
    { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 6, costo: 10, fecha: HACE(20) },
    { id: 'l_2', productoId: 'p_1', cantidadInicial: 5, cantidadVendida: 0, costo: 12, fecha: HACE(5) },
    { id: 'l_3', productoId: 'p_2', cantidadInicial: 3, cantidadVendida: 0, costo: 7, fecha: HACE(30) },
  ];
  ventasStore.ventas = [
    {
      id: 'v_1',
      fecha: AHORA(),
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
    { id: 'v_2', fecha: AHORA(), items: [], total: 500, ganancia: 100, anulada: true }, // excluida
  ];
  comprasStore.compras = [
    { id: 'c_1', fecha: AHORA(), productoId: 'p_1', cantidad: 10, costo: 10, total: 100 },
    { id: 'c_2', fecha: AHORA(), productoId: 'p_1', cantidad: 5, costo: 10, total: 50, anulada: true }, // anulada en rango
    { id: 'c_3', fecha: HACE(45), productoId: 'p_1', cantidad: 99, costo: 1, total: 99 }, // fuera de rango
  ];
  ajustesStore.ajustes = [
    { id: 'a_1', fecha: AHORA(), productoId: 'p_1', cantidad: -2, costoPerdida: 20, motivo: 'rotura' },
    { id: 'a_2', fecha: AHORA(), productoId: 'p_1', cantidad: 3, costoPerdida: 5, motivo: 'sobrante' }, // no es merma
  ];
  gastosStore.gastos = [
    {
      id: 'g_1',
      fecha: AHORA(),
      monto: 8,
      categoria: 'varios',
      concepto: 'x',
      metodoPago: 'efectivo',
      saleDeCaja: true,
    },
    {
      id: 'g_2',
      fecha: HACE(40),
      monto: 100,
      categoria: 'varios',
      concepto: 'viejo',
      metodoPago: 'efectivo',
      saleDeCaja: true,
    },
  ];
}

beforeEach(() => {
  vi.clearAllMocks();
  setActivePinia(createPinia());
});

describe('selectores de período', () => {
  it('setHoy: rango completo del día actual (fechas locales, isos null)', () => {
    const { rep, setHoy } = useCuadre();
    setHoy();
    expect(rep.periodoActivo).toBe('hoy');
    expect(rep.fechaInicio).toBe(hoyLocal());
    expect(rep.fechaFin).toBe(hoyLocal());
    // El día completo lo resuelve el parse local de generarReporte
    expect(rep.isoInicio).toBeNull();
    expect(rep.isoFin).toBeNull();
    expect(diaLocal(rep.fechaInicio).getHours()).toBe(0);
    expect(diaLocal(rep.fechaFin, true).getHours()).toBe(23);
  });

  it('setSemana: últimos 7 días desde medianoche local', () => {
    const { rep, setSemana } = useCuadre();
    setSemana();
    expect(rep.periodoActivo).toBe('semana');
    // Medianoche a medianoche: hoy − 7 días exactos
    const dias = Math.round((diaLocal(rep.fechaFin) - diaLocal(rep.fechaInicio)) / 86400000);
    expect(dias).toBe(7);
    expect(diaLocal(rep.fechaInicio).getHours()).toBe(0); // la mañana del primer día cuenta
  });

  it('setMesAnterior: primer a último día del mes previo', () => {
    const { rep, setMesAnterior } = useCuadre();
    setMesAnterior();
    expect(rep.periodoActivo).toBe('mes-ant');
    const ini = diaLocal(rep.fechaInicio);
    const fin = diaLocal(rep.fechaFin, true);
    const ahora = new Date();
    expect(ini.getDate()).toBe(1);
    expect(ini.getMonth()).toBe(ahora.getMonth() === 0 ? 11 : ahora.getMonth() - 1);
    expect(fin.getDate()).toBe(new Date(ahora.getFullYear(), ahora.getMonth(), 0).getDate());
    expect(fin.getHours()).toBe(23);
  });

  it('setAnio: desde el 1 de enero', () => {
    const { rep, setAnio } = useCuadre();
    setAnio();
    expect(rep.periodoActivo).toBe('anio');
    const ini = diaLocal(rep.fechaInicio);
    expect(ini.getMonth()).toBe(0);
    expect(ini.getDate()).toBe(1);
  });

  it('setMesActual: deja iso null (usa solo fechas)', () => {
    const { rep, setMesActual } = useCuadre();
    setMesActual();
    expect(rep.periodoActivo).toBe('mes');
    expect(rep.isoInicio).toBeNull();
    expect(rep.isoFin).toBeNull();
    expect(diaLocal(rep.fechaInicio).getDate()).toBe(1);
  });

  it('setPeriodoActual: usa periodoInicio de la config', () => {
    const configStore = useConfigStore();
    configStore.cfg.periodoInicio = '2026-09-15T08:00:00.000Z';
    const { rep, setPeriodoActual } = useCuadre();
    setPeriodoActual();
    expect(rep.periodoActivo).toBe('actual');
    expect(rep.isoInicio).toBe('2026-09-15T08:00:00.000Z');
    expect(rep.fechaInicio).toBe('2026-09-15');
  });

  it('setPeriodoCierre: usa el período del cierre (con fallback a fechaCierre)', () => {
    const { rep, setPeriodoCierre } = useCuadre();
    setPeriodoCierre({
      id: 'cie_1',
      // Inicio del período como medianoche LOCAL del 1 de ago: con
      // '2026-08-01T00:00:00.000Z' (medianoche UTC) fechaLocal() da 31 de
      // jul en zonas UTC-4 y el test fallaba por zona horaria.
      periodoInicio: inicioDiaLocal('2026-08-01').toISOString(),
      periodoFin: '2026-08-31T23:59:59.000Z',
    });
    expect(rep.periodoActivo).toBe('cie_1');
    expect(rep.fechaInicio).toBe('2026-08-01');
    expect(rep.fechaFin).toBe('2026-08-31');

    // Fallback cuando el cierre no trae período propio
    setPeriodoCierre({ id: 'cie_2', fechaCierre: '2026-07-10T12:00:00.000Z' });
    expect(rep.fechaInicio).toBe('2026-07-10');
    expect(rep.fechaFin).toBe('2026-07-10');
  });

  it('setPeriodoTurno: usa el rango del turno (cerrado y abierto)', () => {
    const { rep, setPeriodoTurno } = useCuadre();
    // Turno cerrado: apertura y cierre el mismo día.
    setPeriodoTurno({
      id: 't_1',
      fechaApertura: inicioDiaLocal('2026-09-10').toISOString(),
      fechaCierre: '2026-09-10T23:59:59.000Z',
      estado: 'cerrado',
      efectivoInicial: 0,
    });
    expect(rep.periodoActivo).toBe('turno-t_1');
    expect(rep.fechaInicio).toBe('2026-09-10');
    expect(rep.fechaFin).toBe('2026-09-10');
    expect(rep.isoInicio).toBe(inicioDiaLocal('2026-09-10').toISOString());
    expect(rep.isoFin).toBe('2026-09-10T23:59:59.000Z');

    // Turno abierto: el fin es ahora (ISO válido, fecha de hoy).
    setPeriodoTurno({
      id: 't_2',
      fechaApertura: inicioDiaLocal('2026-09-11').toISOString(),
      fechaCierre: null,
      estado: 'abierto',
      efectivoInicial: 0,
    });
    expect(rep.periodoActivo).toBe('turno-t_2');
    expect(rep.fechaInicio).toBe('2026-09-11');
    expect(rep.fechaFin).toBe(hoyLocal());
    expect(rep.isoFin).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
});

describe('generarReporte', () => {
  it('valida fechas ausentes e inicio > fin', () => {
    const { rep, generarReporte } = useCuadre();
    rep.fechaInicio = '';
    generarReporte();
    expect(toastMsg).toHaveBeenCalledWith('Selecciona fechas', TOAST.BAD);
    expect(rep.resultado).toBeNull();

    rep.fechaInicio = '2026-01-10';
    rep.fechaFin = '2026-01-01';
    generarReporte();
    expect(toastMsg).toHaveBeenCalledWith('Fecha inicio > fin', TOAST.BAD);
    expect(rep.resultado).toBeNull();
  });

  it('P&G completo con ventas anuladas y períodos excluidos', () => {
    semillarDatos();
    const { rep, setHoy, generarReporte } = useCuadre();
    setHoy();
    generarReporte();

    const r = rep.resultado;
    expect(r.numVentas).toBe(1); // la anulada no cuenta
    expect(r.ingresos).toBe(90);
    expect(r.cogs).toBe(60);
    expect(r.bruta).toBe(30);
    expect(r.mermas).toBe(20); // solo ajustes con cantidad < 0
    expect(r.gastos).toBe(8);
    expect(r.neta).toBe(2);
    expect(r.margenB).toBe('33.33');
    expect(r.margenN).toBe('2.22');
    expect(r._fechaI).toBe(hoyLocal());
  });

  it('subfilas por (costo, precio): fila vendida + fila solo-stock del costo 12', () => {
    semillarDatos();
    const { rep, setHoy, generarReporte } = useCuadre();
    setHoy();
    generarReporte();

    const p1 = rep.resultado.cuadre.find((x) => x.id === 'p_1');
    expect(p1.subfilas).toHaveLength(2);

    const vendida = p1.subfilas[0];
    expect(vendida.costo).toBe(10);
    expect(vendida.precio).toBe(15);
    expect(vendida.comprasCant).toBe(10); // la anulada en rango y la fuera de rango no cuentan
    expect(vendida.cantVend).toBe(6);
    expect(vendida.ingresos).toBe(90);
    expect(vendida.costoVend).toBe(60);
    expect(vendida.ganancia).toBe(30);
    expect(vendida.stockActual).toBe(4);
    expect(vendida.valorActual).toBe(40);

    const soloStock = p1.subfilas[1];
    expect(soloStock.costo).toBe(12);
    expect(soloStock.precio).toBeNull();
    expect(soloStock.cantVend).toBe(0);
    expect(soloStock.stockActual).toBe(5);
    expect(soloStock.valorActual).toBe(60);
  });

  it('fila por producto: promedios, stock final y valor', () => {
    semillarDatos();
    const { rep, setHoy, generarReporte } = useCuadre();
    setHoy();
    generarReporte();

    const p1 = rep.resultado.cuadre.find((x) => x.id === 'p_1');
    expect(p1.compras).toBe(10);
    expect(p1.costoCompra).toBe(10); // 100 / 10
    expect(p1.ventas).toBe(6);
    expect(p1.precioVenta).toBe(15); // 90 / 6
    expect(p1.ingresos).toBe(90);
    expect(p1.costo).toBe(60);
    expect(p1.ganancia).toBe(30);
    expect(p1.stockFinal).toBe(9); // 4 + 5
    expect(p1.valorInv).toBe(100); // 40 + 60
  });

  it('archivados: entra solo si le queda stock', () => {
    semillarDatos();
    const { rep, setHoy, generarReporte } = useCuadre();
    setHoy();
    generarReporte();

    const ids = rep.resultado.cuadre.map((x) => x.id);
    expect(ids).toContain('p_1');
    expect(ids).toContain('p_2'); // archivado con stock 3
    expect(ids).not.toContain('p_3'); // archivado sin stock

    const p2 = rep.resultado.cuadre.find((x) => x.id === 'p_2');
    expect(p2.stockFinal).toBe(3);
    expect(p2.valorInv).toBe(21);
  });

  it('archivado sin stock pero vendido en el rango: entra marcado y el desglose suma la cabecera (frente 22)', () => {
    semillarDatos();
    const ventasStore = useVentasStore();
    ventasStore.ventas = [
      ...ventasStore.ventas,
      {
        id: 'v_3',
        fecha: AHORA(),
        items: [
          { productoId: 'p_3', nombre: 'Prod C', cantidad: 2, precio: 3, costo: 4, ganancia: 2, lotesUsados: [] },
        ],
        total: 6,
        ganancia: 2,
        anulada: false,
      },
    ];
    const { rep, setHoy, generarReporte } = useCuadre();
    setHoy();
    generarReporte();
    const p3 = rep.resultado.cuadre.find((x) => x.id === 'p_3');
    expect(p3).toBeTruthy();
    expect(p3.archivado).toBe(true);
    expect(p3.ganancia).toBe(2);
    expect(p3.stockFinal).toBe(0);
    // TOTAL por producto = cabecera en ingresos/costo/ganancia bruta.
    expect(rep.resultado.totales.ingresos).toBe(rep.resultado.ingresos);
    expect(rep.resultado.totales.costo).toBe(rep.resultado.cogs);
    expect(rep.resultado.totales.ganancia).toBe(rep.resultado.bruta);
    // Puente bruta → neta suma exacto (sobrantes fuera desde el
    // frente 44: no son ganancia hasta venderse).
    const r = rep.resultado;
    expect(r.bruta - r.mermas - r.gastos + r.ajustesArqueo).toBe(r.neta);
  });

  it('totales agregados de todas las filas', () => {
    semillarDatos();
    const { rep, setHoy, generarReporte } = useCuadre();
    setHoy();
    generarReporte();

    expect(rep.resultado.totales).toEqual({
      compras: 10,
      ventas: 6,
      ingresos: 90,
      costo: 60,
      ganancia: 30,
      stockFinal: 12, // 9 + 3
      valorInv: 121, // 100 + 21
    });
  });

  it('toggleCuadreProducto alterna la fila expandida', () => {
    const { cuadreExpandido, toggleCuadreProducto } = useCuadre();
    expect(cuadreExpandido.value.p_1).toBeUndefined();
    toggleCuadreProducto('p_1');
    expect(cuadreExpandido.value.p_1).toBe(true);
    toggleCuadreProducto('p_1');
    expect(cuadreExpandido.value.p_1).toBe(false);
  });
});

describe('ítems anulados dentro de ventas activas (regresión bug COGS)', () => {
  /** Venta con 2 ítems, uno anulado: el COGS/ingresos/cantidad deben excluirlo
   *  exactamente igual que lo excluye el libro diario. */
  function semillarConAnulado() {
    const productosStore = useProductosStore();
    const lotesStore = useLotesStore();
    const ventasStore = useVentasStore();

    productosStore.productos = [{ id: 'p_1', nombre: 'Prod A', precio: 15, archivado: false }];
    lotesStore.lotes = [
      { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 4, costo: 10, fecha: HACE(2) },
    ];
    ventasStore.ventas = [
      {
        id: 'v_a',
        fecha: AHORA(),
        items: [
          {
            productoId: 'p_1',
            nombre: 'Prod A',
            cantidad: 3,
            precio: 15,
            costo: 30, // 3 x 10
            ganancia: 15,
            lotesUsados: [{ loteId: 'l_1', cantidad: 3, costo: 10 }],
          },
          {
            productoId: 'p_1',
            nombre: 'Prod A',
            cantidad: 2,
            precio: 15,
            costo: 20, // 2 x 10
            ganancia: 10,
            lotesUsados: [{ loteId: 'l_1', cantidad: 2, costo: 10 }],
            anulado: true, // ← ítem anulado: NO cuenta para nada
          },
        ],
        // total recalculado por anularProductoEnVenta excluyendo el ítem anulado
        total: 45,
        ganancia: 15,
        anulada: false,
      },
    ];
  }

  it('P&L: ingresos 45 y COGS 30 (el ítem anulado no infla el costo)', () => {
    semillarConAnulado();
    const { rep, setHoy, generarReporte } = useCuadre();
    setHoy();
    generarReporte();

    expect(rep.resultado.ingresos).toBe(45);
    expect(rep.resultado.cogs).toBe(30);
    expect(rep.resultado.bruta).toBe(15);
  });

  it('filas por producto: ventas 3, ingresos 45, costo 30 (el anulado fuera)', () => {
    semillarConAnulado();
    const { rep, setHoy, generarReporte } = useCuadre();
    setHoy();
    generarReporte();

    const p1 = rep.resultado.cuadre.find((x) => x.id === 'p_1');
    expect(p1).toBeTruthy();
    expect(p1.ventas).toBe(3);
    expect(p1.ingresos).toBe(45);
    expect(p1.costo).toBe(30);
    expect(p1.ganancia).toBe(15);

    const sub = p1.subfilas.find((x) => x.precio === 15);
    expect(sub.cantVend).toBe(3);
    expect(sub.costoVend).toBe(30);
  });
});
