/**
 * Tests del lote N1 (segundo informe de mercado):
 * - #3 Venta por peso: cantidades fraccionarias (0.5 lb, 0.25 kg) con
 *   precio por unidad de peso y stock descontado en la misma unidad.
 * - #6 Motivo de anulación obligatorio + reporte de anulaciones por período.
 * - #7 Más vendidos (calculado del historial) y favoritos (marca del jefe).
 * - Rendimiento: el cálculo de más vendidos y el reporte sobre un
 *   historial grande (2.000 ventas).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useCobro } from '../src/composables/useCobro';

const HOY = new Date().toISOString();
const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();
const FECHA = (dias) => HACE(dias).slice(0, 10);

/** Arroz por peso: 10 lb en lote a costo 5/lb, precio 10/lb. */
async function sembrarArroz() {
  await db.productos.put({ id: 'p_arroz', nombre: 'Arroz', precio: 10, unidad: 'lb', porPeso: true, archivado: false });
  await db.lotes.put({
    id: 'l_arroz',
    productoId: 'p_arroz',
    cantidadInicial: 10,
    cantidadVendida: 0,
    costo: 5,
    fecha: HOY,
  });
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
    db.cambios.clear(),
  ]);
  setActivePinia(createPinia());
});

// ============================================================
// #3 VENTA POR PESO
// ============================================================
describe('venta por peso (#3)', () => {
  it('guardarProducto persiste porPeso y favorito; los datos viejos quedan en false', async () => {
    const prods = useProductosStore();
    await prods.guardarProducto({ nombre: 'Azúcar', precio: 20, unidad: 'kg', porPeso: true, favorito: true });
    const azucar = prods.productos.find((p) => p.nombre === 'Azúcar');
    expect(azucar.porPeso).toBe(true);
    expect(azucar.favorito).toBe(true);
    expect(azucar.unidad).toBe('kg');

    // Producto viejo (sin los campos): al editarlo sin marcar nada, quedan en false
    await prods.guardarProducto({ nombre: 'Sal', precio: 5 });
    const sal = prods.productos.find((p) => p.nombre === 'Sal');
    expect(sal.porPeso).toBe(false);
    expect(sal.favorito).toBe(false);
  });

  it('agregarCarrito empieza en 0.5 y copia la unidad; sin porPeso empieza en 1', async () => {
    await sembrarArroz();
    await sembrarLeche();
    const ventas = useVentasStore();
    const prods = useProductosStore();

    ventas.agregarCarrito(prods.productos.find((p) => p.id === 'p_arroz'));
    expect(ventas.carrito[0].cant).toBe('0.5');
    expect(ventas.carrito[0].unidad).toBe('lb');

    ventas.agregarCarrito(prods.productos.find((p) => p.id === 'p_leche'));
    // Reciente primero: la leche recién añadida va arriba.
    expect(ventas.carrito[0].cant).toBe('1');
  });

  it('cambiarCant va de 0.5 en 0.5 por peso (mínimo 0.5) y de 1 en 1 si no', async () => {
    await sembrarArroz();
    await sembrarLeche();
    const ventas = useVentasStore();
    const prods = useProductosStore();
    ventas.agregarCarrito(prods.productos.find((p) => p.id === 'p_arroz'));
    ventas.agregarCarrito(prods.productos.find((p) => p.id === 'p_leche'));
    const arroz = ventas.carrito.find((linea) => linea.productoId === 'p_arroz');
    const leche = ventas.carrito.find((linea) => linea.productoId === 'p_leche');

    ventas.cambiarCant(arroz, 1);
    expect(arroz.cant).toBe('1');
    ventas.cambiarCant(arroz, 1);
    expect(arroz.cant).toBe('1.5');
    ventas.cambiarCant(arroz, -1);
    ventas.cambiarCant(arroz, -1);
    ventas.cambiarCant(arroz, -1);
    expect(arroz.cant).toBe('0.5'); // no baja de media libra

    ventas.cambiarCant(leche, 1);
    expect(leche.cant).toBe('2');
    ventas.cambiarCant(leche, -1);
    ventas.cambiarCant(leche, -1);
    expect(leche.cant).toBe('1'); // no baja de 1
  });

  it('validarCant admite 0.25 y 1.5, redondea el polvo de coma flotante y limita por stock', async () => {
    await sembrarArroz();
    const ventas = useVentasStore();
    const prods = useProductosStore();
    ventas.agregarCarrito(prods.productos.find((p) => p.id === 'p_arroz'));
    const item = ventas.carrito[0];

    ventas.actualizarCantidadInput(item, '0.25');
    ventas.validarCant(item);
    expect(item.cant).toBe('0.25');

    ventas.actualizarCantidadInput(item, '1.5');
    ventas.validarCant(item);
    expect(item.cant).toBe('1.5');

    // 0.1 + 0.2 en coma flotante es 0.30000000000000004: queda 0.3
    ventas.actualizarCantidadInput(item, String(0.1 + 0.2));
    ventas.validarCant(item);
    expect(item.cant).toBe('0.3');

    // Por encima del stock (10 lb) se limita a 10
    ventas.actualizarCantidadInput(item, '25');
    ventas.validarCant(item);
    expect(item.cant).toBe('10');

    // Cantidad inválida o 0 vuelve a media libra, no a 1
    ventas.actualizarCantidadInput(item, 'abc');
    ventas.validarCant(item);
    expect(item.cant).toBe('0.5');
    ventas.actualizarCantidadInput(item, '0');
    ventas.validarCant(item);
    expect(item.cant).toBe('0.5');
  });

  it('validarCant sin porPeso sigue siendo entero ≥ 1 (0.5 → 1)', async () => {
    await sembrarLeche();
    const ventas = useVentasStore();
    const prods = useProductosStore();
    ventas.agregarCarrito(prods.productos.find((p) => p.id === 'p_leche'));
    const item = ventas.carrito[0];

    ventas.actualizarCantidadInput(item, '0.5');
    ventas.validarCant(item);
    expect(item.cant).toBe('1');
  });

  it('venta completa: 0.5 lb descuenta 0.5 del lote y cobra el precio por libra', async () => {
    await sembrarArroz();
    const ventas = useVentasStore();
    const prods = useProductosStore();
    ventas.agregarCarrito(prods.productos.find((p) => p.id === 'p_arroz'));
    expect(ventas.totalCarrito).toBe(5); // 10 × 0.5

    const { procesarVenta } = useCobro();
    await procesarVenta();

    const guardadas = await db.ventas.toArray();
    expect(guardadas).toHaveLength(1);
    expect(guardadas[0].total).toBe(5);
    expect(guardadas[0].items[0].cantidad).toBe(0.5);
    expect(guardadas[0].items[0].unidad).toBe('lb');
    // Ganancia (10−5) × 0.5 = 2.5; el lote pasa de 10 a 9.5 lb
    expect(guardadas[0].ganancia).toBe(2.5);
    expect((await db.lotes.get('l_arroz')).cantidadVendida).toBe(0.5);
    expect(useLotesStore().stock('p_arroz')).toBe(9.5);
  });
});

