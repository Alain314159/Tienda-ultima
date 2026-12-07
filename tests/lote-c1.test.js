/**
 * Tests del LOTE DE CORRECCIÓN C1 (dinero / socios / cierre):
 * - E2: retiro/reparto no pueden dejar la caja en negativo (validación
 *   contra saldoCaja con datos frescos dentro de la transacción).
 * - E9 (parte 1): crear un socio con aporte inicial regenera su asiento
 *   del libro diario (aporteInicial:<id>).
 * - E10: una sola regla de ganancia — arqueos y sobrantes entran en
 *   gananciaNetaPeriodo y en el cierre, coherente con el balance general.
 * - P1 (parte de datos): el cierre guarda porCobrar/fiadosPendientes.
 * - P3: el reparto asigna el residuo de redondeo (100/3 suma exacto).
 * - P4: eliminar un socio con aporte conservado no reaparece su aporte
 *   como "sin asignar".
 *
 * OJO (fuera de este lote, no se testea aquí): E9 parte 2 (red de
 * seguridad en Resúmenes), P1 parte de vista ("de esta ganancia, $X aún
 * por cobrar" en Resúmenes/Caja).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';

import { db } from '../src/db';
import { useCapitalStore, esAporteSinAsignar } from '../src/stores/useCapitalStore';
import { useSociosStore } from '../src/stores/useSociosStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { balanceGeneral, generarAsientos, regenerarAsientos } from '../src/services/libroDiario';
import AppIcon from '../src/components/AppIcon.vue';
import CajaView from '../src/views/CajaView.vue';

const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();
const INI = new Date(Date.now() - 30 * 86400000).toISOString();
const PERIODO_INI = '2026-09-01T00:00:00.000Z';
const TABLAS = [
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
  'fiados',
  'config',
  'cambios',
];

beforeEach(async () => {
  setActivePinia(createPinia());
  await Promise.all(TABLAS.map((t) => db.table(t).clear()));
});

async function esperar(cond, ms = 10000) {
  const fin = Date.now() + ms;
  while (!(await cond()) && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}

async function montarSocios() {
  const w = mount(CajaView, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  return w;
}

// ===========================================================================
// E2: retiro/reparto contra la caja
// ===========================================================================
describe('E2: el retiro no puede dejar la caja en negativo', () => {
  /**
   * Ganancia 500 por una venta FIADA (cuenta como ganancia pero NO entra
   * a caja) y solo 100 de efectivo: gananciaDisponible 500, saldoCaja 100.
   * Se siembra en BD (lo que lee la validación fresca) y en stores.
   */
  async function sembrarGananciaFiada() {
    await db.config.put({ key: 'cfg', value: { capitalInicial: 100, periodoInicio: INI } });
    const ventaFiada = {
      id: 'v_f',
      fecha: HACE(1),
      metodoPago: 'fiado',
      items: [{ productoId: 'p_1', nombre: 'A', cantidad: 1, precio: 500, costo: 0, ganancia: 500, lotesUsados: [] }],
      total: 500,
      ganancia: 500,
      anulada: false,
    };
    await db.ventas.put(ventaFiada);
    const config = useConfigStore();
    config.cfg.capitalInicial = 100;
    config.cfg.periodoInicio = INI;
    useVentasStore().ventas = [ventaFiada];
    const capital = useCapitalStore();
    const socios = useSociosStore();
    await Promise.all([capital.cargarCapital(), capital.cargarRetiros(), socios.cargarSocios()]);
    return capital;
  }

  it('retiro de ganancia mayor que la caja se rechaza aunque haya ganancia disponible', async () => {
    const capital = await sembrarGananciaFiada();
    expect(capital.gananciaDisponible).toBe(500);
    expect(useCajaStore().saldoCaja).toBe(100);

    await expect(
      capital.registrarRetiro({ monto: '200', concepto: 'retiro mayor que caja', tipo: 'ganancia' })
    ).rejects.toThrow(/Caja insuficiente/);
    expect(await db.retiros.count()).toBe(0);
  });

  it('retiro dentro de la caja sigue funcionando y baja el saldo', async () => {
    const capital = await sembrarGananciaFiada();
    await capital.registrarRetiro({ monto: '60', concepto: 'retiro legítimo', tipo: 'ganancia' });
    expect((await db.retiros.toArray())[0].monto).toBe(60);
    expect(useCajaStore().saldoCaja).toBe(40);
  });

  it('una compra de "otra pestaña" (BD, store obsoleto) también frena el retiro', async () => {
    const capital = await sembrarGananciaFiada();
    // El snapshot del store sigue diciendo caja 100...
    expect(useCajaStore().saldoCaja).toBe(100);
    // ...pero otra pestaña compró 450 en efectivo directo en la BD
    await db.compras.put({ id: 'c_ext', fecha: HACE(0), productoId: 'p_1', total: 450, anulada: false });

    await expect(capital.registrarRetiro({ monto: '200', concepto: 'ataque', tipo: 'ganancia' })).rejects.toThrow(
      /Caja insuficiente/
    );
    expect(await db.retiros.count()).toBe(0);
  });
});

