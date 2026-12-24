/**
 * Tests del Lote A11-resto (P12 + P14).
 *
 * P12 — descuento por ítem en la venta: el cliente paga el precio de
 * catálogo menos el descuento por unidad; la ganancia se calcula sobre
 * lo cobrado y el precio original queda guardado en el ítem para el
 * reporte. El descuento es un dato del ítem, no un ajuste contable
 * aparte: el FIFO (costo por cantidad) y el Libro Diario (venta por su
 * total, costo por su costo) no se tocan.
 *
 * P14 — capital inicial sincronizable: hoy vive en `config` y no viaja.
 * DECISIÓN (opción (a) del plan, variante sin tabla nueva): el capital
 * viaja como UNA fila en la tabla `capital` (que ya se sincroniza), con
 * id fijo `capital-inicial` y `tipo: 'inicial'`. Frente a una tabla
 * nueva: no exige versión nueva de Dexie (v17 evitada), ni entrada nueva
 * en TABLAS_SINCRONIZABLES, ni cambio en el CHECK del servidor (la
 * migración 0003 ya incluye 'capital'), ni lectores nuevos: `cfg` sigue
 * siendo lo que leen el libro, la caja y capitalTotal (espejo). La fila
 * NO es un aporte: los sumatorios la excluyen o el dinero se contaría
 * dos veces. Frente a la opción (b) (avisar cuando difiere): avisar
 * exige que el valor viaje de algún modo, así que (b) sola no puede
 * funcionar; (a) lo resuelve y el aviso queda innecesario.
 *
 * La fila manda: al cargar capital, si hay fila portadora su monto pasa
 * a cfg (adopción). Sin fila no se publica nada en la carga: un capital
 * solo en cfg (legado, o puesto a mano) sigue valiendo como antes y
 * empieza a viajar la primera vez que se establece con
 * establecerCapitalInicial — publicar en la carga sería un efecto
 * secundario en una lectura (crearía una fila en cada teléfono con un
 * cfg viejo y rompería los conteos de filas de los tests que siembran
 * cfg; este archivo lo comprueba en «sin fila no se publica nada»).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useCobro, huellaCarrito } from '../src/composables/useCobro';
import { useUIStore } from '../src/stores/useUIStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useCapitalStore, esAporteSinAsignar } from '../src/stores/useCapitalStore';
import { useSociosStore } from '../src/stores/useSociosStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useTurnosStore } from '../src/stores/useTurnosStore';
import { toastMsg } from '../src/utils/toast';
import { TOAST } from '../src/constants';
import { precioConDescuento, descuentoDeItemVenta, ID_CAPITAL_INICIAL, esCapitalInicial } from '../src/types';
import { saldoCajaDe } from '../src/services/saldoCaja';
import { generarAsientos } from '../src/services/libroDiario';
import { validarFilaRemota } from '../src/sync/motor';

const AHORA = () => new Date().toISOString();

async function limpiarDb() {
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.fiados.clear(),
    db.movCaja.clear(),
    db.asientos.clear(),
    db.capital.clear(),
    db.retiros.clear(),
    db.socios.clear(),
    db.cambios.clear(),
    db.config.clear(),
  ]);
}

/** Siembra un producto con un lote FIFO y devuelve los ids. */
async function semillar(producto, lotes) {
  await db.productos.put(producto);
  for (const l of lotes) await db.lotes.put(l);
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await limpiarDb();
  setActivePinia(createPinia());
});

