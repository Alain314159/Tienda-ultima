/**
 * Tests de la venta rápida (falta #9): vender algo no catalogado con
 * nombre y precio libres, costo opcional a mano (0 por defecto).
 * - No crea producto, no toca stock ni lotes; sí entra al total y a la
 *   ganancia de la venta (también mezclada con productos del catálogo).
 * - La cantidad no se limita por stock (no hay producto que descontar).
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

async function semillarCatalogo() {
  await db.productos.put({ id: 'p_1', nombre: 'Refresco', precio: 15, archivado: false });
  await db.lotes.put({
    id: 'l_1',
    productoId: 'p_1',
    cantidadInicial: 10,
    cantidadVendida: 0,
    costo: 10,
    fecha: new Date().toISOString(),
  });
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await Promise.all([db.productos.clear(), db.lotes.clear(), db.ventas.clear(), db.config.clear()]);
  setActivePinia(createPinia());
});

describe('agregarVentaRapida', () => {
  it('agrega la línea al carrito con costo 0 por defecto y sin producto', async () => {
    const ventas = useVentasStore();
    ventas.agregarVentaRapida('Servicio de entrega', 50);

    expect(ventas.carrito).toHaveLength(1);
    const linea = ventas.carrito[0];
    expect(linea.nombre).toBe('Servicio de entrega');
    expect(linea.precio).toBe('50');
    expect(linea.costo).toBe('0');
    expect(linea.ventaRapida).toBe(true);
    expect(linea.productoId.startsWith('rapida_')).toBe(true);
    // No se creó ningún producto en el catálogo
    expect(useProductosStore().productos).toHaveLength(0);
  });

  it('valida nombre, precio y costo', () => {
    const ventas = useVentasStore();
    expect(() => ventas.agregarVentaRapida('', 50)).toThrow(/nombre/);
    expect(() => ventas.agregarVentaRapida('X', 0)).toThrow(/precio/);
    expect(() => ventas.agregarVentaRapida('X', -5)).toThrow(/precio/);
    expect(() => ventas.agregarVentaRapida('X', 50, -1)).toThrow(/costo/);
    expect(ventas.carrito).toHaveLength(0);
  });

  it('total y ganancia: con costo manual y con costo 0', () => {
    const ventas = useVentasStore();
    ventas.agregarVentaRapida('Reparación', 200, 80);
    ventas.agregarVentaRapida('Propina', 30);
    // Reciente primero: la línea de Reparación ya no es la [0].
    ventas.carrito.find((linea) => linea.nombre === 'Reparación').cant = '2';

    expect(ventas.totalCarrito).toBe(430);
    // (200−80)×2 + 30 = 270
    expect(ventas.gananciaCarrito).toBe(270);
  });

  it('la cantidad no se limita por stock (no hay producto)', () => {
    const ventas = useVentasStore();
    ventas.agregarVentaRapida('Servicio', 10);
    const linea = ventas.carrito[0];
    ventas.cambiarCant(linea, 4);
    expect(linea.cant).toBe('5');
    ventas.actualizarCantidadInput(linea, '99');
    ventas.validarCant(linea);
    expect(linea.cant).toBe('99');
  });
});

describe('procesarVenta con venta rápida', () => {
  it('guarda la venta con su total y ganancia, sin tocar lotes ni crear productos', async () => {
    await semillarCatalogo();
    const ventas = useVentasStore();
    ventas.agregarVentaRapida('Servicio de entrega', 50, 10);
    ventas.carrito[0].cant = '2';

    const { procesarVenta } = useCobro();
    await procesarVenta();

    const guardadas = await db.ventas.toArray();
    expect(guardadas).toHaveLength(1);
    expect(guardadas[0].total).toBe(100);
    expect(guardadas[0].ganancia).toBe(80);
    expect(guardadas[0].items[0].ventaRapida).toBe(true);
    expect(guardadas[0].items[0].costo).toBe(20);
    expect(guardadas[0].items[0].lotesUsados).toEqual([]);
    // El lote del catálogo sigue intacto y no se creó ningún producto
    expect((await db.lotes.get('l_1')).cantidadVendida).toBe(0);
    expect(await db.productos.toArray()).toHaveLength(1);
    expect(ventas.carrito).toHaveLength(0);
  });

  it('mezclada con un producto del catálogo: el FIFO solo descuenta el producto', async () => {
    await semillarCatalogo();
    const ventas = useVentasStore();
    const p = useProductosStore().productos[0];
    ventas.agregarCarrito(p);
    ventas.agregarVentaRapida('Bolsa', 20);

    const { procesarVenta } = useCobro();
    await procesarVenta();

    const guardadas = await db.ventas.toArray();
    expect(guardadas).toHaveLength(1);
    // 15 (refresco) + 20 (bolsa) = 35; ganancia (15−10) + 20 = 25
    expect(guardadas[0].total).toBe(35);
    expect(guardadas[0].ganancia).toBe(25);
    expect((await db.lotes.get('l_1')).cantidadVendida).toBe(1);
  });

  it('venta rápida por debajo de su costo manual pide confirmación antes de cobrar', async () => {
    const ventas = useVentasStore();
    ventas.agregarVentaRapida('Servicio', 10, 50);
    const { iniciarCobro } = useCobro();
    const { useUIStore } = await import('../src/stores/useUIStore');
    const ui = useUIStore();

    iniciarCobro();

    // No se abre el cobro directo: hay confirmación de pérdida pendiente
    expect(ui.cobroAbierto).toBe(false);
  });
});
