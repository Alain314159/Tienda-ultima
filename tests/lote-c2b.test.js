/**
 * Tests del LOTE DE CORRECCIÓN C2b (compras / fiados / lotes / stock):
 * - P6: anularCompra revierte el lote y el asiento — la compra ya NO se
 *   borra en duro — con el guard E3 de período cerrado; los reportes
 *   (totales del store, libro diario, caja) ignoran las anuladas.
 * - P8: al anular un ítem y llegar el saldo a 0, el fiado queda pagado
 *   (antes seguía "pendiente" en "por cobrar" con saldo 0).
 * - M2: el costo de compra se guarda redondeado a 4 decimales (m()),
 *   al crear y al editar, igual que el resto de importes.
 * - P10: valorInventario excluye los lotes sin stock (incluidos los de
 *   stock negativo), coherente con valorLotesProducto.
 * - M3/E13: un solo épsilon de stock casi-cero; el badge de stock y el
 *   filtro "Stock bajo" coinciden siempre, incluido el caso sin
 *   stockMinimo.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';

import { db } from '../src/db';
import { m } from '../src/utils/numero';
import { ERROR_PERIODO_CERRADO } from '../src/utils/periodo';
import { generarAsientos } from '../src/services/libroDiario';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useFiadosStore } from '../src/stores/useFiadosStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import AppIcon from '../src/components/AppIcon.vue';
import ComprasView from '../src/views/ComprasView.vue';

const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();

async function montar() {
  const wrapper = mount(ComprasView, {
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
  await flushPromises();
  return wrapper;
}

async function esperar(cond, ms = 3000) {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}

async function seleccionarProducto(w, nombre) {
  const input = w.find('input[placeholder="Buscar producto..."]');
  await input.trigger('focus');
  await input.setValue(nombre);
  await flushPromises();
  const items = w.findAll('.drop-item');
  expect(items.length).toBeGreaterThan(0);
  await items[0].trigger('click');
  await flushPromises();
}

async function clickGuardar(w) {
  await w.find('button.btn.pri').trigger('click');
  await new Promise((r) => setTimeout(r, 150));
  await flushPromises();
}

async function cargarTodo() {
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useComprasStore().cargarCompras();
  await useCajaStore().cargarMovCaja();
}

beforeEach(async () => {
  await Promise.all([
    db.ventas.clear(),
    db.lotes.clear(),
    db.productos.clear(),
    db.fiados.clear(),
    db.movCaja.clear(),
    db.cierres.clear(),
    db.compras.clear(),
    db.gastos.clear(),
    db.ajustes.clear(),
    db.cambios.clear(),
    db.asientos.clear(),
  ]);
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  // Período actual desde hace 30 días: lo de hace 40 está cerrado.
  useConfigStore().cfg.periodoInicio = HACE(30);
  useConfigStore().cfg.capitalInicial = 1000;
});

// ============================================================
// P6: anularCompra
// ============================================================
describe('P6: anularCompra revierte lote y asiento (no borra en duro)', () => {
  async function sembrarCompra(fecha = new Date().toISOString(), vendida = 0) {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, archivado: false });
    await db.compras.put({
      id: 'c1',
      fecha,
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
      cantidadVendida: vendida,
      costo: 2,
      fecha,
    });
    await cargarTodo();
  }

  it('marca la compra anulada (con fechaAnulacion), borra su lote y el stock vuelve a 0', async () => {
    await sembrarCompra();
    const compras = useComprasStore();
    expect(compras.comprasTotal).toBe(20);
    expect(compras.comprasPeriodo).toBe(20);
    expect(useCajaStore().saldoCaja).toBe(980);

    await compras.anularCompra('c1', 'error de registro');

    // La compra sigue existiendo: queda como registro anulado
    expect(await db.compras.count()).toBe(1);
    const c = await db.compras.get('c1');
    expect(c.anulada).toBe(true);
    expect(c.fechaAnulacion).toBeTruthy();
    expect(compras.compras.find((x) => x.id === 'c1').anulada).toBe(true);
    // El lote se revierte entero y el stock vuelve a 0
    expect(await db.lotes.count()).toBe(0);
    expect(useLotesStore().stock('p1')).toBe(0);
    // Los totales ya no la cuentan
    expect(compras.comprasTotal).toBe(0);
    expect(compras.comprasPeriodo).toBe(0);
    expect(useCajaStore().saldoCaja).toBe(1000);
  });

  it('los reportes ignoran la anulada: el libro diario no genera su asiento', async () => {
    await sembrarCompra();
    await db.compras.put({
      id: 'c2',
      fecha: new Date().toISOString(),
      productoId: 'p1',
      productoNombre: 'Aceite',
      cantidad: 5,
      costo: 3,
      total: 15,
      anulada: false,
    });
    await useComprasStore().cargarCompras();

    const datos = async () => ({
      capitalInicial: 1000,
      ventas: await db.ventas.toArray(),
      compras: await db.compras.toArray(),
      gastos: [],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: [],
      lotes: await db.lotes.toArray(),
    });
    // Antes de anular, la compra SÍ genera asiento
    expect(generarAsientos(await datos()).some((a) => a.refTipo === 'compra' && a.refId === 'c1')).toBe(true);

    await useComprasStore().anularCompra('c1', 'error de registro');

    const asientos = generarAsientos(await datos());
    expect(asientos.some((a) => a.refTipo === 'compra' && a.refId === 'c1')).toBe(false);
    // La otra compra sigue generando el suyo
    expect(asientos.some((a) => a.refTipo === 'compra' && a.refId === 'c2')).toBe(true);
  });

  it('anularCompra rechaza una compra de período cerrado (E3) y no la marca', async () => {
    await sembrarCompra(HACE(40));
    const compras = useComprasStore();

    await expect(compras.anularCompra('c1', 'error de registro')).rejects.toThrow(ERROR_PERIODO_CERRADO);
    expect((await db.compras.get('c1')).anulada).not.toBe(true);
    expect(compras.compras.find((x) => x.id === 'c1').anulada).not.toBe(true);
    expect(await db.lotes.get('l1')).toBeTruthy();
    expect(useLotesStore().stock('p1')).toBe(10);
  });

  it('anularCompra rechaza si el lote ya tiene ventas registradas', async () => {
    await sembrarCompra(new Date().toISOString(), 3);
    const compras = useComprasStore();

    await expect(compras.anularCompra('c1', 'error de registro')).rejects.toThrow('No se puede anular');
    expect((await db.compras.get('c1')).anulada).not.toBe(true);
    expect((await db.lotes.get('l1')).cantidadVendida).toBe(3);
  });

  it('anular dos veces seguidas es idempotente', async () => {
    await sembrarCompra();
    const compras = useComprasStore();

    await compras.anularCompra('c1', 'error de registro');
    await expect(compras.anularCompra('c1', 'error de registro')).resolves.toBeUndefined();

    expect(await db.compras.count()).toBe(1);
    expect(await db.lotes.count()).toBe(0);
  });
});

// ============================================================
// P8: fiado saldado al anular un ítem
// ============================================================
describe('P8: al anular un ítem el fiado con saldo 0 queda pagado', () => {
  /** Venta fiada de 2 ítems ($20 + $10 = $30) con un abono ya cobrado. */
  async function sembrarVentaFiada(abonado) {
    await db.productos.put({ id: 'p1', nombre: 'Leche', precio: 20, archivado: false });
    await db.productos.put({ id: 'p2', nombre: 'Pan', precio: 10, archivado: false });
    await db.ventas.put({
      id: 'v1',
      fecha: new Date().toISOString(),
      items: [
        { productoId: 'p1', nombre: 'Leche', cantidad: 1, precio: 20, costo: 10, ganancia: 10, lotesUsados: [] },
        { productoId: 'p2', nombre: 'Pan', cantidad: 1, precio: 10, costo: 5, ganancia: 5, lotesUsados: [] },
      ],
      total: 30,
      ganancia: 15,
      anulada: false,
    });
    await db.fiados.put({
      id: 'f1',
      ventaId: 'v1',
      cliente: 'Juan',
      total: 30,
      abonado,
      saldoPendiente: m(30 - abonado),
      fechaVenta: new Date().toISOString(),
      fechaVencimiento: null,
      estado: 'pendiente',
      abonos: abonado > 0 ? [{ id: 'ab1', fecha: new Date().toISOString(), monto: abonado }] : [],
      actualizadoEn: Date.now(),
    });
    await useVentasStore().cargarVentas();
    await useFiadosStore().cargarFiados();
  }

  it('saldo llega a 0 → estado pagado y sale de pendientes', async () => {
    await sembrarVentaFiada(20);
    // Anular el ítem de $10: total 30 → 20, abonado 20 → saldo 0
    await useVentasStore().anularProductoEnVenta('v1', 1, 'producto dañado');

    const f = await db.fiados.get('f1');
    expect(f.total).toBe(20);
    expect(f.abonado).toBe(20);
    expect(f.saldoPendiente).toBe(0);
    expect(f.estado).toBe('pagado');
    expect(useFiadosStore().fiadosPendientes).toHaveLength(0);
    expect(useFiadosStore().fiadosPagados).toHaveLength(1);
    expect(useFiadosStore().totalPorCobrar).toBe(0);
  });

  it('saldo sigue > 0 → el fiado sigue pendiente con el saldo nuevo', async () => {
    await sembrarVentaFiada(10);
    // Anular el ítem de $10: total 30 → 20, abonado 10 → saldo 10
    await useVentasStore().anularProductoEnVenta('v1', 1, 'producto dañado');

    const f = await db.fiados.get('f1');
    expect(f.total).toBe(20);
    expect(f.abonado).toBe(10);
    expect(f.saldoPendiente).toBe(10);
    expect(f.estado).toBe('pendiente');
    expect(useFiadosStore().fiadosPendientes).toHaveLength(1);
    expect(useFiadosStore().totalPorCobrar).toBe(10);
  });
});

