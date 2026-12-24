/**
 * Oleada 4 (punto 15): arranque con agregados Dexie.
 *
 * Contrato: `cargarInicioStores()` NO materializa en memoria las tablas
 * grandes de historial (ventas, compras, gastos, ajustes, movCaja,
 * capital, retiros, socios, cierres): calcula sus totales recorriendo
 * Dexie en streaming (`each()`) y los getters del Dashboard leen el
 * agregado. Los totales deben ser IDÉNTICOS antes de cargar la tabla
 * completa y después de asegurarla (la vista que la necesita la carga
 * entera al entrar, como ya hacía con arqueos/fiados).
 *
 * Productos y lotes SÍ se cargan enteros al arrancar: el stock/FIFO y
 * las alertas los necesitan fila a fila y su tamaño es el del catálogo,
 * no el del historial.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { cargarInicioStores, asegurarStores } from '../src/stores/recarga';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useSociosStore } from '../src/stores/useSociosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useGraficos } from '../src/composables/useGraficos';

const PERIODO_INICIO = '2026-09-01T00:00:00.000Z';
const N_HISTORICO = 3000;

beforeEach(async () => {
  setActivePinia(createPinia());
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.ajustes.clear(),
    db.gastos.clear(),
    db.movCaja.clear(),
    db.capital.clear(),
    db.retiros.clear(),
    db.socios.clear(),
    db.cierres.clear(),
    db.config.clear(),
  ]);
  await db.config.put({ key: 'cfg', value: { periodoInicio: PERIODO_INICIO, capitalInicial: 1000 } });
});

/** Historial grande + casos borde (anuladas, transferencia, tardía, merma, sobrante). */
async function sembrar() {
  await db.productos.bulkPut([
    { id: 'p1', nombre: 'Arroz' },
    { id: 'p2', nombre: 'Frijoles' },
  ]);
  await db.lotes.bulkPut([
    {
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 4,
      costo: 50,
      fecha: '2026-09-02T00:00:00.000Z',
    },
    {
      id: 'l2',
      productoId: 'p2',
      cantidadInicial: 20,
      cantidadVendida: 20,
      costo: 10,
      fecha: '2026-09-03T00:00:00.000Z',
    },
    // Lote origen de un sobrante de inventario del período (aj-a2).
    {
      id: 'l3',
      productoId: 'p1',
      compraId: 'aj-a2',
      cantidadInicial: 3,
      cantidadVendida: 0,
      costo: 40,
      fecha: '2026-09-09T00:00:00.000Z',
    },
  ]);
  const ventas = [];
  for (let i = 0; i < N_HISTORICO; i++) {
    ventas.push({
      id: 'vh' + i,
      fecha: '2025-01-15T00:00:00.000Z',
      metodoPago: 'efectivo',
      total: 10,
      ganancia: 4,
      items: [{ productoId: 'p1', nombre: 'Arroz', precio: 10, cantidad: 1, costo: 6, ganancia: 4 }],
    });
  }
  ventas.push(
    {
      id: 'v1',
      fecha: '2026-09-05T00:00:00.000Z',
      metodoPago: 'efectivo',
      total: 200,
      ganancia: 80,
      items: [{ productoId: 'p1', nombre: 'Arroz', precio: 100, cantidad: 2, costo: 60, ganancia: 80 }],
    },
    {
      id: 'v2',
      fecha: '2026-09-06T00:00:00.000Z',
      metodoPago: 'transferencia',
      total: 150,
      ganancia: 50,
      items: [{ productoId: 'p1', nombre: 'Arroz', precio: 150, cantidad: 1, costo: 100, ganancia: 50 }],
    },
    {
      id: 'v3',
      fecha: '2026-09-07T00:00:00.000Z',
      metodoPago: 'efectivo',
      total: 999,
      ganancia: 999,
      anulada: true,
      items: [],
    },
    // Tardía resuelta: fecha anterior al período pero cuenta en el actual.
    {
      id: 'v4',
      fecha: '2026-08-20T00:00:00.000Z',
      metodoPago: 'efectivo',
      total: 70,
      ganancia: 30,
      resolucionConflicto: 'fiado',
      items: [],
    },
    // En conflicto sin resolver: no cuenta en período, sí en el contador de conflictos.
    {
      id: 'v5',
      fecha: '2026-09-08T00:00:00.000Z',
      metodoPago: 'efectivo',
      total: 60,
      ganancia: 20,
      estadoConflicto: 'precio-anterior',
      items: [],
    }
  );
  await db.ventas.bulkPut(ventas);
  await db.compras.bulkPut([
    { id: 'c1', fecha: '2026-09-04T00:00:00.000Z', total: 120 },
    { id: 'c2', fecha: '2026-08-20T00:00:00.000Z', total: 300 },
    { id: 'c3', fecha: '2026-09-05T00:00:00.000Z', total: 777, anulada: true },
  ]);
  await db.gastos.bulkPut([
    { id: 'g1', fecha: '2026-09-05T00:00:00.000Z', monto: 40, categoria: 'Transporte' },
    { id: 'g2', fecha: '2026-08-10T00:00:00.000Z', monto: 100, categoria: 'Transporte' },
  ]);
  await db.ajustes.bulkPut([
    { id: 'a1', fecha: '2026-09-09T00:00:00.000Z', cantidad: -2, costoPerdida: 25 },
    { id: 'a2', fecha: '2026-09-09T00:00:00.000Z', cantidad: 3, costoPerdida: 999 },
  ]);
  await db.movCaja.bulkPut([
    {
      id: 'm1',
      fecha: '2026-09-05T00:00:00.000Z',
      tipo: 'ingreso',
      monto: 30,
      concepto: 'Ajuste por arqueo (sobrante)',
    },
    { id: 'm2', fecha: '2026-09-06T00:00:00.000Z', tipo: 'egreso', monto: 10, concepto: 'Otro' },
  ]);
  await db.capital.bulkPut([{ id: 'k1', fecha: '2026-09-02T00:00:00.000Z', monto: 200 }]);
  await db.socios.bulkPut([
    { id: 's1', nombre: 'Ana', aporte: 300, porcentaje: 50 },
    { id: 's2', nombre: 'Inactivo', aporte: 500, porcentaje: 10, activo: false },
  ]);
  await db.retiros.bulkPut([
    { id: 'r1', fecha: '2026-09-08T00:00:00.000Z', tipoRetiro: 'ganancia', monto: 50 },
    { id: 'r2', fecha: '2026-09-08T00:00:00.000Z', tipoRetiro: 'capital', monto: 80 },
  ]);
  await db.cierres.bulkPut([
    {
      id: 'ci1',
      fecha: '2026-08-31T00:00:00.000Z',
      fechaCierre: '2026-08-31T00:00:00.000Z',
      ganancia: 100,
      ventas: 400,
    },
    {
      id: 'ci2',
      fecha: '2026-07-31T00:00:00.000Z',
      fechaCierre: '2026-07-31T00:00:00.000Z',
      ganancia: 50,
      ventas: 300,
    },
  ]);
}

