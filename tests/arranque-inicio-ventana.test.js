/**
 * Arranque sin triple lectura + Inicio sin historiales enteros
 * (frentes mínimos z16 1/2/3/29, z10 Inicio).
 *
 * Contrato:
 * - Inicio muestra el resumen de HOY (ventas, ganancia con gasto y
 *   devolución de hoy sobre una venta vieja, fiados que vencen hoy y
 *   arqueo de hoy) SIN asegurar ventas/compras/gastos/movCaja/
 *   arqueos/capital/retiros enteros: el bloque «hoy» sale del
 *   agregado streaming de arranque y el arqueo de una ventana por
 *   índice fecha. Fiados ya viene cargado del arranque (badge y
 *   búsqueda), asegurarlo es no-op en el arranque real.
 * - El reconciliador de huérfanas decide por CLAVES (primaryKeys +
 *   índice [tabla+registroId]), sin deserializar filas del historial:
 *   solo lee las filas huérfanas que recupera.
 * - La reparación de espejos guarda una huella local (conteos +
 *   máximo id de cambios): si nada cambió desde la última
 *   verificación, no relee gastos/fiados/movCaja; si algo cambió
 *   (escritura local o remota registrada en cambios), verifica y
 *   repara como siempre.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db, seguimiento } from '../src/db';
import { cargarInicioStores } from '../src/stores/recarga';
import { reconciliarCambiosHuerfanos } from '../src/sync/reconciliador';
import { repararEspejosCaja } from '../src/services/repararEspejosCaja';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { hoyLocal } from '../src/utils/fecha';
import AppIcon from '../src/components/AppIcon.vue';
import DashboardView from '../src/views/DashboardView.vue';

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), currentRoute: { value: { name: 'dashboard' } } }),
  useRoute: () => ({ hash: '', query: {} }),
}));

const N_VIEJAS = 2000;

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
});

async function sembrarHistorialYHoy() {
  const ahora = new Date().toISOString();
  const hoy = hoyLocal();
  await db.config.put({ key: 'cfg', value: { periodoInicio: '2020-01-01T00:00:00.000Z', capitalInicial: 0 } });
  const viejas = [];
  for (let i = 0; i < N_VIEJAS; i++) {
    viejas.push({
      id: 'vh' + i,
      fecha: '2025-01-15T00:00:00.000Z',
      metodoPago: 'efectivo',
      total: 10,
      ganancia: 4,
      items: [{ productoId: 'p1', nombre: 'Arroz', precio: 10, cantidad: 1, costo: 6, ganancia: 4 }],
    });
  }
  // Venta vieja con devolución HOY: resta de ventas/ganancia de hoy
  // aunque la venta no sea de hoy (la corrección cuenta al devolver).
  viejas.push({
    id: 'v_vieja_dev',
    fecha: '2025-02-01T00:00:00.000Z',
    metodoPago: 'efectivo',
    total: 500,
    ganancia: 200,
    items: [],
    devoluciones: [
      {
        id: 'd_hoy',
        fecha: ahora,
        motivo: 'Devolución',
        tipo: 'devolucion',
        lineas: [],
        totalDevuelto: 30,
        costoDevuelto: 18,
        gananciaRevertida: 12,
        metodoPago: 'efectivo',
        reembolsoCaja: 30,
        reduccionFiado: 0,
        diferenciaExtinguida: 0,
      },
    ],
  });
  await db.ventas.bulkPut(viejas);
  await db.ventas.put({
    id: 'v_hoy',
    fecha: ahora,
    metodoPago: 'efectivo',
    total: 100,
    ganancia: 40,
    items: [{ productoId: 'p1', nombre: 'Pan', cantidad: 1, precio: 100, costo: 60, ganancia: 40 }],
  });
  await db.gastos.bulkPut([
    { id: 'g_viejo', fecha: '2025-01-15T00:00:00.000Z', monto: 999, categoria: 'Otros' },
    { id: 'g_hoy', fecha: ahora, monto: 15, categoria: 'Transporte' },
  ]);
  await db.compras.put({ id: 'c_vieja', fecha: '2025-01-15T00:00:00.000Z', total: 777 });
  await db.movCaja.put({ id: 'mc_viejo', fecha: '2025-01-15T00:00:00.000Z', tipo: 'ingreso', monto: 5, concepto: 'X' });
  await db.capital.put({ id: 'k_viejo', fecha: '2025-01-15T00:00:00.000Z', monto: 50 });
  await db.retiros.put({ id: 'r_viejo', fecha: '2025-01-15T00:00:00.000Z', tipoRetiro: 'ganancia', monto: 5 });
  await db.arqueos.put({ id: 'aq_hoy', fecha: ahora, montoReal: 0 });
  await db.fiados.put({
    id: 'f_vence_hoy',
    ventaId: 'vh0',
    cliente: 'Ana',
    clienteId: null,
    total: 80,
    abonado: 30,
    saldoPendiente: 50,
    fechaVenta: '2025-01-15T00:00:00.000Z',
    fechaVencimiento: hoy,
    estado: 'pendiente',
    abonos: [],
  });
  useConfigStore().cfg.periodoInicio = '2020-01-01T00:00:00.000Z';
}

describe('Inicio sin cargar historiales enteros', () => {
  it('resumen de hoy idéntico y 0 historiales materializados al montar Inicio', async () => {
    await sembrarHistorialYHoy();
    const t0 = performance.now();
    expect(await cargarInicioStores()).toEqual([]);
    const w = mount(DashboardView, {
      global: { components: { Icon: AppIcon }, provide: { sec: 'dashboard' }, stubs: { teleport: true } },
    });
    await flushPromises();
    await flushPromises();
    const ms = performance.now() - t0;
    const texto = w.text();
    // Ventas hoy: 100 − 30 devuelto hoy = 70 (1 venta de hoy).
    expect(texto).toContain('$70.00 (1)');
    // Ganancia hoy: 40 − 12 revertida − 15 gasto de hoy = 13.
    const filaGanancia = w.findAll('.row').find((r) => r.text().includes('Ganancia de hoy'));
    expect(filaGanancia.text()).toContain('$13.00');
    expect(texto).toContain('Fiados que vencen hoy');
    expect(texto).toContain('1 ($50.00)');
    expect(texto).toContain('Arqueo de hoy');
    expect(texto).toContain('Hecho');
    // Ningún historial entero quedó en memoria por abrir Inicio.
    expect(useVentasStore().cargado).toBe(false);
    expect(useVentasStore().ventas).toHaveLength(0);
    expect(useComprasStore().cargado).toBe(false);
    expect(useGastosStore().cargado).toBe(false);
    expect(useGastosStore().gastos).toHaveLength(0);
    expect(useCajaStore().movCajaCargado).toBe(false);
    expect(useCajaStore().arqueosCargado).toBe(false);
    expect(useCapitalStore().cargas.capital.cargado).toBe(false);
    expect(useCapitalStore().cargas.retiros.cargado).toBe(false);
    const materializadas =
      useVentasStore().ventas.length +
      useComprasStore().compras.length +
      useGastosStore().gastos.length +
      useCajaStore().movCaja.length +
      useCajaStore().arqueos.length +
      useCapitalStore().capital.length +
      useCapitalStore().retiros.length;
    console.log(
      `[medición Inicio] historial=${N_VIEJAS} ventas · materializadas=${materializadas} · arranque+Inicio=${ms.toFixed(1)}ms (fake-indexeddb)`
    );
    expect(materializadas).toBe(0);
    w.unmount();
  }, 30000);

  it('puerta del dinero inicial sale de los conteos del agregado, sin asegurar tablas', async () => {
    await db.config.put({ key: 'cfg', value: { periodoInicio: '2020-01-01T00:00:00.000Z', capitalInicial: 0 } });
    useConfigStore().cfg.periodoInicio = '2020-01-01T00:00:00.000Z';
    expect(await cargarInicioStores()).toEqual([]);
    const w = mount(DashboardView, {
      global: { components: { Icon: AppIcon }, provide: { sec: 'dashboard' }, stubs: { teleport: true } },
    });
    await flushPromises();
    expect(w.text()).toContain('Efectivo inicial en caja');
    expect(useVentasStore().cargado).toBe(false);
    expect(useCapitalStore().cargas.capital.cargado).toBe(false);
    w.unmount();
  });
});

describe('reconciliador por claves, sin leer el historial', () => {
  it('recupera la huérfana sin toArray() de ninguna tabla de historial', async () => {
    const filas = [];
    for (let i = 0; i < N_VIEJAS; i++) {
      filas.push({ id: 'vh' + i, fecha: '2025-01-15T00:00:00.000Z', total: 10, ganancia: 4, items: [] });
    }
    await seguimiento.sinRegistrar(() => db.ventas.bulkPut(filas));
    await db.cambios.bulkAdd(
      filas.slice(1).map((f) => ({
        tabla: 'ventas',
        registroId: f.id,
        tipo: 'put',
        ts: 1000,
        dispositivo: 'dev_x',
        propagar: 1,
      }))
    );
    const espias = ['ventas', 'compras', 'gastos', 'movCaja', 'fiados', 'productos', 'lotes'].map((t) =>
      vi.spyOn(db.table(t), 'toArray')
    );
    const t0 = performance.now();
    const r = await reconciliarCambiosHuerfanos(db, seguimiento);
    const ms = performance.now() - t0;
    console.log(
      `[medición reconciliador] filas=${N_VIEJAS} · recuperadas=${r.recuperadas} · ${ms.toFixed(1)}ms (fake-indexeddb)`
    );
    expect(r.recuperadas).toBe(1);
    expect(r.porTabla).toEqual({ ventas: 1 });
    expect(r.revisadas).toBe(N_VIEJAS);
    for (const e of espias) expect(e).not.toHaveBeenCalled();
    // Idempotente.
    expect((await reconciliarCambiosHuerfanos(db, seguimiento)).recuperadas).toBe(0);
    for (const e of espias) e.mockRestore();
  }, 30000);
});

describe('espejos con huella: sin cambios no relee, con cambios repara', () => {
  it('segunda verificación sin escrituras no lee gastos/fiados/movCaja; una remota registrada sí repara', async () => {
    const F = '2026-01-02T00:00:00.000Z';
    await db.gastos.put({
      id: 'g1',
      fecha: F,
      categoria: 'servicios',
      concepto: 'luz',
      monto: 30,
      metodoPago: 'efectivo',
      saleDeCaja: true,
      movId: 'mc-gasto-g1',
    });
    await db.movCaja.put({
      id: 'mc-gasto-g1',
      fecha: F,
      tipo: 'egreso',
      monto: 30,
      concepto: 'Gasto: servicios - luz',
    });
    expect(await repararEspejosCaja()).toBe(0);

    const espias = ['gastos', 'fiados', 'movCaja'].map((t) => vi.spyOn(db[t], 'toArray'));
    expect(await repararEspejosCaja()).toBe(0);
    for (const e of espias) expect(e).not.toHaveBeenCalled();
    for (const e of espias) e.mockRestore();

    // Llega de otro teléfono un gasto con otro monto y sin espejo
    // enlazado (merge LWW): el motor lo aplica sinRegistrar y deja su
    // entrada en cambios (propagar 0). La huella cambia y se repara.
    await seguimiento.sinRegistrar(() =>
      db.gastos.put({
        id: 'g1',
        fecha: F,
        categoria: 'servicios',
        concepto: 'luz',
        monto: 45,
        metodoPago: 'efectivo',
        saleDeCaja: true,
        movId: null,
      })
    );
    await db.cambios.add({
      tabla: 'gastos',
      registroId: 'g1',
      tipo: 'put',
      ts: Date.now(),
      dispositivo: 'dev_otro',
      propagar: 0,
    });
    expect(await repararEspejosCaja()).toBe(1);
    expect((await db.movCaja.get('mc-gasto-g1')).monto).toBe(45);
    expect((await db.gastos.get('g1')).movId).toBe('mc-gasto-g1');
    // Y tras reparar, la huella nueva vuelve a saltar la lectura.
    const espias2 = ['gastos', 'fiados', 'movCaja'].map((t) => vi.spyOn(db[t], 'toArray'));
    expect(await repararEspejosCaja()).toBe(0);
    for (const e of espias2) expect(e).not.toHaveBeenCalled();
    for (const e of espias2) e.mockRestore();
  });
});