// ============================================================
// M2: costo de compra con m() (4 decimales)
// ============================================================
describe('M2: el costo de compra se guarda con m() (4 decimales)', () => {
  it('al crear: costo 2.123456 → 2.1235 en compra y lote', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und', archivado: false });
    await cargarTodo();

    const w = await montar();
    await seleccionarProducto(w, 'aceite');
    await w.find('input[placeholder="Cantidad"]').setValue('10');
    await w.find('input[placeholder="Costo por unidad"]').setValue('2.123456');
    await flushPromises();
    await clickGuardar(w);
    await esperar(() => useComprasStore().compras.length === 1);

    const c = (await db.compras.toArray())[0];
    expect(c.costo).toBe(2.1235);
    expect(c.total).toBe(m(10 * 2.1235));
    const l = (await db.lotes.toArray())[0];
    expect(l.costo).toBe(2.1235);
    w.unmount();
  });

  it('al editar: costo 3.123456 → 3.1235 en compra y lote', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, unidad: 'und', archivado: false });
    await db.compras.put({
      id: 'c1',
      fecha: new Date().toISOString(),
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
      fecha: new Date().toISOString(),
    });
    await cargarTodo();

    const w = await montar();
    await w.find('button[aria-label^="Editar"]').trigger('click');
    await flushPromises();
    await w.find('input[placeholder="Costo por unidad"]').setValue('3.123456');
    await flushPromises();
    await clickGuardar(w);
    await esperar(() => useComprasStore().compras[0]?.costo === 3.1235);

    const c = await db.compras.get('c1');
    expect(c.costo).toBe(3.1235);
    expect(c.total).toBe(m(10 * 3.1235));
    expect((await db.lotes.get('l1')).costo).toBe(3.1235);
    w.unmount();
  });
});

