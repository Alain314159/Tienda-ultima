/**
 * Tests del libro diario de partida doble (services/libroDiario.ts):
 * - generarAsientos: pureza, un asiento por evento, partida doble equilibrada
 * - balanzaDeComprobacion: sumas por cuenta y saldos
 * - regenerarAsientos: persistencia e idempotencia (mismo estado => mismos asientos)
 * - Diagnóstico contable: los saldos del libro CUADRAN con los del sistema
 *   (caja, inventario y resultado neto histórico)
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import {
  generarAsientos,
  balanzaDeComprobacion,
  sumaDebe,
  asientosEnPeriodo,
  balanceGeneral,
  regenerarAsientos,
  CUENTAS,
} from '../src/services/libroDiario';
import { useCajaStore } from '../src/stores/useCajaStore';
import { saldoPendienteDe } from '../src/stores/useFiadosStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useComprasStore } from '../src/stores/useComprasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useCierresStore } from '../src/stores/useCierresStore';

const HACE = (dias) => new Date(Date.now() - dias * 86400000).toISOString();

/**
 * Fixture contablemente coherente (las mismas invariantes que mantiene la app):
 * - capital inicial 100
 * - compra 10 x $10 = 100 (lote 10 unidades, costo 10)
 * - venta 6 x $15 = 90 con COGS 60 (lote queda cantidadVendida 6)
 * - gasto 8 pagado de caja CON su espejo movCaja (movId enlazado)
 * - merma de 2 unidades (costoPerdida 20; lote queda cantidadVendida 8)
 * - ajuste de arqueo: egreso 3 SIN gasto asociado
 * - retiro de ganancia 1
 */
function datosCoherentes() {
  return {
    capitalInicial: 100,
    ventas: [
      {
        id: 'v_1',
        fecha: HACE(1),
        items: [{ productoId: 'p_1', nombre: 'A', cantidad: 6, precio: 15, costo: 60, ganancia: 30, lotesUsados: [] }],
        total: 90,
        ganancia: 30,
        anulada: false,
      },
    ],
    compras: [
      {
        id: 'c_1',
        fecha: HACE(2),
        productoId: 'p_1',
        productoNombre: 'A',
        cantidad: 10,
        costo: 10,
        total: 100,
        anulada: false,
      },
    ],
    gastos: [
      {
        id: 'g_1',
        fecha: HACE(1),
        categoria: 'Luz',
        concepto: 'Recibo',
        monto: 8,
        metodoPago: 'efectivo',
        saleDeCaja: true,
        movId: 'mc_1',
      },
      {
        id: 'g_2',
        fecha: HACE(1),
        categoria: 'Internet',
        concepto: 'Transferido',
        monto: 5,
        metodoPago: 'transferencia',
        saleDeCaja: false,
      },
    ],
    capital: [{ id: 'k_1', fecha: HACE(3), monto: 50, nota: 'aporte' }],
    retiros: [{ id: 'r_1', fecha: HACE(1), monto: 1, concepto: 'premio', tipoRetiro: 'ganancia' }],
    movCaja: [
      { id: 'mc_1', fecha: HACE(1), tipo: 'egreso', monto: 8, concepto: 'Gasto: Recibo', metodoPago: 'efectivo' },
    ],
    ajustes: [
      {
        id: 'a_1',
        fecha: HACE(1),
        productoId: 'p_1',
        productoNombre: 'A',
        cantidad: -2,
        motivo: 'rotura',
        costoPerdida: 20,
      },
    ],
    lotes: [
      {
        id: 'l_1',
        compraId: undefined,
        productoId: 'p_1',
        cantidadInicial: 10,
        cantidadVendida: 8,
        costo: 10,
        fecha: HACE(2),
      },
    ],
  };
}