// ============================================================
// #6 MOTIVO DE ANULACIÓN + REPORTE
// ============================================================
describe('motivo de anulación (#6)', () => {
  async function sembrarVenta() {
    await db.productos.put({ id: 'p1', nombre: 'Leche', precio: 10, archivado: false });
    await db.lotes.put({ id: 'l1', productoId: 'p1', cantidadInicial: 100, cantidadVendida: 3, costo: 5 });
    await db.ventas.put({
      id: 'v1',
      fecha: HOY,
      items: [
        {
          productoId: 'p1',
          nombre: 'Leche',
          cantidad: 3,
          precio: 10,
          costo: 15,
          ganancia: 15,
          lotesUsados: [{ loteId: 'l1', cantidad: 3, costo: 5 }],
        },
      ],
      total: 30,
      ganancia: 15,
      anulada: false,
    });
    await useVentasStore().cargarVentas();
    await useLotesStore().cargarLotes();
  }

  it('sin motivo (o en blanco) no anula: rechaza con error claro', async () => {
    await sembrarVenta();
    const ventas = useVentasStore();
    await expect(ventas.anularVenta('v1')).rejects.toThrow(/motivo/i);
    await expect(ventas.anularVenta('v1', '   ')).rejects.toThrow(/motivo/i);
    expect((await db.ventas.get('v1')).anulada).toBe(false);
    expect((await db.lotes.get('l1')).cantidadVendida).toBe(3);
  });

  it('con motivo guarda motivoAnulacion y restaura el stock como antes', async () => {
    await sembrarVenta();
    const ventas = useVentasStore();
    await ventas.anularVenta('v1', 'cliente se arrepintió');

    const enDb = await db.ventas.get('v1');
    expect(enDb.anulada).toBe(true);
    expect(enDb.motivoAnulacion).toBe('cliente se arrepintió');
    expect(enDb.fechaAnulacion).toBeTruthy();
    expect(ventas.ventas.find((v) => v.id === 'v1').motivoAnulacion).toBe('cliente se arrepintió');
    expect((await db.lotes.get('l1')).cantidadVendida).toBe(0);
  });

  it('reporteAnulaciones agrupa por motivo, suma totales y respeta el período', async () => {
    const ventas = useVentasStore();
    await db.ventas.bulkPut([
      {
        id: 'a1',
        fecha: HACE(1),
        items: [],
        total: 100,
        ganancia: 40,
        anulada: true,
        fechaAnulacion: HACE(1),
        motivoAnulacion: 'cliente se arrepintió',
      },
      {
        id: 'a2',
        fecha: HACE(2),
        items: [],
        total: 50,
        ganancia: 20,
        anulada: true,
        fechaAnulacion: HACE(2),
        motivoAnulacion: 'error de precio',
      },
      {
        id: 'a3',
        fecha: HACE(2),
        items: [],
        total: 30,
        ganancia: 10,
        anulada: true,
        fechaAnulacion: HACE(2),
        motivoAnulacion: 'cliente se arrepintió',
      },
      // Anulada vieja sin motivo → «Sin motivo»
      { id: 'a4', fecha: HACE(3), items: [], total: 20, ganancia: 5, anulada: true, fechaAnulacion: HACE(3) },
      // No anulada: no entra al reporte
      { id: 'ok1', fecha: HACE(1), items: [], total: 999, ganancia: 1, anulada: false },
      // Anulada fuera del período pedido
      {
        id: 'a5',
        fecha: HACE(40),
        items: [],
        total: 70,
        ganancia: 10,
        anulada: true,
        fechaAnulacion: HACE(40),
        motivoAnulacion: 'producto dañado',
      },
    ]);
    await ventas.cargarVentas();

    const rep = ventas.reporteAnulaciones(FECHA(5), FECHA(0));
    expect(rep.cantidad).toBe(4);
    expect(rep.total).toBe(200);
    expect(rep.porMotivo).toEqual([
      { motivo: 'cliente se arrepintió', cantidad: 2, total: 130 },
      { motivo: 'error de precio', cantidad: 1, total: 50 },
      { motivo: 'Sin motivo', cantidad: 1, total: 20 },
    ]);

    // Solo ayer y hoy: queda a1 (a3 es de hace 2 días)
    const repHoy = ventas.reporteAnulaciones(FECHA(1), FECHA(0));
    expect(repHoy.cantidad).toBe(1);
    expect(repHoy.total).toBe(100);
    expect(repHoy.porMotivo).toEqual([{ motivo: 'cliente se arrepintió', cantidad: 1, total: 100 }]);

    // Hace 2 días y ayer: a1, a2 y a3
    const rep2d = ventas.reporteAnulaciones(FECHA(2), FECHA(1));
    expect(rep2d.cantidad).toBe(3);
    expect(rep2d.total).toBe(180);
  });

  it('cancelar el prompt de motivo resuelve null (no cuelga el flujo)', async () => {
    const ui = useUIStore();
    const promesa = ui.preguntar({ titulo: 'Motivo de la anulación' });
    expect(ui.prompt.activo).toBe(true);
    ui.cancelPrompt();
    await expect(promesa).resolves.toBeNull();
    expect(ui.prompt.activo).toBe(false);
  });
});

