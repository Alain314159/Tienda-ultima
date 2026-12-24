/**
 * Devoluciones y cambios de venta (parcial/total) con rastro:
 * antes/después de caja, stock por lote FIFO, fiado, ganancia del
 * período y libro diario; período cerrado con corrección hoy; cambio
 * con diferencia en caja y en fiado; doble toque idempotente; mismo
 * gesto en dos teléfonos sin duplicar; respaldo viejo compatible.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useFiadosStore } from '../src/stores/useFiadosStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { saldoCajaDe } from '../src/services/saldoCaja';
import { generarAsientos, balanceGeneral } from '../src/services/libroDiario';
import { parsearFilaRemota } from '../src/sync/motor';
import { validarEsquema } from '../src/stores/backup/validarEsquema';
import { useUIStore } from '../src/stores/useUIStore';
import { useAnulacionesVentas } from '../src/views/ventas/useAnulacionesVentas';

const tick = () => new Promise((r) => setTimeout(r, 0));

const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();
const AHORA = () => new Date().toISOString();

async function cargarTodo() {
  await useVentasStore().cargarVentas();
  await useLotesStore().cargarLotes();
  await useCajaStore().cargarMovCaja();
  await useFiadosStore().cargarFiados();
  await useComprasStore().cargarCompras();
  await useGastosStore().cargarGastos();
  await useAjustesStore().cargarAjustes();
  await useCierresStore().cargarCierres();
}

/** Foto antes/después: caja, stock por lote, fiado, ganancia y libro. */
async function foto() {
  const [ventas, lotes, movCaja, fiados, compras, gastos, ajustes] = await Promise.all([
    db.ventas.toArray(),
    db.lotes.toArray(),
    db.movCaja.toArray(),
    db.fiados.toArray(),
    db.compras.toArray(),
    db.gastos.toArray(),
    db.ajustes.toArray(),
  ]);
  const asientos = generarAsientos({
    capitalInicial: 0,
    ventas,
    compras,
    gastos,
    capital: [],
    retiros: [],
    movCaja,
    ajustes,
    lotes,
    fiados,
  });
  const bal = balanceGeneral(asientos);
  return {
    caja: saldoCajaDe({ capitalInicial: 0, capital: [], socios: [], ventas, compras, retiros: [], movCaja }),
    stock: Object.fromEntries(lotes.map((l) => [l.id, l.cantidadInicial - l.cantidadVendida])),
    fiado: fiados.map((f) => ({ total: f.total, abonado: f.abonado, saldo: f.saldoPendiente, estado: f.estado })),
    gananciaPeriodo: useCierresStore().gananciaNetaPeriodo,
    ventasPeriodo: useVentasStore().ventasPeriodo,
    libroCaja: bal.caja,
    libroPorCobrar: bal.porCobrar,
    libroResultado: bal.resultado,
    libroCuadra: Math.abs(bal.totalActivo - (bal.totalPasivo + bal.totalPatrimonio)) < 0.01,
    asientos,
  };
}

/**
 * Venta v1: 10 Leche a 10 (lote l1: 6 a costo 5, lote l2: 4 a costo 8;
 * costo 62, ganancia 38). Lotes con 20 y 20 iniciales.
 */