describe('E2: el reparto no puede dejar la caja en negativo', () => {
  async function sembrarSociosYGananciaFiada() {
    const hoy = new Date().toISOString();
    await db.config.put({ key: 'cfg', value: { capitalInicial: 100, periodoInicio: INI } });
    const ventaFiada = {
      id: 'v_f',
      fecha: HACE(1),
      metodoPago: 'fiado',
      items: [{ productoId: 'p_1', nombre: 'A', cantidad: 1, precio: 500, costo: 0, ganancia: 500, lotesUsados: [] }],
      total: 500,
      ganancia: 500,
      anulada: false,
    };
    await db.ventas.put(ventaFiada);
    await db.socios.bulkPut([
      { id: 'sA', nombre: 'Ana', porcentaje: 50, aporte: 0, activo: true, fecha: hoy },
      { id: 'sB', nombre: 'Beto', porcentaje: 50, aporte: 0, activo: true, fecha: hoy },
    ]);
    const config = useConfigStore();
    config.cfg.capitalInicial = 100;
    config.cfg.periodoInicio = INI;
    useVentasStore().ventas = [ventaFiada];
    const capital = useCapitalStore();
    const socios = useSociosStore();
    await socios.cargarSocios();
    return { capital, socios };
  }

  it('reparto mayor que la caja se rechaza aunque haya ganancia disponible', async () => {
    const { capital, socios } = await sembrarSociosYGananciaFiada();
    expect(capital.gananciaDisponible).toBe(500);
    await expect(socios.registrarReparto(200, 'reparto mayor que caja')).rejects.toThrow(/Caja insuficiente/);
    expect(await db.distribuciones.count()).toBe(0);
    expect(await db.retiros.count()).toBe(0);
  });

  it('reparto dentro de la caja sigue funcionando', async () => {
    const { socios } = await sembrarSociosYGananciaFiada();
    expect(await socios.registrarReparto(80, 'reparto legítimo')).toBe(2);
    const dists = await db.distribuciones.toArray();
    expect(dists).toHaveLength(2);
    expect(dists.reduce((s, d) => s + d.monto, 0)).toBe(80);
  });
});

// ===========================================================================
// E9 (parte 1): crear socio regenera su asiento
// ===========================================================================
describe('E9: crear socio con aporte inicial regenera el libro', () => {
  it('el asiento aporteInicial aparece en cuanto se crea el socio', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    const config = useConfigStore();
    config.cfg.periodoInicio = PERIODO_INI;
    config.cfg.capitalInicial = 1000;
    await db.config.put({ key: 'cfg', value: { capitalInicial: 1000, periodoInicio: PERIODO_INI } });
    const capital = useCapitalStore();
    const socios = useSociosStore();
    await Promise.all([
      capital.cargarCapital(),
      socios.cargarSocios(),
      socios.cargarDistribuciones(),
      capital.cargarRetiros(),
    ]);

    const w = await montarSocios();
    await w.find('input[placeholder="Nombre del socio"]').setValue('Yuliet');
    await w.find('input[placeholder="% participación"]').setValue('50');
    await w.find('input[placeholder="Aporte inicial"]').setValue('500');
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Agregar socio'))[0]
      .trigger('click');

    await esperar(() => useSociosStore().socios.length === 1);
    const socio = (await db.socios.toArray())[0];
    expect(socio.aporte).toBe(500);

    await esperar(async () => (await db.asientos.toArray()).some((a) => a.id === 'aporteInicial:' + socio.id));
    const asiento = (await db.asientos.toArray()).find((a) => a.id === 'aporteInicial:' + socio.id);
    expect(asiento.monto).toBe(500);
    expect(asiento.cuentaDebe).toBe('Caja');
    expect(asiento.cuentaHaber).toBe('Capital');
    w.unmount();
  });
});