// ============================================================
// P10: valorInventario coherente con valorLotesProducto
// ============================================================
describe('P10: valorInventario excluye lotes sin stock (incluidos negativos)', () => {
  it('lote negativo y lote agotado no valen nada; la suma por producto coincide con el total', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, archivado: false });
    await db.productos.put({ id: 'p2', nombre: 'Arroz', precio: 100, archivado: false });
    await db.lotes.bulkPut([
      { id: 'l1', productoId: 'p1', cantidadInicial: 10, cantidadVendida: 0, costo: 2, fecha: '2026-10-01' },
      // Stock negativo: se vendieron 5 de 3 (ajuste/venta con stock viejo)
      { id: 'l2', productoId: 'p1', cantidadInicial: 3, cantidadVendida: 5, costo: 5, fecha: '2026-10-02' },
      // Agotado: no vale nada
      { id: 'l3', productoId: 'p1', cantidadInicial: 5, cantidadVendida: 5, costo: 100, fecha: '2026-10-03' },
      { id: 'l4', productoId: 'p2', cantidadInicial: 4, cantidadVendida: 1, costo: 10, fecha: '2026-10-01' },
    ]);
    const lotes = useLotesStore();
    await lotes.cargarLotes();

    // Antes del fix: 20 − 10 + 0 + 30 = 40 (el negativo restaba)
    expect(lotes.valorInventario).toBe(50);
    expect(lotes.valorLotesProducto('p1')).toBe(20);
    expect(lotes.valorLotesProducto('p2')).toBe(30);
    // Coherencia: la suma por producto es el total
    expect(lotes.valorLotesProducto('p1') + lotes.valorLotesProducto('p2')).toBe(lotes.valorInventario);
    // Los lotes sin stock no son "activos"
    expect(lotes.lotesActivos.map((l) => l.id).sort()).toEqual(['l1', 'l4']);
    expect(lotes.lotesDeProducto('p1').map((l) => l.id)).toEqual(['l1']);
  });
});

