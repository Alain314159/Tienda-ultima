/**
 * Tests del lote C2/E3 (período cerrado modificable por la puerta de atrás):
 * - el store rechaza escrituras con fecha < periodoInicio: gasto
 *   (assertFechaEnPeriodo + eliminarGasto), anulación de venta/ítem y
 *   ajuste (assertFechaEnPeriodo)
 * - la anulación de una venta del período actual sigue funcionando
 * - la UI no ofrece el ajuste cuando "ahora" cae en un período cerrado
 *   (MermaAjuste no escribe nada y avisa)
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { ERROR_PERIODO_CERRADO } from '../src/utils/periodo';
import AppIcon from '../src/components/AppIcon.vue';
import MermaAjuste from '../src/components/MermaAjuste.vue';

const AHORA = () => new Date().toISOString();
const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();
const MANANA = () => new Date(Date.now() + 86400000).toISOString();

beforeEach(async () => {
  await Promise.all([
    db.ventas.clear(),
    db.gastos.clear(),
    db.ajustes.clear(),
    db.lotes.clear(),
    db.productos.clear(),
    db.fiados.clear(),
    db.movCaja.clear(),
    db.cierres.clear(),
    db.cambios.clear(),
  ]);
  setActivePinia(createPinia());
  // Período actual desde hace 30 días: lo de hace 40 está cerrado, lo de
  // ayer es actual. El límite exacto (hace 30) NO está cerrado.
  useConfigStore().cfg.periodoInicio = HACE(30);
});

function ventaVieja() {
  return {
    id: 'v_vieja',
    fecha: HACE(40),
    items: [{ productoId: 'p_1', nombre: 'A', cantidad: 2, precio: 15, costo: 20, ganancia: 10, lotesUsados: [] }],
    total: 30,
    ganancia: 10,
    anulada: false,
  };
}

function ventaActual() {
  return {
    id: 'v_actual',
    fecha: HACE(1),
    items: [{ productoId: 'p_1', nombre: 'A', cantidad: 2, precio: 15, costo: 20, ganancia: 10, lotesUsados: [] }],
    total: 30,
    ganancia: 10,
    anulada: false,
  };
}

describe('guard de fecha (gastos y ajustes)', () => {
  it('gastos: rechaza fecha anterior a periodoInicio y acepta la actual y el límite', () => {
    const gastos = useGastosStore();
    expect(() => gastos.assertFechaEnPeriodo(HACE(40))).toThrow(ERROR_PERIODO_CERRADO);
    expect(() => gastos.assertFechaEnPeriodo(HACE(1))).not.toThrow();
    expect(() => gastos.assertFechaEnPeriodo(HACE(30))).not.toThrow();
    expect(() => gastos.assertFechaEnPeriodo(AHORA())).not.toThrow();
  });

  it('ajustes: rechaza fecha anterior a periodoInicio y acepta la actual', () => {
    const ajustes = useAjustesStore();
    expect(() => ajustes.assertFechaEnPeriodo(HACE(40))).toThrow(ERROR_PERIODO_CERRADO);
    expect(() => ajustes.assertFechaEnPeriodo(HACE(1))).not.toThrow();
    expect(() => ajustes.assertFechaEnPeriodo(AHORA())).not.toThrow();
  });

  it('eliminarGasto del store rechaza un gasto de período cerrado y no lo borra', async () => {
    const gastos = useGastosStore();
    const viejo = {
      id: 'g_viejo',
      fecha: HACE(40),
      monto: 5,
      categoria: 'varios',
      concepto: 'viejo',
      metodoPago: 'efectivo',
      saleDeCaja: false,
    };
    await db.gastos.put(viejo);
    gastos.gastos = [viejo];
    await expect(gastos.eliminarGasto('g_viejo')).rejects.toThrow(ERROR_PERIODO_CERRADO);
    expect(await db.gastos.get('g_viejo')).not.toBeUndefined();
    expect(gastos.gastos).toHaveLength(1);
  });
});

describe('anulación de venta/ítem en período cerrado', () => {
  it('anularVenta rechaza una venta de hace 40 días y no la marca', async () => {
    const ventas = useVentasStore();
    const v = ventaVieja();
    await db.ventas.put(v);
    ventas.ventas = [v];
    await expect(ventas.anularVenta('v_vieja', 'cliente se arrepintió')).rejects.toThrow(ERROR_PERIODO_CERRADO);
    expect((await db.ventas.get('v_vieja')).anulada).not.toBe(true);
    expect(ventas.ventas[0].anulada).not.toBe(true);
  });

  it('anularProductoEnVenta rechaza un ítem de una venta cerrada sin marcarlo', async () => {
    const ventas = useVentasStore();
    const v = ventaVieja();
    await db.ventas.put(v);
    ventas.ventas = [v];
    await expect(ventas.anularProductoEnVenta('v_vieja', 0, 'producto dañado')).rejects.toThrow(ERROR_PERIODO_CERRADO);
    expect((await db.ventas.get('v_vieja')).items[0].anulado).not.toBe(true);
    expect(ventas.ventas[0].items[0].anulado).not.toBe(true);
  });

  it('anularVenta sigue funcionando para una venta del período actual', async () => {
    const ventas = useVentasStore();
    const v = ventaActual();
    await db.ventas.put(v);
    ventas.ventas = [v];
    await ventas.anularVenta('v_actual', 'cliente se arrepintió');
    expect((await db.ventas.get('v_actual')).anulada).toBe(true);
  });

  it('anularProductoEnVenta sigue funcionando para un ítem del período actual', async () => {
    const ventas = useVentasStore();
    const v = ventaActual();
    await db.ventas.put(v);
    ventas.ventas = [v];
    await ventas.anularProductoEnVenta('v_actual', 0, 'producto dañado');
    const guardada = await db.ventas.get('v_actual');
    expect(guardada.items[0].anulado).toBe(true);
    expect(guardada.total).toBe(0);
    expect(guardada.ganancia).toBe(0);
  });
});

describe('UI: MermaAjuste no escribe con el período cerrado', () => {
  it('con periodoInicio en el futuro, registrar no crea el ajuste ni toca lotes', async () => {
    // "Ahora" cae en un período cerrado: el guard debe frenar el ajuste
    // antes de la confirmación y antes de tocar la BD.
    useConfigStore().cfg.periodoInicio = MANANA();
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, archivado: false });
    await db.lotes.put({
      id: 'lA',
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 1,
      fecha: HACE(10),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();

    const wrapper = mount(MermaAjuste, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();

    await wrapper.find('#busq-ajuste').setValue('Aceite');
    await wrapper.find('#busq-ajuste').trigger('click');
    await flushPromises();
    await wrapper.find('.drop-item').trigger('click');
    await wrapper.find('#ajuste-cantidad').setValue('2');
    await wrapper.find('#ajuste-motivo').setValue('merma');
    await wrapper
      .findAll('button')
      .filter((b) => b.text().includes('Registrar ajuste'))[0]
      .trigger('click');
    await flushPromises();

    expect(await db.ajustes.count()).toBe(0);
    expect((await db.lotes.get('lA')).cantidadVendida).toBe(0);
    wrapper.unmount();
  });
});