async function sembrarVenta({ metodoPago = 'efectivo', fecha = AHORA(), recibido } = {}) {
  await db.productos.put({ id: 'p1', nombre: 'Leche', precio: 10, archivado: false });
  await db.productos.put({ id: 'p2', nombre: 'Queso', precio: 25, archivado: false });
  await db.lotes.put({ id: 'l1', productoId: 'p1', cantidadInicial: 20, cantidadVendida: 6, costo: 5, fecha: HACE(5) });
  await db.lotes.put({ id: 'l2', productoId: 'p1', cantidadInicial: 20, cantidadVendida: 4, costo: 8, fecha: HACE(4) });
  await db.lotes.put({
    id: 'l3',
    productoId: 'p2',
    cantidadInicial: 10,
    cantidadVendida: 0,
    costo: 12,
    fecha: HACE(3),
  });
  await db.ventas.put({
    id: 'v1',
    fecha,
    items: [
      {
        productoId: 'p1',
        nombre: 'Leche',
        cantidad: 10,
        precio: 10,
        costo: 62,
        ganancia: 38,
        lotesUsados: [
          { loteId: 'l1', cantidad: 6, costo: 5 },
          { loteId: 'l2', cantidad: 4, costo: 8 },
        ],
      },
    ],
    total: 100,
    ganancia: 38,
    anulada: false,
    metodoPago,
    ...(recibido != null ? { recibido } : {}),
  });
  if (metodoPago === 'fiado') {
    await db.fiados.put({
      id: 'f-v1',
      ventaId: 'v1',
      cliente: 'María',
      total: 100,
      abonado: 0,
      saldoPendiente: 100,
      fechaVenta: fecha,
      estado: 'pendiente',
      abonos: [],
    });
  }
  await cargarTodo();
}

beforeEach(async () => {
  await Promise.all([
    db.ventas.clear(),
    db.lotes.clear(),
    db.productos.clear(),
    db.cierres.clear(),
    db.config.clear(),
    db.movCaja.clear(),
    db.arqueos.clear(),
    db.compras.clear(),
    db.gastos.clear(),
    db.ajustes.clear(),
    db.fiados.clear(),
    db.clientes.clear(),
    db.cambios.clear(),
    db.asientos.clear(),
  ]);
  setActivePinia(createPinia());
  useConfigStore().cfg.periodoInicio = HACE(30);
  useConfigStore().cfg.capitalInicial = 0;
});

describe('devolución parcial en efectivo', () => {
  it('stock vuelve al lote FIFO correcto y caja/ganancia/libro cuadran antes/después', async () => {
    await sembrarVenta();
    const antes = await foto();
    expect(antes.caja).toBe(100);
    expect(antes.stock).toEqual({ l1: 14, l2: 16, l3: 10 });
    expect(antes.gananciaPeriodo).toBe(38);
    expect(antes.libroCaja).toBe(100);
    expect(antes.libroResultado).toBe(38);

    // Devuelve 3: salen de la última capa (l2 a costo 8).
    const r = await useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 3 }], 'Devolución del cliente');
    expect(r.sinCambio).toBe(false);
    expect(r.devolucion.totalDevuelto).toBe(30);
    expect(r.devolucion.costoDevuelto).toBe(24);
    expect(r.devolucion.reembolsoCaja).toBe(30);

    const despues = await foto();
    expect(despues.caja).toBe(70);
    expect(despues.stock).toEqual({ l1: 14, l2: 19, l3: 10 });
    expect(despues.ventasPeriodo).toBe(70);
    expect(despues.gananciaPeriodo).toBe(32); // 38 - (30-24); quedan 7: 70-38
    expect(despues.libroCaja).toBe(70);
    expect(despues.libroResultado).toBe(32);
    expect(despues.libroCuadra).toBe(true);

    const v = await db.ventas.get('v1');
    expect(v.total).toBe(100); // la venta original no se reescribe
    expect(v.items[0].cantidad).toBe(7);
    expect(v.items[0].cantidadDevuelta).toBe(3);
    expect(v.items[0].lotesUsados).toEqual([
      { loteId: 'l1', cantidad: 6, costo: 5 },
      { loteId: 'l2', cantidad: 1, costo: 8 },
    ]);
    expect(v.devoluciones).toHaveLength(1);
    expect(v.devoluciones[0].motivo).toBe('Devolución del cliente');
  });

  it('devolución total (sin líneas) devuelve todo y deja ganancia y caja en 0', async () => {
    await sembrarVenta();
    await useVentasStore().devolverVenta('v1', [], 'Devolución del cliente');
    const despues = await foto();
    expect(despues.caja).toBe(0);
    expect(despues.stock).toEqual({ l1: 20, l2: 20, l3: 10 });
    expect(despues.gananciaPeriodo).toBe(0);
    expect(despues.libroResultado).toBe(0);
    expect(despues.libroCuadra).toBe(true);
    const v = await db.ventas.get('v1');
    expect(v.items[0].cantidad).toBe(0);
    // Ya no queda nada: otra devolución se rechaza.
    await expect(useVentasStore().devolverVenta('v1', [], 'otra')).rejects.toThrow(/No queda nada/);
  });

  it('con diferencia de cobro solo vuelve el efectivo que entró', async () => {
    await sembrarVenta({ recibido: 80 }); // faltaron 20
    const antes = await foto();
    expect(antes.caja).toBe(80);
    expect(antes.gananciaPeriodo).toBe(18); // 38 - 20 de diferencia

    const r = await useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 5 }], 'Devolución del cliente');
    // Devuelve 50: 20 extinguen la diferencia y 30 salen de caja.
    expect(r.devolucion.diferenciaExtinguida).toBe(20);
    expect(r.devolucion.reembolsoCaja).toBe(30);
    const despues = await foto();
    expect(despues.caja).toBe(50);
    // Quedan 5 de l1: ganancia 50 - 25 = 25, sin diferencia.
    expect(despues.gananciaPeriodo).toBe(25);
    expect(despues.libroCaja).toBe(50);
    expect(despues.libroResultado).toBe(25);
    expect(despues.libroCuadra).toBe(true);
  });

  it('rechaza devolver más de lo vendido, sin motivo y venta anulada', async () => {
    await sembrarVenta();
    await expect(useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 11 }], 'x')).rejects.toThrow(
      /quedan 10/
    );
    await expect(useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 1 }], '')).rejects.toThrow(/motivo/);
    await useVentasStore().anularVenta('v1', 'error');
    await expect(useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 1 }], 'x')).rejects.toThrow(/anulada/);
  });

  it('con devoluciones ya no se anula la venta ni se quita el ítem', async () => {
    await sembrarVenta();
    await useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 2 }], 'Devolución del cliente');
    await expect(useVentasStore().anularVenta('v1', 'error')).rejects.toThrow(/ya tiene devoluciones/);
    await expect(useVentasStore().anularProductoEnVenta('v1', 0, 'error')).rejects.toThrow(/ya tiene devoluciones/);
  });
});