// ===========================================================================
// E10: una sola regla de ganancia (arqueo + sobrantes)
// ===========================================================================
describe('E10: arqueos y sobrantes entran en la ganancia y cuadran con el libro', () => {
  /**
   * Período coherente: venta 90 (ganancia 30), gastos 13 (8 de caja +
   * 5 por transferencia), merma 20, faltante de arqueo −3, sobrante de
   * inventario +12 (3 uds. × $4). Ganancia esperada: 30 − 13 − 20 + 12 − 3 = 6.
   */
  async function sembrarPeriodo() {
    await db.config.put({ key: 'cfg', value: { capitalInicial: 100, periodoInicio: INI } });
    const config = useConfigStore();
    config.cfg.capitalInicial = 100;
    config.cfg.periodoInicio = INI;

    const ventas = [
      {
        id: 'v_1',
        fecha: HACE(1),
        metodoPago: 'efectivo',
        items: [{ productoId: 'p_1', nombre: 'A', cantidad: 6, precio: 15, costo: 60, ganancia: 30, lotesUsados: [] }],
        total: 90,
        ganancia: 30,
        anulada: false,
      },
    ];
    const compras = [
      {
        id: 'c_1',
        fecha: HACE(2),
        productoId: 'p_1',
        productoNombre: 'A',
        cantidad: 10,
        costo: 10,
        total: 100,
        anulada: false,
      },
    ];
    const gastos = [
      {
        id: 'g_1',
        fecha: HACE(1),
        categoria: 'Luz',
        concepto: 'Recibo',
        monto: 8,
        metodoPago: 'efectivo',
        saleDeCaja: true,
        movId: 'mc_1',
      },
      {
        id: 'g_2',
        fecha: HACE(1),
        categoria: 'Internet',
        concepto: 'Transferido',
        monto: 5,
        metodoPago: 'transferencia',
        saleDeCaja: false,
      },
    ];
    const movCaja = [
      { id: 'mc_1', fecha: HACE(1), tipo: 'egreso', monto: 8, concepto: 'Gasto: Recibo', metodoPago: 'efectivo' },
      {
        id: 'mc_2',
        fecha: HACE(1),
        tipo: 'egreso',
        monto: 3,
        concepto: 'Ajuste por arqueo: faltante',
        metodoPago: 'efectivo',
      },
    ];
    const ajustes = [
      {
        id: 'a_1',
        fecha: HACE(1),
        productoId: 'p_1',
        productoNombre: 'A',
        cantidad: -2,
        motivo: 'rotura',
        costoPerdida: 20,
      },
      {
        id: 'a_2',
        fecha: HACE(1),
        productoId: 'p_1',
        productoNombre: 'A',
        cantidad: 3,
        motivo: 'hallado',
        costoPerdida: 0,
      },
    ];
    const lotes = [
      { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 8, costo: 10, fecha: HACE(2) },
      {
        id: 'l_2',
        compraId: 'aj-a_2',
        productoId: 'p_1',
        cantidadInicial: 3,
        cantidadVendida: 0,
        costo: 4,
        fecha: HACE(1),
      },
    ];
    const capital = [{ id: 'k_1', fecha: HACE(3), monto: 50, nota: 'aporte' }];
    const retiros = [{ id: 'r_1', fecha: HACE(1), monto: 1, concepto: 'premio', tipoRetiro: 'ganancia' }];

    await Promise.all([
      db.ventas.bulkPut(ventas),
      db.compras.bulkPut(compras),
      db.gastos.bulkPut(gastos),
      db.movCaja.bulkPut(movCaja),
      db.ajustes.bulkPut(ajustes),
      db.lotes.bulkPut(lotes),
      db.capital.bulkPut(capital),
      db.retiros.bulkPut(retiros),
    ]);
    useVentasStore().ventas = ventas;
    useComprasStore().compras = compras;
    useGastosStore().gastos = gastos;
    useCajaStore().movCaja = movCaja;
    useAjustesStore().ajustes = ajustes;
    useLotesStore().lotes = lotes;
    const cap = useCapitalStore();
    cap.capital = capital;
    cap.retiros = retiros;
  }

  it('gananciaNetaPeriodo incluye sobrantes y arqueo', async () => {
    await sembrarPeriodo();
    const cierres = useCierresStore();
    expect(cierres.sobrantesPeriodo).toBe(12);
    expect(cierres.ajustesArqueoPeriodo).toBe(-3);
    expect(cierres.gananciaNetaPeriodo).toBe(6); // 30 - 13 - 20 + 12 - 3
  });

  it('el cierre y el libro cuadran: ganancia del cierre = resultado del balance general', async () => {
    await sembrarPeriodo();
    const cierres = useCierresStore();
    const cierre = await cierres.cerrarPeriodo();

    expect(cierre.ganancia).toBe(6);
    expect(cierre.sobrantes).toBe(12);
    expect(cierre.ajustesArqueo).toBe(-3);
    expect(cierre.porCobrar).toBe(0);
    expect(cierre.fiadosPendientes).toBe(0);

    // El libro, regenerado desde la BD, dice lo mismo
    await regenerarAsientos();
    const asientos = await db.asientos.toArray();
    const bg = balanceGeneral(asientos);
    expect(bg.cuadra).toBe(true);
    expect(bg.resultado).toBe(6);
    expect(bg.resultado).toBe(cierre.ganancia);
    // Y las ganancias acumuladas (cierre + período nuevo vacío) también
    expect(useCapitalStore().gananciasAcumuladas).toBe(6);
    // La vía pura coincide: generarAsientos sobre el mismo estado
    const puro = balanceGeneral(
      generarAsientos({
        capitalInicial: 100,
        ventas: useVentasStore().ventas,
        compras: useComprasStore().compras,
        gastos: useGastosStore().gastos,
        capital: useCapitalStore().capital,
        retiros: useCapitalStore().retiros,
        movCaja: useCajaStore().movCaja,
        ajustes: useAjustesStore().ajustes,
        lotes: useLotesStore().lotes,
        socios: [],
        fiados: [],
      })
    );
    expect(puro.resultado).toBe(6);
  });

  it('un sobrante de caja (arqueo positivo) suma a la ganancia', async () => {
    await sembrarPeriodo();
    const caja = useCajaStore();
    await caja.cargarMovCaja();
    // Arqueo con sobrante +40 hoy (dentro del período)
    await caja.hacerArqueo(40 + caja.saldoCaja, 40, 'Sobrante');
    expect(useCierresStore().ajustesArqueoPeriodo).toBe(37); // -3 + 40
    expect(useCierresStore().gananciaNetaPeriodo).toBe(46); // 6 + 40
  });
});