// ============================================================
// #7 MÁS VENDIDOS Y FAVORITOS
// ============================================================
describe('más vendidos y favoritos (#7)', () => {
  async function sembrarHistorial() {
    await db.productos.bulkPut([
      { id: 'p1', nombre: 'Arroz', precio: 10, archivado: false },
      { id: 'p2', nombre: 'Leche', precio: 10, archivado: false },
      { id: 'p3', nombre: 'Pan', precio: 10, archivado: false },
      { id: 'p4', nombre: 'Café', precio: 10, archivado: false },
    ]);
    await db.lotes.bulkPut([
      { id: 'l1', productoId: 'p1', cantidadInicial: 100, cantidadVendida: 0, costo: 5, fecha: HOY },
      { id: 'l2', productoId: 'p2', cantidadInicial: 100, cantidadVendida: 0, costo: 5, fecha: HOY },
      { id: 'l3', productoId: 'p3', cantidadInicial: 100, cantidadVendida: 0, costo: 5, fecha: HOY },
      // p4 sin stock: aunque se vendió, no puede estar en el top vendible
      { id: 'l4', productoId: 'p4', cantidadInicial: 10, cantidadVendida: 10, costo: 5, fecha: HOY },
    ]);
    const item = (productoId, nombre, cantidad) => ({
      productoId,
      nombre,
      cantidad,
      precio: 10,
      costo: 5,
      ganancia: 5,
    });
    await db.ventas.bulkPut([
      {
        id: 'v1',
        fecha: HOY,
        items: [item('p1', 'Arroz', 5), item('p2', 'Leche', 2)],
        total: 70,
        ganancia: 35,
        anulada: false,
      },
      {
        id: 'v2',
        fecha: HOY,
        items: [item('p1', 'Arroz', 3), item('p3', 'Pan', 1)],
        total: 40,
        ganancia: 20,
        anulada: false,
      },
      // Venta anulada: no cuenta
      { id: 'v3', fecha: HOY, items: [item('p2', 'Leche', 50)], total: 500, ganancia: 250, anulada: true },
      // Ítem anulado dentro de una venta viva: no cuenta
      {
        id: 'v4',
        fecha: HOY,
        items: [item('p2', 'Leche', 4), { ...item('p3', 'Pan', 9), anulado: true }],
        total: 40,
        ganancia: 20,
        anulada: false,
      },
      // Mucho café vendido pero sin stock: fuera del top
      { id: 'v5', fecha: HOY, items: [item('p4', 'Café', 20)], total: 200, ganancia: 100, anulada: false },
      // Venta rápida: no tiene producto, no entra
      {
        id: 'v6',
        fecha: HOY,
        items: [
          {
            productoId: 'rapida_x',
            nombre: 'Bolsa',
            cantidad: 7,
            precio: 20,
            costo: 0,
            ganancia: 140,
            ventaRapida: true,
          },
        ],
        total: 140,
        ganancia: 140,
        anulada: false,
      },
    ]);
    await useVentasStore().cargarVentas();
    await useLotesStore().cargarLotes();
    await useProductosStore().cargarProductos();
  }

  it('masVendidos ordena por cantidad vendida y excluye anuladas, sin stock y venta rápida', async () => {
    await sembrarHistorial();
    const top = useVentasStore().masVendidos;
    // Arroz 8 (5+3), Leche 6 (2+4), Pan 1. Café fuera (sin stock).
    expect(top.map((t) => t.producto.nombre)).toEqual(['Arroz', 'Leche', 'Pan']);
    expect(top[0].cantidadVendida).toBe(8);
    expect(top[0].numVentas).toBe(2);
    expect(top[1].cantidadVendida).toBe(6);
    expect(top[2].cantidadVendida).toBe(1);
  });

  it('toggleFavorito marca/desmarca y persiste; productosFavoritos solo trae los marcados', async () => {
    const prods = useProductosStore();
    await prods.guardarProducto({ nombre: 'Arroz', precio: 10 });
    await prods.guardarProducto({ nombre: 'Leche', precio: 10 });
    const arroz = prods.productos.find((p) => p.nombre === 'Arroz');
    const leche = prods.productos.find((p) => p.nombre === 'Leche');

    expect(prods.productosFavoritos).toHaveLength(0);
    await prods.toggleFavorito(arroz.id);
    expect(prods.productosFavoritos.map((p) => p.id)).toEqual([arroz.id]);
    expect((await db.productos.get(arroz.id)).favorito).toBe(true);

    await prods.toggleFavorito(leche.id);
    expect(prods.productosFavoritos).toHaveLength(2);
    await prods.toggleFavorito(arroz.id);
    expect(prods.productosFavoritos.map((p) => p.id)).toEqual([leche.id]);
    expect((await db.productos.get(arroz.id)).favorito).toBe(false);
  });
});