describe('generarAsientos (puro)', () => {
  it('genera un asiento por cada evento con partida doble equilibrada', () => {
    const asientos = generarAsientos(datosCoherentes());
    // capitalInicial + aporte + compra + venta + costo + gasto x2 + retiro = 8
    // (la merma NO entra: su costoPerdida es 20 > 0... sí entra: son 9)
    expect(asientos).toHaveLength(9);
    for (const a of asientos) {
      expect(a.monto).toBeGreaterThan(0);
      expect(a.cuentaDebe).not.toBe(a.cuentaHaber);
    }
  });

  it('el libro siempre balancea: suma de cargos === suma de abonos', () => {
    const asientos = generarAsientos(datosCoherentes());
    const bal = balanzaDeComprobacion(asientos);
    const totalDebe = bal.reduce((s, f) => s + f.debe, 0);
    const totalHaber = bal.reduce((s, f) => s + f.haber, 0);
    expect(Math.abs(totalDebe - totalHaber)).toBeLessThan(0.01);
    expect(sumaDebe(asientos)).toBeCloseTo(totalDebe, 2);
  });

  it('la venta genera asiento de ingreso y de costo por separado', () => {
    const asientos = generarAsientos(datosCoherentes());
    const venta = asientos.find((a) => a.refTipo === 'venta');
    const costo = asientos.find((a) => a.refTipo === 'costo');
    expect(venta.monto).toBe(90);
    expect(venta.cuentaDebe).toBe(CUENTAS.CAJA);
    expect(venta.cuentaHaber).toBe(CUENTAS.INGRESOS);
    expect(costo.monto).toBe(60);
    expect(costo.cuentaDebe).toBe(CUENTAS.COSTO);
    expect(costo.cuentaHaber).toBe(CUENTAS.INVENTARIO);
  });

  it('el gasto por transferencia NO descuenta la caja: acredita Banco (FIX-A, R1 E7)', () => {
    const asientos = generarAsientos(datosCoherentes());
    const fuera = asientos.find((a) => a.id === 'gasto:g_2');
    expect(fuera.cuentaHaber).toBe(CUENTAS.BANCO);
    const enCaja = asientos.find((a) => a.id === 'gasto:g_1');
    expect(enCaja.cuentaHaber).toBe(CUENTAS.CAJA);
  });

  it('el movCaja espejo de un gasto NO genera ajuste doble', () => {
    const asientos = generarAsientos(datosCoherentes());
    // mc_1 es el espejo de g_1: no debe aparecer como ajusteCaja
    expect(asientos.find((a) => a.refId === 'mc_1')).toBeUndefined();
  });

  it('las ventas y compras anuladas quedan fuera del libro', () => {
    const d = datosCoherentes();
    d.ventas.push({ id: 'v_2', fecha: HACE(1), items: [], total: 999, ganancia: 1, anulada: true });
    d.compras.push({ id: 'c_2', fecha: HACE(1), productoId: 'p_1', cantidad: 1, costo: 1, total: 1, anulada: true });
    const asientos = generarAsientos(d);
    expect(asientos.find((a) => a.refId === 'v_2')).toBeUndefined();
    expect(asientos.find((a) => a.refId === 'c_2')).toBeUndefined();
  });

  it('es determinista: mismo estado => mismos IDs y orden', () => {
    const a1 = generarAsientos(datosCoherentes());
    const a2 = generarAsientos(datosCoherentes());
    expect(a1.map((x) => x.id)).toEqual(a2.map((x) => x.id));
  });

  it('el sobrante se valora desde su lote origen (aj-<id>)', () => {
    const d = datosCoherentes();
    d.ajustes.push({
      id: 'a_2',
      fecha: HACE(1),
      productoId: 'p_1',
      productoNombre: 'A',
      cantidad: 3,
      motivo: 'hallado',
      costoPerdida: 0,
    });
    d.lotes.push({
      id: 'l_2',
      compraId: 'aj-a_2',
      productoId: 'p_1',
      cantidadInicial: 3,
      cantidadVendida: 0,
      costo: 4,
      fecha: HACE(1),
    });
    const asientos = generarAsientos(d);
    const sobrante = asientos.find((a) => a.refTipo === 'sobrante');
    expect(sobrante.monto).toBe(12); // 3 x 4
    expect(sobrante.cuentaDebe).toBe(CUENTAS.INVENTARIO);
  });
});

