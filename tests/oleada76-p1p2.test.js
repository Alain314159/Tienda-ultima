/**
 * Regresión oleada 7.6.0 (revisión independiente P1/P2):
 * - P1-1 abono a deuda total / abono suelto en dos pestañas: la deuda
 *   bajaba doble y la caja entraba una sola vez (mismo grupo/id).
 * - P1-2 cambio divergente en dos teléfonos: la venta v-cambio del
 *   gesto perdedor quedaba huérfana e inventaba caja/ganancia.
 * - P2-1 libro: venta de total 0 no asentaba su costo.
 * - P2-2 conteo: ajuste manual posterior al conteo descontaba doble.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db, TiendaProDB } from '../src/db';
import { toastMsg } from '../src/utils/toast';
import { useFiadosStore } from '../src/stores/useFiadosStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { saldoCajaFresco } from '../src/services/saldoCaja';
import { generarAsientos, CUENTAS } from '../src/services/libroDiarioGeneracion';
import { balanceGeneral } from '../src/services/libroDiarioConsultas';
import {
  aplicarConteo,
  crearBorradorConteo,
  guardarBorradorConteo,
  leerDatosConteo,
  registrarContado,
  revisarConteo,
} from '../src/services/conteo';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, obtenerEstadoCompleto } from '../src/sync/motor';

const DIA = 86400000;
const hace = (dias) => new Date(Date.now() - dias * DIA).toISOString();
const AHORA = () => new Date().toISOString();

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  for (const t of [
    'fiados',
    'clientes',
    'movCaja',
    'asientos',
    'cambios',
    'config',
    'ventas',
    'lotes',
    'productos',
    'ajustes',
    'cierres',
  ]) {
    await db.table(t).clear();
  }
  useConfigStore().cfg.periodoInicio = hace(90);
  useConfigStore().cfg.capitalInicial = 0;
});

function fiado300() {
  return {
    id: 'f1',
    ventaId: 'v-f1',
    cliente: 'María',
    clienteId: 'c1',
    total: 300,
    abonado: 0,
    saldoPendiente: 300,
    fechaVenta: hace(10),
    fechaVencimiento: null,
    estado: 'pendiente',
    abonos: [],
    actualizadoEn: 1,
  };
}

/** Dos pestañas: dos Pinia (memoria propia) sobre la misma BD y diario. */
async function dosPestanas() {
  const piniaA = createPinia();
  setActivePinia(piniaA);
  useConfigStore().cfg.periodoInicio = hace(90);
  const storeA = useFiadosStore(piniaA);
  await storeA.cargarFiados();
  const piniaB = createPinia();
  setActivePinia(piniaB);
  useConfigStore().cfg.periodoInicio = hace(90);
  const storeB = useFiadosStore(piniaB);
  await storeB.cargarFiados();
  return { storeA, storeB };
}

describe('P1-1 abonos en dos pestañas', () => {
  it('deuda total: mismo grupo en dos pestañas baja la deuda y entra a caja una sola vez', async () => {
    await db.fiados.put(fiado300());
    const { storeA, storeB } = await dosPestanas();
    const ref = { clienteId: 'c1', cliente: 'María' };
    const [a, b] = await Promise.all([
      storeA.registrarAbonoDeudaTotal(ref, 100),
      storeB.registrarAbonoDeudaTotal(ref, 100),
    ]);
    expect(a.montoRegistrado).toBe(100);
    expect(b.montoRegistrado).toBe(100);
    const f = await db.fiados.get('f1');
    expect(f.abonos).toHaveLength(1);
    expect(f.abonado).toBe(100);
    expect(f.saldoPendiente).toBe(200);
    expect(await db.movCaja.count()).toBe(1);
    expect(await saldoCajaFresco(0)).toBe(100);
  });

  it('abono suelto: mismo id en dos pestañas no duplica deuda ni caja', async () => {
    await db.fiados.put(fiado300());
    const { storeA, storeB } = await dosPestanas();
    const [a, b] = await Promise.all([storeA.registrarAbono('f1', 100), storeB.registrarAbono('f1', 100)]);
    expect(a.saldoPendiente).toBe(200);
    expect(b.saldoPendiente).toBe(200);
    const f = await db.fiados.get('f1');
    expect(f.abonos).toHaveLength(1);
    expect(f.abonado).toBe(100);
    expect(await db.movCaja.count()).toBe(1);
    expect(await saldoCajaFresco(0)).toBe(100);
  });
});

