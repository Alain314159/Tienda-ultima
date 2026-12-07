/**
 * Tests de devoluciones de cliente (#1, segundo informe de mercado, lote N3):
 * - devolución total: stock de vuelta, caja baja, venta marcada 'total',
 *   movCaja de salida y asientos que revierten ingreso y costo (sin duplicar
 *   el espejo de caja como ajuste).
 * - devolución parcial: estado 'parcial', cantidadDevuelta por ítem y
 *   segunda devolución del resto hasta completar.
 * - FIFO al revés con varios lotes: la devolución parcial restaura
 *   primero el último lote consumido.
 * - validaciones: más de lo vendido, sin motivo, venta anulada, venta
 *   fiada y venta ya devuelta del todo se rechazan en voz alta.
 * - marcarVentaDevuelta (la única función en useVentasStore) sola.
 * - libro incremental por refs = regeneración completa.
 * - respaldo/export incluye devoluciones y la validación las comprueba.
 * - rendimiento: devolución de 25 ítems con FIFO inverso.
 * - vista: lista las ventas en efectivo y pide motivo antes de registrar.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { balanceGeneral, CUENTAS, regenerarAsientos, regenerarAsientosPorRefs } from '../src/services/libroDiario';
import { registrarDevolucion, lotesADevolver, estadoDevolucionDe, devolvibleDe } from '../src/services/devoluciones';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useDevolucionesStore } from '../src/stores/useDevolucionesStore';
import { useCobro } from '../src/composables/useCobro';
import { useUIStore } from '../src/stores/useUIStore';
import { datosDeStores } from '../src/stores/exportar';
import { validarEsquema } from '../src/stores/backup/validarEsquema';
import AppIcon from '../src/components/AppIcon.vue';
import DevolucionesView from '../src/views/DevolucionesView.vue';

const AHORA = () => new Date().toISOString();

async function semillarProducto(id = 'p_1', precio = 15, costo = 10, stock = 10) {
  await db.productos.put({ id, nombre: 'Refresco ' + id, precio, archivado: false });
  await db.lotes.put({
    id: 'l_' + id,
    productoId: id,
    cantidadInicial: stock,
    cantidadVendida: 0,
    costo,
    fecha: AHORA(),
  });
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
}

/** Vende `cant` uds. de p_1 en efectivo (precio 15, costo 10). Devuelve la venta. */
async function venderEfectivo(cant = 2) {
  await semillarProducto();
  const ventas = useVentasStore();
  ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco p_1', cant, precio: 15, unidad: 'u' }];
  useUIStore().cobroAbierto = true;
  const { procesarVenta } = useCobro();
  await procesarVenta();
  await ventas.cargarVentas();
  const ventasGuardadas = await db.ventas.toArray();
  return ventasGuardadas[ventasGuardadas.length - 1];
}

async function stockDe(productoId) {
  const lotes = await db.lotes.where('productoId').equals(productoId).toArray();
  return lotes.reduce((s, l) => s + (l.cantidadInicial - l.cantidadVendida), 0);
}

async function libroActual() {
  await regenerarAsientos();
  return db.asientos.toArray();
}

function asientoPorId(asientos, id) {
  return asientos.find((a) => a.id === id);
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.devoluciones.clear(),
    db.movCaja.clear(),
    db.asientos.clear(),
    db.cambios.clear(),
    db.config.clear(),
  ]);
});

