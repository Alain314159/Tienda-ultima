/**
 * Regresión de la revisión oleada 2 (revisor NO APRUEBA, 13 sondas):
 * cada hallazgo P1/P2/P3 con su sonda reproducida como test.
 * P1-1 duplicados sync par/salida · P1-2 «No era gasto» dos
 * teléfonos + fantasma · P1-3 compra origenGastoId y su aporte ·
 * P1-4 aporte de bolsillo no corregible como meter · P1-5 aviso OTA
 * antes de deshacer/elegir cierre · P2-1 patrimonio/libro medio par
 * · P2-2 deshacer fusión · P2-3 cobro con clienteId perdedor ·
 * P2-4 cadena de solapes · P2-5 deshacer parcial con inicial en 0 ·
 * P2-6 editar gasto de bolsillo conserva la fila fresca del aporte.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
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
import { useConfigStore } from '../src/stores/useConfigStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useClientesStore } from '../src/stores/useClientesStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useCobro, decisionDeshacerParcial } from '../src/composables/useCobro';
import { useFiadosStore } from '../src/stores/useFiadosStore';
import { toastMsg } from '../src/utils/toast';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { saldoCajaFresco } from '../src/services/saldoCaja';
import { detectarHuerfanosTraspaso } from '../src/services/traspasoGanancia';
import { patrimonioDesdeDatos } from '../src/services/patrimonioHoy';
import { generarAsientos, balanceGeneral } from '../src/services/libroDiario';
import { leerDatosLibro } from '../src/services/libroDiarioRegeneracion';
import { reclasificarGastoARetiro } from '../src/services/reclasificarGasto';
import { aplicarRemotas } from '../src/sync/motor';
import { seguimiento } from '../src/db';
import { useHistorialCaja } from '../src/views/caja/useHistorialCaja';
import { resolverFechaAbono } from '../src/stores/useFiadosStore';
import { validarFilaRemota } from '../src/sync/validacionRemota';
import AppIcon from '../src/components/AppIcon.vue';
import CajaView from '../src/views/CajaView.vue';
import ComprasView from '../src/views/ComprasView.vue';
import MermaAjuste from '../src/components/MermaAjuste.vue';

const PERIODO_INI = '2026-09-01T00:00:00.000Z';
const FECHA = '2026-10-05T12:00:00.000Z';

async function preparar({ capitalInicial = 0 } = {}) {
  const cfg = useConfigStore();
  cfg.cfg.capitalInicial = capitalInicial;
  cfg.cfg.periodoInicio = PERIODO_INI;
  cfg.cfg.pinActivo = false;
  cfg.cfg.pin = '';
  await db.config.put({ key: 'cfg', value: { capitalInicial, periodoInicio: PERIODO_INI } });
}

async function sembrarVenta({ id = 'v1', total, ganancia, fecha = FECHA }) {
  await db.ventas.put({
    id,
    fecha,
    metodoPago: 'efectivo',
    total,
    ganancia,
    anulada: false,
    items: [
      {
        productoId: 'px',
        nombre: 'X',
        cantidad: 1,
        unidad: '',
        precio: total,
        costo: total - ganancia,
        ganancia,
        lotesUsados: [],
      },
    ],
  });
}

async function cargarCapital() {
  const c = useCapitalStore();
  await Promise.all([c.cargarCapital(), c.cargarRetiros()]);
  return c;
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  localStorage.clear();
  await preparar();
});

describe('P1-1 duplicados de sync en par y salida', () => {
  it('par con 2 aportes de 600 y 1 retiro de 600: completar converge sin multiplicar', async () => {
    await sembrarVenta({ total: 1000, ganancia: 1000 });
    await db.capital.bulkPut([
      {
        id: 'k-a',
        fecha: FECHA,
        monto: 600,
        nota: 'Ganancia dejada en la tienda',
        socioId: null,
        traspasoId: 'trasp-dup',
      },
      {
        id: 'k-b',
        fecha: FECHA,
        monto: 600,
        nota: 'Ganancia dejada en la tienda',
        socioId: null,
        traspasoId: 'trasp-dup',
      },
    ]);
    await db.retiros.put({
      id: 'r-a',
      fecha: FECHA,
      monto: 600,
      concepto: 'Ganancia dejada en la tienda',
      tipoRetiro: 'ganancia',
      socioId: null,
      traspasoId: 'trasp-dup',
    });
    const capital = await cargarCapital();
    expect(capital.huerfanosTraspaso).toHaveLength(1);

    await capital.repararTraspasoHuerfano('trasp-dup', 'completar');

    const caps = await db.capital.toArray();
    const rets = await db.retiros.toArray();
    const enCapital = caps.reduce((s, x) => s + x.monto, 0);
    const enRetiros = rets.reduce((s, x) => s + x.monto, 0);
    expect(enCapital).toBe(enRetiros);
    expect(enCapital).toBe(600);
    expect(detectarHuerfanosTraspaso(caps, rets)).toHaveLength(0);
    // Una fila duplicada quedó anulada con rastro, ninguna al total doble.
    expect(caps.filter((x) => x.anulado)).toHaveLength(1);
    expect(caps.every((x) => x.monto <= 600)).toBe(true);
  });

  it('salida duplicada 300+200+200: corregir a 500 deja los retiros en 500', async () => {
    await preparar({ capitalInicial: 1000 });
    await sembrarVenta({ total: 300, ganancia: 300 });
    await db.retiros.bulkPut([
      {
        id: 'r-g',
        fecha: FECHA,
        monto: 300,
        concepto: 'para la casa',
        tipoRetiro: 'ganancia',
        socioId: null,
        grupoId: 'grp-dup',
      },
      {
        id: 'r-c1',
        fecha: FECHA,
        monto: 200,
        concepto: 'para la casa',
        tipoRetiro: 'capital',
        socioId: null,
        grupoId: 'grp-dup',
      },
      {
        id: 'r-c2',
        fecha: FECHA,
        monto: 200,
        concepto: 'para la casa',
        tipoRetiro: 'capital',
        socioId: null,
        grupoId: 'grp-dup',
      },
    ]);
    const capital = await cargarCapital();
    const r = await capital.corregirMovimientoDueno({
      tipo: 'sacar',
      ids: ['r-g', 'r-c1', 'r-c2'],
      montoNuevo: 500,
      motivo: 'Error al teclear',
    });
    expect(r.cambiado).toBe(true);
    const rets = await db.retiros.toArray();
    expect(rets.reduce((s, x) => s + x.monto, 0)).toBe(500);
    expect(rets.filter((x) => x.tipoRetiro === 'ganancia').reduce((s, x) => s + x.monto, 0)).toBe(300);
    expect(rets.filter((x) => x.tipoRetiro === 'capital').reduce((s, x) => s + x.monto, 0)).toBe(200);
    expect(rets.filter((x) => x.anulado)).toHaveLength(1);
  });

  it('la fila creada al completar lleva id determinista y corregir un saco solo no crea el otro', async () => {
    await sembrarVenta({ total: 1000, ganancia: 1000 });
    await db.capital.put({
      id: 'k-h',
      fecha: FECHA,
      monto: 400,
      nota: 'Ganancia dejada en la tienda',
      socioId: null,
      traspasoId: 'trasp-h',
    });
    const capital = await cargarCapital();
    await capital.repararTraspasoHuerfano('trasp-h', 'completar');
    expect(await db.retiros.get('r-trasp-trasp-h')).toMatchObject({ monto: 400, traspasoId: 'trasp-h' });

    // Ronda 2: salida solo de ganancia NO cruza a capital al
    // corregir; si el nuevo monto pasa su saco, rechaza y no crea
    // ninguna fila de capital.
    await preparar({ capitalInicial: 500 });
    await db.retiros.put({
      id: 'r-solo',
      fecha: FECHA,
      monto: 100,
      concepto: 'para mí',
      tipoRetiro: 'ganancia',
      socioId: null,
      grupoId: 'grp-solo',
    });
    await capital.cargarRetiros();
    await expect(
      capital.corregirMovimientoDueno({ tipo: 'sacar', ids: ['r-solo'], montoNuevo: 700, motivo: 'x' })
    ).rejects.toThrow(/El monto supera la ganancia disponible/);
    // Ganancia en su saco contando este retiro: 1000 - 400 (traspaso) = 600.
    expect(await db.retiros.get('r-grupo-grp-solo-capital')).toBeUndefined();
    expect((await db.retiros.get('r-solo')).monto).toBe(100);
  });
});

describe('P1-4 aporte de bolsillo no corregible como meter', () => {
  it('la guarda del store rechaza y el historial no ofrece Corregir, con salida a editar el gasto', async () => {
    await db.capital.put({
      id: 'k-gasto-g1',
      fecha: FECHA,
      monto: 100,
      nota: 'Puso de su bolsillo para gasto: Luz',
      socioId: null,
      gastoId: 'g1',
    });
    await db.gastos.put({
      id: 'g1',
      fecha: FECHA,
      categoria: 'Otros',
      concepto: 'Luz',
      monto: 100,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-g1',
      aporteId: 'k-gasto-g1',
    });
    const capital = await cargarCapital();
    await expect(
      capital.corregirMovimientoDueno({ tipo: 'meter', ids: ['k-gasto-g1'], montoNuevo: 80, motivo: 'x' })
    ).rejects.toThrow(/Edita el gasto o la compra/);
    expect((await db.capital.get('k-gasto-g1')).monto).toBe(100);

    const { historialUnico } = useHistorialCaja();
    const item = historialUnico.value.find((x) => x.refId === 'k-gasto-g1');
    expect(item.corregible).toBeUndefined();
    expect(item.detalle).toContain('edita el gasto o la compra');
  });
});

describe('P2-1 patrimonio y libro con medio par', () => {
  it('correcciones divergentes capital 50 / retiros 80: identidad y libro por totales vigentes', async () => {
    await sembrarVenta({ total: 1000, ganancia: 1000 });
    await db.capital.put({
      id: 'k1',
      fecha: FECHA,
      monto: 50,
      nota: 'Ganancia dejada en la tienda',
      socioId: null,
      traspasoId: 'trasp-div',
      correcciones: [
        { id: 'c1', fecha: FECHA, motivo: 'x', antesMonto: 100, despuesMonto: 50, antesTotal: 100, despuesTotal: 50 },
      ],
    });
    await db.retiros.put({
      id: 'r1',
      fecha: FECHA,
      monto: 80,
      concepto: 'Ganancia dejada en la tienda',
      tipoRetiro: 'ganancia',
      socioId: null,
      traspasoId: 'trasp-div',
      correcciones: [
        { id: 'c2', fecha: FECHA, motivo: 'x', antesMonto: 100, despuesMonto: 80, antesTotal: 100, despuesTotal: 80 },
      ],
    });
    const datos = await leerDatosLibro();
    const asientos = generarAsientos(datos);
    const bg = balanceGeneral(asientos);
    expect(bg.cuadra).toBe(true);
    // Parte común 50 como traspaso + exceso de retiro 30 con caja.
    expect(bg.capital).toBe(50);
    expect(bg.retirosGanancia).toBe(80);
    expect(bg.caja).toBe(970);

    const pat = patrimonioDesdeDatos(datos);
    expect(pat.dejadoEnTienda).toBe(50);
    expect(pat.dejadoAMedias).toBe(30);
    expect(pat.sacaste).toBe(30);
    expect(pat.pusiste + pat.ganado - pat.sacaste).toBe(pat.bg.totalPatrimonio);
  });
});

describe('P1-3 compra con origenGastoId y su aporte de bolsillo', () => {
  async function sembrarCompraBolsillo({ vendida = 0 } = {}) {
    await db.productos.put({ id: 'p1', nombre: 'Arroz', precio: 100, unidad: 'lb' });
    await db.capital.put({
      id: 'k-gasto-g1',
      fecha: FECHA,
      monto: 100,
      nota: 'Puso de su bolsillo para comprar: Arroz',
      socioId: null,
      gastoId: 'g1',
    });
    await db.compras.put({
      id: 'c-gasto-g1',
      fecha: FECHA,
      productoId: 'p1',
      productoNombre: 'Arroz',
      cantidad: 2,
      costo: 50,
      total: 100,
      anulada: false,
      origenGastoId: 'g1',
      origenGastoConcepto: 'Arroz',
    });
    await db.lotes.put({
      id: 'l-gasto-g1',
      compraId: 'c-gasto-g1',
      productoId: 'p1',
      productoNombre: 'Arroz',
      cantidadInicial: 2,
      cantidadVendida: vendida,
      costo: 50,
      fecha: FECHA,
    });
  }

  it('bolsillo 100 → compra, corregir a 80: el aporte baja a 80 y la caja queda en 100', async () => {
    await preparar({ capitalInicial: 100 });
    await sembrarCompraBolsillo({ vendida: 1 });
    await db.ventas.put({
      id: 'v1',
      fecha: FECHA,
      metodoPago: 'efectivo',
      total: 100,
      ganancia: 50,
      anulada: false,
      items: [
        {
          productoId: 'p1',
          nombre: 'Arroz',
          cantidad: 1,
          unidad: 'lb',
          precio: 100,
          costo: 50,
          ganancia: 50,
          lotesUsados: [{ loteId: 'l-gasto-g1', cantidad: 1, costo: 50 }],
        },
      ],
    });
    expect(await saldoCajaFresco(100)).toBe(200);
    const compras = useComprasStore();
    await compras.cargarCompras();
    await compras.corregirCompraVendida('c-gasto-g1', 80, 'Error al teclear');
    expect((await db.compras.get('c-gasto-g1')).total).toBe(80);
    expect((await db.capital.get('k-gasto-g1')).monto).toBe(80);
    // Sin el ajuste el aporte seguiría en 100 y la caja sería 120:
    // 20 fantasma. Con el ajuste: 100 inicial + 80 aporte - 80 compra
    // + 100 venta = 200... la venta ya entró; el neto de la compra es 0.
    expect(await saldoCajaFresco(100)).toBe(200);
  });

  it('bolsillo 100 → compra sin ventas, anular: el aporte muere y la caja queda en 0', async () => {
    await sembrarCompraBolsillo({ vendida: 0 });
    expect(await saldoCajaFresco(0)).toBe(0);
    const compras = useComprasStore();
    await compras.cargarCompras();
    await compras.anularCompra('c-gasto-g1', 'Error de registro');
    expect((await db.compras.get('c-gasto-g1')).anulada).toBe(true);
    expect(await db.capital.get('k-gasto-g1')).toBeUndefined();
    expect(await db.lotes.get('l-gasto-g1')).toBeUndefined();
    expect(await saldoCajaFresco(0)).toBe(0);
  });
});

describe('P1-3 editar compra de bolsillo desde Compras', () => {
  it('editar el costo a 80 ajusta el aporte y la caja se queda en 100', async () => {
    await preparar({ capitalInicial: 100 });
    await db.productos.put({ id: 'p1', nombre: 'Arroz', precio: 100, unidad: 'lb', archivado: false });
    await db.capital.put({
      id: 'k-gasto-g1',
      fecha: FECHA,
      monto: 100,
      nota: 'Puso de su bolsillo para comprar: Arroz',
      socioId: null,
      gastoId: 'g1',
    });
    await db.compras.put({
      id: 'c-gasto-g1',
      fecha: FECHA,
      productoId: 'p1',
      productoNombre: 'Arroz',
      cantidad: 2,
      costo: 50,
      total: 100,
      anulada: false,
      origenGastoId: 'g1',
    });
    await db.lotes.put({
      id: 'l-gasto-g1',
      compraId: 'c-gasto-g1',
      productoId: 'p1',
      productoNombre: 'Arroz',
      cantidadInicial: 2,
      cantidadVendida: 0,
      costo: 50,
      fecha: FECHA,
    });
    expect(await saldoCajaFresco(100)).toBe(100);
    const w = mount(ComprasView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    await vi.waitFor(() => expect(w.find('[aria-label="Editar compra de Arroz"]').exists()).toBe(true));
    await w.find('[aria-label="Editar compra de Arroz"]').trigger('click');
    await flushPromises();
    await w.find('#compra-costo').setValue('40');
    await w
      .findAll('button')
      .filter((b) => b.text().trim() === 'Actualizar')[0]
      .trigger('click');
    await vi.waitFor(async () => expect((await db.compras.get('c-gasto-g1')).total).toBe(80));
    expect((await db.capital.get('k-gasto-g1')).monto).toBe(80);
    expect(await saldoCajaFresco(100)).toBe(100);
    w.unmount();
  });
});

describe('P1-2 «No era gasto» en dos teléfonos', () => {
  async function marca(tabla, registroId, ts, dispositivo) {
    await db.cambios.add({ tabla, registroId, tipo: 'put', ts, dispositivo, propagar: 0 });
  }
  async function sembrarCompraDestino(conversion, ts, { vendida = 0 } = {}) {
    await db.compras.put({
      id: 'c-gasto-g1',
      fecha: FECHA,
      productoId: 'p1',
      productoNombre: 'Arroz',
      cantidad: 2,
      costo: 150,
      total: 300,
      anulada: false,
      origenGastoId: 'g1',
      origenGastoConcepto: 'Arroz',
      origenGastoConversion: conversion,
    });
    await db.lotes.put({
      id: 'l-gasto-g1',
      compraId: 'c-gasto-g1',
      productoId: 'p1',
      productoNombre: 'Arroz',
      cantidadInicial: 2,
      cantidadVendida: vendida,
      costo: 150,
      fecha: FECHA,
    });
    await marca('compras', 'c-gasto-g1', ts, 'dev-a');
  }
  async function sembrarRetiroDestino(id, monto, tipoRetiro, conversion, ts) {
    await db.retiros.put({
      id,
      fecha: FECHA,
      monto,
      concepto: 'Dinero que sacó (antes anotado como gasto: Arroz)',
      tipoRetiro,
      socioId: null,
      origenGastoId: 'g1',
      origenGastoConcepto: 'Arroz',
      origenGastoConversion: conversion,
    });
    await marca('retiros', id, ts, 'dev-b');
  }

  it('compra en un teléfono y retiro en el otro: sobrevive un destino y la caja sale una vez', async () => {
    await preparar({ capitalInicial: 1000 });
    await sembrarCompraDestino('conv-a', 1000);
    await sembrarRetiroDestino('r-gasto-g1-g', 300, 'ganancia', 'conv-b', 2000);
    expect(await saldoCajaFresco(1000)).toBe(400);
    const res = await aplicarRemotas({ db, seg: seguimiento }, [], 'prueba');
    expect(await db.compras.get('c-gasto-g1')).toBeUndefined();
    expect(await db.lotes.get('l-gasto-g1')).toBeUndefined();
    expect((await db.retiros.get('r-gasto-g1-g')).monto).toBe(300);
    expect(await saldoCajaFresco(1000)).toBe(700);
    const descartes = (await db.descartes.toArray()).filter((d) => d.motivo === 'conversion-gasto-duplicada');
    expect(descartes).toHaveLength(1);
    expect(descartes[0].datos.conversionSuperviviente).toBe('conv-b');
    expect(res.avisos.some((a) => a.includes('dos teléfonos'))).toBe(true);
    const otra = await aplicarRemotas({ db, seg: seguimiento }, [], 'prueba');
    expect(otra.descartes).toBe(0);
  });

  it('retiro con división distinta: converge al total del gasto, sin sumar de más', async () => {
    await sembrarRetiroDestino('r-gasto-g1-g', 300, 'ganancia', 'conv-a', 2000);
    await sembrarRetiroDestino('r-gasto-g1-c', 200, 'capital', 'conv-b', 1000);
    await aplicarRemotas({ db, seg: seguimiento }, [], 'prueba');
    const retiros = await db.retiros.toArray();
    expect(retiros).toHaveLength(1);
    expect(retiros[0].monto).toBe(300);
  });

  it('si la compra ya se vendió, la compra sobrevive aunque el retiro sea más nuevo', async () => {
    await sembrarCompraDestino('conv-a', 1000, { vendida: 1 });
    await sembrarRetiroDestino('r-gasto-g1-g', 300, 'ganancia', 'conv-b', 2000);
    await aplicarRemotas({ db, seg: seguimiento }, [], 'prueba');
    expect(await db.compras.get('c-gasto-g1')).toBeTruthy();
    expect(await db.retiros.get('r-gasto-g1-g')).toBeUndefined();
  });

  it('fantasma 500 + ganancia 100 + gasto 300: no crea capital 200, el gasto queda intacto', async () => {
    await sembrarVenta({ total: 100, ganancia: 100 });
    await db.capital.put({
      id: 'k-fantasma',
      fecha: FECHA,
      monto: 500,
      nota: 'Ganancia dejada en la tienda',
      socioId: null,
      traspasoId: 'trasp-fantasma',
    });
    await db.gastos.put({
      id: 'g1',
      fecha: FECHA,
      categoria: 'Otros',
      concepto: 'Arroz',
      monto: 300,
      saleDeCaja: true,
      movId: 'mc-g1',
    });
    await db.movCaja.put({ id: 'mc-g1', fecha: FECHA, tipo: 'egreso', monto: 300, concepto: 'Gasto: Arroz' });
    await expect(reclasificarGastoARetiro('g1')).rejects.toThrow(/No se puede cambiar/);
    expect(await db.gastos.get('g1')).toBeTruthy();
    expect(await db.retiros.toArray()).toHaveLength(0);
  });
});

describe('P1-5 teléfono viejo OTA antes de deshacer/elegir cierre', () => {
  it('el diálogo de deshacer cierre avisa de actualizar la app en los dos teléfonos', async () => {
    await db.cierres.put({
      id: 'c1',
      periodo: 'Octubre',
      periodoInicio: PERIODO_INI,
      periodoFin: FECHA,
      fecha: FECHA,
      fechaCierre: FECHA,
      ventas: 100,
      numVentas: 1,
      cogs: 0,
      gananciaBruta: 100,
      gastos: 0,
      mermas: 0,
      ganancia: 100,
    });
    const w = mount(CajaView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    const boton = () => w.findAll('button').filter((b) => b.text().trim() === 'Deshacer este cierre')[0];
    await vi.waitFor(() => expect(boton()).toBeTruthy());
    await boton().trigger('click');
    await vi.waitFor(() => expect(useUIStore().confirm.activo).toBe(true));
    expect(useUIStore().confirm.msg).toContain('actualiza la app en los dos teléfonos');
    expect(useUIStore().confirm.msg).toContain('versión anterior no entiende');
    w.unmount();
  });
});

describe('P2-2 deshacer fusión de clientes', () => {
  async function sembrarFiado(id, clienteId, cliente, total) {
    await db.fiados.put({
      id,
      clienteId,
      cliente,
      ventaId: 'v-' + id,
      fechaVenta: FECHA,
      total,
      abonado: 0,
      saldoPendiente: total,
      estado: 'pendiente',
      abonos: [],
    });
  }

  it('conserva teléfono, notas y límite editados después de unir', async () => {
    await db.clientes.bulkPut([
      { id: 'c-maria', nombre: 'Maria', telefono: '111', notas: 'vieja', limiteCredito: 500, creadoEn: 1 },
      { id: 'c-maria2', nombre: 'María', telefono: '222', creadoEn: 2 },
    ]);
    await sembrarFiado('f1', 'c-maria', 'Maria', 100);
    await sembrarFiado('f2', 'c-maria2', 'María', 200);
    const clientes = useClientesStore();
    await clientes.cargarClientes();
    await clientes.unirClientes('c-maria', 'c-maria2');
    const fusionado = await db.clientes.get('c-maria');
    await db.clientes.put({ ...fusionado, telefono: '999', notas: 'nueva', limiteCredito: 900 });
    await clientes.deshacerUnionClientes();
    const superviviente = await db.clientes.get('c-maria');
    expect(superviviente.nombre).toBe('Maria');
    expect(superviviente.telefono).toBe('999');
    expect(superviviente.notas).toBe('nueva');
    expect(superviviente.limiteCredito).toBe(900);
    expect((await db.clientes.get('c-maria2')).nombre).toBe('María');
    expect((await db.fiados.get('f1')).clienteId).toBe('c-maria');
    expect((await db.fiados.get('f2')).clienteId).toBe('c-maria2');
  });

  it('grupo de 3 confirmado de una vez: deshacer devuelve los 3 y sus fiados', async () => {
    await db.clientes.bulkPut([
      { id: 'c1', nombre: 'Maria', creadoEn: 1 },
      { id: 'c2', nombre: 'María', creadoEn: 2 },
      { id: 'c3', nombre: 'MARIA', creadoEn: 3 },
    ]);
    await sembrarFiado('f1', 'c1', 'Maria', 100);
    await sembrarFiado('f2', 'c2', 'María', 200);
    await sembrarFiado('f3', 'c3', 'MARIA', 300);
    const clientes = useClientesStore();
    await clientes.cargarClientes();
    await clientes.unirClientes('c1', 'c2', 'fusion-grupo-1');
    await clientes.unirClientes('c1', 'c3', 'fusion-grupo-1');
    expect(await db.clientes.count()).toBe(1);
    await clientes.deshacerUnionClientes();
    expect(await db.clientes.count()).toBe(3);
    expect((await db.fiados.get('f1')).clienteId).toBe('c1');
    expect((await db.fiados.get('f2')).clienteId).toBe('c2');
    expect((await db.fiados.get('f3')).clienteId).toBe('c3');
  });
});

describe('P2-3 cobro con clienteId perdedor de una fusión', () => {
  it('el fiado cae en el superviviente (cadena de alias) y el perdedor no resucita', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Café', precio: 100, archivado: false });
    await db.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 60,
      fecha: new Date().toISOString(),
    });
    await db.clientes.put({ id: 'c-final', nombre: 'María', creadoEn: 1 });
    // Cadena: c-perdedor -> c-medio -> c-final.
    await db.descartes.bulkAdd([
      {
        tabla: 'clientes',
        registroId: 'c-perdedor',
        ts: 1,
        origen: 'local',
        motivo: 'fusionado-cliente',
        datos: { fusionadoEn: 'c-medio' },
      },
      {
        tabla: 'clientes',
        registroId: 'c-medio',
        ts: 2,
        origen: 'local',
        motivo: 'fusionado-cliente',
        datos: { fusionadoEn: 'c-final' },
      },
    ]);
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useClientesStore().cargarClientes();
    useVentasStore().carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: 100, unidad: 'u' }];
    const cobro = useCobro();
    cobro.iniciarCobro();
    cobro.cobroModal.metodoPago = 'fiado';
    cobro.cobroModal.clienteId = 'c-perdedor';
    cobro.cobroModal.clienteNombre = 'Maria';
    cobro.confirmarPago();
    await vi.waitFor(async () => expect(await db.fiados.count()).toBe(1));
    const fiado = (await db.fiados.toArray())[0];
    expect(fiado.clienteId).toBe('c-final');
    expect(fiado.cliente).toBe('María');
    expect(await db.clientes.get('c-perdedor')).toBeUndefined();
    expect(await db.clientes.count()).toBe(1);
  });
});

describe('P2-4 cadena de solapes de cierres', () => {
  const dia = (d) => `2026-10-${String(d).padStart(2, '0')}T00:00:00.000Z`;
  function cierre(id, ini, fin, ganancia) {
    return {
      id,
      periodo: id,
      periodoInicio: dia(ini),
      periodoFin: dia(fin),
      fecha: dia(fin),
      fechaCierre: dia(fin),
      ventas: ganancia,
      numVentas: 1,
      cogs: 0,
      gananciaBruta: ganancia,
      gastos: 0,
      mermas: 0,
      ganancia,
    };
  }

  it('A[1,10] B[9,20] C[19,30]: elegir A descarta B y C y el período queda en el fin de A', async () => {
    await preparar();
    await db.config.put({ key: 'cfg', value: { capitalInicial: 0, periodoInicio: dia(30) } });
    useConfigStore().cfg.periodoInicio = dia(30);
    await db.cierres.bulkPut([cierre('cA', 1, 10, 100), cierre('cB', 9, 20, 200), cierre('cC', 19, 30, 300)]);
    const cierres = useCierresStore();
    await cierres.cargarCierres();
    await cierres.elegirCierreSolape('cA');
    expect((await db.cierres.get('cB')).descartadoPorSolape).toBe('cA');
    expect((await db.cierres.get('cC')).descartadoPorSolape).toBe('cA');
    expect(cierres.sumaGananciaCierres).toBe(100);
    expect(useConfigStore().cfg.periodoInicio).toBe(dia(10));
  });

  it('reconciliar no salta un hueco: cierre vigente tras el hueco no avanza el período', async () => {
    await preparar();
    await db.config.put({ key: 'cfg', value: { capitalInicial: 0, periodoInicio: dia(1) } });
    useConfigStore().cfg.periodoInicio = dia(1);
    // Hueco 10-19 sin cerrar; el cierre de 19-30 no debe taparlo.
    await db.cierres.bulkPut([cierre('cA', 1, 10, 100), cierre('cC', 19, 30, 300)]);
    const cierres = useCierresStore();
    await cierres.cargarCierres();
    expect(useConfigStore().cfg.periodoInicio).toBe(dia(10));
  });
});

describe('P2-5 deshacer parcial con el inicial ya en 0', () => {
  it('decisión: inicial vivo corrige, inicial en 0 reintenta, posterior vivo bloquea', () => {
    const fiado = (abonos) => ({ abonos });
    expect(decisionDeshacerParcial(fiado([{ movId: 'mc-ini', monto: 700 }]), 'mc-ini')).toBe('corregir-inicial');
    expect(decisionDeshacerParcial(fiado([{ movId: 'mc-ini', monto: 0 }]), 'mc-ini')).toBe('ya-corregido');
    expect(decisionDeshacerParcial(fiado([{ movId: 'mc-ini', monto: 700, anulado: true }]), 'mc-ini')).toBe(
      'ya-corregido'
    );
    expect(
      decisionDeshacerParcial(
        fiado([
          { movId: 'mc-ini', monto: 0 },
          { movId: 'mc-otro', monto: 50 },
        ]),
        'mc-ini'
      )
    ).toBe('bloqueado');
    expect(decisionDeshacerParcial(null, 'mc-ini')).toBe('bloqueado');
  });

  it('reintento real: inicial corregido a 0 y anulación pendiente, Deshacer termina', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Café', precio: 1000, archivado: false });
    await db.lotes.put({
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 600,
      fecha: new Date().toISOString(),
    });
    await db.clientes.put({ id: 'c1', nombre: 'María', creadoEn: 1 });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useClientesStore().cargarClientes();
    useVentasStore().carrito = [{ productoId: 'p1', nombre: 'Café', cant: 1, precio: 1000, unidad: 'u' }];
    const cobro = useCobro();
    cobro.iniciarCobro();
    cobro.cobroModal.recibido = '700';
    cobro.actualizarRecibido();
    cobro.fiarLoQueFalta();
    cobro.cobroModal.clienteId = 'c1';
    cobro.cobroModal.clienteNombre = 'María';
    cobro.confirmarPago();
    await vi.waitFor(async () => expect(await db.ventas.count()).toBe(1));
    const fiado = (await db.fiados.toArray())[0];
    const inicial = fiado.abonos[0];
    // Primer intento de deshacer: corrigió el inicial y la anulación
    // no llegó (fallo simulado). El reintento no debe bloquearse.
    await useFiadosStore().corregirAbono(fiado.id, inicial.id, 0, 'Error al cobrar (deshacer)');
    const llamada = toastMsg.mock.calls.find((c) => c[2] === 'Deshacer');
    expect(llamada).toBeTruthy();
    llamada[3]();
    await vi.waitFor(async () => expect((await db.ventas.toArray())[0].anulada).toBe(true));
  });
});

describe('P2-6 editar gasto de bolsillo conserva la fila fresca del aporte', () => {
  it('las correcciones del aporte sobreviven a editar el gasto', async () => {
    await db.gastos.put({
      id: 'g1',
      fecha: FECHA,
      categoria: 'Otros',
      concepto: 'Transporte',
      monto: 100,
      saleDeCaja: true,
      movId: 'mc-g1',
      aporteId: 'k-gasto-g1',
    });
    await db.movCaja.put({
      id: 'mc-g1',
      fecha: FECHA,
      tipo: 'egreso',
      monto: 100,
      concepto: 'Gasto: Otros - Transporte',
    });
    await db.capital.put({
      id: 'k-gasto-g1',
      fecha: FECHA,
      monto: 100,
      nota: 'Puso de su bolsillo para gasto: Transporte',
      socioId: null,
      gastoId: 'g1',
      correcciones: [{ id: 'corr-1', fecha: FECHA, motivo: 'Error al teclear', antesMonto: 90, despuesMonto: 100 }],
    });
    const w = mount(CajaView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    const boton = () => w.find('[aria-label="Editar gasto: Otros · Transporte"]');
    await vi.waitFor(() => expect(boton().exists()).toBe(true));
    await boton().trigger('click');
    await flushPromises();
    const f = w.find('#ref-gasto');
    await f.find('#gasto-monto').setValue('150');
    await f
      .findAll('button')
      .filter((b) => b.text().trim() === 'Actualizar')[0]
      .trigger('click');
    await vi.waitFor(async () => expect((await db.capital.get('k-gasto-g1')).monto).toBe(150));
    const aporte = await db.capital.get('k-gasto-g1');
    expect(aporte.correcciones).toHaveLength(1);
    expect(aporte.correcciones[0].id).toBe('corr-1');
    expect(aporte.gastoId).toBe('g1');
    w.unmount();
  });
});

describe('P3 baratos de la revisión', () => {
  it('hora retroactiva tras el hecho: abono del día de la venta no queda antes de la venta', () => {
    const venta = '2026-10-05T19:00:00.000Z';
    const ahora = '2026-10-07T12:00:00.000Z';
    const diaVenta = new Date(venta);
    const diaLocal = `${diaVenta.getFullYear()}-${String(diaVenta.getMonth() + 1).padStart(2, '0')}-${String(diaVenta.getDate()).padStart(2, '0')}`;
    const r = resolverFechaAbono(diaLocal, { ahora, fechaVenta: venta });
    expect(new Date(r.fecha).getTime()).toBeGreaterThan(new Date(venta).getTime());
  });

  it('validación remota de campos nuevos: tipos raros se rechazan, válidos pasan', () => {
    const fila = (tabla, datos) => ({
      tabla,
      id: 'x1',
      ts: Date.now(),
      dispositivo: 'dev-b',
      datos: { id: 'x1', fecha: FECHA, monto: 10, concepto: 'X', ...datos },
    });
    expect(validarFilaRemota(fila('capital', { gastoId: 'g1', traspasoId: 't1', anulado: false }))).toBeNull();
    expect(validarFilaRemota(fila('capital', { gastoId: 42 }))).toContain('gastoId');
    expect(validarFilaRemota(fila('capital', { anulado: 'sí' }))).toContain('anulado');
    expect(validarFilaRemota(fila('capital', { correcciones: [{ antesMonto: -5 }] }))).toContain('corrección');
    expect(
      validarFilaRemota(fila('retiros', { grupoId: 'grp-1', origenGastoId: 'g1', origenGastoConversion: 'conv-1' }))
    ).toBeNull();
    expect(validarFilaRemota(fila('retiros', { origenGastoConversion: { rara: true } }))).toContain(
      'origenGastoConversion'
    );
    const compra = {
      tabla: 'compras',
      id: 'c1',
      ts: Date.now(),
      dispositivo: 'dev-b',
      datos: {
        id: 'c1',
        fecha: FECHA,
        productoId: 'p1',
        cantidad: 2,
        costo: 50,
        total: 100,
        origenGastoId: 'g1',
        origenGastoConversion: 'conv-1',
      },
    };
    expect(validarFilaRemota(compra)).toBeNull();
    expect(validarFilaRemota({ ...compra, datos: { ...compra.datos, origenGastoId: 7 } })).toContain('origenGastoId');
  });

  it('selCompra no resetea la fecha: cancelar y elegir otro producto la conserva', async () => {
    await db.productos.bulkPut([
      { id: 'p1', nombre: 'Arroz', precio: 100, unidad: 'lb', archivado: false },
      { id: 'p2', nombre: 'Frijoles', precio: 80, unidad: 'lb', archivado: false },
    ]);
    const w = mount(ComprasView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    await w.find('#busq-compra').trigger('click');
    await flushPromises();
    await w.find('[aria-label="Seleccionar Arroz para comprar"]').trigger('click');
    await flushPromises();
    await w
      .findAll('button')
      .filter((b) => b.text().trim() === 'Fue otro día')[0]
      .trigger('click');
    await flushPromises();
    const ayer = new Date(Date.now() - 86400000);
    const diaAyer = `${ayer.getFullYear()}-${String(ayer.getMonth() + 1).padStart(2, '0')}-${String(ayer.getDate()).padStart(2, '0')}`;
    await w.find('#compra-fecha').setValue(diaAyer);
    await w
      .findAll('button')
      .filter((b) => b.text().trim() === 'Cancelar')[0]
      .trigger('click');
    await flushPromises();
    await w.find('#busq-compra').trigger('click');
    await flushPromises();
    await w.find('[aria-label="Seleccionar Frijoles para comprar"]').trigger('click');
    await flushPromises();
    expect(w.find('#compra-fecha').exists()).toBe(true);
    expect(w.find('#compra-fecha').element.value).toBe(diaAyer);
    w.unmount();
  });

  it('etiqueta de mermas: el historial muestra «Robo / Pérdida», no el motivo crudo', async () => {
    await db.ajustes.put({
      id: 'aj1',
      fecha: FECHA,
      productoId: 'p1',
      productoNombre: 'Arroz',
      cantidad: -2,
      motivo: 'robo',
      costoPerdida: 100,
    });
    const w = mount(MermaAjuste, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    await vi.waitFor(() => expect(w.text()).toContain('Robo / Pérdida'));
    expect(w.text()).not.toContain('· robo');
    w.unmount();
  });
});