describe('devolución de venta fiada', () => {
  it('baja la deuda sin tocar caja; el exceso abonado vuelve en efectivo', async () => {
    await sembrarVenta({ metodoPago: 'fiado' });
    // Abona 60 antes de devolver.
    const fiado = await db.fiados.get('f-v1');
    await db.fiados.put({
      ...fiado,
      abonado: 60,
      saldoPendiente: 40,
      abonos: [{ id: 'ab1', fecha: AHORA(), monto: 60, movId: 'mc-ab1' }],
    });
    await db.movCaja.put({
      id: 'mc-ab1',
      fecha: AHORA(),
      tipo: 'ingreso',
      monto: 60,
      concepto: 'Abono de fiado: María',
    });
    await cargarTodo();
    const antes = await foto();
    expect(antes.caja).toBe(60);
    expect(antes.fiado).toEqual([{ total: 100, abonado: 60, saldo: 40, estado: 'pendiente' }]);
    expect(antes.libroPorCobrar).toBe(40);

    // Devuelve 5 (50): 40 bajan la deuda y 10 vuelven en efectivo.
    const r = await useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 5 }], 'Devolución del cliente');
    expect(r.devolucion.reduccionFiado).toBe(40);
    expect(r.devolucion.reembolsoCaja).toBe(10);

    const despues = await foto();
    expect(despues.caja).toBe(50);
    expect(despues.fiado).toEqual([{ total: 60, abonado: 60, saldo: 0, estado: 'pagado' }]);
    expect(despues.gananciaPeriodo).toBe(25); // quedan 5 de l1: 50 - 25
    expect(despues.libroCaja).toBe(50);
    expect(despues.libroPorCobrar).toBe(0);
    expect(despues.libroResultado).toBe(25);
    expect(despues.libroCuadra).toBe(true);
  });
});