describe('devolución total', () => {
  it('stock de vuelta, caja baja, venta marcada total y libro revierte ingreso y costo', async () => {
    const venta = await venderEfectivo(2);
    expect(venta.total).toBe(30);
    expect(useCajaStore().saldoCaja).toBe(30);
    expect(await stockDe('p_1')).toBe(8);

    const dev = await registrarDevolucion({
      ventaId: venta.id,
      items: [{ itemIndex: 0, cantidad: 2 }],
      motivo: 'Producto defectuoso',
    });

    expect(dev.monto).toBe(30);
    expect(dev.costoDevuelto).toBe(20);
    expect(dev.motivo).toBe('Producto defectuoso');
    expect(dev.realizadoPor).toBe('jefe');
    expect(dev.movId).toBeTruthy();

    // Stock de vuelta a los lotes.
    expect(await stockDe('p_1')).toBe(10);
    // El dinero salió de la caja (movCaja de salida).
    expect(useCajaStore().saldoCaja).toBe(0);
    const mov = await db.movCaja.get(dev.movId);
    expect(mov.tipo).toBe('egreso');
    expect(mov.monto).toBe(30);
    expect(mov.concepto.startsWith('Devolución: ')).toBe(true);
    // Venta marcada devuelta total (su total y su ganancia NO cambian).
    const ventaDB = await db.ventas.get(venta.id);
    expect(ventaDB.estadoDevolucion).toBe('total');
    expect(ventaDB.total).toBe(30);
    expect(ventaDB.ganancia).toBe(10);
    expect(ventaDB.items[0].cantidadDevuelta).toBe(2);
    expect(ventaDB.anulada).not.toBe(true);

    // Libro diario: la devolución revierte el ingreso (debe Ingresos,
    // haber Caja) y el costo (debe Inventario, haber Costo de ventas).
    const asientos = await libroActual();
    const devAsiento = asientoPorId(asientos, 'devolucion:' + dev.id);
    expect(devAsiento).toBeDefined();
    expect(devAsiento.cuentaDebe).toBe(CUENTAS.INGRESOS);
    expect(devAsiento.cuentaHaber).toBe(CUENTAS.CAJA);
    expect(devAsiento.monto).toBe(30);
    const costoAsiento = asientoPorId(asientos, 'devolucionCosto:' + dev.id);
    expect(costoAsiento).toBeDefined();
    expect(costoAsiento.cuentaDebe).toBe(CUENTAS.INVENTARIO);
    expect(costoAsiento.cuentaHaber).toBe(CUENTAS.COSTO);
    expect(costoAsiento.monto).toBe(20);
    // El espejo de caja NO genera además un ajuste de caja (sin duplicar).
    expect(asientoPorId(asientos, 'ajusteCaja:' + dev.movId)).toBeUndefined();
    // Balance: la venta y su devolución se cancelan; cuadra.
    const bg = balanceGeneral(asientos);
    expect(bg.caja).toBe(0);
    expect(bg.inventario).toBe(0);
    expect(bg.resultado).toBe(0);
    expect(bg.cuadra).toBe(true);
  });

  it('el historial del store guarda quién, qué, cuánto y por qué', async () => {
    const venta = await venderEfectivo(2);
    await useDevolucionesStore().registrar({
      ventaId: venta.id,
      items: [{ itemIndex: 0, cantidad: 2 }],
      motivo: 'No era lo que buscaba',
      realizadoPor: 'jefe',
    });
    const store = useDevolucionesStore();
    await store.cargarDevoluciones();
    expect(store.devoluciones.length).toBe(1);
    expect(store.totalDevuelto).toBe(30);
    expect(store.devolucionesDeVenta(venta.id).length).toBe(1);
  });
});

describe('devolución parcial', () => {
  it('estado parcial, luego el resto hasta total', async () => {
    const venta = await venderEfectivo(4);
    expect(useCajaStore().saldoCaja).toBe(60);

    await registrarDevolucion({
      ventaId: venta.id,
      items: [{ itemIndex: 0, cantidad: 1 }],
      motivo: 'Talla equivocada',
    });
    let ventaDB = await db.ventas.get(venta.id);
    expect(ventaDB.estadoDevolucion).toBe('parcial');
    expect(ventaDB.items[0].cantidadDevuelta).toBe(1);
    expect(useCajaStore().saldoCaja).toBe(45);
    expect(await stockDe('p_1')).toBe(7);

    await registrarDevolucion({ ventaId: venta.id, items: [{ itemIndex: 0, cantidad: 3 }], motivo: 'Se arrepintió' });
    ventaDB = await db.ventas.get(venta.id);
    expect(ventaDB.estadoDevolucion).toBe('total');
    expect(ventaDB.items[0].cantidadDevuelta).toBe(4);
    expect(useCajaStore().saldoCaja).toBe(0);
    expect(await stockDe('p_1')).toBe(10);
    expect((await db.devoluciones.toArray()).length).toBe(2);
  });
});

