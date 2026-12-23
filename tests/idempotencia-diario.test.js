/**
 * Idempotencia fuerte generalizada + diario de intención (tanda 4).
 *
 * El cobro ya reutilizaba el id persistido ante reintento; compra,
 * abono, gasto, arqueo y retiro solo tenían anti-doble-toque en
 * memoria. Aquí se simula la caída entre la intención persistida y
 * el commit (y tras el commit, antes de limpiar la intención):
 * reintentar nunca duplica dinero ni stock, y la reconciliación de
 * arranque completa la limpieza de lo guardado y descarta con aviso
 * lo que no quedó, sin registrarlo a ciegas.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import {
  claveIntencion,
  huellaDe,
  huellaCarrito,
  leerIntencion,
  guardarIntencion,
  limpiarIntencion,
  prepararIntencion,
  reconciliarIntenciones,
  idLoteDeCompra,
  idMovDeGasto,
} from '../src/services/diarioIntencion';
import { useFiadosStore, nuevoFiado } from '../src/stores/useFiadosStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { hoyLocal } from '../src/utils/fecha';
import AppIcon from '../src/components/AppIcon.vue';
import ComprasView from '../src/views/ComprasView.vue';
import CajaView from '../src/views/CajaView.vue';

const AHORA = () => new Date().toISOString();
const VIEJA = () => Date.now() - 60000;

async function sembrarFiado(id = 'f1', total = 100) {
  await db.fiados.put({
    id,
    ventaId: 'v_' + id,
    cliente: 'María',
    clienteId: null,
    total,
    abonado: 0,
    saldoPendiente: total,
    fechaVenta: AHORA(),
    fechaVencimiento: null,
    estado: 'pendiente',
    abonos: [],
  });
  await useFiadosStore().cargarFiados();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  const config = useConfigStore();
  config.cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
  config.cfg.capitalInicial = 1000;
  await db.config.put({
    key: 'cfg',
    value: { capitalInicial: 1000, periodoInicio: '2026-09-01T00:00:00.000Z' },
  });
});

describe('diario de intención: preparar / limpiar', () => {
  it('misma huella reutiliza el id; huella distinta nace otro', () => {
    const clave = claveIntencion('compra');
    const a = prepararIntencion({ clave, tipo: 'compra', huella: 'h1', resumen: 'x', prefijoId: 'c' });
    const b = prepararIntencion({ clave, tipo: 'compra', huella: 'h1', resumen: 'x', prefijoId: 'c' });
    expect(b.id).toBe(a.id);
    expect(b.reutilizada).toBe(true);
    const c = prepararIntencion({ clave, tipo: 'compra', huella: 'h2', resumen: 'y', prefijoId: 'c' });
    expect(c.id).not.toBe(a.id);
    expect(c.reutilizada).toBe(false);
  });

  it('limpiar con id ajeno no borra la intención viva', () => {
    const clave = claveIntencion('gasto');
    const a = prepararIntencion({ clave, tipo: 'gasto', huella: 'h', resumen: 'x', prefijoId: 'g' });
    limpiarIntencion(clave, 'otro-id');
    expect(leerIntencion(clave)?.id).toBe(a.id);
    limpiarIntencion(clave, a.id);
    expect(leerIntencion(clave)).toBeNull();
  });

  it('el fiado y su abono inicial derivan del id de la venta', () => {
    const fiado = nuevoFiado({ id: 'v9', fecha: AHORA(), total: 100 }, 'María', null, null, {
      monto: 10,
      movId: 'mc-inicial-v9',
    });
    expect(fiado.id).toBe('f-v9');
    expect(fiado.abonos[0].id).toBe('ab-inicial-v9');
    expect(fiado.abonos[0].movId).toBe('mc-inicial-v9');
  });
});

describe('abono: doble toque y muerte simulada', () => {
  it('doble toque simultáneo: un solo abono y un solo espejo derivado', async () => {
    await sembrarFiado();
    const store = useFiadosStore();
    const [r1, r2] = await Promise.all([store.registrarAbono('f1', 30), store.registrarAbono('f1', 30)]);
    expect(r1.abonado).toBe(30);
    expect(r2.abonado).toBe(30);
    const f = await db.fiados.get('f1');
    expect(f.abonos).toHaveLength(1);
    expect(f.abonos[0].movId).toBe('mc-' + f.abonos[0].id);
    const movs = await db.movCaja.toArray();
    expect(movs).toHaveLength(1);
    expect(movs[0].monto).toBe(30);
    expect(leerIntencion(claveIntencion('abono', 'f1'))).toBeNull();
  });

  it('muerte tras el commit (intención sin limpiar): el reintento no duplica', async () => {
    await sembrarFiado();
    const store = useFiadosStore();
    await store.registrarAbono('f1', 30);
    const abonoId = (await db.fiados.get('f1')).abonos[0].id;
    // Simula el apagón justo tras guardar, antes de limpiar el diario.
    guardarIntencion(claveIntencion('abono', 'f1'), {
      tipo: 'abono',
      id: abonoId,
      huella: huellaDe(['f1', 30, '', '']),
      ts: VIEJA(),
      resumen: 'el abono de $30.00 a María',
      extra: { fiadoId: 'f1' },
    });
    const r = await store.registrarAbono('f1', 30);
    expect(r.abonado).toBe(30);
    expect((await db.fiados.get('f1')).abonos).toHaveLength(1);
    expect(await db.movCaja.count()).toBe(1);
  });

  it('muerte entre intención y commit: se registra con el id de la intención', async () => {
    await sembrarFiado();
    guardarIntencion(claveIntencion('abono', 'f1'), {
      tipo: 'abono',
      id: 'ab_manual',
      huella: huellaDe(['f1', 25, '', '']),
      ts: VIEJA(),
      resumen: 'el abono de $25.00 a María',
      extra: { fiadoId: 'f1' },
    });
    const r = await useFiadosStore().registrarAbono('f1', 25);
    expect(r.abonos).toHaveLength(1);
    expect(r.abonos[0].id).toBe('ab_manual');
    expect(r.abonos[0].movId).toBe('mc-ab_manual');
    expect(await db.movCaja.count()).toBe(1);
  });

  it('saldar tras apagón que sí guardó: no lanza ni duplica', async () => {
    await sembrarFiado();
    const store = useFiadosStore();
    await store.saldarFiado('f1');
    const abonoId = (await db.fiados.get('f1')).abonos[0].id;
    guardarIntencion(claveIntencion('abono', 'f1'), {
      tipo: 'abono',
      id: abonoId,
      huella: huellaDe(['f1', 100, '', '']),
      ts: VIEJA(),
      resumen: 'el abono de $100.00 a María',
      extra: { fiadoId: 'f1' },
    });
    const r = await store.saldarFiado('f1');
    expect(r.estado).toBe('pagado');
    expect((await db.fiados.get('f1')).abonos).toHaveLength(1);
    expect(await db.movCaja.count()).toBe(1);
  });

  it('error definitivo (ya pagado) no deja intención viva', async () => {
    await sembrarFiado();
    const store = useFiadosStore();
    await store.saldarFiado('f1');
    await expect(store.registrarAbono('f1', 10)).rejects.toThrow('ya está pagado');
    expect(leerIntencion(claveIntencion('abono', 'f1'))).toBeNull();
  });
});

describe('arqueo y retiro: reintento tras apagón', () => {
  it('arqueo: el reintento devuelve el guardado, sin segundo ajuste', async () => {
    const caja = useCajaStore();
    const a1 = await caja.hacerArqueo(1090, 90, 'cierre');
    expect(a1.movId).toBe('mc-arq-' + a1.id);
    expect(await db.movCaja.count()).toBe(1);
    guardarIntencion(claveIntencion('arqueo'), {
      tipo: 'arqueo',
      id: a1.id,
      huella: huellaDe([1090, 'cierre', null]),
      ts: VIEJA(),
      resumen: 'el arqueo de $1,090.00',
    });
    const a2 = await caja.hacerArqueo(1090, 90, 'cierre');
    expect(a2.id).toBe(a1.id);
    expect(await db.arqueos.count()).toBe(1);
    expect(await db.movCaja.count()).toBe(1);
    // Un arqueo nuevo legítimo tras el éxito sí se registra.
    const a3 = await caja.hacerArqueo(1090, 0, 'otro');
    expect(a3.id).not.toBe(a1.id);
    expect(await db.arqueos.count()).toBe(2);
  });

  it('salida del dueño: el reintento no saca el dinero dos veces', async () => {
    await db.capital.put({ id: 'k1', fecha: AHORA(), monto: 1000, nota: 'aporte', socioId: null });
    const capital = useCapitalStore();
    await Promise.all([capital.cargarCapital(), capital.cargarRetiros(), useVentasStore().cargarVentas()]);
    const r1 = await capital.registrarSalidaDueno({ monto: 400, concepto: 'para mí', saco: 'inversion' });
    expect(r1.grupoId).toBe('grp-' + r1.ids[0]);
    guardarIntencion(claveIntencion('retiro'), {
      tipo: 'retiro',
      id: r1.ids[0],
      huella: huellaDe(['salida-dueno', 400, 'para mí', 'inversion']),
      ts: VIEJA(),
      resumen: 'el retiro de $400.00',
    });
    const r2 = await capital.registrarSalidaDueno({ monto: 400, concepto: 'para mí', saco: 'inversion' });
    expect(r2.yaEstaba).toBe(true);
    expect(await db.retiros.count()).toBe(1);
  });

  it('retiro de ganancia: el reintento no duplica', async () => {
    await db.ventas.put({
      id: 'v1',
      fecha: AHORA(),
      metodoPago: 'efectivo',
      total: 1000,
      ganancia: 1000,
      anulada: false,
      items: [
        {
          productoId: 'px',
          nombre: 'X',
          cantidad: 1,
          unidad: '',
          precio: 1000,
          costo: 0,
          ganancia: 1000,
          lotesUsados: [],
        },
      ],
    });
    const capital = useCapitalStore();
    await Promise.all([
      capital.cargarCapital(),
      capital.cargarRetiros(),
      useVentasStore().cargarVentas(),
      useCierresStore().asegurarCierres(),
    ]);
    await capital.registrarRetiro({ monto: 300, concepto: 'reparto', tipo: 'ganancia' });
    const retiro = (await db.retiros.toArray())[0];
    guardarIntencion(claveIntencion('retiro'), {
      tipo: 'retiro',
      id: retiro.id,
      huella: huellaDe(['retiro', 300, 'reparto', 'ganancia', null]),
      ts: VIEJA(),
      resumen: 'el retiro de $300.00',
    });
    const r2 = await capital.registrarRetiro({ monto: 300, concepto: 'reparto', tipo: 'ganancia' });
    expect(r2.yaEstaba).toBe(true);
    expect(await db.retiros.count()).toBe(1);
  });
});

describe('reconciliación de arranque', () => {
  it('venta guardada: completa la limpieza y retira su carrito', async () => {
    const items = [{ productoId: 'p1', cant: 2, precio: 50, descuento: 0, unidad: 'und' }];
    await db.ventas.put({ id: 'v_x', fecha: AHORA(), total: 100, ganancia: 0, anulada: false, items: [] });
    localStorage.setItem('carritoPro', JSON.stringify(items));
    guardarIntencion(claveIntencion('venta'), {
      tipo: 'venta',
      id: 'v_x',
      huella: huellaCarrito(items),
      ts: VIEJA(),
      resumen: 'la venta de $100.00',
    });
    const r = await reconciliarIntenciones();
    expect(r.completadas.map((i) => i.id)).toEqual(['v_x']);
    expect(r.descartadas).toHaveLength(0);
    expect(localStorage.getItem('carritoPro')).toBeNull();
    expect(leerIntencion(claveIntencion('venta'))).toBeNull();
  });

  it('venta no guardada: se descarta sin registrar y el carrito se conserva', async () => {
    const items = [{ productoId: 'p1', cant: 2, precio: 50, descuento: 0, unidad: 'und' }];
    localStorage.setItem('carritoPro', JSON.stringify(items));
    guardarIntencion(claveIntencion('venta'), {
      tipo: 'venta',
      id: 'v_no',
      huella: huellaCarrito(items),
      ts: VIEJA(),
      resumen: 'la venta de $100.00',
    });
    const r = await reconciliarIntenciones();
    expect(r.descartadas.map((i) => i.id)).toEqual(['v_no']);
    expect(await db.ventas.count()).toBe(0);
    expect(localStorage.getItem('carritoPro')).not.toBeNull();
  });

  it('compra/abono/gasto: guardadas completan, no guardadas se descartan', async () => {
    await sembrarFiado();
    await db.fiados.put({
      ...(await db.fiados.get('f1')),
      abonado: 30,
      saldoPendiente: 70,
      abonos: [{ id: 'ab_ok', fecha: AHORA(), monto: 30, movId: 'mc-ab_ok' }],
    });
    await db.gastos.put({ id: 'g_ok', fecha: AHORA(), categoria: 'Luz', concepto: 'Luz', monto: 20 });
    guardarIntencion(claveIntencion('abono', 'f1'), {
      tipo: 'abono',
      id: 'ab_ok',
      huella: 'h',
      ts: VIEJA(),
      resumen: 'el abono',
      extra: { fiadoId: 'f1' },
    });
    guardarIntencion(claveIntencion('gasto'), {
      tipo: 'gasto',
      id: 'g_ok',
      huella: 'h',
      ts: VIEJA(),
      resumen: 'el gasto',
    });
    guardarIntencion(claveIntencion('compra'), {
      tipo: 'compra',
      id: 'c_no',
      huella: 'h',
      ts: VIEJA(),
      resumen: 'la compra',
    });
    const r = await reconciliarIntenciones();
    expect(r.completadas.map((i) => i.id).sort()).toEqual(['ab_ok', 'g_ok']);
    expect(r.descartadas.map((i) => i.id)).toEqual(['c_no']);
    expect(await db.compras.count()).toBe(0);
  });

  it('intención reciente (otra pestaña confirmando) no se toca', async () => {
    guardarIntencion(claveIntencion('compra'), {
      tipo: 'compra',
      id: 'c_viva',
      huella: 'h',
      ts: Date.now(),
      resumen: 'la compra',
    });
    const r = await reconciliarIntenciones();
    expect(r.vivas.map((i) => i.id)).toEqual(['c_viva']);
    expect(leerIntencion(claveIntencion('compra'))?.id).toBe('c_viva');
  });

  it('venta en curso vieja sin ts (antes de la tanda 4) se reconcilia igual', async () => {
    localStorage.setItem('ventaEnCursoPro', JSON.stringify({ id: 'v_vieja', huella: 'h' }));
    const r = await reconciliarIntenciones();
    expect(r.descartadas.map((i) => i.id)).toEqual(['v_vieja']);
    expect(localStorage.getItem('ventaEnCursoPro')).toBeNull();
  });
});

describe('compra y gasto por la vista real: reintento tras apagón', () => {
  it('compra: re-teclear la misma tras el apagón no duplica compra ni stock', async () => {
    await db.productos.put({
      id: 'p1',
      nombre: 'Aceite',
      precio: 200,
      unidad: 'und',
      archivado: false,
      stockMinimo: 5,
    });
    await Promise.all([
      useProductosStore().cargarProductos(),
      useLotesStore().cargarLotes(),
      useComprasStore().cargarCompras(),
      useCajaStore().cargarMovCaja(),
    ]);
    const w = mount(ComprasView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    const registrar = async () => {
      const input = w.find('input[placeholder="Buscar producto..."]');
      await input.trigger('focus');
      await input.setValue('aceite');
      await flushPromises();
      await w.findAll('.drop-item')[0].trigger('click');
      await w.find('input[placeholder="Cantidad"]').setValue('10');
      await w.find('input[placeholder="Costo por unidad"]').setValue('2');
      await flushPromises();
      await w.find('button.btn.pri').trigger('click');
      await new Promise((r) => setTimeout(r, 200));
      await flushPromises();
    };
    await registrar();
    expect(await db.compras.count()).toBe(1);
    const compra = (await db.compras.toArray())[0];
    const lote = (await db.lotes.toArray())[0];
    expect(lote.id).toBe(idLoteDeCompra(compra.id));
    expect(leerIntencion(claveIntencion('compra'))).toBeNull();

    // Apagón tras guardar, antes de limpiar el diario: la intención
    // sigue viva y el usuario vuelve a teclear la misma compra.
    guardarIntencion(claveIntencion('compra'), {
      tipo: 'compra',
      id: compra.id,
      huella: huellaDe(['p1', 10, 2, 20, hoyLocal()]),
      ts: VIEJA(),
      resumen: 'la compra de Aceite por $20.00',
    });
    await registrar();
    expect(await db.compras.count()).toBe(1);
    expect(await db.lotes.count()).toBe(1);
    expect((await db.lotes.toArray())[0].cantidadInicial).toBe(10);
    w.unmount();
  });

  it('gasto: re-teclear el mismo tras el apagón no duplica gasto ni espejo', async () => {
    await Promise.all([
      useGastosStore().cargarGastos(),
      useCajaStore().cargarMovCaja(),
      useCierresStore().cargarCierres(),
    ]);
    const w = mount(CajaView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    await w
      .findAll('button')
      .filter((b) => b.text().includes('Registrar gasto'))[0]
      .trigger('click');
    await flushPromises();
    const registrar = async () => {
      const f = w.find('#ref-gasto');
      await f.find('#gasto-categoria').setValue('Luz');
      await f.find('input[placeholder^="Concepto"]').setValue('Luz');
      await f.find('input[placeholder="Monto"]').setValue('50');
      await f.find('button.btn.warn').trigger('click');
      await new Promise((r) => setTimeout(r, 200));
      await flushPromises();
    };
    await registrar();
    expect(await db.gastos.count()).toBe(1);
    const gasto = (await db.gastos.toArray())[0];
    expect(gasto.movId).toBe(idMovDeGasto(gasto.id));
    expect(await db.movCaja.count()).toBe(1);
    expect(leerIntencion(claveIntencion('gasto'))).toBeNull();

    guardarIntencion(claveIntencion('gasto'), {
      tipo: 'gasto',
      id: gasto.id,
      huella: huellaDe(['Luz', 'Luz', 50, hoyLocal(), 'efectivo', true, false, '']),
      ts: VIEJA(),
      resumen: 'el gasto de $50.00 (Luz)',
    });
    await registrar();
    expect(await db.gastos.count()).toBe(1);
    expect(await db.movCaja.count()).toBe(1);
    w.unmount();
  });
});