// ============================================================
// M3/E13: un solo épsilon; badge y filtro coinciden
// ============================================================
describe('M3/E13: badge de stock y filtro "Stock bajo" coinciden (épsilon único)', () => {
  async function sembrar() {
    await db.productos.bulkPut([
      { id: 'p1', nombre: 'Aceite', precio: 200, archivado: false }, // SIN stockMinimo
      { id: 'p2', nombre: 'Arroz', precio: 100, stockMinimo: 0, archivado: false }, // 0 = no avisar
      { id: 'p3', nombre: 'Pan', precio: 50, stockMinimo: 5, archivado: false },
      { id: 'p4', nombre: 'Leche', precio: 80, archivado: false }, // resto casi-cero
      { id: 'p5', nombre: 'Azúcar', precio: 60, archivado: false }, // sin lotes: stock 0
    ]);
    await db.lotes.bulkPut([
      { id: 'l1', productoId: 'p1', cantidadInicial: 3, cantidadVendida: 0, costo: 2, fecha: '2026-10-01' },
      { id: 'l2', productoId: 'p2', cantidadInicial: 3, cantidadVendida: 0, costo: 2, fecha: '2026-10-01' },
      { id: 'l3', productoId: 'p3', cantidadInicial: 3, cantidadVendida: 0, costo: 2, fecha: '2026-10-01' },
      { id: 'l4', productoId: 'p4', cantidadInicial: 0.0005, cantidadVendida: 0, costo: 1, fecha: '2026-10-01' },
    ]);
    await cargarTodo();
  }

  it('sin stockMinimo y stock 3: badge BAJO (antes OK) y el filtro lo incluye', async () => {
    await sembrar();
    const prods = useProductosStore();

    // E13: antes el badge usaba n(stockMinimo) = 0 y decía OK
    expect(prods.badgeStock(prods.productos.find((p) => p.id === 'p1'))).toBe('low');
    expect(prods.txtBadge(prods.productos.find((p) => p.id === 'p1'))).toBe('BAJO');
    useUIStore().setFiltroStock('bajos');
    expect(prods.productosFiltrados.map((p) => p.id)).toContain('p1');
  });

  it('stockMinimo 0 ("no avisar") y stock 3: badge OK y el filtro lo excluye', async () => {
    await sembrar();
    const prods = useProductosStore();

    expect(prods.badgeStock(prods.productos.find((p) => p.id === 'p2'))).toBe('ok');
    expect(prods.txtBadge(prods.productos.find((p) => p.id === 'p2'))).toBe('OK');
    useUIStore().setFiltroStock('bajos');
    expect(prods.productosFiltrados.map((p) => p.id)).not.toContain('p2');
  });

  it('resto casi-cero (0.0005): badge AGOTADO y el filtro "agotados" lo incluye', async () => {
    await sembrar();
    const prods = useProductosStore();

    expect(prods.badgeStock(prods.productos.find((p) => p.id === 'p4'))).toBe('out');
    expect(prods.txtBadge(prods.productos.find((p) => p.id === 'p4'))).toBe('AGOTADO');
    useUIStore().setFiltroStock('agotados');
    expect(prods.productosFiltrados.map((p) => p.id).sort()).toEqual(['p4', 'p5']);
    useUIStore().setFiltroStock('con-existencia');
    expect(prods.productosFiltrados.map((p) => p.id).sort()).toEqual(['p1', 'p2', 'p3']);
  });

  it('badge y filtro coinciden para TODOS los productos (bajos y agotados)', async () => {
    await sembrar();
    const prods = useProductosStore();

    for (const filtro of ['bajos', 'agotados']) {
      useUIStore().setFiltroStock(filtro);
      const enFiltro = new Set(prods.productosFiltrados.map((p) => p.id));
      for (const p of prods.prodsActivos) {
        const badge = prods.badgeStock(p);
        if (filtro === 'bajos') expect(enFiltro.has(p.id)).toBe(badge === 'low');
        if (filtro === 'agotados') expect(enFiltro.has(p.id)).toBe(badge === 'out');
      }
    }
    // Los getters agregados usan la misma regla
    expect(prods.productosBajoStock.map((p) => p.id).sort()).toEqual(['p1', 'p3']);
    expect(prods.productosAgotados.map((p) => p.id).sort()).toEqual(['p4', 'p5']);
  });
});