async function sembrarCambioHuerfano() {
  await db.productos.bulkPut([
    { id: 'p1', nombre: 'Leche', precio: 10, archivado: false },
    { id: 'p2', nombre: 'Queso', precio: 25, archivado: false },
  ]);
  await db.lotes.bulkPut([
    { id: 'l1', productoId: 'p1', cantidadInicial: 20, cantidadVendida: 10, costo: 5, fecha: hace(5) },
    { id: 'l3', productoId: 'p2', cantidadInicial: 10, cantidadVendida: 1, costo: 12, fecha: hace(3) },
  ]);
  // Ganadora del LWW: devolución simple de 2 Leche (reembolso 20).
  await db.ventas.put({
    id: 'v1',
    fecha: AHORA(),
    items: [
      {
        productoId: 'p1',
        nombre: 'Leche',
        cantidad: 8,
        precio: 10,
        costo: 40,
        ganancia: 40,
        cantidadDevuelta: 2,
        lotesUsados: [{ loteId: 'l1', cantidad: 8, costo: 5 }],
      },
    ],
    total: 100,
    ganancia: 50,
    anulada: false,
    metodoPago: 'efectivo',
    devoluciones: [
      {
        id: 'dev-v1-ganadora',
        fecha: AHORA(),
        motivo: 'Devolución del cliente',
        tipo: 'devolucion',
        lineas: [{ itemIndex: 0, productoId: 'p1', nombre: 'Leche', cantidad: 2, precio: 10, costo: 10, ganancia: 10 }],
        totalDevuelto: 20,
        costoDevuelto: 10,
        gananciaRevertida: 10,
        metodoPago: 'efectivo',
        reembolsoCaja: 20,
        reduccionFiado: 0,
        diferenciaExtinguida: 0,
        movId: 'mc-dev-v1-ganadora',
      },
    ],
  });
  await db.movCaja.put({
    id: 'mc-dev-v1-ganadora',
    fecha: AHORA(),
    registradaEn: AHORA(),
    tipo: 'egreso',
    monto: 20,
    concepto: 'Devolución: Leche',
    metodoPago: 'efectivo',
  });
  // Perdedora: su devolución-cambio no sobrevivió, pero la venta nueva sí.
  await db.ventas.put({
    id: 'v-cambio-dev-v1-perdedora',
    fecha: AHORA(),
    items: [
      {
        productoId: 'p2',
        nombre: 'Queso',
        cantidad: 1,
        precio: 25,
        costo: 12,
        ganancia: 13,
        lotesUsados: [{ loteId: 'l3', cantidad: 1, costo: 12 }],
      },
    ],
    total: 25,
    ganancia: 13,
    anulada: false,
    metodoPago: 'efectivo',
  });
}