// ===========================================================================
// P1 (parte de datos): el cierre guarda el por cobrar
// ===========================================================================
describe('P1: el cierre guarda porCobrar y fiadosPendientes', () => {
  it('cierra con el total por cobrar y el nº de fiados pendientes', async () => {
    await db.config.put({ key: 'cfg', value: { capitalInicial: 100, periodoInicio: INI } });
    const config = useConfigStore();
    config.cfg.capitalInicial = 100;
    config.cfg.periodoInicio = INI;
    await db.fiados.bulkPut([
      {
        id: 'f1',
        ventaId: 'v1',
        cliente: 'Ana',
        total: 100,
        abonado: 30,
        saldoPendiente: 70,
        fechaVenta: HACE(1),
        estado: 'pendiente',
        abonos: [],
        actualizadoEn: Date.now(),
      },
      {
        id: 'f2',
        ventaId: 'v2',
        cliente: 'Beto',
        total: 30,
        abonado: 0,
        saldoPendiente: 30,
        fechaVenta: HACE(1),
        estado: 'pendiente',
        abonos: [],
        actualizadoEn: Date.now(),
      },
      {
        id: 'f3',
        ventaId: 'v3',
        cliente: 'Celia',
        total: 50,
        abonado: 50,
        saldoPendiente: 0,
        fechaVenta: HACE(1),
        estado: 'pagado',
        abonos: [],
        actualizadoEn: Date.now(),
      },
    ]);

    const cierre = await useCierresStore().cerrarPeriodo();
    expect(cierre.porCobrar).toBe(100); // 70 + 30; el pagado no cuenta
    expect(cierre.fiadosPendientes).toBe(2);

    const guardado = await db.cierres.get(cierre.id);
    expect(guardado.porCobrar).toBe(100);
    expect(guardado.fiadosPendientes).toBe(2);
  });
});