describe('M9 (HITO 2): fiados con abonos y sobrantes con lote aj-', () => {
  /**
   * Generador ampliado (M9): datosCoherentes() + una venta fiada con su
   * fiado y un abono, y un sobrante valorado desde su lote origen
   * (compraId 'aj-<idAjuste>'). SIN tarjeta ni banco: todo es efectivo
   * o fiado (la venta fiada es crédito, no un cobro con tarjeta).
   */
  function datosConFiadosYSobrante() {
    const d = datosCoherentes();
    // Venta fiada: 4 x $15 = $60, COGS $40
    d.ventas.push({
      id: 'v_f',
      fecha: HACE(1),
      metodoPago: 'fiado',
      items: [{ productoId: 'p_1', nombre: 'A', cantidad: 4, precio: 15, costo: 40, ganancia: 20, lotesUsados: [] }],
      total: 60,
      ganancia: 20,
      anulada: false,
    });
    d.fiados = [
      {
        id: 'f_1',
        ventaId: 'v_f',
        cliente: 'Ana',
        total: 60,
        abonado: 25,
        saldoPendiente: 35,
        fechaVenta: HACE(1),
        estado: 'pendiente',
        abonos: [{ id: 'ab_1', monto: 25, fecha: HACE(1), movId: 'mc_ab1' }],
      },
    ];
    d.movCaja.push({ id: 'mc_ab1', fecha: HACE(1), tipo: 'ingreso', monto: 25, concepto: 'Abono de fiado: Ana' });
    // Sobrante: +3 unidades valoradas desde su lote origen aj-a_2 (3 x $4)
    d.ajustes.push({
      id: 'a_2',
      fecha: HACE(1),
      productoId: 'p_1',
      productoNombre: 'A',
      cantidad: 3,
      motivo: 'hallado',
      costoPerdida: 0,
    });
    d.lotes.push({
      id: 'l_2',
      compraId: 'aj-a_2',
      productoId: 'p_1',
      cantidadInicial: 3,
      cantidadVendida: 0,
      costo: 4,
      fecha: HACE(1),
    });
    return d;
  }

  it('el abono del fiado entra a caja y baja Por cobrar; la venta fiada debita Por cobrar', () => {
    const d = datosConFiadosYSobrante();
    const asientos = generarAsientos(d);
    const abono = asientos.find((a) => a.id === 'abonoFiado:f_1:ab_1');
    expect(abono).toBeDefined();
    expect(abono.monto).toBe(25);
    expect(abono.cuentaDebe).toBe(CUENTAS.CAJA);
    expect(abono.cuentaHaber).toBe(CUENTAS.POR_COBRAR);
    // El espejo movCaja del abono NO genera un segundo asiento de ajuste
    expect(asientos.find((a) => a.refId === 'mc_ab1')).toBeUndefined();
    const ventaFiada = asientos.find((a) => a.id === 'venta:v_f');
    expect(ventaFiada.cuentaDebe).toBe(CUENTAS.POR_COBRAR);
    expect(ventaFiada.cuentaHaber).toBe(CUENTAS.INGRESOS);
  });

  it('sin tarjeta ni banco en las VENTAS: ningún asiento de venta usa esas cuentas (FIX-A R1 E7: el gasto por transferencia SÍ acredita Banco)', () => {
    const asientos = generarAsientos(datosConFiadosYSobrante());
    for (const a of asientos) {
      if (a.refTipo === 'venta') {
        expect(a.cuentaDebe).not.toBe(CUENTAS.BANCO);
        expect(a.cuentaDebe).not.toBe(CUENTAS.TARJETA);
        expect(a.cuentaHaber).not.toBe(CUENTAS.BANCO);
        expect(a.cuentaHaber).not.toBe(CUENTAS.TARJETA);
      }
    }
    // El único uso de Banco es el gasto por transferencia (g_2, $5)
    const usosBanco = asientos.filter((a) => a.cuentaDebe === CUENTAS.BANCO || a.cuentaHaber === CUENTAS.BANCO);
    expect(usosBanco.map((a) => a.id)).toEqual(['gasto:g_2']);
    expect(usosBanco[0].cuentaHaber).toBe(CUENTAS.BANCO);
  });

  it('Por cobrar (libro) === suma de saldoPendiente de los fiados', () => {
    const d = datosConFiadosYSobrante();
    const asientos = generarAsientos(d);
    const saldo = (cuenta) => balanzaDeComprobacion(asientos).find((f) => f.cuenta === cuenta)?.saldo || 0;
    // Venta fiada $60 − abono $25 = $35 pendientes
    expect(saldo(CUENTAS.POR_COBRAR)).toBe(35);
    const sumaFiados = d.fiados.filter((f) => f.estado === 'pendiente').reduce((s, f) => s + saldoPendienteDe(f), 0);
    expect(sumaFiados).toBe(35);
    expect(saldo(CUENTAS.POR_COBRAR)).toBe(sumaFiados);
  });

  it('el sobrante se valora desde su lote aj- y el balance general cuadra', () => {
    const d = datosConFiadosYSobrante();
    const asientos = generarAsientos(d);
    const sobrante = asientos.find((a) => a.refTipo === 'sobrante');
    expect(sobrante.monto).toBe(12); // 3 x 4
    expect(sobrante.cuentaDebe).toBe(CUENTAS.INVENTARIO);
    expect(sobrante.cuentaHaber).toBe(CUENTAS.SOBRANTES);
    const bg = balanceGeneral(asientos);
    expect(bg.porCobrar).toBe(35);
    expect(bg.cuadra).toBe(true);
  });
});