// ===========================================================================
// P12: descuento por ítem
// ===========================================================================
describe('P12: descuento por ítem en la venta', () => {
  it('descuento reduce el total y la ganancia; el precio original queda guardado', async () => {
    await semillar({ id: 'p_1', nombre: 'Refresco', precio: 15 }, [
      { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 0, costo: 10, fecha: AHORA() },
    ]);
    const ventas = useVentasStore();
    // 2 × 15 catálogo, descuento 5/u → 2 × 10 cobrado; costo FIFO 2 × 10.
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 2, precio: 15, descuento: 5, unidad: 'u' }];

    const { procesarVenta } = useCobro();
    await procesarVenta();

    const v = (await db.ventas.toArray())[0];
    expect(v.total).toBe(20);
    expect(v.ganancia).toBe(0);
    expect(v.items[0].precio).toBe(10);
    expect(v.items[0].precioOriginal).toBe(15);
    expect(v.items[0].descuento).toBe(5);
    expect(descuentoDeItemVenta(v.items[0])).toBe(5);
    // El FIFO no se toca: el costo es por cantidad, no por precio.
    expect(v.items[0].costo).toBe(20);
    expect(v.items[0].lotesUsados).toEqual([{ loteId: 'l_1', cantidad: 2, costo: 10 }]);
    const lote = await db.lotes.get('l_1');
    expect(lote.cantidadVendida).toBe(2);
    expect(toastMsg).toHaveBeenCalledWith(
      'Venta exitosa: $20.00',
      expect.anything(),
      'Deshacer',
      expect.any(Function),
      30000,
      'deshacer-cobro'
    );
  });

  it('sin descuento la venta queda con la forma de siempre', async () => {
    await semillar({ id: 'p_1', nombre: 'Refresco', precio: 15 }, [
      { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 0, costo: 10, fecha: AHORA() },
    ]);
    useVentasStore().carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 2, precio: 15, unidad: 'u' }];

    await useCobro().procesarVenta();

    const v = (await db.ventas.toArray())[0];
    expect(v.total).toBe(30);
    expect(v.ganancia).toBe(10);
    expect(v.items[0].precio).toBe(15);
    expect(v.items[0].precioOriginal).toBeUndefined();
    expect(v.items[0].descuento).toBeUndefined();
  });

  it('descuento mayor que el precio se limita: precio 0 (regalo), sin negativos', async () => {
    await semillar({ id: 'p_1', nombre: 'Refresco', precio: 15 }, [
      { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 0, costo: 10, fecha: AHORA() },
    ]);
    useVentasStore().carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 1, precio: 15, descuento: 20 }];

    await useCobro().procesarVenta();

    const v = (await db.ventas.toArray())[0];
    expect(v.items[0].precio).toBe(0);
    expect(v.items[0].precioOriginal).toBe(15);
    expect(v.items[0].descuento).toBe(15);
    expect(v.total).toBe(0);
    expect(v.ganancia).toBe(-10);
    expect(precioConDescuento(15, 20)).toBe(0);
    expect(precioConDescuento(15, 0)).toBe(15);
  });

  it('descuento negativo o no numérico se rechaza sin guardar la venta', async () => {
    await semillar({ id: 'p_1', nombre: 'Refresco', precio: 15 }, [
      { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 0, costo: 10, fecha: AHORA() },
    ]);
    const ventas = useVentasStore();
    const { procesarVenta, procesandoVenta } = useCobro();

    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 1, precio: 15, descuento: -5 }];
    await procesarVenta();
    expect(await db.ventas.count()).toBe(0);
    expect(toastMsg).toHaveBeenCalledWith(expect.stringContaining('descuento'), TOAST.BAD);
    expect(procesandoVenta.value).toBe(false);

    vi.clearAllMocks();
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 1, precio: 15, descuento: 'abc' }];
    await procesarVenta();
    expect(await db.ventas.count()).toBe(0);
    expect(toastMsg).toHaveBeenCalledWith(expect.stringContaining('descuento'), TOAST.BAD);
  });

  it('venta rápida con descuento: total y ganancia sobre lo cobrado', async () => {
    useVentasStore().carrito = [
      {
        productoId: 'rapida_x',
        nombre: 'Venta libre',
        cant: 3,
        precio: 100,
        descuento: 10,
        ventaRapida: true,
        costo: 40,
      },
    ];

    await useCobro().procesarVenta();

    const v = (await db.ventas.toArray())[0];
    expect(v.total).toBe(270);
    expect(v.ganancia).toBe(150);
    expect(v.items[0].precio).toBe(90);
    expect(v.items[0].precioOriginal).toBe(100);
    expect(v.items[0].descuento).toBe(10);
  });

  it('el total del carrito y del modal reflejan el descuento', async () => {
    await semillar({ id: 'p_1', nombre: 'Refresco', precio: 15 }, [
      { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 0, costo: 10, fecha: AHORA() },
    ]);
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 2, precio: 15, descuento: 5, unidad: 'u' }];

    expect(ventas.totalCarrito).toBe(20);
    expect(ventas.subTotalItem(ventas.carrito[0])).toBe(20);
    expect(ventas.gananciaItem(ventas.carrito[0])).toBe(0);

    const { iniciarCobro, cobroModal } = useCobro();
    iniciarCobro();
    expect(useUIStore().cobroAbierto).toBe(true);
    expect(cobroModal.total).toBe(20);
  });

  it('venta fiada con descuento: el fiado debe lo cobrado, no el catálogo', async () => {
    await semillar({ id: 'p_1', nombre: 'Refresco', precio: 15 }, [
      { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 0, costo: 10, fecha: AHORA() },
    ]);
    useVentasStore().carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 2, precio: 15, descuento: 5 }];
    const { procesarVenta, cobroModal } = useCobro();
    cobroModal.metodoPago = 'fiado';
    cobroModal.clienteId = 'c_1';
    cobroModal.clienteNombre = 'Juan Pérez';

    await procesarVenta();

    const fiados = await db.fiados.toArray();
    expect(fiados).toHaveLength(1);
    expect(fiados[0].total).toBe(20);
    expect(fiados[0].saldoPendiente).toBe(20);
    expect(fiados[0].cliente).toBe('Juan Pérez');
  });

  it('la huella cambia con el descuento (idempotencia)', () => {
    const base = { productoId: 'p_1', cant: 2, precio: 15, unidad: 'u' };
    expect(huellaCarrito([base])).not.toBe(huellaCarrito([{ ...base, descuento: 5 }]));
    expect(huellaCarrito([base])).toBe(huellaCarrito([{ ...base }]));
  });

  it('una venta con descuento pasa la validación de sync (total y ganancia coherentes)', async () => {
    await semillar({ id: 'p_1', nombre: 'Refresco', precio: 15 }, [
      { id: 'l_1', productoId: 'p_1', cantidadInicial: 10, cantidadVendida: 0, costo: 10, fecha: AHORA() },
    ]);
    useVentasStore().carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 2, precio: 15, descuento: 5 }];
    await useCobro().procesarVenta();
    const v = (await db.ventas.toArray())[0];

    expect(
      validarFilaRemota({ tabla: 'ventas', id: v.id, datos: v, borrado: false, ts: Date.now(), dispositivo: 'dev_x' })
    ).toBeNull();
  });

  it('el libro diario registra la venta por lo cobrado y el costo intacto', () => {
    const venta = {
      id: 'v_desc',
      fecha: AHORA(),
      items: [
        {
          productoId: 'p_1',
          nombre: 'Refresco',
          cantidad: 2,
          precio: 10,
          precioOriginal: 15,
          descuento: 5,
          costo: 20,
          ganancia: 0,
          lotesUsados: [],
        },
      ],
      total: 20,
      ganancia: 0,
      anulada: false,
    };
    const asientos = generarAsientos({
      capitalInicial: 0,
      ventas: [venta],
      compras: [],
      gastos: [],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: [],
      lotes: [],
    });
    expect(asientos.find((a) => a.id === 'venta:v_desc').monto).toBe(20);
    expect(asientos.find((a) => a.id === 'costo:v_desc').monto).toBe(20);
  });
});