function totales() {
  const ventas = useVentasStore();
  const compras = useComprasStore();
  const gastos = useGastosStore();
  const ajustes = useAjustesStore();
  const caja = useCajaStore();
  const capital = useCapitalStore();
  const cierres = useCierresStore();
  const socios = useSociosStore();
  const lotes = useLotesStore();
  return {
    saldoCaja: caja.saldoCaja,
    ajustesArqueoPeriodo: caja.ajustesArqueoPeriodo,
    ventasPeriodo: ventas.ventasPeriodo,
    ventasTotal: ventas.ventasTotal,
    ventasEfectivoTotal: ventas.ventasEfectivoTotal,
    gananciaBrutaPeriodo: ventas.gananciaBrutaPeriodo,
    comprasPeriodo: compras.comprasPeriodo,
    comprasTotal: compras.comprasTotal,
    gastosOpPeriodo: gastos.gastosOpPeriodo,
    gastosTotalAcumulado: gastos.gastosTotalAcumulado,
    gastosPorCategoria: gastos.gastosPorCategoria,
    mermasPeriodo: ajustes.mermasPeriodo,
    sobrantesPeriodo: cierres.sobrantesPeriodo,
    gananciaNetaPeriodo: cierres.gananciaNetaPeriodo,
    margenPeriodo: cierres.margenPeriodo,
    ultimoCierreId: cierres.ultimoCierre?.id ?? null,
    diasDesdeUltimoCierre: cierres.diasDesdeUltimoCierre,
    comparacion: cierres.comparacionPeriodoAnterior,
    aportesTotal: capital.aportesTotal,
    capitalTotal: capital.capitalTotal,
    retirosTotal: capital.retirosTotal,
    retirosCapitalTotal: capital.retirosCapitalTotal,
    retirosGananciaTotal: capital.retirosGananciaTotal,
    capitalDisponible: capital.capitalDisponible,
    gananciasAcumuladas: capital.gananciasAcumuladas,
    gananciaDisponible: capital.gananciaDisponible,
    sumaPorcentajes: socios.sumaPorcentajes,
    stockP1: lotes.stock('p1'),
    valorInventario: lotes.valorInventario,
  };
}

