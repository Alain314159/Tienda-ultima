/**
 * Venta por fracción/peso (oleada calma): la cantidad fraccionaria solo
 * vale donde el producto se vende por peso (o venta rápida, sin stock);
 * en el resto es entera y ningún camino (carrito, cobro, devolución,
 * cambio) puede colar media unidad ni una cantidad fuera de la malla
 * de 4 decimales que usa FIFO. Dinero: FIFO entre lotes, ganancia,
 * fiado, anulación y devolución parcial con fracciones exactas.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useCobro } from '../src/composables/useCobro';

const HOY = new Date().toISOString();
const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();

/** Arroz por peso a 10/lb; dos lotes: 0.3 lb a costo 4 y 2 lb a costo 6. */
async function sembrarArroz() {
  await db.productos.put({ id: 'p_arroz', nombre: 'Arroz', precio: 10, unidad: 'lb', porPeso: true, archivado: false });
  await db.lotes.bulkPut([
    { id: 'l1', productoId: 'p_arroz', cantidadInicial: 0.3, cantidadVendida: 0, costo: 4, fecha: HACE(2) },
    { id: 'l2', productoId: 'p_arroz', cantidadInicial: 2, cantidadVendida: 0, costo: 6, fecha: HACE(1) },
  ]);
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
}

async function sembrarLeche() {
  await db.productos.put({ id: 'p_leche', nombre: 'Leche', precio: 10, unidad: 'und', archivado: false });
  await db.lotes.put({
    id: 'l_leche',
    productoId: 'p_leche',
    cantidadInicial: 100,
    cantidadVendida: 0,
    costo: 5,
    fecha: HOY,
  });
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.config.clear(),
    db.fiados.clear(),
    db.clientes.clear(),
    db.movCaja.clear(),
    db.cambios.clear(),
  ]);
  setActivePinia(createPinia());
});

describe('cantidad fraccionaria: solo donde toca', () => {
  it('validarCant: 1.5 en producto por unidades queda en 1; en por peso y venta rápida vale', async () => {
    await sembrarArroz();
    await sembrarLeche();
    const ventas = useVentasStore();
    const prods = useProductosStore();
    ventas.agregarCarrito(prods.productos.find((p) => p.id === 'p_leche'));
    const leche = ventas.carrito[0];
    ventas.actualizarCantidadInput(leche, '1.5');
    ventas.validarCant(leche);
    expect(leche.cant).toBe('1');

    ventas.agregarVentaRapida('Media libra de queso', 50, 30);
    const rapida = ventas.carrito[0];
    ventas.actualizarCantidadInput(rapida, '0.5');
    ventas.validarCant(rapida);
    expect(rapida.cant).toBe('0.5');
  });

  it('validarCant por peso: coma decimal vale y lo que redondea a 0 no queda en 0', async () => {
    await sembrarArroz();
    const ventas = useVentasStore();
    ventas.agregarCarrito(useProductosStore().productos[0]);
    const item = ventas.carrito[0];
    ventas.actualizarCantidadInput(item, '0,25');
    ventas.validarCant(item);
    expect(item.cant).toBe('0.25');
    ventas.actualizarCantidadInput(item, '0.00001');
    ventas.validarCant(item);
    expect(item.cant).toBe('0.5');
  });

  it('cambiarCant: bajar desde 0.25 no sube a 0.5', async () => {
    await sembrarArroz();
    const ventas = useVentasStore();
    ventas.agregarCarrito(useProductosStore().productos[0]);
    const item = ventas.carrito[0];
    ventas.actualizarCantidadInput(item, '0.25');
    ventas.validarCant(item);
    ventas.cambiarCant(item, -1);
    expect(item.cant).toBe('0.25');
    ventas.cambiarCant(item, 1);
    expect(item.cant).toBe('0.75');
  });

  it('guardarProducto por peso sin unidad deja lb (precio por libra, no por nada)', async () => {
    const prods = useProductosStore();
    await prods.guardarProducto({ nombre: 'Frijoles', precio: 40, porPeso: true });
    const f = prods.productos.find((p) => p.nombre === 'Frijoles');
    expect(f.porPeso).toBe(true);
    expect(f.unidad).toBe('lb');
  });
});

