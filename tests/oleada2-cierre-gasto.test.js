/**
 * Oleada 2 zona CIERRE-GASTO (frentes 17, 18 y facilidad dinero):
 * - Deshacer el último cierre: solo el último, con rastro, sellos
 *   restaurados, movimientos posteriores se quedan, re-cerrar da la
 *   misma foto, deshecho remoto retrocede el otro teléfono.
 * - Solape de cierres de dos teléfonos: ninguno suma hasta elegir.
 * - Cierre sin foto parcial: relee la BD y si los números cambian
 *   tras el diálogo, avisa y no cierra.
 * - Gasto de bolsillo como aporte vinculado (crear/editar/borrar),
 *   panel de caja insuficiente, corregir monto/concepto con rastro.
 * - «No era gasto»: a retiro del dueño y a mercancía en tienda, con
 *   caja/ganancia/libro cuadrados antes y después, período cerrado
 *   y doble conversión sin duplicar.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { recargarTodoStores } from '../src/stores/recarga';
import { reclasificarGastoACompra, reclasificarGastoARetiro } from '../src/services/reclasificarGasto';
import { inicioDiaLocal } from '../src/utils/fecha';
import { validarFilaRemota } from '../src/sync/validacionRemota';
import AppIcon from '../src/components/AppIcon.vue';
import CajaView from '../src/views/CajaView.vue';

const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();
const INI = inicioDiaLocal(HACE(30)).toISOString();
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
  'turnos',
  'config',
  'cambios',
  'clientes',
];

async function preparar({ capitalInicial = 1000, periodoInicio = INI } = {}) {
  const cfg = useConfigStore();
  cfg.cfg.capitalInicial = capitalInicial;
  cfg.cfg.periodoInicio = periodoInicio;
  cfg.cfg.pinActivo = false;
  cfg.cfg.pin = '';
  await db.config.put({ key: 'cfg', value: JSON.parse(JSON.stringify(cfg.cfg)) });
}

function venta(id, total, costo, fecha = HACE(1), extra = {}) {
  return {
    id,
    fecha,
    items: [
      { productoId: 'p1', nombre: 'A', cantidad: 1, precio: total, costo, ganancia: total - costo, lotesUsados: [] },
    ],
    total,
    ganancia: total - costo,
    metodoPago: 'efectivo',
    anulada: false,
    ...extra,
  };
}

async function sembrarGasto(g) {
  await db.gastos.put(g);
  if (g.saleDeCaja && g.movId) {
    await db.movCaja.put({
      id: g.movId,
      fecha: g.fecha,
      tipo: 'egreso',
      monto: g.monto,
      concepto: 'Gasto: ' + g.categoria + ' - ' + g.concepto,
      nota: g.nota || '',
    });
  }
}

async function fotoDinero() {
  await recargarTodoStores();
  const cierres = useCierresStore();
  const capital = useCapitalStore();
  return {
    caja: useCajaStore().saldoCaja,
    gananciaPeriodo: cierres.gananciaNetaPeriodo,
    sumaCierres: cierres.sumaGananciaCierres,
    disponible: capital.disponibleDueno,
    periodoInicio: useConfigStore().cfg.periodoInicio,
  };
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  await Promise.all(TABLAS.map((t) => db.table(t).clear()));
  await preparar();
});

describe('deshacer el último cierre', () => {
  it('cerrar → deshacer deja el estado como antes y re-cerrar da la misma foto', async () => {
    await db.ventas.put(venta('v1', 500, 200));
    await sembrarGasto({
      id: 'g1',
      fecha: HACE(1),
      categoria: 'Otros',
      concepto: 'Luz',
      monto: 50,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-g1',
    });
    const antes = await fotoDinero();
    expect(antes).toMatchObject({ caja: 1450, gananciaPeriodo: 250, sumaCierres: 0 });

    const cierres = useCierresStore();
    const cierre = await cierres.cerrarPeriodo();
    expect(cierre.ganancia).toBe(250);
    expect((await db.ventas.get('v1')).contadaEnCierre).toBe(cierre.id);
    const cerrado = await fotoDinero();
    expect(cerrado).toMatchObject({ caja: 1450, gananciaPeriodo: 0, sumaCierres: 250 });

    await cierres.deshacerUltimoCierre(cierre.id);
    const deshecho = await fotoDinero();
    expect(deshecho.caja).toBe(antes.caja);
    expect(deshecho.gananciaPeriodo).toBe(antes.gananciaPeriodo);
    expect(deshecho.sumaCierres).toBe(0);
    expect(deshecho.periodoInicio).toBe(INI);
    expect((await db.ventas.get('v1')).contadaEnCierre).toBeNull();
    const fila = await db.cierres.get(cierre.id);
    expect(fila.deshechoEn).toBeTruthy();
    expect(fila.deshechoMotivo).toBeTruthy();

    // Doble deshacer no hace nada dos veces: avisa en llano.
    await expect(cierres.deshacerUltimoCierre(cierre.id)).rejects.toThrow(/ya está deshecho/);

    const recierre = await cierres.cerrarPeriodo();
    expect(recierre.id).not.toBe(cierre.id);
    expect(recierre.ventas).toBe(cierre.ventas);
    expect(recierre.gastos).toBe(cierre.gastos);
    expect(recierre.ganancia).toBe(cierre.ganancia);
    expect((await fotoDinero()).sumaCierres).toBe(250);
  });

  it('solo el último: con otro cierre encima se deshace en orden', async () => {
    await db.ventas.put(venta('v1', 100, 0));
    const cierres = useCierresStore();
    await recargarTodoStores();
    const c1 = await cierres.cerrarPeriodo();
    await db.ventas.put(venta('v2', 50, 0, new Date(Date.now() + 1000).toISOString()));
    const c2 = await cierres.cerrarPeriodo();
    await expect(cierres.deshacerUltimoCierre(c1.id)).rejects.toThrow(/Solo se puede deshacer el último cierre/);
    await cierres.deshacerUltimoCierre(c2.id);
    await cierres.deshacerUltimoCierre(c1.id);
    expect(useConfigStore().cfg.periodoInicio).toBe(INI);
    expect((await fotoDinero()).sumaCierres).toBe(0);
  });

  it('movimientos posteriores al cierre se quedan en el período reabierto', async () => {
    await db.ventas.put(venta('v1', 100, 0));
    const cierres = useCierresStore();
    await recargarTodoStores();
    const cierre = await cierres.cerrarPeriodo();
    await db.ventas.put(venta('v2', 40, 0, new Date(Date.now() + 1000).toISOString()));
    expect(await cierres.movimientosTrasUltimoCierre()).toBe(1);
    await cierres.deshacerUltimoCierre(cierre.id);
    const foto = await fotoDinero();
    expect(foto.gananciaPeriodo).toBe(140);
    expect(foto.caja).toBe(1140);
    expect(await db.ventas.get('v2')).toBeTruthy();
  });

  it('venta tardía: deshacer restaura su marca y re-cerrar la cuenta una sola vez', async () => {
    await db.ventas.put(venta('vt', 80, 30, HACE(40), { estadoConflicto: 'fuera-periodo' }));
    const cierres = useCierresStore();
    await recargarTodoStores();
    const cierre = await cierres.cerrarPeriodo();
    expect(cierre.ganancia).toBe(50);
    let v = await db.ventas.get('vt');
    expect(v.tardiaContadaEnCierre).toBe(cierre.id);
    expect(v.estadoConflicto).toBeNull();

    await cierres.deshacerUltimoCierre(cierre.id);
    v = await db.ventas.get('vt');
    expect(v.tardiaContadaEnCierre).toBeNull();
    expect(v.contadaEnCierre).toBeNull();
    expect(v.estadoConflicto).toBe('fuera-periodo');

    const recierre = await cierres.cerrarPeriodo();
    expect(recierre.ganancia).toBe(50);
    const siguiente = await cierres.cerrarPeriodo();
    expect(siguiente.ganancia).toBe(0);
    expect((await fotoDinero()).sumaCierres).toBe(50);
  });

  it('deshecho recibido de otro teléfono retrocede el período y limpia sellos (idempotente)', async () => {
    const fin = HACE(1);
    await preparar({ periodoInicio: fin });
    await db.cierres.put({
      id: 'c-remoto',
      periodo: 'x',
      periodoInicio: INI,
      periodoFin: fin,
      fecha: fin,
      ventas: 100,
      numVentas: 1,
      cogs: 0,
      gananciaBruta: 100,
      gastos: 0,
      mermas: 0,
      ganancia: 100,
      deshechoEn: new Date().toISOString(),
      deshechoMotivo: 'Me equivoqué al cerrar',
    });
    await db.ventas.put(venta('v1', 100, 0, HACE(2), { contadaEnCierre: 'c-remoto' }));
    const cierres = useCierresStore();
    await cierres.cargarCierres();
    expect(useConfigStore().cfg.periodoInicio).toBe(INI);
    expect((await db.ventas.get('v1')).contadaEnCierre).toBeNull();
    expect(cierres.sumaGananciaCierres).toBe(0);
    await cierres.cargarCierres();
    expect(useConfigStore().cfg.periodoInicio).toBe(INI);
  });
});

describe('solape de cierres de dos teléfonos', () => {
  it('ninguno suma hasta elegir; al elegir suma solo ese y el otro queda descartado', async () => {
    const finA = HACE(2);
    const finB = HACE(1);
    await preparar({ periodoInicio: finB });
    const base = { periodo: 'x', periodoInicio: INI, cogs: 0, gastos: 0, mermas: 0 };
    await db.cierres.bulkPut([
      {
        ...base,
        id: 'cA',
        periodoFin: finA,
        fecha: finA,
        ventas: 100,
        numVentas: 1,
        gananciaBruta: 100,
        ganancia: 100,
      },
      {
        ...base,
        id: 'cB',
        periodoFin: finB,
        fecha: finB,
        ventas: 140,
        numVentas: 2,
        gananciaBruta: 140,
        ganancia: 140,
      },
    ]);
    await db.ventas.bulkPut([
      venta('v1', 100, 0, HACE(3), { contadaEnCierre: 'cA' }),
      venta('v2', 40, 0, HACE(1), { contadaEnCierre: 'cB' }),
    ]);
    const cierres = useCierresStore();
    await cierres.cargarCierres();
    expect(cierres.cierresEnConflictoSolape.map((c) => c.id).sort()).toEqual(['cA', 'cB']);
    expect(cierres.sumaGananciaCierres).toBe(0);

    await cierres.elegirCierreSolape('cA');
    expect(cierres.sumaGananciaCierres).toBe(100);
    expect((await db.cierres.get('cB')).descartadoPorSolape).toBe('cA');
    expect(useConfigStore().cfg.periodoInicio).toBe(finA);
    // La venta que solo contó el perdedor queda sin sello y cuenta en
    // el período abierto; la del ganador sigue sellada por él.
    expect((await db.ventas.get('v2')).contadaEnCierre).toBeNull();
    expect((await db.ventas.get('v1')).contadaEnCierre).toBe('cA');
    await expect(cierres.elegirCierreSolape('cA')).rejects.toThrow(/ya no está en conflicto/);
  });
});

describe('cierre sin foto parcial', () => {
  it('preparar relee la BD y cerrar con foto vieja avisa sin cerrar nada', async () => {
    await db.ventas.put(venta('v1', 200, 0));
    const cierres = useCierresStore();
    await recargarTodoStores();
    const foto = await cierres.prepararCierre();
    expect(foto.ganancia).toBe(200);
    // Llega un gasto a la BD (otro teléfono/pestaña) tras el diálogo.
    await sembrarGasto({
      id: 'g-tarde',
      fecha: HACE(1),
      categoria: 'Otros',
      concepto: 'Tarde',
      monto: 30,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-tarde',
    });
    await expect(cierres.cerrarPeriodo({ fotoEsperada: foto })).rejects.toThrow(/Los números cambiaron/);
    expect(await db.cierres.count()).toBe(0);
    const fotoNueva = await cierres.prepararCierre();
    expect(fotoNueva.ganancia).toBe(170);
    const cierre = await cierres.cerrarPeriodo({ fotoEsperada: fotoNueva });
    expect(cierre.ganancia).toBe(170);
  });
});

describe('«No era gasto» a dinero que sacó el dueño', () => {
  it('caja no cambia, ganancia sube el monto y el libro queda cuadrado', async () => {
    await db.ventas.put(venta('v1', 500, 0));
    const fechaGasto = HACE(1);
    await sembrarGasto({
      id: 'g1',
      fecha: fechaGasto,
      categoria: 'Otros',
      concepto: 'Para mí',
      monto: 200,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-g1',
    });
    const antes = await fotoDinero();
    expect(antes).toMatchObject({ caja: 1300, gananciaPeriodo: 300 });

    const r = await reclasificarGastoARetiro('g1', { monto: 200, concepto: 'Para mí', fecha: fechaGasto });
    expect(r.retiroIds).toHaveLength(1);
    expect(await db.gastos.get('g1')).toBeUndefined();
    expect(await db.movCaja.get('mc-g1')).toBeUndefined();
    const retiro = await db.retiros.get(r.retiroIds[0]);
    expect(retiro).toMatchObject({ monto: 200, origenGastoId: 'g1' });

    const despues = await fotoDinero();
    expect(despues.caja).toBe(antes.caja);
    expect(despues.gananciaPeriodo).toBe(500);
    expect(despues.disponible).toBe(antes.disponible);
    const asientos = await db.asientos.toArray();
    expect(asientos.some((a) => a.refTipo === 'gasto' && a.refId === 'g1')).toBe(false);
    expect(asientos.some((a) => a.refTipo === 'retiro' && a.refId === r.retiroIds[0])).toBe(true);

    // Doble conversión: el gasto ya no existe, no se duplica el retiro.
    await expect(reclasificarGastoARetiro('g1')).rejects.toThrow(/ya no existe/);
    expect(await db.retiros.count()).toBe(1);
  });

  it('si no alcanza lo disponible, aborta y el gasto queda intacto', async () => {
    await preparar({ capitalInicial: 0 });
    await db.ventas.put(venta('v1', 100, 0));
    await sembrarGasto({
      id: 'g1',
      fecha: HACE(1),
      categoria: 'Otros',
      concepto: 'X',
      monto: 200,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-g1',
    });
    await expect(reclasificarGastoARetiro('g1')).rejects.toThrow(/solo tienes/);
    expect(await db.gastos.get('g1')).toBeTruthy();
    expect(await db.movCaja.get('mc-g1')).toBeTruthy();
    expect(await db.retiros.count()).toBe(0);
  });

  it('gasto de bolsillo: no se crea retiro, se quitan gasto y aporte', async () => {
    await db.capital.put({
      id: 'k-gasto-g1',
      fecha: HACE(1),
      monto: 80,
      nota: 'Puso de su bolsillo para gasto: X',
      socioId: null,
      gastoId: 'g1',
    });
    await sembrarGasto({
      id: 'g1',
      fecha: HACE(1),
      categoria: 'Otros',
      concepto: 'X',
      monto: 80,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-g1',
      aporteId: 'k-gasto-g1',
    });
    const antes = await fotoDinero();
    const r = await reclasificarGastoARetiro('g1');
    expect(r.sinRetiro).toBe(true);
    expect(await db.retiros.count()).toBe(0);
    expect(await db.capital.get('k-gasto-g1')).toBeUndefined();
    const despues = await fotoDinero();
    expect(despues.caja).toBe(antes.caja);
    expect(despues.gananciaPeriodo).toBe(antes.gananciaPeriodo + 80);
  });

  it('período cerrado: no se convierte por API', async () => {
    await sembrarGasto({
      id: 'g1',
      fecha: HACE(40),
      categoria: 'Otros',
      concepto: 'Viejo',
      monto: 10,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-g1',
    });
    await expect(reclasificarGastoARetiro('g1')).rejects.toThrow(/período ya cerrado/);
    expect(await db.gastos.get('g1')).toBeTruthy();
  });
});

describe('«No era gasto» a mercancía en tienda', () => {
  it('entra compra+lote, stock sube, caja no cambia y ganancia sube', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Arroz', unidad: 'lb', precio: 10 });
    await sembrarGasto({
      id: 'g1',
      fecha: HACE(1),
      categoria: 'Otros',
      concepto: 'Arroz',
      monto: 300,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-g1',
    });
    const antes = await fotoDinero();
    expect(antes).toMatchObject({ caja: 700, gananciaPeriodo: -300 });

    const r = await reclasificarGastoACompra('g1', { productoId: 'p1', cantidad: 3 });
    const compra = await db.compras.get(r.compraId);
    expect(compra).toMatchObject({ total: 300, cantidad: 3, costo: 100, origenGastoId: 'g1' });
    const lote = await db.lotes.get(r.loteId);
    expect(lote).toMatchObject({ cantidadInicial: 3, cantidadVendida: 0, costo: 100 });
    expect(await db.gastos.get('g1')).toBeUndefined();

    const despues = await fotoDinero();
    expect(despues.caja).toBe(antes.caja);
    expect(despues.gananciaPeriodo).toBe(0);
    const asientos = await db.asientos.toArray();
    expect(asientos.some((a) => a.refTipo === 'compra' && a.refId === r.compraId)).toBe(true);
    expect(asientos.some((a) => a.refTipo === 'gasto' && a.refId === 'g1')).toBe(false);
  });

  it('costo unitario sin perder céntimos: 1000 ÷ 3', async () => {
    await db.productos.put({ id: 'p1', nombre: 'X', precio: 10 });
    await sembrarGasto({
      id: 'g1',
      fecha: HACE(1),
      categoria: 'Otros',
      concepto: 'X',
      monto: 1000,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-g1',
    });
    const r = await reclasificarGastoACompra('g1', { productoId: 'p1', cantidad: 3 });
    const compra = await db.compras.get(r.compraId);
    expect(compra.total).toBe(1000);
    expect(compra.costo).toBeCloseTo(1000 / 3, 10);
  });

  it('gasto cambiado desde que se abrió la hoja aborta sin tocar nada', async () => {
    await db.productos.put({ id: 'p1', nombre: 'X', precio: 10 });
    const fechaGasto = HACE(1);
    await sembrarGasto({
      id: 'g1',
      fecha: fechaGasto,
      categoria: 'Otros',
      concepto: 'X',
      monto: 50,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-g1',
    });
    await expect(
      reclasificarGastoACompra(
        'g1',
        { productoId: 'p1', cantidad: 1 },
        { monto: 999, concepto: 'X', fecha: fechaGasto }
      )
    ).rejects.toThrow(/ya cambió/);
    expect(await db.gastos.get('g1')).toBeTruthy();
    expect(await db.compras.count()).toBe(0);
  });
});

describe('gasto de bolsillo y corrección con rastro (superficie Caja)', () => {
  async function montarCaja() {
    const w = mount(CajaView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Registrar gasto'))[0]
      .trigger('click');
    await flushPromises();
    return w;
  }
  async function esperar(cond, ms = 4000) {
    const fin = Date.now() + ms;
    while (!cond() && Date.now() < fin) {
      await new Promise((r) => setTimeout(r, 25));
      await flushPromises();
    }
    return cond();
  }

  it('bolsillo con caja en cero: aporte vinculado, caja neta cero, editar ajusta y deja rastro', async () => {
    await preparar({ capitalInicial: 0 });
    const w = await montarCaja();
    const f = w.find('#ref-gasto');
    await f.find('#gasto-concepto').setValue('Transporte');
    await f.find('#gasto-monto').setValue('100');
    await f
      .findAll('button')
      .filter((b) => b.text().includes('Pagado con fondos personales'))[0]
      .trigger('click');
    await flushPromises();
    expect(f.text()).toContain('Se pagará con fondos personales');
    await f
      .findAll('button')
      .filter((b) => b.text().trim() === 'Registrar gasto')
      .at(-1)
      .trigger('click');
    expect(await esperar(() => useGastosStore().gastos.length === 1)).toBe(true);

    const gasto = (await db.gastos.toArray())[0];
    expect(gasto.aporteId).toBe('k-gasto-' + gasto.id);
    const aporte = await db.capital.get(gasto.aporteId);
    expect(aporte).toMatchObject({ monto: 100, gastoId: gasto.id });
    let foto = await fotoDinero();
    expect(foto.caja).toBe(0);
    expect(foto.gananciaPeriodo).toBe(-100);
    expect(foto.disponible).toBe(0);

    // Editar monto y concepto desde el historial: aporte ajustado y rastro.
    await w.find('[aria-label="Editar gasto: Otros · Transporte"]').trigger('click');
    await flushPromises();
    await f.find('#gasto-monto').setValue('150');
    await f.find('#gasto-concepto').setValue('Transporte ida y vuelta');
    await f
      .findAll('button')
      .filter((b) => b.text().trim() === 'Actualizar')[0]
      .trigger('click');
    expect(await esperar(() => useGastosStore().gastos[0]?.monto === 150)).toBe(true);
    const editado = await db.gastos.get(gasto.id);
    expect(editado.correcciones).toHaveLength(1);
    expect(editado.correcciones[0]).toMatchObject({
      antesMonto: 100,
      despuesMonto: 150,
      antesConcepto: 'Transporte',
      despuesConcepto: 'Transporte ida y vuelta',
      motivo: 'Error al teclear',
    });
    expect((await db.capital.get(gasto.aporteId)).monto).toBe(150);
    foto = await fotoDinero();
    expect(foto.caja).toBe(0);
    expect(foto.gananciaPeriodo).toBe(-150);

    // Borrar el gasto borra también el aporte: sin capital huérfano.
    await useGastosStore().eliminarGasto(gasto.id);
    expect(await db.gastos.get(gasto.id)).toBeUndefined();
    expect(await db.capital.get(gasto.aporteId)).toBeUndefined();
    expect(await db.movCaja.get(gasto.movId)).toBeUndefined();
  });

  it('gasto mayor que la caja: panel guiado y registro de bolsillo en un toque', async () => {
    await preparar({ capitalInicial: 10 });
    const w = await montarCaja();
    const f = w.find('#ref-gasto');
    await f.find('#gasto-concepto').setValue('Luz');
    await f.find('#gasto-monto').setValue('80');
    await f
      .findAll('button')
      .filter((b) => b.text().trim() === 'Registrar gasto')
      .at(-1)
      .trigger('click');
    await flushPromises();
    expect(f.text()).toContain('El efectivo en caja es');
    expect(await db.gastos.count()).toBe(0);
    // Panel de caja insuficiente: la intención del intento bloqueado
    // no sobrevive a abandonar el panel (nada se registró).
    expect(localStorage.getItem('intencionPro:gasto')).toBeNull();
    await f
      .findAll('button')
      .filter((b) => b.text().includes('Pagado con fondos personales'))
      .at(-1)
      .trigger('click');
    expect(await esperar(() => useGastosStore().gastos.length === 1)).toBe(true);
    const gasto = (await db.gastos.toArray())[0];
    expect(gasto.aporteId).toBeTruthy();
    expect((await fotoDinero()).caja).toBe(10);
  });

  it('«No era gasto» desde el historial convierte a retiro', async () => {
    await db.ventas.put(venta('v1', 500, 0));
    await sembrarGasto({
      id: 'g1',
      fecha: HACE(1),
      categoria: 'Otros',
      concepto: 'Para mí',
      monto: 200,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-g1',
    });
    const w = await montarCaja();
    await esperar(() => w.text().includes('Para mí'));
    await w.find('[aria-label="No era gasto: Otros · Para mí"]').trigger('click');
    await flushPromises();
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Fue un retiro personal'))[0]
      .trigger('click');
    await flushPromises();
    expect(w.text()).toContain('El efectivo en caja no cambia');
    await w
      .findAll('button')
      .filter((b) => b.text().trim() === 'Sí, cambiar')[0]
      .trigger('click');
    expect(await esperar(() => useGastosStore().gastos.length === 0)).toBe(true);
    expect(await db.retiros.count()).toBe(1);
    expect((await fotoDinero()).caja).toBe(1300);
  });
});

describe('sync de los campos nuevos', () => {
  const fila = (tabla, id, datos) => ({
    tabla,
    id,
    ts: Date.now(),
    dispositivo: 'otro',
    borrado: false,
    datos: { id, ...datos },
  });
  it('cierre deshecho y gasto con aporte viajan; tipos raros se rechazan', () => {
    expect(
      validarFilaRemota(
        fila('cierres', 'c1', {
          periodoInicio: INI,
          periodoFin: HACE(1),
          fecha: HACE(1),
          ventas: 100,
          cogs: 0,
          gananciaBruta: 100,
          gastos: 0,
          mermas: 0,
          ganancia: 100,
          deshechoEn: new Date().toISOString(),
          deshechoMotivo: 'Me equivoqué',
        })
      )
    ).toBeNull();
    expect(validarFilaRemota(fila('cierres', 'c1', { periodo: 'x', ganancia: 0, deshechoEn: 'no-es-fecha' }))).toMatch(
      /fecha inválida/
    );
    expect(
      validarFilaRemota(
        fila('gastos', 'g1', {
          fecha: HACE(1),
          categoria: 'otros',
          concepto: 'Gasto',
          monto: 10,
          aporteId: 'k-gasto-g1',
          correcciones: [],
        })
      )
    ).toBeNull();
    expect(
      validarFilaRemota(
        fila('gastos', 'g1', { fecha: HACE(1), categoria: 'otros', concepto: 'Gasto', monto: 10, aporteId: 42 })
      )
    ).toMatch(/aporteId/);
  });
});
