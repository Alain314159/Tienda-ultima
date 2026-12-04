/**
 * Tests del método de pago en el cobro (oleada P0-2+3, Tarea A):
 * - selector efectivo/transferencia/tarjeta en el cobro; 'fiado' existe
 *   en el tipo y en el schema para la oleada posterior, pero NO se
 *   ofrece aún en la UI (un fiado sin cliente no tiene sentido).
 * - solo el efectivo suma a saldoCaja y debita Caja en el Libro Diario;
 *   transferencia/tarjeta debitan su cuenta propia y no entran a caja.
 * - compatibilidad con ventas viejas sin metodoPago (= efectivo).
 * - el efectivo esperado del turno solo cuenta ventas en efectivo.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { metodoPagoDeVenta } from '../src/types';
import { metodoPagoVentaSchema } from '../src/schemas';
import { generarAsientos, CUENTAS, sumaDebe } from '../src/services/libroDiario';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useTurnosStore } from '../src/stores/useTurnosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useCobro, CLAVE_VENTA_EN_CURSO } from '../src/composables/useCobro';
import { useUIStore } from '../src/stores/useUIStore';

const AHORA = () => new Date().toISOString();

function venta(id, total, metodoPago, anulada = false) {
  const v = { id, fecha: AHORA(), items: [], total, ganancia: 0, anulada };
  if (metodoPago !== undefined) v.metodoPago = metodoPago;
  return v;
}

async function limpiarDb() {
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.turnos.clear(),
    db.config.clear(),
    db.asientos.clear(),
  ]);
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await limpiarDb();
  setActivePinia(createPinia());
});

describe('metodoPagoDeVenta (compatibilidad con ventas viejas)', () => {
  it('venta sin metodoPago = efectivo', () => {
    expect(metodoPagoDeVenta(venta('v_1', 100))).toBe('efectivo');
  });

  it('respeta transferencia, tarjeta y fiado', () => {
    expect(metodoPagoDeVenta(venta('v_1', 100, 'transferencia'))).toBe('transferencia');
    expect(metodoPagoDeVenta(venta('v_1', 100, 'tarjeta'))).toBe('tarjeta');
    expect(metodoPagoDeVenta(venta('v_1', 100, 'fiado'))).toBe('fiado');
  });

  it('un valor desconocido cae a efectivo (respaldo editado a mano)', () => {
    expect(metodoPagoDeVenta(venta('v_1', 100, 'otro'))).toBe('efectivo');
    expect(metodoPagoDeVenta(venta('v_1', 100, 'bitcoin'))).toBe('efectivo');
  });
});

describe('metodoPagoVentaSchema (Zod)', () => {
  it('acepta los cuatro métodos y por defecto es efectivo', () => {
    expect(metodoPagoVentaSchema.parse('transferencia')).toBe('transferencia');
    expect(metodoPagoVentaSchema.parse('tarjeta')).toBe('tarjeta');
    expect(metodoPagoVentaSchema.parse('fiado')).toBe('fiado');
    expect(metodoPagoVentaSchema.parse(undefined)).toBe('efectivo');
  });

  it('rechaza valores fuera del enum', () => {
    expect(metodoPagoVentaSchema.safeParse('otro').success).toBe(false);
    expect(metodoPagoVentaSchema.safeParse('').success).toBe(false);
  });
});

describe('saldoCaja solo cuenta el efectivo', () => {
  async function sembrarVentas() {
    useVentasStore().ventas = [
      venta('v_ef', 100, 'efectivo'),
      venta('v_tr', 50, 'transferencia'),
      venta('v_tj', 30, 'tarjeta'),
      venta('v_fi', 20, 'fiado'),
      venta('v_vieja', 10), // sin metodoPago: venta vieja = efectivo
      venta('v_anul', 999, 'efectivo', true), // anulada: no cuenta en ningún lado
    ];
  }

  it('venta por transferencia no suma a saldoCaja; venta en efectivo sí', async () => {
    await sembrarVentas();
    const caja = useCajaStore();
    // capitalInicial 0 por defecto: solo 100 efectivo + 10 vieja
    expect(caja.saldoCaja).toBe(110);
  });

  it('ventasTotal sigue siendo el total de ingresos (todos los métodos)', async () => {
    await sembrarVentas();
    expect(useVentasStore().ventasTotal).toBe(210);
    expect(useVentasStore().ventasEfectivoTotal).toBe(110);
  });
});

describe('Libro Diario por método de pago', () => {
  function datosLibro(ventas) {
    return {
      capitalInicial: 0,
      ventas,
      compras: [],
      gastos: [],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: [],
      lotes: [],
      socios: [],
    };
  }

  it('efectivo debita Caja; transferencia debita Banco; tarjeta debita Tarjeta', () => {
    const asientos = generarAsientos(
      datosLibro([
        venta('v_ef', 100, 'efectivo'),
        venta('v_tr', 50, 'transferencia'),
        venta('v_tj', 30, 'tarjeta'),
      ])
    );
    const porRef = Object.fromEntries(asientos.map((a) => [a.refId, a]));
    expect(porRef.v_ef.cuentaDebe).toBe(CUENTAS.CAJA);
    expect(porRef.v_tr.cuentaDebe).toBe(CUENTAS.BANCO);
    expect(porRef.v_tj.cuentaDebe).toBe(CUENTAS.TARJETA);
    for (const a of asientos) expect(a.cuentaHaber).toBe(CUENTAS.INGRESOS);
  });

  it('fiado debita Cuentas por cobrar y venta vieja sin método debita Caja', () => {
    const asientos = generarAsientos(datosLibro([venta('v_fi', 20, 'fiado'), venta('v_vieja', 10)]));
    const porRef = Object.fromEntries(asientos.map((a) => [a.refId, a]));
    expect(porRef.v_fi.cuentaDebe).toBe(CUENTAS.POR_COBRAR);
    expect(porRef.v_vieja.cuentaDebe).toBe(CUENTAS.CAJA);
  });

  it('el libro sigue balanceado con ventas de todos los métodos', () => {
    const asientos = generarAsientos(
      datosLibro([
        venta('v_ef', 100, 'efectivo'),
        venta('v_tr', 50, 'transferencia'),
        venta('v_tj', 30, 'tarjeta'),
        venta('v_fi', 20, 'fiado'),
      ])
    );
    const debe = sumaDebe(asientos);
    const haber = asientos.reduce((s, a) => s + a.monto, 0);
    expect(debe).toBe(haber);
    expect(debe).toBe(200);
  });
});

describe('turno: el efectivo esperado solo cuenta ventas en efectivo', () => {
  it('cerrarTurno excluye la transferencia del esperado pero la cuenta en ventas', async () => {
    const turnos = useTurnosStore();
    await turnos.abrirTurno(1000);
    useVentasStore().ventas = [venta('v_ef', 100, 'efectivo'), venta('v_tr', 50, 'transferencia')];
    const cerrado = await turnos.cerrarTurno(1100);
    expect(cerrado.ventas).toBe(150);
    expect(cerrado.numVentas).toBe(2);
    expect(cerrado.efectivoEsperado).toBe(1100); // 1000 inicial + 100 efectivo
    expect(cerrado.diferencia).toBe(0);
  });
});

describe('procesarVenta guarda el método de pago', () => {
  async function semillarProducto() {
    await db.productos.put({ id: 'p_1', nombre: 'Refresco', precio: 15, archivado: false });
    await db.lotes.put({
      id: 'l_1',
      productoId: 'p_1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 10,
      fecha: AHORA(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
  }

  it('venta por transferencia queda guardada con metodoPago y no suma a caja', async () => {
    await semillarProducto();
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 2, precio: 15, unidad: 'u' }];
    useUIStore().cobroAbierto = true;

    const { procesarVenta, cobroModal } = useCobro();
    cobroModal.metodoPago = 'transferencia';
    await procesarVenta();

    const enDb = await db.ventas.toArray();
    expect(enDb).toHaveLength(1);
    expect(enDb[0].metodoPago).toBe('transferencia');
    expect(enDb[0].total).toBe(30);
    await ventas.cargarVentas();
    expect(useCajaStore().saldoCaja).toBe(0);
    expect(localStorage.getItem(CLAVE_VENTA_EN_CURSO)).toBeNull();
  });

  it('sin elegir método, la venta queda como efectivo y sí suma a caja', async () => {
    await semillarProducto();
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 2, precio: 15, unidad: 'u' }];
    useUIStore().cobroAbierto = true;

    const { procesarVenta, cobroModal } = useCobro();
    expect(cobroModal.metodoPago).toBe('efectivo');
    await procesarVenta();

    const enDb = await db.ventas.toArray();
    expect(enDb).toHaveLength(1);
    expect(enDb[0].metodoPago).toBe('efectivo');
    await ventas.cargarVentas();
    expect(useCajaStore().saldoCaja).toBe(30);
  });
});