describe('oleada 4: arranque con agregados Dexie (punto 15)', () => {
  it('no materializa el historial y los totales coinciden con la carga completa', async () => {
    await sembrar();
    const fallos = await cargarInicioStores();
    expect(fallos).toEqual([]);

    // Ninguna tabla grande de historial quedó en memoria.
    expect(useVentasStore().ventas).toHaveLength(0);
    expect(useVentasStore().cargado).toBe(false);
    expect(useComprasStore().compras).toHaveLength(0);
    expect(useGastosStore().gastos).toHaveLength(0);
    expect(useAjustesStore().ajustes).toHaveLength(0);
    expect(useCajaStore().movCaja).toHaveLength(0);
    expect(useCapitalStore().capital).toHaveLength(0);
    expect(useCapitalStore().retiros).toHaveLength(0);
    expect(useSociosStore().socios).toHaveLength(0);
    // Cierres sí se materializa (una fila por período): cargarCierres
    // avanza periodoInicio si llegó un cierre remoto (W-E1).
    expect(useCierresStore().cierres).toHaveLength(2);
    // Productos/lotes sí: stock y alertas los leen fila a fila.
    expect(useLotesStore().lotes.length).toBeGreaterThan(0);

    const conAgregados = totales();
    // Valores esperados a mano (mismo criterio que totales-arranque):
    // efectivo histórico 3000×10 + v1 200 + v4 70 + v5 60 = 30330
    expect(conAgregados.ventasEfectivoTotal).toBe(30330);
    // período: v1 200 + v2 150 + v4 tardía 70 + v5 60 = 480 (v3 anulada fuera)
    expect(conAgregados.ventasPeriodo).toBe(480);
    expect(conAgregados.gananciaBrutaPeriodo).toBe(180);
    // saldo: 1000 + (200 + 300 socio activo) + 30330 − 420 − 130 + (30 − 10)
    expect(conAgregados.saldoCaja).toBe(31300);
    // neta: 180 − 40 gastos − 25 mermas + 30 arqueo; el sobrante de
    // 120 (3×40) no suma hasta venderse (frente 44)
    expect(conAgregados.gananciaNetaPeriodo).toBe(145);
    expect(conAgregados.gananciaDisponible).toBe(150 + 145 - 50);

    // Al entrar a las vistas, las tablas se cargan enteras y NADA cambia.
    await asegurarStores(
      'ventas',
      'compras',
      'gastos',
      'ajustes',
      'movCaja',
      'capital',
      'retiros',
      'socios',
      'cierres'
    );
    expect(useVentasStore().ventas.length).toBe(N_HISTORICO + 5);
    expect(totales()).toEqual(conAgregados);
  });

  it('el contador de conflictos y los gráficos coinciden con y sin historial en memoria', async () => {
    await sembrar();
    await cargarInicioStores();
    const graficos = useGraficos();
    const bucketsAgregado = graficos.datosVentas().map((b) => ({ label: b.label, v: b.v, g: b.g }));
    const topAgregado = graficos.topProductos();
    // Sin cargar ventas, el badge de conflictos ya sabe que hay 1.
    expect(useVentasStore().ventasEnConflicto).toHaveLength(1);

    await asegurarStores('ventas');
    expect(useVentasStore().ventasEnConflicto).toHaveLength(1);
    expect(graficos.datosVentas().map((b) => ({ label: b.label, v: b.v, g: b.g }))).toEqual(bucketsAgregado);
    expect(graficos.topProductos()).toEqual(topAgregado);
  });

  it('medición: filas materializadas al arrancar con historial grande', async () => {
    await sembrar();
    await cargarInicioStores();
    const materializadas =
      useVentasStore().ventas.length +
      useComprasStore().compras.length +
      useGastosStore().gastos.length +
      useAjustesStore().ajustes.length +
      useCajaStore().movCaja.length +
      useCapitalStore().capital.length +
      useCapitalStore().retiros.length +
      useSociosStore().socios.length +
      useCierresStore().cierres.length;
    // Antes: 3005 ventas + 3 + 2 + 2 + 2 + 1 + 2 + 2 + 2 = 3021 filas.
    // Ahora solo los 2 cierres (W-E1, una fila por período).
    expect(materializadas).toBe(2);
  });
});
