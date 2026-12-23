/** Regresión auditoría 2026-12-17, zona dinero: hallazgos 19-26. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
import { db } from '../src/db';
import { calcFIFO } from '../src/services/fifo';
import { saldoCajaFresco } from '../src/services/saldoCaja';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useFiadosStore } from '../src/stores/useFiadosStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useSociosStore } from '../src/stores/useSociosStore';
import AppIcon from '../src/components/AppIcon.vue';
import GastoForm from '../src/components/GastoForm.vue';
import ComprasView from '../src/views/ComprasView.vue';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';

const HACE = (d) => new Date(Date.now() - d * 86400000).toISOString();
const INI = HACE(30);
const venta = (id, extra = {}) => ({
  id,
  fecha: HACE(1),
  total: 100,
  ganancia: 40,
  anulada: false,
  metodoPago: 'efectivo',
  items: [
    {
      productoId: 'p1',
      nombre: 'A',
      cantidad: 1,
      precio: 100,
      costo: 60,
      ganancia: 40,
      lotesUsados: [{ loteId: 'l1', cantidad: 1, costo: 60 }],
    },
  ],
  ...extra,
});

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await Promise.all(db.tables.map((t) => t.clear()));
  setActivePinia(createPinia());
  const cfg = useConfigStore();
  cfg.cfg.capitalInicial = 1000;
  cfg.cfg.periodoInicio = INI;
  await db.config.put({ key: 'cfg', value: JSON.parse(JSON.stringify(cfg.cfg)) });
});

describe('auditoría dinero 19-26', () => {
  it('19 resolver conflicto efectivo como fiado no duplica ingreso al abonar', async () => {
    await db.ventas.put(venta('v1', { estadoConflicto: 'sin-stock' }));
    await useVentasStore().cargarVentas();
    expect(await saldoCajaFresco()).toBe(1100);
    await useVentasStore().resolverConflicto('v1', 'fiado', 'Ana');
    expect((await db.ventas.get('v1')).metodoPago).toBe('fiado');
    expect(await saldoCajaFresco()).toBe(1000);
    const fiado = (await db.fiados.toArray())[0];
    await useFiadosStore().registrarAbono(fiado.id, 100);
    expect(await saldoCajaFresco()).toBe(1100);
  });

  it('20 doble cierre simultáneo: un solo cierre', async () => {
    await db.ventas.put(venta('v1'));
    await useVentasStore().cargarVentas();
    useCajaStore();
    const cierres = useCierresStore();
    // Dos "pestañas": dos instancias de store no comparten _cerrando;
    // se simula con la revalidación en tx lanzando dos cierres y
    // comprobando que el segundo período ya avanzó en BD.
    const c1 = await cierres.cerrarPeriodo();
    expect(c1.ganancia).toBe(40);
    // Restaurar periodoInicio en memoria como la pestaña vieja:
    useConfigStore().cfg.periodoInicio = INI;
    await expect(cierres.cerrarPeriodo()).rejects.toThrow(/ya fue cerrado|ya existe un cierre/i);
    expect(await db.cierres.count()).toBe(1);
  });

  it('22 arqueo recalcula contra saldo fresco', async () => {
    await db.ventas.put(venta('v1')); // saldo real 1100
    const caja = useCajaStore();
    // diff congelado viejo = 0 (físico 1000 cuando saldo era 1000)
    const arq = await caja.hacerArqueo(1000, 0, 'conteo');
    expect(arq.cajaSistema).toBe(1100);
    expect(arq.faltanteSobrante).toBe(-100);
    expect(await saldoCajaFresco()).toBe(1000);
    await expect(caja.hacerArqueo(-5, 0)).rejects.toThrow(/inválidos/);
  });

  it('23 retiro valida ganancia fresca, no snapshot', async () => {
    await db.ventas.put(venta('v1')); // ganancia 40
    await useVentasStore().cargarVentas();
    const capital = useCapitalStore();
    expect(capital.gananciasAcumuladas).toBe(40);
    // Otra pestaña anula la venta: BD cambia, snapshot no.
    await db.ventas.put({ ...venta('v1'), anulada: true });
    await expect(capital.registrarRetiro({ monto: 40, concepto: 'retiro', tipo: 'ganancia' })).rejects.toThrow(
      /Solo puedes sacar ahora \$0\.00/
    );
    expect(await db.retiros.count()).toBe(0);
  });

  it('24 eliminar socio inactivo no crea caja; doble eliminar no duplica', async () => {
    await db.socios.put({ id: 's1', nombre: 'Inactivo', porcentaje: 0, aporte: 500, activo: false, fecha: HACE(1) });
    await useSociosStore().cargarSocios();
    expect(await saldoCajaFresco()).toBe(1000);
    await useSociosStore().eliminarSocio('s1');
    expect(await saldoCajaFresco()).toBe(1000);
    await db.socios.put({ id: 's2', nombre: 'Activo', porcentaje: 100, aporte: 500, activo: true, fecha: HACE(1) });
    await useSociosStore().cargarSocios();
    expect(await saldoCajaFresco()).toBe(1500);
    await useSociosStore().eliminarSocio('s2');
    await expect(useSociosStore().eliminarSocio('s2')).rejects.toThrow(/no encontrado/);
    expect(await saldoCajaFresco()).toBe(1500);
    expect((await db.capital.toArray()).filter((x) => x.socioEliminado)).toHaveLength(1);
  });

  it('25 costo total 1.50/10000: COGS total = 1.50', () => {
    const lote = {
      id: 'l1',
      productoId: 'p1',
      cantidadInicial: 10000,
      cantidadVendida: 0,
      costo: 1.5 / 10000,
      fecha: HACE(1),
    };
    const r = calcFIFO('p1', 10000, [lote]);
    expect(r.error).toBe(null);
    expect(r.costoTotal).toBe(1.5);
  });

  it('26 gasto de caja mayor que saldo se rechaza sin escribir', async () => {
    const w = mount(GastoForm, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    const f = w.find('#ref-gasto');
    await f.findAll('select')[0].setValue('Otros');
    await f.find('input[placeholder^="Concepto"]').setValue('Gasto grande');
    await f.find('input[placeholder="Monto"]').setValue('5000');
    await f.find('button.btn.warn').trigger('click');
    await new Promise((r) => setTimeout(r, 300));
    await flushPromises();
    expect(await db.gastos.count()).toBe(0);
    expect(await db.movCaja.count()).toBe(0);
    w.unmount();
  });

  it('21 editar compra de período cerrado se rechaza', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und', archivado: false });
    await db.compras.put({
      id: 'c1',
      fecha: HACE(1),
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidad: 10,
      costo: 2,
      total: 20,
      anulada: false,
    });
    await db.lotes.put({
      id: 'l1',
      compraId: 'c1',
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 2,
      fecha: HACE(1),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useComprasStore().cargarCompras();
    const w = mount(ComprasView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    await w.find('button[aria-label^="Editar"]').trigger('click');
    await flushPromises();
    await w.find('input[placeholder="Costo por unidad"]').setValue('5');
    // El período se cierra con el formulario abierto (otra pestaña):
    useConfigStore().cfg.periodoInicio = new Date().toISOString();
    await db.config.put({ key: 'cfg', value: JSON.parse(JSON.stringify(useConfigStore().cfg)) });
    await w.find('button.btn.pri').trigger('click');
    await new Promise((r) => setTimeout(r, 300));
    await flushPromises();
    // Puede pedir confirmación de caja negativa u otro diálogo: si hay
    // botón de confirmar en el diálogo, pulsarlo.
    const conf = w.findAll('button').find((b) => /confirmar|sí|aceptar/i.test(b.text()));
    if (conf) {
      await conf.trigger('click');
      await new Promise((r) => setTimeout(r, 300));
      await flushPromises();
    }
    expect((await db.compras.get('c1')).total).toBe(20);
    expect((await db.lotes.get('l1')).costo).toBe(2);
    w.unmount();
  });
});