describe('período cerrado: corrección hoy', () => {
  it('la venta cerrada no se reescribe y el efecto cae en el período actual', async () => {
    // Venta de hace 40 días; período actual desde hace 10.
    await sembrarVenta({ fecha: HACE(40) });
    useConfigStore().cfg.periodoInicio = HACE(10);
    await cargarTodo();
    const antes = await foto();
    expect(antes.caja).toBe(100); // la caja es acumulativa
    expect(antes.ventasPeriodo).toBe(0);
    expect(antes.gananciaPeriodo).toBe(0);

    await useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 4 }], 'Devolución del cliente');
    const despues = await foto();
    expect(despues.caja).toBe(60);
    expect(despues.ventasPeriodo).toBe(-40);
    expect(despues.gananciaPeriodo).toBe(-8); // -(40 - 32)
    expect(despues.libroResultado).toBe(30); // histórico: 38 - 8
    expect(despues.libroCuadra).toBe(true);
    const v = await db.ventas.get('v1');
    expect(v.fecha).toBe(HACE(40).slice(0, 10) + v.fecha.slice(10));
    expect(v.total).toBe(100);
    expect(v.devoluciones[0].fecha >= HACE(1)).toBe(true);
  });
});

describe('cambio por otro producto', () => {
  it('efectivo: diferencia a caja, stock de ambos y ganancia cuadran', async () => {
    await sembrarVenta();
    const antes = await foto();
    expect(antes.caja).toBe(100);
    // Devuelve 2 Leche (20) y se lleva 1 Queso (25): paga 5 más.
    const r = await useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 2 }], 'Cambio', {
      cambio: { productoId: 'p2', cantidad: 1 },
    });
    expect(r.devolucion.tipo).toBe('cambio');
    expect(r.devolucion.diferencia).toBe(5);
    const despues = await foto();
    expect(despues.caja).toBe(105);
    expect(despues.stock.l2).toBe(18); // volvieron 2 a l2
    expect(despues.stock.l3).toBe(9); // salió 1 Queso
    // Ganancia: 38 - (20-16) + (25-12) = 47
    expect(despues.gananciaPeriodo).toBe(47);
    expect(despues.libroCaja).toBe(105);
    expect(despues.libroResultado).toBe(47);
    expect(despues.libroCuadra).toBe(true);
    const nueva = await db.ventas.get(r.devolucion.ventaNuevaId);
    expect(nueva.total).toBe(25);
    expect(nueva.metodoPago).toBe('efectivo');
  });

  it('fiado: la diferencia queda en deuda del mismo cliente', async () => {
    await sembrarVenta({ metodoPago: 'fiado' });
    const r = await useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 2 }], 'Cambio', {
      cambio: { productoId: 'p2', cantidad: 1 },
    });
    expect(r.devolucion.reduccionFiado).toBe(20);
    expect(r.devolucion.reembolsoCaja).toBe(0);
    const despues = await foto();
    expect(despues.caja).toBe(0);
    // Deuda: 100 - 20 (devolución) + 25 (queso fiado) = 105
    expect(despues.fiado.reduce((s, f) => s + f.saldo, 0)).toBe(105);
    expect(despues.libroPorCobrar).toBe(105);
    expect(despues.gananciaPeriodo).toBe(47);
    expect(despues.libroCuadra).toBe(true);
  });

  it('cambio sin stock del producto nuevo no deja nada a medias', async () => {
    await sembrarVenta();
    await expect(
      useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 2 }], 'Cambio', {
        cambio: { productoId: 'p2', cantidad: 99 },
      })
    ).rejects.toThrow(/stock/);
    const despues = await foto();
    expect(despues.caja).toBe(100);
    expect(despues.stock).toEqual({ l1: 14, l2: 16, l3: 10 });
    expect((await db.ventas.get('v1')).devoluciones).toBeUndefined();
    expect(await db.movCaja.count()).toBe(0);
  });
});