// ============================================================
// RENDIMIENTO
// ============================================================
describe('rendimiento lote N1', () => {
  it(
    'masVendidos + reporteAnulaciones sobre 2.000 ventas en menos de 2 s',
    async () => {
      const N = 2000;
      const NP = 50;
      const productos = [];
      const lotes = [];
      for (let i = 0; i < NP; i++) {
        productos.push({ id: `p${i}`, nombre: `Producto ${i}`, precio: 100 + i, archivado: false });
        lotes.push({
          id: `l${i}`,
          productoId: `p${i}`,
          cantidadInicial: 100000,
          cantidadVendida: 0,
          costo: 50,
          fecha: HOY,
        });
      }
      await db.productos.bulkPut(productos);
      await db.lotes.bulkPut(lotes);
      const ventas = [];
      for (let i = 0; i < N; i++) {
        const anulada = i % 4 === 0;
        ventas.push({
          id: `v${i}`,
          fecha: HACE(i % 30),
          items: [0, 1, 2].map((k) => ({
            productoId: `p${(i + k) % NP}`,
            nombre: `Producto ${(i + k) % NP}`,
            cantidad: 1 + ((i + k) % 5),
            precio: 100,
            costo: 50,
            ganancia: 50,
            ...(k === 2 && i % 7 === 0 ? { anulado: true } : {}),
          })),
          total: 300,
          ganancia: 150,
          anulada,
          ...(anulada
            ? {
                fechaAnulacion: HACE(i % 30),
                motivoAnulacion: i % 8 === 0 ? 'error de precio' : 'cliente se arrepintió',
              }
            : {}),
        });
      }
      await db.ventas.bulkPut(ventas);
      const store = useVentasStore();
      await store.cargarVentas();
      await useLotesStore().cargarLotes();
      await useProductosStore().cargarProductos();
      expect(store.ventas).toHaveLength(N);

      const t0 = performance.now();
      const top = store.masVendidos;
      const t1 = performance.now();
      const rep = store.reporteAnulaciones(FECHA(30), FECHA(0));
      const t2 = performance.now();
      console.log(
        `  masVendidos (${N} ventas): ${(t1 - t0).toFixed(0)} ms; reporteAnulaciones: ${(t2 - t1).toFixed(0)} ms`
      );

      expect(top.length).toBeGreaterThan(0);
      expect(top.length).toBeLessThanOrEqual(8);
      expect(rep.cantidad).toBe(500);
      expect(t1 - t0).toBeLessThan(2000);
      expect(t2 - t1).toBeLessThan(2000);
    },
    // La siembra (bulkPut + cargas) en fake-indexeddb es lenta en esta
    // VM; lo que se mide con umbral es el CÁLCULO, no la siembra.
    120000
  );
});
