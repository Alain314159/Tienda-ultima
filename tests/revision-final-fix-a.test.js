/**
 * Tests del lote FIX-A de la revisión final (contabilidad):
 * - R1 E1: balanceGeneral incluye Banco y Tarjeta (venta por
 *   transferencia/tarjeta) y el BG cuadra.
 * - R1 E-NUEVO-2: la neta del cuadre usa la misma fórmula que
 *   gananciaNetaPeriodo (+ sobrantes + ajustes de arqueo) y coincide
 *   con c.ganancia del cierre del mismo período; el P&G muestra esas filas.
 * - R1 E-NUEVO-3: porCobrarDisponible es el total VIVO de fiados: un
 *   abono a un fiado de período cerrado lo hace bajar.
 * - R1 E7: gasto por transferencia/tarjeta acredita Banco/Tarjeta (no
 *   caja) y el formulario fuerza saleDeCaja = false (solo para gastos
 *   viejos desde ADR-0014: un gasto nuevo solo ofrece efectivo).
 * - R2 E1: una venta tardía resuelta se cuenta en UN solo cierre (dos
 *   cierres seguidos) y el resolutor no la vuelve a marcar.
 * - R1 P7: eliminarLote revalida dentro de la transacción y
 *   aplicarLotesEnBD lanza si el lote ya no existe.
 * - R1 P9: desempate FIFO por secuencia de creación (compraId), no por id.
 * - R1 P2: retiro individual con socioId y totalRetiradoPorSocio.
 * - R1 P-NUEVO: anular ítem/compra exige motivo y lo guarda; las
 *   parciales entran al reporte de anulaciones.
 * - R1 E6 residual: un período cerrado hoy es histórico.
 * - R1 M6: cajaFinal ya se mostraba en el historial de cierres
 *   (CajaView, preexistente): sin cambio de código, verificado por
 *   inspección; no hay test nuevo.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { generarAsientos, balanceGeneral, CUENTAS } from '../src/services/libroDiario';
import { calcFIFO, aplicarLotesEnBD } from '../src/services/fifo';
import { esVentaTardiaSinContar, resolverConflictosStock } from '../src/services/conflictos';
import { useCuadre } from '../src/composables/useCuadre';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useFiadosStore } from '../src/stores/useFiadosStore';
import { hoyLocal, inicioDiaLocal } from '../src/utils/fecha';
import AppIcon from '../src/components/AppIcon.vue';
import CajaView from '../src/views/CajaView.vue';

const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();
const INI = new Date(Date.now() - 30 * 86400000).toISOString();

beforeEach(async () => {
  await Promise.all([
    db.ventas.clear(),
    db.lotes.clear(),
    db.productos.clear(),
    db.cierres.clear(),
    db.config.clear(),
    db.movCaja.clear(),
    db.arqueos.clear(),
    db.compras.clear(),
    db.gastos.clear(),
    db.ajustes.clear(),
    db.fiados.clear(),
    db.retiros.clear(),
    db.capital.clear(),
    db.cambios.clear(),
    db.socios.clear(),
    db.distribuciones.clear(),
  ]);
  setActivePinia(createPinia());
  useCajaStore(); // ciclo de stores desfavorable primero (como cierres.test.js)
});

// ================= R1 E1: BG con Banco/Tarjeta =================
describe('R1 E1: balanceGeneral incluye Banco y Tarjeta', () => {
  it('venta por transferencia y por tarjeta: bg.cuadra true y saldos en Banco/Tarjeta', () => {
    const asientos = generarAsientos({
      capitalInicial: 100,
      ventas: [
        {
          id: 'v_t',
          fecha: HACE(1),
          items: [{ productoId: 'p_1', nombre: 'A', cantidad: 6, precio: 15, costo: 60, ganancia: 30 }],
          total: 90,
          ganancia: 30,
          anulada: false,
          metodoPago: 'transferencia',
        },
        {
          id: 'v_c',
          fecha: HACE(1),
          items: [{ productoId: 'p_1', nombre: 'A', cantidad: 2, precio: 15, costo: 20, ganancia: 10 }],
          total: 30,
          ganancia: 10,
          anulada: false,
          metodoPago: 'tarjeta',
        },
      ],
      compras: [{ id: 'c_1', fecha: HACE(1), productoId: 'p_1', cantidad: 10, costo: 10, total: 100, anulada: false }],
      gastos: [],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: [],
      lotes: [],
    });
    const bg = balanceGeneral(asientos);
    // Caja: 100 capital − 100 compra = 0; Banco 90; Tarjeta 30; Inventario 100 − 80 = 20
    expect(bg.caja).toBe(0);
    expect(bg.banco).toBe(90);
    expect(bg.tarjeta).toBe(30);
    expect(bg.inventario).toBe(20);
    expect(bg.totalActivo).toBe(140);
    expect(bg.resultado).toBe(40); // ingresos 120 − COGS 80
    expect(bg.totalPatrimonio).toBe(140);
    expect(bg.cuadra).toBe(true);
  });
});

// ================= R1 E-NUEVO-2: neta del cuadre =================
function semillarCuadreConSobranteYArqueo() {
  const configStore = useConfigStore();
  configStore.cfg.capitalInicial = 100;
  configStore.cfg.periodoInicio = INI;
  useProductosStore().productos = [{ id: 'p_1', nombre: 'Prod A', precio: 15, archivado: false }];
  useLotesStore().lotes = [
    { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 6, costo: 10, fecha: HACE(20) },
    {
      id: 'l_sob',
      compraId: 'aj-a_sob',
      productoId: 'p_1',
      cantidadInicial: 3,
      cantidadVendida: 0,
      costo: 5,
      fecha: HACE(1),
    },
  ];
  useVentasStore().ventas = [
    {
      id: 'v_1',
      fecha: HACE(1),
      items: [{ productoId: 'p_1', nombre: 'A', cantidad: 6, precio: 15, costo: 60, ganancia: 30, lotesUsados: [] }],
      total: 90,
      ganancia: 30,
      anulada: false,
    },
  ];
  useComprasStore().compras = [
    { id: 'c_1', fecha: HACE(1), productoId: 'p_1', cantidad: 10, costo: 10, total: 100, anulada: false },
  ];
  useGastosStore().gastos = [
    {
      id: 'g_1',
      fecha: HACE(1),
      monto: 8,
      categoria: 'varios',
      concepto: 'x',
      metodoPago: 'efectivo',
      saleDeCaja: true,
    },
  ];
  useAjustesStore().ajustes = [
    { id: 'a_1', fecha: HACE(1), productoId: 'p_1', cantidad: -2, motivo: 'rotura', costoPerdida: 20 },
    { id: 'a_sob', fecha: HACE(1), productoId: 'p_1', cantidad: 3, motivo: 'sobrante', costoPerdida: 0 },
  ];
  useCajaStore().movCaja = [
    { id: 'mc_1', fecha: HACE(1), tipo: 'ingreso', monto: 7, concepto: 'Ajuste por arqueo: sobrante de caja' },
    { id: 'mc_2', fecha: HACE(1), tipo: 'egreso', monto: 2, concepto: 'Ajuste por arqueo: faltante de caja' },
  ];
}

describe('R1 E-NUEVO-2: neta del cuadre = ganancia del cierre', () => {
  it('sobrante valorado (15) y arqueo neto (+5) entran en la neta', () => {
    semillarCuadreConSobranteYArqueo();
    const { rep, generarReporte } = useCuadre();
    rep.fechaInicio = HACE(5).slice(0, 10);
    rep.fechaFin = hoyLocal();
    rep.isoInicio = null;
    rep.isoFin = null;
    rep.periodoActivo = null;
    generarReporte();

    const r = rep.resultado;
    // bruta 30 − mermas 20 − gastos 8 + sobrantes 15 + arqueo 5 = 22
    expect(r.bruta).toBe(30);
    expect(r.mermas).toBe(20);
    expect(r.gastos).toBe(8);
    expect(r.sobrantes).toBe(15);
    expect(r.ajustesArqueo).toBe(5);
    expect(r.neta).toBe(22);
  });

  it('la neta del cuadre iguala c.ganancia del cierre del mismo período', async () => {
    semillarCuadreConSobranteYArqueo();
    const { rep, generarReporte } = useCuadre();
    rep.fechaInicio = HACE(5).slice(0, 10);
    rep.fechaFin = hoyLocal();
    rep.isoInicio = null;
    rep.isoFin = null;
    rep.periodoActivo = null;
    generarReporte();
    const netaCuadre = rep.resultado.neta;

    const cierre = await useCierresStore().cerrarPeriodo();
    expect(cierre.ganancia).toBe(netaCuadre);
    expect(cierre.sobrantes).toBe(15);
    expect(cierre.ajustesArqueo).toBe(5);
  });
});

// ================= R1 E-NUEVO-3: por cobrar vivo =================
describe('R1 E-NUEVO-3: por cobrar vivo (totalPorCobrar)', () => {
  it('abono a un fiado de período cerrado hace bajar el total', async () => {
    const configStore = useConfigStore();
    configStore.cfg.periodoInicio = HACE(30); // el fiado (hace 45 días) es de período cerrado
    const fiadosStore = useFiadosStore();
    await db.fiados.put({
      id: 'f1',
      ventaId: 'v_vieja',
      cliente: 'Juan',
      total: 100,
      abonado: 0,
      saldoPendiente: 100,
      estado: 'pendiente',
      fechaVenta: HACE(45),
      abonos: [],
    });
    await fiadosStore.cargarFiados();

    // CajaView.porCobrarDisponible es ahora este mismo total vivo.
    expect(fiadosStore.totalPorCobrar).toBe(100);
    await fiadosStore.registrarAbono('f1', 40);
    expect(fiadosStore.totalPorCobrar).toBe(60);
    const f = await db.fiados.get('f1');
    expect(f.estado).toBe('pendiente');
    expect(f.saldoPendiente).toBe(60);
  });
});

// ================= R1 E7: gasto por transferencia/tarjeta =================
describe('R1 E7: gasto no efectivo no toca la caja', () => {
  it('el libro acredita Banco/Tarjeta según metodoPago', () => {
    const base = {
      capitalInicial: 100,
      ventas: [],
      compras: [],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: [],
      lotes: [],
    };
    const asientos = generarAsientos({
      ...base,
      gastos: [
        {
          id: 'g_t',
          fecha: HACE(1),
          monto: 10,
          categoria: 'x',
          concepto: 't',
          metodoPago: 'transferencia',
          saleDeCaja: false,
        },
        {
          id: 'g_c',
          fecha: HACE(1),
          monto: 20,
          categoria: 'x',
          concepto: 'c',
          metodoPago: 'tarjeta',
          saleDeCaja: false,
        },
        { id: 'g_o', fecha: HACE(1), monto: 5, categoria: 'x', concepto: 'o', metodoPago: 'otro', saleDeCaja: false },
        {
          id: 'g_e',
          fecha: HACE(1),
          monto: 7,
          categoria: 'x',
          concepto: 'e',
          metodoPago: 'efectivo',
          saleDeCaja: false,
        },
        {
          id: 'g_ec',
          fecha: HACE(1),
          monto: 3,
          categoria: 'x',
          concepto: 'ec',
          metodoPago: 'efectivo',
          saleDeCaja: true,
        },
      ],
    });
    const porId = Object.fromEntries(asientos.map((a) => [a.refId, a]));
    expect(porId.g_t.cuentaHaber).toBe(CUENTAS.BANCO);
    expect(porId.g_c.cuentaHaber).toBe(CUENTAS.TARJETA);
    expect(porId.g_o.cuentaHaber).toBe(CUENTAS.FUERA_CAJA);
    expect(porId.g_e.cuentaHaber).toBe(CUENTAS.FUERA_CAJA);
    expect(porId.g_ec.cuentaHaber).toBe(CUENTAS.CAJA);
    // La identidad se mantiene con el gasto por transferencia.
    expect(balanceGeneral(asientos).cuadra).toBe(true);
  });

  it('un gasto nuevo solo ofrece efectivo (ADR-0014): transferencia/tarjeta ya no se pueden elegir', async () => {
    useConfigStore().cfg.periodoInicio = INI;
    const wrapper = mount(CajaView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    await wrapper
      .findAll('button')
      .filter((b) => b.text().includes('Registrar gasto'))[0]
      .trigger('click');
    await flushPromises();
    const form = wrapper.find('#ref-gasto');
    const opciones = form
      .find('#gasto-metodo')
      .findAll('option')
      .map((o) => o.element.value);
    expect(opciones).toEqual(['efectivo']);
    wrapper.unmount();
  });

  it('un gasto VIEJO por transferencia se edita sin tocar la caja (E7 solo para datos viejos)', async () => {
    useConfigStore().cfg.periodoInicio = INI;
    // Gasto viejo (de antes del solo efectivo): sin espejo en caja.
    await db.gastos.put({
      id: 'g1',
      fecha: new Date().toISOString(),
      categoria: 'Internet',
      concepto: 'Internet viejo',
      monto: 10,
      nota: '',
      metodoPago: 'transferencia',
      saleDeCaja: false,
      movId: null,
    });
    const wrapper = mount(CajaView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    await useGastosStore().asegurarGastos();
    await wrapper
      .findAll('button')
      .filter((b) => b.text().includes('Registrar gasto'))[0]
      .trigger('click');
    await flushPromises();
    // Abrir la edición del gasto viejo (expuesto por GastoForm).
    const gastoForm = wrapper.findComponent({ name: 'GastoForm' });
    expect(gastoForm.exists()).toBe(true);
    gastoForm.vm.editarGasto('g1');
    await flushPromises();
    const form = wrapper.find('#ref-gasto');
    // Su método se sigue mostrando (si no, el selector quedaría en
    // blanco), pero no se puede elegir otro distinto de efectivo.
    const opciones = form
      .find('#gasto-metodo')
      .findAll('option')
      .map((o) => o.element.value);
    expect(opciones).toEqual(['efectivo', 'transferencia']);
    expect(form.find('#gasto-metodo').element.value).toBe('transferencia');
    // Sin interruptor «Sale de caja» ni texto de transferencia
    // (QUITAR 2, 2026-12-22): el saleDeCaja histórico se conserva solo.
    expect(form.find('input[type="checkbox"]').exists()).toBe(false);
    expect(form.text()).not.toContain('Se paga por');
    // Guardar: conserva el método y NO crea espejo en movCaja.
    await form.find('input[placeholder^="Concepto"]').setValue('Internet editado');
    await form.find('button.btn.warn').trigger('click');
    await flushPromises();
    const g = await db.gastos.get('g1');
    expect(g.metodoPago).toBe('transferencia');
    expect(g.saleDeCaja).toBe(false);
    expect(g.movId).toBeFalsy();
    expect(await db.movCaja.count()).toBe(0);
    expect(useCajaStore().saldoCaja).toBe(0);
    wrapper.unmount();
  });
});

// ================= R2 E1: venta tardía, un solo cierre =================
describe('R2 E1: la venta tardía se cuenta en un solo cierre', () => {
  async function semillarTardias() {
    const configStore = useConfigStore();
    configStore.cfg.periodoInicio = INI;
    const ventas = useVentasStore().ventas;
    ventas.push(
      {
        id: 'v_resuelta',
        fecha: HACE(45),
        items: [{ productoId: 'p_1', nombre: 'A', cantidad: 6, precio: 15, costo: 60, ganancia: 30, lotesUsados: [] }],
        total: 90,
        ganancia: 30,
        anulada: false,
        estadoConflicto: null,
        resolucionConflicto: 'fiado',
        fechaResolucionConflicto: HACE(1),
      },
      {
        id: 'v_marcada',
        fecha: HACE(45),
        items: [{ productoId: 'p_1', nombre: 'A', cantidad: 2, precio: 15, costo: 20, ganancia: 10, lotesUsados: [] }],
        total: 30,
        ganancia: 10,
        anulada: false,
        estadoConflicto: 'fuera-periodo',
      }
    );
  }

  it('resuelta y marcada: primer cierre las cuenta, segundo no; el resolutor no re-marca', async () => {
    await semillarTardias();
    const cierres = useCierresStore();

    const c1 = await cierres.cerrarPeriodo();
    expect(c1.ventas).toBe(120);
    expect(c1.numVentas).toBe(2);
    const resueltaDb = await db.ventas.get('v_resuelta');
    expect(resueltaDb.tardiaContadaEnCierre).toBe(c1.id);
    expect(resueltaDb.resolucionConflicto).toBe('fiado'); // la resolución NO se borra
    expect(resueltaDb.estadoConflicto).toBeNull();
    const marcadaDb = await db.ventas.get('v_marcada');
    expect(marcadaDb.tardiaContadaEnCierre).toBe(c1.id);
    expect(marcadaDb.estadoConflicto).toBeNull();

    // El resolutor ya no vuelve a marcarlas 'fuera-periodo'.
    await resolverConflictosStock(db);
    expect((await db.ventas.get('v_resuelta')).estadoConflicto).toBeNull();
    expect((await db.ventas.get('v_marcada')).estadoConflicto).toBeNull();
    expect(esVentaTardiaSinContar(await db.ventas.get('v_resuelta'), cierres.cierres[0].periodoFin)).toBe(false);

    const c2 = await cierres.cerrarPeriodo();
    expect(c2.ventas).toBe(0);
    expect(c2.numVentas).toBe(0);
  });
});

// ================= R1 P7: carrera eliminarLote / lote borrado =================
describe('R1 P7: eliminarLote revalida en la transacción; aplicarLotesEnBD lanza', () => {
  it('venta entre la validación y el borrado: el lote NO se borra', async () => {
    const lotesStore = useLotesStore();
    await db.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 5,
      fecha: HACE(1),
    });
    await lotesStore.cargarLotes();
    // Otra pestaña vende 5 justo después de que el store leyó cantidadVendida 0.
    await db.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 5,
      costo: 5,
      fecha: HACE(1),
    });
    await expect(lotesStore.eliminarLote('l1')).rejects.toThrow('tiene ventas registradas');
    expect(await db.lotes.get('l1')).toBeTruthy();
  });

  it('aplicarLotesEnBD lanza si el lote ya no existe (la venta revierte)', async () => {
    await expect(aplicarLotesEnBD([{ loteId: 'l_borrado', cantidad: 1, costo: 10 }], 1)).rejects.toThrow(
      'ya no existe'
    );
  });
});

// ================= R1 P9: desempate FIFO =================
describe('R1 P9: FIFO desempata por secuencia de creación', () => {
  it('misma fecha: consume primero el lote de la compra más antigua aunque su id sea mayor', () => {
    const fecha = HACE(5);
    const lotes = [
      { id: 'l_zzz', compraId: 'c_aaa', productoId: 'p1', cantidadInicial: 10, cantidadVendida: 0, costo: 10, fecha },
      { id: 'l_aaa', compraId: 'c_zzz', productoId: 'p1', cantidadInicial: 10, cantidadVendida: 0, costo: 12, fecha },
    ];
    const r = calcFIFO('p1', 5, lotes);
    expect(r.error).toBeNull();
    expect(r.lotesUsados).toHaveLength(1);
    expect(r.lotesUsados[0].loteId).toBe('l_zzz');
    expect(r.costoTotal).toBe(50);
  });
});

// ================= R1 P2: retiro con socio =================
describe('R1 P2: retiro individual atribuido a un socio', () => {
  it('registrarRetiro guarda socioId y totalRetiradoPorSocio lo suma', async () => {
    const configStore = useConfigStore();
    configStore.cfg.capitalInicial = 1000;
    configStore.cfg.periodoInicio = INI;
    await configStore.guardarCfg();
    await db.ventas.put({
      id: 'v1',
      fecha: new Date().toISOString(),
      items: [{ productoId: 'p1', nombre: 'A', cantidad: 10, precio: 10, costo: 60, ganancia: 40, lotesUsados: [] }],
      total: 100,
      ganancia: 40,
      anulada: false,
    });
    await useVentasStore().cargarVentas();
    const capital = useCapitalStore();
    await capital.registrarRetiro({ monto: 25, concepto: 'retiro socio', tipo: 'ganancia', socioId: 's1' });
    const retiro = (await db.retiros.toArray())[0];
    expect(retiro.socioId).toBe('s1');
    expect(capital.totalRetiradoPorSocio('s1')).toBe(25);
    expect(capital.totalRetiradoPorSocio('s2')).toBe(0);
    // Un retiro sin socio no se atribuye a nadie.
    await capital.registrarRetiro({ monto: 5, concepto: 'retiro sin socio', tipo: 'ganancia' });
    expect(capital.totalRetiradoPorSocio('s1')).toBe(25);
    expect((await db.retiros.toArray()).find((r) => r.monto === 5).socioId).toBeNull();
  });
});

// ================= R1 P-NUEVO: motivos de anulación =================
describe('R1 P-NUEVO: motivo obligatorio al anular ítem y compra', () => {
  async function sembrarVentaDosItems() {
    await db.productos.put({ id: 'p1', nombre: 'Leche', precio: 10, archivado: false });
    await db.productos.put({ id: 'p2', nombre: 'Pan', precio: 10, archivado: false });
    await db.lotes.put({ id: 'l1', productoId: 'p1', cantidadInicial: 100, cantidadVendida: 3, costo: 5 });
    await db.lotes.put({ id: 'l2', productoId: 'p2', cantidadInicial: 50, cantidadVendida: 2, costo: 5 });
    await db.ventas.put({
      id: 'v1',
      fecha: new Date().toISOString(),
      items: [
        {
          productoId: 'p1',
          nombre: 'Leche',
          cantidad: 3,
          precio: 10,
          costo: 15,
          ganancia: 15,
          lotesUsados: [{ loteId: 'l1', cantidad: 3, costo: 5 }],
        },
        {
          productoId: 'p2',
          nombre: 'Pan',
          cantidad: 2,
          precio: 10,
          costo: 10,
          ganancia: 10,
          lotesUsados: [{ loteId: 'l2', cantidad: 2, costo: 5 }],
        },
      ],
      total: 50,
      ganancia: 25,
      anulada: false,
    });
    await useVentasStore().cargarVentas();
    await useLotesStore().cargarLotes();
  }

  it('anularProductoEnVenta sin motivo rechaza; con motivo lo guarda y entra al reporte de parciales', async () => {
    useConfigStore().cfg.periodoInicio = INI;
    await sembrarVentaDosItems();
    const ventas = useVentasStore();
    await expect(ventas.anularProductoEnVenta('v1', 1)).rejects.toThrow(/motivo/i);
    await expect(ventas.anularProductoEnVenta('v1', 1, '   ')).rejects.toThrow(/motivo/i);
    expect((await db.ventas.get('v1')).items[1].anulado).toBeFalsy();

    await ventas.anularProductoEnVenta('v1', 1, 'producto dañado');
    const v = await db.ventas.get('v1');
    expect(v.items[1].anulado).toBe(true);
    expect(v.items[1].motivoAnulacion).toBe('producto dañado');

    const rep = ventas.reporteAnulaciones(hoyLocal(), hoyLocal());
    expect(rep.cantidad).toBe(0); // la venta sigue vigente: no es anulación completa
    expect(rep.parciales.cantidad).toBe(1);
    expect(rep.parciales.total).toBe(20); // 2 × 10
    expect(rep.parciales.porMotivo).toEqual([{ motivo: 'producto dañado', cantidad: 1, total: 20 }]);
  });

  it('anularCompra sin motivo rechaza; con motivo lo guarda', async () => {
    useConfigStore().cfg.periodoInicio = INI;
    await db.compras.put({
      id: 'c1',
      fecha: new Date().toISOString(),
      productoId: 'p1',
      productoNombre: 'Leche',
      cantidad: 2,
      costo: 10,
      total: 20,
      anulada: false,
    });
    await db.lotes.put({
      id: 'l1',
      compraId: 'c1',
      productoId: 'p1',
      cantidadInicial: 2,
      cantidadVendida: 0,
      costo: 10,
      fecha: HACE(1),
    });
    await useComprasStore().cargarCompras();
    await useLotesStore().cargarLotes();

    const compras = useComprasStore();
    await expect(compras.anularCompra('c1')).rejects.toThrow(/motivo/i);
    expect((await db.compras.get('c1')).anulada).toBeFalsy();

    await compras.anularCompra('c1', 'error de registro');
    const c = await db.compras.get('c1');
    expect(c.anulada).toBe(true);
    expect(c.motivoAnulacion).toBe('error de registro');
    expect(await db.lotes.count()).toBe(0);
  });
});

// ================= R1 E6 residual: período cerrado hoy =================
describe('R1 E6 residual: un período cerrado hoy es histórico', () => {
  it('cuadre de un cierre de hoy: esHistorico true y valor del cierre', () => {
    useProductosStore().productos = [{ id: 'p_1', nombre: 'Prod A', precio: 15, archivado: false }];
    useLotesStore().lotes = [
      { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 6, costo: 10, fecha: HACE(20) },
    ];
    useVentasStore().ventas = [
      {
        id: 'v_1',
        fecha: new Date().toISOString(),
        items: [{ productoId: 'p_1', nombre: 'A', cantidad: 6, precio: 15, costo: 60, ganancia: 30, lotesUsados: [] }],
        total: 90,
        ganancia: 30,
        anulada: false,
      },
    ];
    const cierresStore = useCierresStore();
    cierresStore.cierres = [
      {
        id: 'cie_hoy',
        periodo: 'Período de hoy',
        periodoInicio: inicioDiaLocal(hoyLocal()).toISOString(),
        periodoFin: new Date().toISOString(),
        fecha: new Date().toISOString(),
        ganancia: 30,
        valorInventario: 777,
      },
    ];
    const { rep, setPeriodoCierre } = useCuadre();
    setPeriodoCierre(cierresStore.cierres[0]);

    const r = rep.resultado;
    expect(r.esHistorico).toBe(true);
    expect(r.valorInventarioCierre).toBe(777);
    expect(r.totales.valorInv).toBe(777);
    expect(r.totales.stockFinal).toBe(0);
  });
});