// ===========================================================================
// P3: el reparto no pierde céntimos por redondeo
// ===========================================================================
describe('P3: el reparto suma exactamente el monto (100/3)', () => {
  it('tres socios a 100/3 % reparten 100 exactos', async () => {
    const hoy = new Date().toISOString();
    await db.config.put({ key: 'cfg', value: { capitalInicial: 1000, periodoInicio: INI } });
    useConfigStore().cfg.capitalInicial = 1000;
    useConfigStore().cfg.periodoInicio = INI;
    await db.cierres.put({
      id: 'c1',
      periodo: 'Período sembrado',
      periodoInicio: HACE(31),
      periodoFin: hoy,
      fecha: hoy,
      ganancia: 1000,
    });
    await db.socios.bulkPut([
      { id: 'sA', nombre: 'Ana', porcentaje: 33.3333, aporte: 0, activo: true, fecha: hoy },
      { id: 'sB', nombre: 'Beto', porcentaje: 33.3333, aporte: 0, activo: true, fecha: hoy },
      { id: 'sC', nombre: 'Celia', porcentaje: 33.3333, aporte: 0, activo: true, fecha: hoy },
    ]);
    const capital = useCapitalStore();
    const socios = useSociosStore();
    await useCierresStore().cargarCierres();
    await socios.cargarSocios();
    await capital.cargarRetiros();

    expect(await socios.registrarReparto(100, 'cien entre tres')).toBe(3);
    const dists = await db.distribuciones.toArray();
    expect(dists).toHaveLength(3);
    expect(dists.every((d) => d.monto > 0)).toBe(true);
    // Sin residuo la suma daría 99.9999; con residuo es exactamente 100
    expect(dists.reduce((s, d) => s + d.monto, 0)).toBe(100);
    // El retiro espejo también es el monto exacto
    expect((await db.retiros.toArray())[0].monto).toBe(100);
  });
});

// ===========================================================================
// P4: el aporte conservado no reaparece como "sin asignar"
// ===========================================================================
describe('P4: eliminar socio no resucita su aporte como sin asignar', () => {
  it('el aporte conservado guarda socioId + marca y queda fuera de sin asignar', async () => {
    await db.config.put({ key: 'cfg', value: { capitalInicial: 1000 } });
    useConfigStore().cfg.capitalInicial = 1000;
    await db.socios.put({ id: 'so_1', nombre: 'Ana', porcentaje: 50, aporte: 5000, activo: true });
    const socios = useSociosStore();
    await socios.cargarSocios();
    expect(useCajaStore().saldoCaja).toBe(6000);

    expect(await socios.eliminarSocio('so_1')).toBe(5000);
    expect(useCajaStore().saldoCaja).toBe(6000); // la caja no cambia

    const movs = await db.capital.toArray();
    expect(movs).toHaveLength(1);
    expect(movs[0].monto).toBe(5000);
    expect(movs[0].socioId).toBe('so_1');
    expect(movs[0].socioEliminado).toBe(true);
    expect(esAporteSinAsignar(movs[0])).toBe(false);
  });

  it('esAporteSinAsignar: el conservado viejo (solo nota) tampoco reaparece; el viejo sin socio sí', () => {
    expect(
      esAporteSinAsignar({ id: 'k1', fecha: HACE(1), monto: 700, nota: 'Aporte conservado (socio eliminado): Beto' })
    ).toBe(false);
    expect(esAporteSinAsignar({ id: 'k2', fecha: HACE(1), monto: 300, nota: 'aporte viejo' })).toBe(true);
    expect(esAporteSinAsignar({ id: 'k3', fecha: HACE(1), monto: 300 })).toBe(true);
    expect(esAporteSinAsignar({ id: 'k4', fecha: HACE(1), monto: 100, socioId: 'so_x', nota: 'aporte' })).toBe(false);
  });
});