describe('balanzaDeComprobacion', () => {
  it('calcula saldos por cuenta con el signo correcto', () => {
    const asientos = generarAsientos(datosCoherentes());
    const saldo = (cuenta) => balanzaDeComprobacion(asientos).find((f) => f.cuenta === cuenta)?.saldo;
    // Caja: +100 ini +50 aporte +90 venta -100 compra -8 gasto -1 retiro = 131
    expect(saldo(CUENTAS.CAJA)).toBe(131);
    // Inventario: +100 compra -60 costo -20 merma = 20
    expect(saldo(CUENTAS.INVENTARIO)).toBe(20);
    // Capital (acreedor): -100 ini -50 aporte = -150
    expect(saldo(CUENTAS.CAPITAL)).toBe(-150);
    // Resultado: -90 ingresos +60 costo +13 gastos +20 mermas = +3 neto cargado
    expect(saldo(CUENTAS.INGRESOS)).toBe(-90);
  });
});

describe('regenerarAsientos + diagnóstico contra el sistema', () => {
  beforeEach(async () => {
    await Promise.all([
      db.ventas.clear(),
      db.compras.clear(),
      db.gastos.clear(),
      db.capital.clear(),
      db.retiros.clear(),
      db.movCaja.clear(),
      db.ajustes.clear(),
      db.lotes.clear(),
      db.asientos.clear(),
      db.config.clear(),
      db.cierres.clear(),
    ]);
    setActivePinia(createPinia());
  });

  it('persiste el libro y los saldos cuadran con los getters del sistema', async () => {
    const d = datosCoherentes();

    // Sembrar la DB con el mismo estado (más el ajuste de arqueo suelto)
    await db.ventas.bulkPut(d.ventas);
    await db.compras.bulkPut(d.compras);
    await db.gastos.bulkPut(d.gastos);
    await db.capital.bulkPut(d.capital);
    await db.retiros.bulkPut(d.retiros);
    await db.movCaja.bulkPut([
      ...d.movCaja,
      { id: 'mc_2', fecha: HACE(1), tipo: 'egreso', monto: 3, concepto: 'Ajuste por arqueo' },
    ]);
    await db.ajustes.bulkPut(d.ajustes);
    await db.lotes.bulkPut(d.lotes);
    await db.config.put({ key: 'cfg', value: { capitalInicial: 100, periodoInicio: HACE(30) } });

    const total = await regenerarAsientos();
    expect(total).toBe(10); // 9 del fixture + el ajuste de arqueo suelto

    // Sembrar los stores con el mismo estado y cruzar saldos
    const configStore = useConfigStore();
    configStore.cfg.capitalInicial = 100;
    configStore.cfg.periodoInicio = HACE(30);
    const ventasStore = useVentasStore();
    ventasStore.ventas = d.ventas;
    const comprasStore = useComprasStore();
    comprasStore.compras = d.compras;
    const gastosStore = useGastosStore();
    gastosStore.gastos = d.gastos;
    const capitalStore = useCapitalStore();
    capitalStore.capital = d.capital;
    capitalStore.retiros = d.retiros;
    const cajaStore = useCajaStore();
    cajaStore.movCaja = [
      ...d.movCaja,
      { id: 'mc_2', fecha: HACE(1), tipo: 'egreso', monto: 3, concepto: 'Ajuste por arqueo' },
    ];
    const ajustesStore = useAjustesStore();
    ajustesStore.ajustes = d.ajustes;
    const lotesStore = useLotesStore();
    lotesStore.lotes = d.lotes;

    const asientos = await db.asientos.toArray();
    const bal = balanzaDeComprobacion(asientos);
    const saldo = (cuenta) => bal.find((f) => f.cuenta === cuenta)?.saldo || 0;

    // Caja del libro: 131 - 3 (ajuste arqueo) = 128
    // saldoCaja del sistema: 100 + 50 + 90 - 100 - 1 + (-3) - 8 = 128 ✓
    expect(saldo(CUENTAS.CAJA)).toBeCloseTo(128, 2);
    expect(cajaStore.saldoCaja).toBe(128);

    // Inventario del libro vs valorización de lotes: 20
    expect(saldo(CUENTAS.INVENTARIO)).toBe(20);
    expect(lotesStore.valorInventario).toBe(20);

    // Resultado neto histórico del libro: 90 - 60 - 13 - 20 - 3 = -6
    // (el gasto fuera de caja también es gasto contable; el ajuste de
    // arqueo —egreso 3— también es gasto del período, lote C1/E10: una
    // sola regla, igual que el balance general)
    const resultadoLibro =
      -saldo(CUENTAS.INGRESOS) -
      saldo(CUENTAS.COSTO) -
      saldo(CUENTAS.GASTOS) -
      saldo(CUENTAS.MERMAS) -
      saldo(CUENTAS.SOBRANTES) -
      saldo(CUENTAS.AJUSTES_CAJA);
    expect(resultadoLibro).toBe(-6);
    // El sistema: ganancia bruta 30 - gastos 13 - mermas 20 - arqueo 3 = -6
    expect(useCierresStore().gananciaNetaPeriodo).toBe(-6);
  });

  it('es idempotente: regenerar dos veces produce el mismo libro', async () => {
    const d = datosCoherentes();
    await db.ventas.bulkPut(d.ventas);
    await db.config.put({ key: 'cfg', value: { capitalInicial: 100 } });

    await regenerarAsientos();
    const primera = (await db.asientos.toArray()).map((x) => x.id).sort();
    await regenerarAsientos();
    const segunda = (await db.asientos.toArray()).map((x) => x.id).sort();
    expect(segunda).toEqual(primera);
  });

  it('balance general (puro): identidad contable con todos los tipos de asiento', () => {
    // Semilla con arqueo de caja (mc_2, egreso 3): como el 'persiste el libro'
    const d = datosCoherentes();
    const asientos = generarAsientos({
      ...d,
      movCaja: [...d.movCaja, { id: 'mc_2', fecha: HACE(1), tipo: 'egreso', monto: 3, concepto: 'Ajuste por arqueo' }],
    });
    const bg = balanceGeneral(asientos);

    // Activo: caja (100+50+90-100-8-1-3=128) + banco (-5: gasto por
    // transferencia sin cobros por transferencia; FIX-A R1 E7) +
    // inventario (100-60-20=20) + por cobrar (0) = 143
    expect(bg.caja).toBeCloseTo(128, 2);
    expect(bg.banco).toBe(-5);
    expect(bg.inventario).toBe(20);
    expect(bg.porCobrar).toBe(0);
    expect(bg.totalActivo).toBeCloseTo(143, 2);

    // Pasivo: fuera de caja 0 (el gasto por transferencia ya no va al
    // pasivo: acredita Banco, FIX-A R1 E7).
    // Patrimonio: capital 150 + resultado integral -6 - retiros ganancia 1 = 143
    // (el fuera de caja YA NO suma al patrimonio: P13, lote C3).
    // resultado integral = 90 - 60 - 13 - 20 (merma) - 3 (faltante de arqueo) = -6
    expect(bg.capital).toBe(150);
    expect(bg.resultado).toBeCloseTo(-6, 2);
    expect(bg.retirosGanancia).toBe(1);
    expect(bg.fueraCaja).toBe(0);
    expect(bg.totalPasivo).toBe(0);
    expect(bg.totalPatrimonio).toBeCloseTo(143, 2);
    expect(bg.totalPasivo + bg.totalPatrimonio).toBeCloseTo(143, 2);

    expect(bg.cuadra).toBe(true);
  });

  it('con estado vacío el libro queda vacío y sin errores', async () => {
    const total = await regenerarAsientos();
    expect(total).toBe(0);
    expect(await db.asientos.count()).toBe(0);
  });
});