describe('FIFO al revés', () => {
  it('la devolución parcial restaura primero el último lote consumido', async () => {
    await db.productos.put({ id: 'p_1', nombre: 'Refresco p_1', precio: 15, archivado: false });
    // Lote viejo (costo 10, 2 uds.) y lote nuevo (costo 12, 2 uds.).
    await db.lotes.put({
      id: 'l_viejo',
      productoId: 'p_1',
      cantidadInicial: 2,
      cantidadVendida: 0,
      costo: 10,
      fecha: '2026-12-01T10:00:00.000Z',
    });
    await db.lotes.put({
      id: 'l_nuevo',
      productoId: 'p_1',
      cantidadInicial: 2,
      cantidadVendida: 0,
      costo: 12,
      fecha: '2026-12-06T10:00:00.000Z',
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();

    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco p_1', cant: 3, precio: 15, unidad: 'u' }];
    useUIStore().cobroAbierto = true;
    await useCobro().procesarVenta();
    const venta = (await db.ventas.toArray())[0];
    // La venta consumió FIFO: 2 del viejo + 1 del nuevo.
    expect((await db.lotes.get('l_viejo')).cantidadVendida).toBe(2);
    expect((await db.lotes.get('l_nuevo')).cantidadVendida).toBe(1);
    expect(venta.items[0].lotesUsados).toEqual([
      { loteId: 'l_viejo', cantidad: 2, costo: 10 },
      { loteId: 'l_nuevo', cantidad: 1, costo: 12 },
    ]);

    // Devolver 2: lo contrario del FIFO — 1 del nuevo + 1 del viejo.
    const usos = lotesADevolver(venta.items[0], 2, await db.lotes.toArray());
    expect(usos).toEqual([
      { loteId: 'l_nuevo', cantidad: 1, costo: 12 },
      { loteId: 'l_viejo', cantidad: 1, costo: 10 },
    ]);
    await registrarDevolucion({
      ventaId: venta.id,
      items: [{ itemIndex: 0, cantidad: 2 }],
      motivo: 'Producto defectuoso',
    });
    expect((await db.lotes.get('l_viejo')).cantidadVendida).toBe(1);
    expect((await db.lotes.get('l_nuevo')).cantidadVendida).toBe(0);
    // El costo devuelto es el unitario medio del ítem (m(32/3) = 10.6667) × 2.
    const dev = (await db.devoluciones.toArray())[0];
    expect(dev.costoDevuelto).toBe(21.3334);
  });
});

describe('validaciones', () => {
  it('devolver más de lo vendido se rechaza', async () => {
    const venta = await venderEfectivo(2);
    await expect(
      registrarDevolucion({ ventaId: venta.id, items: [{ itemIndex: 0, cantidad: 3 }], motivo: 'Otro' })
    ).rejects.toThrow('solo quedan 2 por devolver');
    expect(await db.devoluciones.count()).toBe(0);
    expect(await stockDe('p_1')).toBe(8);
    expect(useCajaStore().saldoCaja).toBe(30);
  });

  it('sin motivo se rechaza', async () => {
    const venta = await venderEfectivo(2);
    await expect(
      registrarDevolucion({ ventaId: venta.id, items: [{ itemIndex: 0, cantidad: 1 }], motivo: '   ' })
    ).rejects.toThrow('motivo');
    expect(await db.devoluciones.count()).toBe(0);
  });

  it('una venta ya devuelta del todo no admite otra devolución', async () => {
    const venta = await venderEfectivo(1);
    await registrarDevolucion({ ventaId: venta.id, items: [{ itemIndex: 0, cantidad: 1 }], motivo: 'Otro' });
    await expect(
      registrarDevolucion({ ventaId: venta.id, items: [{ itemIndex: 0, cantidad: 1 }], motivo: 'Otro' })
    ).rejects.toThrow('ya está devuelta por completo');
  });

  it('una venta anulada no se puede devolver', async () => {
    const venta = await venderEfectivo(2);
    await useVentasStore().anularVenta(venta.id, 'Cliente se arrepintió');
    await expect(
      registrarDevolucion({ ventaId: venta.id, items: [{ itemIndex: 0, cantidad: 1 }], motivo: 'Otro' })
    ).rejects.toThrow('anulada');
  });

  it('una venta fiada no se puede devolver (su dinero no está en caja)', async () => {
    await semillarProducto();
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco p_1', cant: 2, precio: 15, unidad: 'u' }];
    useUIStore().cobroAbierto = true;
    const { procesarVenta, cobroModal } = useCobro();
    cobroModal.metodoPago = 'fiado';
    cobroModal.clienteId = 'c_1';
    cobroModal.clienteNombre = 'Juan Pérez';
    await procesarVenta();
    const venta = (await db.ventas.toArray())[0];
    await expect(
      registrarDevolucion({ ventaId: venta.id, items: [{ itemIndex: 0, cantidad: 1 }], motivo: 'Otro' })
    ).rejects.toThrow('efectivo');
  });
});

describe('marcarVentaDevuelta (useVentasStore)', () => {
  it('recalcula el estado desde los ítems y deja total y ganancia intactos', async () => {
    const venta = await venderEfectivo(4);
    const store = useVentasStore();
    expect(await store.marcarVentaDevuelta(venta.id, [{ indice: 0, cantidad: 2 }])).toBe('parcial');
    let v = await db.ventas.get(venta.id);
    expect(v.estadoDevolucion).toBe('parcial');
    expect(v.items[0].cantidadDevuelta).toBe(2);
    expect(v.total).toBe(60);
    expect(await store.marcarVentaDevuelta(venta.id, [{ indice: 0, cantidad: 2 }])).toBe('total');
    v = await db.ventas.get(venta.id);
    expect(v.estadoDevolucion).toBe('total');
  });

  it('estadoDevolucionDe / devolvibleDe son puros y no cuentan anulados', () => {
    const venta = {
      id: 'v',
      fecha: AHORA(),
      items: [
        { productoId: 'a', nombre: 'A', cantidad: 2, precio: 10, costo: 10, ganancia: 10, cantidadDevuelta: 2 },
        { productoId: 'b', nombre: 'B', cantidad: 1, precio: 10, costo: 10, ganancia: 0, anulado: true },
      ],
      total: 30,
      ganancia: 10,
    };
    expect(estadoDevolucionDe(venta)).toBe('total');
    expect(devolvibleDe(venta.items[1])).toBe(0);
    expect(devolvibleDe({ ...venta.items[0], cantidadDevuelta: 1 })).toBe(1);
  });
});

describe('libro diario incremental', () => {
  it('regenerar solo los refs de la devolución da el mismo libro que la completa', async () => {
    const venta = await venderEfectivo(2);
    const dev = await registrarDevolucion({
      ventaId: venta.id,
      items: [{ itemIndex: 0, cantidad: 1 }],
      motivo: 'Talla equivocada',
    });
    const completa = await libroActual();
    // Borrar y regenerar solo por refs: tiene que quedar idéntico.
    await db.asientos.clear();
    await regenerarAsientosPorRefs([
      { tabla: 'ventas', id: venta.id },
      { tabla: 'movCaja', id: dev.movId },
      { tabla: 'devoluciones', id: dev.id },
    ]);
    const incremental = await db.asientos.toArray();
    const ids = (arr) => arr.map((a) => a.id).sort();
    expect(ids(incremental)).toEqual(ids(completa));
    expect(balanceGeneral(incremental).cuadra).toBe(true);
  });
});

describe('respaldo', () => {
  it('el export incluye devoluciones y la validación las comprueba', async () => {
    const venta = await venderEfectivo(1);
    await registrarDevolucion({ ventaId: venta.id, items: [{ itemIndex: 0, cantidad: 1 }], motivo: 'Otro' });
    const datos = await datosDeStores();
    expect(datos.devoluciones.length).toBe(1);
    expect(datos.devoluciones[0].ventaId).toBe(venta.id);
    expect(validarEsquema(datos).ok).toBe(true);
    // Una devolución incoherente (monto distinto de sus líneas) se rechaza.
    const roto = { ...datos, devoluciones: [{ ...datos.devoluciones[0], monto: 999 }] };
    expect(validarEsquema(roto).ok).toBe(false);
  });
});

describe('rendimiento', () => {
  it('devolver 25 ítems (50 lotes, FIFO inverso) es rápido', async () => {
    // 25 productos × 2 lotes; se venden 3 de cada uno y se devuelven 2.
    for (let i = 0; i < 25; i++) {
      const id = 'p_' + i;
      await db.productos.put({ id, nombre: 'Prod ' + i, precio: 20, archivado: false });
      await db.lotes.put({
        id: 'l_' + i + '_a',
        productoId: id,
        cantidadInicial: 5,
        cantidadVendida: 0,
        costo: 10,
        fecha: '2026-12-01T10:00:00.000Z',
      });
      await db.lotes.put({
        id: 'l_' + i + '_b',
        productoId: id,
        cantidadInicial: 5,
        cantidadVendida: 0,
        costo: 12,
        fecha: '2026-12-06T10:00:00.000Z',
      });
    }
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const ventas = useVentasStore();
    ventas.carrito = Array.from({ length: 25 }, (_, i) => ({
      productoId: 'p_' + i,
      nombre: 'Prod ' + i,
      cant: 3,
      precio: 20,
      unidad: 'u',
    }));
    useUIStore().cobroAbierto = true;
    await useCobro().procesarVenta();
    const venta = (await db.ventas.toArray())[0];
    expect(venta.items.length).toBe(25);

    const inicio = performance.now();
    await registrarDevolucion({
      ventaId: venta.id,
      items: venta.items.map((_, idx) => ({ itemIndex: idx, cantidad: 2 })),
      motivo: 'Devolución masiva de prueba',
    });
    const ms = performance.now() - inicio;
    console.log('rendimiento devolución 25 ítems / 50 lotes: ' + ms.toFixed(1) + ' ms');
    expect(ms).toBeLessThan(2000);

    // Correcto además de rápido: cada producto recupera 2 uds. y la
    // caja baja 25 × 2 × 20 = 1000.
    for (let i = 0; i < 25; i++) {
      expect(await stockDe('p_' + i)).toBe(9);
    }
    expect(useCajaStore().saldoCaja).toBe(500);
    const ventaDB = await db.ventas.get(venta.id);
    expect(ventaDB.estadoDevolucion).toBe('parcial');
  });
});

describe('vista DevolucionesView', () => {
  async function montar() {
    const wrapper = mount(DevolucionesView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    return wrapper;
  }

  it('lista las ventas en efectivo y pide motivo antes de registrar', async () => {
    const venta = await venderEfectivo(2);
    const w = await montar();
    expect(w.text()).toContain('Devoluciones');
    expect(w.text()).toContain('Refresco p_1');
    // Elegir la venta y poner cantidad a devolver sin motivo: el botón
    // sigue deshabilitado.
    await w.find('.item').trigger('click');
    await flushPromises();
    const input = w.find('#dev-cant-0');
    expect(input.exists()).toBe(true);
    await input.setValue('1');
    await flushPromises();
    const boton = w.findAll('button.btn.pri').find((b) => b.text().includes('Registrar devolución'));
    expect(boton.attributes('disabled')).toBeDefined();
    // Con motivo, el botón se habilita y registra.
    await w.find('#dev-motivo').setValue('Producto defectuoso');
    await flushPromises();
    expect(boton.attributes('disabled')).toBeUndefined();
    await boton.trigger('click');
    await flushPromises();
    // La confirmación es el modal global (ui.confirmar): en el test se
    // acepta llamando a okConfirm() directamente.
    useUIStore().okConfirm();
    // La transacción Dexie es asíncrona: esperar a que la BD la vea.
    await vi.waitFor(async () => {
      expect(await db.devoluciones.count()).toBe(1);
    });
    expect((await db.ventas.get(venta.id)).estadoDevolucion).toBe('parcial');
  });
});