describe('P1-2 venta de cambio huérfana', () => {
  it('al cargar ventas se anula con aviso y motivo, sin borrarla ni inventar caja/ganancia/stock', async () => {
    await sembrarCambioHuerfano();
    await useVentasStore().cargarVentas();

    const huerfana = await db.ventas.get('v-cambio-dev-v1-perdedora');
    expect(huerfana).toBeTruthy(); // no se borra en silencio
    expect(huerfana.anulada).toBe(true);
    expect(huerfana.motivoAnulacion).toMatch(/cambio/i);
    expect(huerfana.fechaAnulacion).toBeTruthy();
    // Aviso visible al anularla.
    expect(toastMsg.mock.calls.flat().join(' ')).toMatch(/cambio/i);
    // Caja: 100 − 20 de reembolso; el Queso huérfano no inventa 25.
    expect(await saldoCajaFresco(0)).toBe(80);
    // Stock del Queso restaurado a su lote.
    const l3 = await db.lotes.get('l3');
    expect(l3.cantidadInicial - l3.cantidadVendida).toBe(10);
    // Ganancia del período sin la huérfana: 50 − 10 revertidos.
    expect(useVentasStore().gananciaBrutaPeriodo).toBe(40);
    expect(useVentasStore().ventasPeriodo).toBe(80);
    // Segunda carga: idempotente, no restaura stock otra vez ni re-avisa.
    vi.clearAllMocks();
    await useVentasStore().cargarVentas();
    expect((await db.lotes.get('l3')).cantidadVendida).toBe(0);
    expect(toastMsg).not.toHaveBeenCalled();
  });

  it('si la devolución viva aparece después, la venta de cambio revive', async () => {
    await sembrarCambioHuerfano();
    await useVentasStore().cargarVentas();
    expect((await db.ventas.get('v-cambio-dev-v1-perdedora')).anulada).toBe(true);

    // Llega por sync la versión de la venta original con el cambio vivo.
    const v1 = await db.ventas.get('v1');
    await db.ventas.put({
      ...v1,
      devoluciones: [
        {
          ...v1.devoluciones[0],
          id: 'dev-v1-perdedora',
          tipo: 'cambio',
          ventaNuevaId: 'v-cambio-dev-v1-perdedora',
          diferencia: 5,
        },
      ],
    });
    await useVentasStore().cargarVentas();
    const revivida = await db.ventas.get('v-cambio-dev-v1-perdedora');
    expect(revivida.anulada).toBe(false);
    expect((await db.lotes.get('l3')).cantidadVendida).toBe(1);
    expect(await saldoCajaFresco(0)).toBe(105);
  });

  it('huérfana fiada: su fiado deja de deber', async () => {
    await sembrarCambioHuerfano();
    const huerfana = await db.ventas.get('v-cambio-dev-v1-perdedora');
    await db.ventas.put({ ...huerfana, metodoPago: 'fiado' });
    await db.fiados.put({
      id: 'f-v-cambio-dev-v1-perdedora',
      ventaId: 'v-cambio-dev-v1-perdedora',
      cliente: 'María',
      total: 25,
      abonado: 0,
      saldoPendiente: 25,
      fechaVenta: AHORA(),
      estado: 'pendiente',
      abonos: [],
    });
    await useVentasStore().cargarVentas();
    expect((await db.ventas.get('v-cambio-dev-v1-perdedora')).anulada).toBe(true);
    const fiado = await db.fiados.get('f-v-cambio-dev-v1-perdedora');
    expect(fiado.saldoPendiente).toBe(0);
  });
});

describe('P1-2 al sincronizar', () => {
  const A = new TiendaProDB('Oleada76SyncA');
  const B = new TiendaProDB('Oleada76SyncB');
  const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
  const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };
  afterAll(async () => {
    await A.delete();
    await B.delete();
  });

  it('la huérfana que llega por sync se anula en destino y el aviso viaja en el resultado', async () => {
    await A.lotes.put({
      id: 'l3',
      productoId: 'p2',
      cantidadInicial: 10,
      cantidadVendida: 1,
      costo: 12,
      fecha: hace(3),
    });
    await A.ventas.put({
      id: 'v-cambio-dev-x',
      fecha: AHORA(),
      items: [
        {
          productoId: 'p2',
          nombre: 'Queso',
          cantidad: 1,
          precio: 25,
          costo: 12,
          ganancia: 13,
          lotesUsados: [{ loteId: 'l3', cantidad: 1, costo: 12 }],
        },
      ],
      total: 25,
      ganancia: 13,
      anulada: false,
      metodoPago: 'efectivo',
    });
    const res = await aplicarRemotas(ctxB, await obtenerEstadoCompleto(ctxA), 'prueba');
    const enB = await B.ventas.get('v-cambio-dev-x');
    expect(enB).toBeTruthy();
    expect(enB.anulada).toBe(true);
    expect(enB.motivoAnulacion).toMatch(/cambio/i);
    expect(res.avisos.join(' ')).toMatch(/cambio/i);
    expect((await B.lotes.get('l3')).cantidadVendida).toBe(0);
  });
});