describe('idempotencia', () => {
  it('doble toque simultáneo y reintento no duplican', async () => {
    await sembrarVenta();
    const ventas = useVentasStore();
    const [a, b] = await Promise.all([
      ventas.devolverVenta('v1', [{ itemIndex: 0, cantidad: 3 }], 'Devolución del cliente'),
      ventas.devolverVenta('v1', [{ itemIndex: 0, cantidad: 3 }], 'Devolución del cliente'),
    ]);
    expect(a.devolucion.id).toBe(b.devolucion.id);
    // Reintento tras recargar (otro toque igual): el estado previo ya
    // cambió, así que sería otra devolución de 3 — el doble toque
    // real se frena en la UI y en la llamada en curso; aquí se prueba
    // que la primera no se escribió dos veces.
    expect((await db.ventas.get('v1')).devoluciones).toHaveLength(1);
    expect(await db.movCaja.count()).toBe(1);
    const despues = await foto();
    expect(despues.caja).toBe(70);
    expect(despues.stock.l2).toBe(19);
  });

  it('el mismo gesto en dos teléfonos escribe los mismos ids y no duplica al sincronizar', async () => {
    await sembrarVenta();
    const r1 = await useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 3 }], 'Devolución del cliente');
    const ventaTelefonoA = await db.ventas.get('v1');
    const movA = await db.movCaja.toArray();
    const lotesA = await db.lotes.toArray();

    // Teléfono B: parte del mismo estado y hace el mismo gesto.
    await Promise.all([db.ventas.clear(), db.lotes.clear(), db.movCaja.clear(), db.fiados.clear()]);
    setActivePinia(createPinia());
    useConfigStore().cfg.periodoInicio = HACE(30);
    await sembrarVenta();
    const r2 = await useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 3 }], 'Otro motivo');
    expect(r2.devolucion.id).toBe(r1.devolucion.id);
    expect(r2.devolucion.movId).toBe(r1.devolucion.movId);

    // Al sincronizar, LWW deja una sola versión de cada fila (mismos
    // ids y mismos valores absolutos de lote): aplicar A sobre B no
    // mueve caja ni stock otra vez.
    await db.ventas.put(ventaTelefonoA);
    for (const mov of movA) await db.movCaja.put(mov);
    for (const lote of lotesA) await db.lotes.put(lote);
    await cargarTodo();
    const despues = await foto();
    expect(despues.caja).toBe(70);
    expect(despues.stock.l2).toBe(19);
    expect((await db.ventas.get('v1')).devoluciones).toHaveLength(1);
    expect(await db.movCaja.count()).toBe(1);
  });

  it('espejo huérfano de un gesto divergente se reconcilia al cargar ventas', async () => {
    await sembrarVenta();
    await useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 3 }], 'Devolución del cliente');
    // Reembolso de otra devolución cuyo rastro perdió el LWW.
    await db.movCaja.put({
      id: 'mc-dev-v1-huerfano',
      fecha: AHORA(),
      tipo: 'egreso',
      monto: 30,
      concepto: 'Devolución: Leche',
    });
    await useVentasStore().cargarVentas();
    expect(await db.movCaja.get('mc-dev-v1-huerfano')).toBeUndefined();
    const despues = await foto();
    expect(despues.caja).toBe(70);
  });
});