describe('asientosEnPeriodo (hallazgo 6: el libro sigue el período elegido)', () => {
  const asiento = (id, fecha) => ({
    id,
    fecha,
    cuentaDebe: 'Caja',
    cuentaHaber: 'Ingresos por ventas',
    monto: 10,
    concepto: 'venta',
  });
  // Diciembre: venta del 09/12 a las 13:00 hora de La Habana (18:00Z) y
  // otra del 02/12. Noviembre: una del 15/11.
  const asientos = [
    asiento('a_dic9', '2026-12-09T18:00:00.000Z'),
    asiento('a_dic2', '2026-12-02T18:00:00.000Z'),
    asiento('a_nov15', '2026-11-15T18:00:00.000Z'),
  ];

  it('sin fechas devuelve todos (todo el historial)', () => {
    expect(asientosEnPeriodo(asientos, '', '').map((a) => a.id)).toEqual(['a_dic9', 'a_dic2', 'a_nov15']);
  });

  it('«Mes ant.» (noviembre) deja fuera diciembre: el cuadre a cero ya no convive con el libro en $3890', () => {
    expect(asientosEnPeriodo(asientos, '2026-11-01', '2026-11-30').map((a) => a.id)).toEqual(['a_nov15']);
  });

  it('el rango es inclusivo en ambos extremos y admite un solo lado', () => {
    expect(asientosEnPeriodo(asientos, '2026-12-09', '2026-12-09').map((a) => a.id)).toEqual(['a_dic9']);
    expect(asientosEnPeriodo(asientos, '2026-12-01', '').map((a) => a.id)).toEqual(['a_dic9', 'a_dic2']);
    expect(asientosEnPeriodo(asientos, '', '2026-11-30').map((a) => a.id)).toEqual(['a_nov15']);
  });

  it('la fecha del asiento es su DÍA LOCAL: la noche habanera del 08/12 no entra en el 09/12', () => {
    const tzOriginal = process.env.TZ;
    process.env.TZ = 'America/Havana';
    try {
      // 2026-12-09T02:00Z = 08/12 21:00 en La Habana: es del 08/12, no del 09/12.
      const noche = [asiento('a_noche', '2026-12-09T02:00:00.000Z')];
      expect(asientosEnPeriodo(noche, '2026-12-09', '2026-12-09')).toEqual([]);
      expect(asientosEnPeriodo(noche, '2026-12-08', '2026-12-08').map((a) => a.id)).toEqual(['a_noche']);
    } finally {
      process.env.TZ = tzOriginal;
    }
  });
});