describe('P12: rendimiento del cobro con descuento', () => {
  it('procesarVenta con descuento queda por debajo de 500 ms', async () => {
    await semillar({ id: 'p_1', nombre: 'Refresco', precio: 15 }, [
      { id: 'l_1', productoId: 'p_1', cantidadInicial: 100, cantidadVendida: 0, costo: 10, fecha: AHORA() },
    ]);
    const ventas = useVentasStore();
    const { procesarVenta } = useCobro();
    // Calentamiento: la primera llamada paga el arranque perezoso.
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 1, precio: 15, descuento: 5 }];
    await procesarVenta();

    const tiempos = [];
    for (let i = 0; i < 5; i++) {
      ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 1, precio: 15, descuento: 5 }];
      const t0 = performance.now();
      await procesarVenta();
      tiempos.push(performance.now() - t0);
    }
    expect(await db.ventas.count()).toBe(6);
    const mejor = Math.min(...tiempos);
    expect(mejor).toBeLessThan(500);
  });
});

// ===========================================================================
// P14: capital inicial sincronizable
// ===========================================================================
describe('P14: capital inicial sincronizable (fila portadora en capital)', () => {
  it('establecerCapitalInicial crea la fila portadora y el espejo en cfg', async () => {
    const store = useCapitalStore();

    const monto = await store.establecerCapitalInicial(500);

    expect(monto).toBe(500);
    const fila = await db.capital.get(ID_CAPITAL_INICIAL);
    expect(fila).toMatchObject({ id: ID_CAPITAL_INICIAL, monto: 500, nota: 'Capital inicial', tipo: 'inicial' });
    expect(esCapitalInicial(fila)).toBe(true);
    expect(useConfigStore().cfg.capitalInicial).toBe(500);
    expect((await db.config.get('cfg')).value.capitalInicial).toBe(500);
    expect(store.capitalInicial).toBe(500);
    expect(store.capitalTotal).toBe(500);
  });

  it('la fila portadora registra un cambio para sincronizar (viaja)', async () => {
    await useCapitalStore().establecerCapitalInicial(500);

    const entradas = await db.cambios.where('[tabla+registroId]').equals(['capital', ID_CAPITAL_INICIAL]).toArray();
    expect(entradas.length).toBeGreaterThanOrEqual(1);
    expect(entradas[entradas.length - 1]).toMatchObject({
      tabla: 'capital',
      registroId: ID_CAPITAL_INICIAL,
      tipo: 'put',
      propagar: 1,
    });
  });

  it('segunda llamada actualiza la misma fila (no duplica)', async () => {
    const store = useCapitalStore();
    await store.establecerCapitalInicial(500);
    await store.establecerCapitalInicial(700);

    expect(await db.capital.count()).toBe(1);
    expect((await db.capital.get(ID_CAPITAL_INICIAL)).monto).toBe(700);
    expect(useConfigStore().cfg.capitalInicial).toBe(700);
    expect(store.capitalTotal).toBe(700);
  });

  it('monto inválido se rechaza y no toca nada', async () => {
    const store = useCapitalStore();
    await expect(store.establecerCapitalInicial(-1)).rejects.toThrow(/0 o mayor/);
    await expect(store.establecerCapitalInicial(NaN)).rejects.toThrow(/0 o mayor/);
    await expect(store.establecerCapitalInicial(Infinity)).rejects.toThrow(/0 o mayor/);
    await expect(store.establecerCapitalInicial('abc')).rejects.toThrow(/0 o mayor/);
    expect(await db.capital.count()).toBe(0);
    expect(await db.cambios.count()).toBe(0);
    expect(useConfigStore().cfg.capitalInicial).toBe(0);
  });

  it('adopción: la fila que llega de otro teléfono pasa a cfg al cargar capital', async () => {
    await db.capital.put({
      id: ID_CAPITAL_INICIAL,
      fecha: AHORA(),
      monto: 800,
      nota: 'Capital inicial',
      tipo: 'inicial',
    });
    await db.config.put({ key: 'cfg', value: { capitalInicial: 300 } });

    await useCapitalStore().cargarCapital();

    expect(useConfigStore().cfg.capitalInicial).toBe(800);
    expect((await db.config.get('cfg')).value.capitalInicial).toBe(800);
    expect(useCapitalStore().capitalInicial).toBe(800);
    expect(useCapitalStore().capitalTotal).toBe(800);
  });

  it('sin fila no se publica nada en la carga (legado intacto)', async () => {
    await db.config.put({ key: 'cfg', value: { capitalInicial: 100 } });
    useConfigStore().cfg.capitalInicial = 100;

    await useCapitalStore().cargarCapital();

    expect(await db.capital.count()).toBe(0);
    expect(await db.cambios.count()).toBe(0);
    expect(useConfigStore().cfg.capitalInicial).toBe(100);
    expect(useCapitalStore().capitalTotal).toBe(100);
  });

  it('sin doble conteo: aportes, capital total, caja, libro y patrimonio', async () => {
    const store = useCapitalStore();
    await store.establecerCapitalInicial(500);
    await store.registrarAporte({ monto: 200, nota: 'Aporte de prueba' });
    const filas = await db.capital.toArray();
    expect(filas).toHaveLength(2);

    // Aportes: solo el aporte normal; la portadora no es aporte.
    expect(store.aportesTotal).toBe(200);
    expect(store.capitalTotal).toBe(700);
    expect(store.capitalInicial).toBe(500);
    expect(esAporteSinAsignar(filas.find((x) => x.id === ID_CAPITAL_INICIAL))).toBe(false);
    expect(store.movPatrimonio).toHaveLength(1);
    expect(store.movPatrimonio[0].monto).toBe(200);

    // Caja: ini + aportes, sin duplicar el inicial.
    expect(
      saldoCajaDe({
        capitalInicial: 500,
        capital: filas,
        socios: [],
        ventas: [],
        compras: [],
        retiros: [],
        movCaja: [],
      })
    ).toBe(700);

    // Libro: un asiento de capital inicial y uno de aporte; ninguno de
    // más por la portadora.
    const asientos = generarAsientos({
      capitalInicial: 500,
      ventas: [],
      compras: [],
      gastos: [],
      capital: filas,
      retiros: [],
      movCaja: [],
      ajustes: [],
      lotes: [],
    });
    expect(asientos.find((a) => a.id === 'capitalInicial:cfg').monto).toBe(500);
    expect(asientos.filter((a) => a.refTipo === 'aporte')).toHaveLength(1);
    expect(asientos.find((a) => a.refTipo === 'aporte').monto).toBe(200);
    expect(asientos.some((a) => a.id === 'aporte:' + ID_CAPITAL_INICIAL)).toBe(false);
  });

  it('el flujo de turno no suma el capital inicial como aporte', async () => {
    const capital = useCapitalStore();
    const fechaTurno = '2026-06-01T10:00:00.000Z';
    capital.capital = [
      { id: ID_CAPITAL_INICIAL, fecha: fechaTurno, monto: 500, nota: 'Capital inicial', tipo: 'inicial' },
      { id: 'k_aporte', fecha: fechaTurno, monto: 200, nota: 'Aporte en el turno' },
    ];
    useSociosStore().socios = [];
    capital.retiros = [];

    const flujo = useTurnosStore().calcularFlujoTurno(
      { id: 't1', fechaApertura: '2026-06-01T00:00:00.000Z', estado: 'abierto', efectivoInicial: 0 },
      new Date('2026-06-02T00:00:00.000Z')
    );
    expect(flujo.aportes).toBe(200);
  });

  it('la fila portadora pasa la validación de sync', () => {
    const fila = { id: ID_CAPITAL_INICIAL, fecha: AHORA(), monto: 500, nota: 'Capital inicial', tipo: 'inicial' };
    expect(
      validarFilaRemota({
        tabla: 'capital',
        id: ID_CAPITAL_INICIAL,
        datos: fila,
        borrado: false,
        ts: Date.now(),
        dispositivo: 'dev_x',
      })
    ).toBeNull();
  });
});

describe('P14: rendimiento del capital inicial', () => {
  it('establecerCapitalInicial queda por debajo de 100 ms', async () => {
    const store = useCapitalStore();
    // Calentamiento: la primera llamada paga el arranque perezoso.
    await store.establecerCapitalInicial(100);

    const tiempos = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      await store.establecerCapitalInicial(100 + i);
      tiempos.push(performance.now() - t0);
    }
    expect((await db.capital.get(ID_CAPITAL_INICIAL)).monto).toBe(104);
    const mejor = Math.min(...tiempos);
    expect(mejor).toBeLessThan(100);
  });
});