describe('compatibilidad', () => {
  it('respaldo viejo sin devoluciones valida y la venta con rastro pasa la frontera de sync', async () => {
    const viejo = {
      version: 17,
      productos: [{ id: 'p1', nombre: 'Leche', precio: 10 }],
      ventas: [
        {
          id: 'v1',
          fecha: AHORA(),
          items: [{ productoId: 'p1', nombre: 'Leche', cantidad: 2, precio: 10, costo: 10, ganancia: 10 }],
          total: 20,
          ganancia: 10,
        },
      ],
    };
    expect(validarEsquema(viejo).errores).toEqual([]);

    await sembrarVenta();
    await useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 3 }], 'Devolución del cliente');
    const v = await db.ventas.get('v1');
    const fila = parsearFilaRemota({
      tabla: 'ventas',
      id: 'v1',
      datos: v,
      borrado: false,
      ts: Date.now(),
      dispositivo: 'dev_x',
    });
    expect(fila.ok).toBe(true);
    // Y el respaldo nuevo con rastro también valida.
    const nuevo = { version: 17, productos: [{ id: 'p1', nombre: 'Leche', precio: 10 }], ventas: [v] };
    expect(validarEsquema(nuevo).errores).toEqual([]);
  });

  it('venta rápida se devuelve sin tocar stock', async () => {
    await db.ventas.put({
      id: 'vr',
      fecha: AHORA(),
      items: [
        {
          productoId: 'rapida_1',
          nombre: 'Servicio',
          cantidad: 2,
          precio: 50,
          costo: 20,
          ganancia: 80,
          lotesUsados: [],
          ventaRapida: true,
        },
      ],
      total: 100,
      ganancia: 80,
      anulada: false,
      metodoPago: 'efectivo',
    });
    await cargarTodo();
    const r = await useVentasStore().devolverVenta('vr', [{ itemIndex: 0, cantidad: 1 }], 'Devolución del cliente');
    expect(r.devolucion.costoDevuelto).toBe(10);
    expect(r.devolucion.reembolsoCaja).toBe(50);
    const despues = await foto();
    expect(despues.caja).toBe(50);
    expect(despues.gananciaPeriodo).toBe(40);
    expect(despues.libroCuadra).toBe(true);
  });

  it('el reporte de anulaciones incluye devoluciones por motivo', async () => {
    await sembrarVenta();
    await useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 2 }], 'Devolución del cliente');
    const rep = useVentasStore().reporteAnulaciones('', '');
    expect(rep.devoluciones.cantidad).toBe(1);
    expect(rep.devoluciones.total).toBe(20);
    expect(rep.devoluciones.porMotivo[0].motivo).toBe('Devolución del cliente');
  });
});

describe('PIN y cierre', () => {
  it('PIN activo: se pide al guardar; PIN malo no devuelve y PIN bueno sí', async () => {
    await sembrarVenta();
    const cfg = useConfigStore().cfg;
    cfg.pinActivo = true;
    cfg.pin = '1234';
    const ui = useUIStore();
    const { devolverProductoEnVenta } = useAnulacionesVentas();

    devolverProductoEnVenta('v1', 0);
    await tick();
    expect(ui.prompt.activo).toBe(true); // cantidad
    ui.prompt.value = '2';
    ui.okPrompt();
    await tick();
    expect(ui.prompt.activo).toBe(true); // motivo
    ui.okPrompt();
    await tick();
    expect(ui.prompt.activo).toBe(true); // PIN al guardar
    ui.prompt.value = '9999';
    ui.okPrompt();
    await tick();
    expect((await db.ventas.get('v1')).devoluciones).toBeUndefined();
    expect(await db.movCaja.count()).toBe(0);

    devolverProductoEnVenta('v1', 0);
    await tick();
    ui.prompt.value = '2';
    ui.okPrompt();
    await tick();
    ui.okPrompt(); // motivo preseleccionado
    await tick();
    ui.prompt.value = '1234';
    ui.okPrompt();
    await tick();
    await tick();
    expect((await db.ventas.get('v1')).devoluciones).toHaveLength(1);
    const despues = await foto();
    expect(despues.caja).toBe(80);
  });

  it('cerrar el período actual congela la corrección de la venta cerrada', async () => {
    await sembrarVenta({ fecha: HACE(40) });
    useConfigStore().cfg.periodoInicio = HACE(10);
    await cargarTodo();
    await useVentasStore().devolverVenta('v1', [{ itemIndex: 0, cantidad: 4 }], 'Devolución del cliente');
    const cierre = await useCierresStore().cerrarPeriodo();
    expect(cierre.ventas).toBe(-40);
    expect(cierre.ganancia).toBe(-8);
    expect(cierre.cogs).toBe(-32);
    // Tras cerrar, el período nuevo arranca en 0 (no se recounta).
    await cargarTodo();
    const despues = await foto();
    expect(despues.gananciaPeriodo).toBe(0);
    expect(despues.caja).toBe(60);
  });
});