describe('P2-1 libro: venta de total 0', () => {
  it('asienta el costo aunque no entre ingreso', () => {
    const asientos = generarAsientos({
      capitalInicial: 0,
      ventas: [
        {
          id: 'v-regalo',
          fecha: AHORA(),
          items: [{ productoId: 'p2', nombre: 'Queso', cantidad: 1, precio: 0, costo: 12, ganancia: -12 }],
          total: 0,
          ganancia: -12,
          anulada: false,
          metodoPago: 'efectivo',
        },
      ],
      compras: [],
      gastos: [],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: [],
      lotes: [],
      fiados: [],
    });
    const costo = asientos.filter((a) => a.refTipo === 'costo' && a.refId === 'v-regalo');
    expect(costo).toHaveLength(1);
    expect(costo[0]).toMatchObject({ cuentaDebe: CUENTAS.COSTO, cuentaHaber: CUENTAS.INVENTARIO, monto: 12 });
    // Sin asiento de ingreso por 0.
    expect(asientos.filter((a) => a.cuentaHaber === CUENTAS.INGRESOS)).toHaveLength(0);
    const bal = balanceGeneral(asientos);
    expect(bal.resultado).toBe(-12);
    expect(bal.inventario).toBe(-12);
  });
});

describe('P2-2 conteo con ajuste manual posterior', () => {
  it('marca para recontar mostrando el stock actual y no descuenta doble', async () => {
    await db.productos.put({ id: 'p-cafe', nombre: 'Café', precio: 10, unidad: 'und', archivado: false });
    await db.lotes.put({
      id: 'l-cafe',
      productoId: 'p-cafe',
      productoNombre: 'Café',
      cantidadInicial: 20,
      cantidadVendida: 0,
      costo: 1,
      fecha: hace(50),
    });
    const periodoInicio = hace(20);
    await db.config.put({ key: 'cfg', value: { periodoInicio } });
    const datos = await leerDatosConteo();
    const borrador = crearBorradorConteo({
      productos: datos.productos,
      lotes: datos.lotes,
      periodoInicio,
      sesionId: 'sesion-p22',
    });
    await guardarBorradorConteo(borrador);
    // Contó 17 (faltan 3) hace una hora.
    await registrarContado(borrador, 'p-cafe', 17, new Date(Date.now() - 3600000).toISOString());
    // Después, un ajuste manual ya descontó esos 3: stock real 17.
    await db.ajustes.put({
      id: 'aj-manual',
      fecha: AHORA(),
      productoId: 'p-cafe',
      productoNombre: 'Café',
      cantidad: -3,
      motivo: 'merma',
      costoPerdida: 3,
    });
    const lote = await db.lotes.get('l-cafe');
    await db.lotes.put({ ...lote, cantidadVendida: 3 });

    const revision = revisarConteo(borrador, await leerDatosConteo());
    const fila = revision.filas.find((f) => f.productoId === 'p-cafe');
    expect(fila.estado).toBe('cambiado');
    expect(fila.stockActual).toBe(17);

    const r = await aplicarConteo(borrador, (d) => useAjustesStore().registrarAjuste(d));
    expect(r.aplicados).toHaveLength(0);
    expect(r.bloqueados).toHaveLength(1);
    expect(r.bloqueados[0].mensaje).toContain('17');
    const loteFinal = await db.lotes.get('l-cafe');
    expect(loteFinal.cantidadInicial - loteFinal.cantidadVendida).toBe(17);
  });
});