describe('dinero con fracciones', () => {
  it('cobro 0.5 lb entre dos lotes: FIFO, total, ganancia y stock exactos', async () => {
    await sembrarArroz();
    const ventas = useVentasStore();
    ventas.agregarCarrito(useProductosStore().productos[0]); // 0.5 lb
    const { procesarVenta } = useCobro();
    await procesarVenta();
    const [v] = await db.ventas.toArray();
    expect(v.total).toBe(5);
    // Costo FIFO: 0.3×4 + 0.2×6 = 2.4; ganancia 5 − 2.4 = 2.6
    expect(v.items[0].costo).toBe(2.4);
    expect(v.ganancia).toBe(2.6);
    expect(v.items[0].lotesUsados).toEqual([
      { loteId: 'l1', cantidad: 0.3, costo: 4 },
      { loteId: 'l2', cantidad: 0.2, costo: 6 },
    ]);
    expect((await db.lotes.get('l1')).cantidadVendida).toBe(0.3);
    expect((await db.lotes.get('l2')).cantidadVendida).toBe(0.2);
    expect(useLotesStore().stock('p_arroz')).toBe(1.8);
  });

  it('cobro sin pasar por validarCant: la cantidad se guarda en la malla FIFO (0.123456 → 0.1235)', async () => {
    await sembrarArroz();
    const ventas = useVentasStore();
    ventas.agregarCarrito(useProductosStore().productos[0]);
    ventas.carrito[0].cant = '0.123456';
    const { procesarVenta } = useCobro();
    await procesarVenta();
    const [v] = await db.ventas.toArray();
    expect(v.items[0].cantidad).toBe(0.1235);
    const sumaLotes = v.items[0].lotesUsados.reduce((s, u) => s + u.cantidad, 0);
    expect(sumaLotes).toBeCloseTo(0.1235, 9);
    expect(v.total).toBe(1.235);
  });

  it('cobro rechaza media unidad de un producto por unidades y no guarda nada', async () => {
    await sembrarLeche();
    const ventas = useVentasStore();
    ventas.agregarCarrito(useProductosStore().productos[0]);
    ventas.carrito[0].cant = '1.5';
    const { procesarVenta } = useCobro();
    await procesarVenta();
    expect(await db.ventas.count()).toBe(0);
    expect((await db.lotes.get('l_leche')).cantidadVendida).toBe(0);
  });

  it('fiado de 0.25 lb y anulación: deuda exacta y stock restaurado al lote', async () => {
    await sembrarArroz();
    const ventas = useVentasStore();
    ventas.agregarCarrito(useProductosStore().productos[0]);
    ventas.actualizarCantidadInput(ventas.carrito[0], '0.25');
    ventas.validarCant(ventas.carrito[0]);
    const { procesarVenta, cobroModal } = useCobro();
    cobroModal.metodoPago = 'fiado';
    cobroModal.clienteNuevoNombre = 'María';
    await procesarVenta();
    const [v] = await db.ventas.toArray();
    expect(v.total).toBe(2.5);
    const [fiado] = await db.fiados.toArray();
    expect(fiado.total).toBe(2.5);
    expect(fiado.saldoPendiente).toBe(2.5);
    expect((await db.lotes.get('l1')).cantidadVendida).toBe(0.25);

    await ventas.cargarVentas();
    await ventas.anularVenta(v.id, 'error de registro');
    expect((await db.lotes.get('l1')).cantidadVendida).toBe(0);
    expect(await db.fiados.count()).toBe(0);
  });

  it('devolución parcial de 0.2 lb sobre venta fiada de 0.5: deuda, stock y ganancia cuadran', async () => {
    await sembrarArroz();
    const ventas = useVentasStore();
    ventas.agregarCarrito(useProductosStore().productos[0]); // 0.5 lb, total 5
    const { procesarVenta, cobroModal } = useCobro();
    cobroModal.metodoPago = 'fiado';
    cobroModal.clienteNuevoNombre = 'María';
    await procesarVenta();
    const [v] = await db.ventas.toArray();
    await ventas.cargarVentas();

    const r = await ventas.devolverVenta(v.id, [{ itemIndex: 0, cantidad: 0.2 }], 'devolución del cliente');
    // Devuelve desde el final del consumo: 0.2 del lote l2 (costo 6)
    expect(r.devolucion.totalDevuelto).toBe(2);
    expect(r.devolucion.costoDevuelto).toBe(1.2);
    expect(r.devolucion.gananciaRevertida).toBe(0.8);
    expect(r.devolucion.reduccionFiado).toBe(2);
    const [fiado] = await db.fiados.toArray();
    expect(fiado.total).toBe(3);
    expect(fiado.saldoPendiente).toBe(3);
    expect((await db.lotes.get('l1')).cantidadVendida).toBe(0.3);
    expect((await db.lotes.get('l2')).cantidadVendida).toBe(0);
    const v2 = await db.ventas.get(v.id);
    expect(v2.items[0].cantidad).toBe(0.3);
    expect(v2.items[0].cantidadDevuelta).toBe(0.2);
  });

  it('devolver media unidad de un producto por unidades se rechaza sin tocar nada', async () => {
    await sembrarLeche();
    await db.lotes.update('l_leche', { cantidadVendida: 3 });
    await db.ventas.put({
      id: 'v1',
      fecha: HOY,
      items: [
        {
          productoId: 'p_leche',
          nombre: 'Leche',
          cantidad: 3,
          unidad: 'und',
          precio: 10,
          costo: 15,
          ganancia: 15,
          lotesUsados: [{ loteId: 'l_leche', cantidad: 3, costo: 5 }],
        },
      ],
      total: 30,
      ganancia: 15,
      anulada: false,
      metodoPago: 'efectivo',
    });
    const ventas = useVentasStore();
    await ventas.cargarVentas();
    await expect(ventas.devolverVenta('v1', [{ itemIndex: 0, cantidad: 1.5 }], 'devolución')).rejects.toThrow(
      /unidades enteras/
    );
    expect((await db.lotes.get('l_leche')).cantidadVendida).toBe(3);
    expect((await db.ventas.get('v1')).devoluciones).toBeUndefined();
  });

  it('cambio por fracción: devuelve 0.5 lb y se lleva 0.25 lb del mismo producto', async () => {
    await sembrarArroz();
    const ventas = useVentasStore();
    ventas.agregarCarrito(useProductosStore().productos[0]);
    const { procesarVenta } = useCobro();
    await procesarVenta();
    const [v] = await db.ventas.toArray();
    await ventas.cargarVentas();
    const r = await ventas.devolverVenta(v.id, [{ itemIndex: 0, cantidad: 0.5 }], 'cambio', {
      cambio: { productoId: 'p_arroz', cantidad: 0.25 },
    });
    expect(r.devolucion.diferencia).toBe(-2.5);
    expect(r.devolucion.reembolsoCaja).toBe(5);
    // Stock final: 2.3 − 0.25 vendidos netos
    expect(useLotesStore().stock('p_arroz')).toBe(2.05);
  });
});
