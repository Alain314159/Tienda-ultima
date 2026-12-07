/**
 * Libro diario: generación pura de asientos (C-M3, lote r16).
 *
 * Parte 1 de 3 del viejo `libroDiario.ts` (1015 líneas): solo la
 * generación (plan contable, `DatosLibro`, `generarAsientos`). Las
 * consultas viven en `libroDiarioConsultas.ts` y la regeneración en
 * `libroDiarioRegeneracion.ts`; `libroDiario.ts` re-exporta las tres
 * para que los consumidores no cambien.
 */
import type {
  Venta,
  Compra,
  Gasto,
  MovCapital,
  Retiro,
  MovCaja,
  Ajuste,
  Lote,
  Socio,
  Asiento,
  Fiado,
  Devolucion,
} from '../types';
import { metodoPagoDeVenta, itemsVenta, esCapitalInicial } from '../types';
import { n, m } from '../utils/numero';

/** Nombres de las cuentas del plan contable simplificado de la tienda. */
export const CUENTAS = {
  CAJA: 'Caja',
  INVENTARIO: 'Inventario',
  CAPITAL: 'Capital',
  INGRESOS: 'Ingresos por ventas',
  COSTO: 'Costo de ventas',
  GASTOS: 'Gastos',
  MERMAS: 'Mermas',
  RETIROS_GANANCIA: 'Retiros de ganancia',
  AJUSTES_CAJA: 'Ajustes de caja',
  FUERA_CAJA: 'Pagos fuera de caja',
  SOBRANTES: 'Sobrantes de inventario',
  /** Dinero cobrado por transferencia (no entra a caja). */
  BANCO: 'Banco (transferencias)',
  /** Dinero cobrado con tarjeta (no entra a caja). */
  TARJETA: 'Tarjeta',
  /** Ventas a crédito: se cobra después, en abonos (ver useFiadosStore). */
  POR_COBRAR: 'Cuentas por cobrar',
} as const;

/**
 * Cuenta que se debita al cobrar una venta según su método de pago.
 * Solo el efectivo debita Caja; transferencia/tarjeta debitan su
 * cuenta propia y el fiado, Cuentas por cobrar. Las ventas viejas sin
 * `metodoPago` debitan Caja (eran todas en efectivo).
 */
export function cuentaDebeVenta(v: Venta): string {
  switch (metodoPagoDeVenta(v)) {
    case 'transferencia':
      return CUENTAS.BANCO;
    case 'tarjeta':
      return CUENTAS.TARJETA;
    case 'fiado':
      return CUENTAS.POR_COBRAR;
    default:
      return CUENTAS.CAJA;
  }
}

/** Snapshot de las tablas fuente del libro (para regenerar y para tests). */
export interface DatosLibro {
  capitalInicial: number | string;
  ventas: Venta[];
  compras: Compra[];
  gastos: Gasto[];
  capital: MovCapital[];
  retiros: Retiro[];
  movCaja: MovCaja[];
  ajustes: Ajuste[];
  lotes: Lote[];
  socios?: Socio[];
  /** Fiados: sus abonos generan asientos (debe Caja, haber Por cobrar);
   * la venta fiada ya se contabiliza en (4) vía cuentaDebeVenta. */
  fiados?: Fiado[];
  /** Devoluciones (#1, mercado 2): revierten el ingreso y el costo de
   * la venta (10). Su movCaja espejo (la salida de caja) se salta en
   * (7), igual que el del gasto y el del abono. */
  devoluciones?: Devolucion[];
}

/** Genera todos los asientos a partir del snapshot. Función pura.
 * `opts.fechaRef` fija la fecha del asiento de capital inicial (y el
 * fallback de fecha de los aportes de socio sin fecha): la regeneración
 * incremental la pasa ya calculada (mínima global) para que el parcial
 * coincida exactamente con la completa. */
export function generarAsientos(d: DatosLibro, opts?: { fechaRef?: string }): Asiento[] {
  const out: Asiento[] = [];

  // Fecha de referencia para el capital inicial: el evento más antiguo
  // registrado (estable entre regeneraciones mientras no cambie el histórico)
  const fechas = [
    ...d.ventas.map((v) => v.fecha),
    ...d.compras.map((c) => c.fecha),
    ...d.gastos.map((g) => g.fecha),
    // P14: la fila portadora del capital inicial no es un hecho contable
    // (no fecha el negocio): no entra en la fecha de referencia.
    ...d.capital.filter((c) => !esCapitalInicial(c)).map((c) => c.fecha),
    ...d.retiros.map((r) => r.fecha),
    ...d.movCaja.map((x) => x.fecha),
    ...d.ajustes.map((a) => a.fecha),
  ].filter(Boolean);
  const fechaRef = opts?.fechaRef || fechas.sort()[0] || new Date().toISOString();

  // 1) Capital inicial sembrado en caja
  const ini = n(d.capitalInicial);
  if (ini > 0) {
    out.push({
      id: 'capitalInicial:cfg',
      fecha: fechaRef,
      refTipo: 'capitalInicial',
      refId: 'cfg',
      concepto: 'Capital inicial en caja',
      cuentaDebe: CUENTAS.CAJA,
      cuentaHaber: CUENTAS.CAPITAL,
      monto: m(ini),
    });
  }

  // 1b) Aportes iniciales de socios: mismo tratamiento que el capital
  // inicial (dinero real en caja) — sin esto la ecuación contable se
  // rompía: la caja lo incluye (aportesTotal) pero el libro no lo registraba.
  for (const s of d.socios || []) {
    if (s.activo === false || n(s.aporte) <= 0) continue;
    out.push({
      id: 'aporteInicial:' + s.id,
      fecha: s.fecha || fechaRef,
      refTipo: 'aporteInicial',
      refId: s.id,
      concepto: 'Aporte inicial de socio: ' + s.nombre,
      cuentaDebe: CUENTAS.CAJA,
      cuentaHaber: CUENTAS.CAPITAL,
      monto: m(n(s.aporte)),
    });
  }

  // 2) Aportes de capital. P14: la fila portadora del capital inicial
  // NO genera asiento de aporte: el capital inicial ya tiene el suyo
  // ('capitalInicial:cfg', §1); generarlo también duplicaría el dinero
  // en el libro (Debe Caja / Haber Capital dos veces por lo mismo).
  for (const x of d.capital) {
    if (esCapitalInicial(x)) continue;
    if (n(x.monto) <= 0) continue;
    out.push({
      id: 'aporte:' + x.id,
      fecha: x.fecha,
      refTipo: 'aporte',
      refId: x.id,
      concepto: 'Aporte de capital' + (x.nota ? ': ' + x.nota : ''),
      cuentaDebe: CUENTAS.CAJA,
      cuentaHaber: CUENTAS.CAPITAL,
      monto: m(n(x.monto)),
    });
  }

  // 3) Compras: entra mercancía, sale efectivo (las anuladas se excluyen)
  for (const c of d.compras) {
    if (c.anulada || n(c.total) <= 0) continue;
    out.push({
      id: 'compra:' + c.id,
      fecha: c.fecha,
      refTipo: 'compra',
      refId: c.id,
      concepto: 'Compra: ' + (c.productoNombre || c.productoId),
      cuentaDebe: CUENTAS.INVENTARIO,
      cuentaHaber: CUENTAS.CAJA,
      monto: m(n(c.total)),
    });
  }

  // 4) Ventas: dos partidas por venta (ingreso y costo). El débito del
  //    ingreso depende del método de pago: solo el efectivo entra a Caja;
  //    transferencia/tarjeta debitan su cuenta y el fiado, Por cobrar.
  //    H-E4 (lote r2): una venta sin `items` vale por su total, sin COGS.
  for (const v of d.ventas) {
    if (v.anulada || n(v.total) <= 0) continue;
    out.push({
      id: 'venta:' + v.id,
      fecha: v.fecha,
      refTipo: 'venta',
      refId: v.id,
      concepto: 'Venta de ' + itemsVenta(v).filter((i) => !i.anulado).length + ' artículo(s)',
      cuentaDebe: cuentaDebeVenta(v),
      cuentaHaber: CUENTAS.INGRESOS,
      monto: m(n(v.total)),
    });
    const cogs = itemsVenta(v)
      .filter((i) => !i.anulado)
      .reduce((s, i) => s + n(i.costo), 0);
    if (cogs > 0) {
      out.push({
        id: 'costo:' + v.id,
        fecha: v.fecha,
        refTipo: 'costo',
        refId: v.id,
        concepto: 'Costo de lo vendido',
        cuentaDebe: CUENTAS.COSTO,
        cuentaHaber: CUENTAS.INVENTARIO,
        monto: m(cogs),
      });
    }
  }

  // 5) Gastos: salen de caja o se pagan por fuera (transferencia/bolsillo)
  for (const g of d.gastos) {
    if (n(g.monto) <= 0) continue;
    out.push({
      id: 'gasto:' + g.id,
      fecha: g.fecha,
      refTipo: 'gasto',
      refId: g.id,
      concepto: 'Gasto: ' + (g.concepto || g.categoria),
      cuentaDebe: CUENTAS.GASTOS,
      cuentaHaber: g.saleDeCaja === false ? CUENTAS.FUERA_CAJA : CUENTAS.CAJA,
      monto: m(n(g.monto)),
    });
  }

  // 6) Retiros: de capital o de ganancia
  for (const r of d.retiros) {
    if (n(r.monto) <= 0) continue;
    out.push({
      id: 'retiro:' + r.id,
      fecha: r.fecha,
      refTipo: 'retiro',
      refId: r.id,
      concepto: 'Retiro: ' + (r.concepto || 'sin concepto'),
      cuentaDebe: r.tipoRetiro === 'capital' ? CUENTAS.CAPITAL : CUENTAS.RETIROS_GANANCIA,
      cuentaHaber: CUENTAS.CAJA,
      monto: m(n(r.monto)),
    });
  }

  // 7) Movimientos de caja que NO son espejo de un gasto (ajustes de arqueo
  //    y movimientos manuales). Los gastos con saleDeCaja ya se contabilizaron
  //    en (5) y su movCaja es su espejo: identificarlos por movId.
  //    Los abonos de fiado TAMBIÉN tienen su espejo en movCaja (el ingreso
  //    en caja): su asiento propio es (9) y el espejo aquí se salta, igual
  //    que el del gasto — sin esto cada abono se contaba DOS veces en caja
  //    (una como abono y otra como "ajuste de caja").
  //    Las devoluciones TAMBIÉN tienen su espejo en movCaja (la salida de
  //    caja): su asiento propio es (10) y el espejo aquí se salta, igual
  //    que los dos anteriores — sin esto cada devolución restaba DOS veces
  //    de la caja del libro (una como devolución y otra como ajuste).
  //    Fallback por concepto: los respaldos de versiones anteriores a la
  //    migración traían gastos CON su movCaja espejo PERO sin el enlace movId
  //    — sin este fallback cada gasto viejo restaba DOS veces de la caja del
  //    libro (una en (5) y otra aquí como "ajuste de caja"). Ningún flujo
  //    actual crea movCaja con concepto libre (solo gastos y arqueos), así
  //    que el prefijo 'Gasto: ' es un identificador seguro del espejo.
  //    Igual para 'Devolución: ': el espejo de una devolución vieja sin
  //    movId enlazado tampoco se cuenta dos veces.
  const movIdsDeGastos = new Set(d.gastos.map((g) => g.movId).filter(Boolean) as string[]);
  const movIdsDeAbonos = new Set(
    (d.fiados || []).flatMap((f) => (f.abonos || []).map((a) => a.movId).filter(Boolean) as string[])
  );
  const movIdsDeDevoluciones = new Set((d.devoluciones || []).map((x) => x.movId).filter(Boolean) as string[]);
  for (const mov of d.movCaja) {
    if (
      movIdsDeGastos.has(mov.id) ||
      movIdsDeAbonos.has(mov.id) ||
      movIdsDeDevoluciones.has(mov.id) ||
      n(mov.monto) <= 0
    )
      continue;
    if ((mov.concepto || '').startsWith('Gasto: ')) continue; // espejo viejo sin enlace movId
    if ((mov.concepto || '').startsWith('Devolución: ')) continue; // espejo viejo sin enlace movId
    const ingreso = mov.tipo === 'ingreso';
    out.push({
      id: 'ajusteCaja:' + mov.id,
      fecha: mov.fecha,
      refTipo: 'ajusteCaja',
      refId: mov.id,
      concepto: 'Ajuste de caja: ' + (mov.concepto || 'sin concepto'),
      cuentaDebe: ingreso ? CUENTAS.CAJA : CUENTAS.AJUSTES_CAJA,
      cuentaHaber: ingreso ? CUENTAS.AJUSTES_CAJA : CUENTAS.CAJA,
      monto: m(n(mov.monto)),
    });
  }

  // 8) Ajustes de inventario: mermas (salida) y sobrantes (entrada).
  //    El sobrante crea un lote con compraId 'aj-<idAjuste>': se valora desde
  //    ese lote porque costoPerdida se guarda en 0 para las entradas.
  const lotesPorOrigen = new Map(d.lotes.filter((l) => l.compraId).map((l) => [l.compraId as string, l]));
  for (const a of d.ajustes) {
    if (n(a.cantidad) < 0 && n(a.costoPerdida) > 0) {
      out.push({
        id: 'merma:' + a.id,
        fecha: a.fecha,
        refTipo: 'merma',
        refId: a.id,
        concepto: 'Merma: ' + (a.motivo || a.productoNombre),
        cuentaDebe: CUENTAS.MERMAS,
        cuentaHaber: CUENTAS.INVENTARIO,
        monto: m(n(a.costoPerdida)),
      });
    } else if (n(a.cantidad) > 0) {
      const loteAj = lotesPorOrigen.get('aj-' + a.id);
      const valor = loteAj ? n(loteAj.cantidadInicial) * n(loteAj.costo) : 0;
      if (valor > 0) {
        out.push({
          id: 'sobrante:' + a.id,
          fecha: a.fecha,
          refTipo: 'sobrante',
          refId: a.id,
          concepto: 'Sobrante: ' + (a.motivo || a.productoNombre),
          cuentaDebe: CUENTAS.INVENTARIO,
          cuentaHaber: CUENTAS.SOBRANTES,
          monto: m(valor),
        });
      }
    }
  }

  // 9) Abonos de fiados: el cliente paga (parte de) lo que debía. El
  //    dinero SÍ entra a caja (su movCaja espejo se salta en (7)) y la
  //    deuda baja: debe Caja, haber Cuentas por cobrar. La venta fiada
  //    ya debitó Por cobrar en (4); sin este asiento el cobro nunca se
  //    reflejaría en el libro y Por cobrar crecería para siempre.
  for (const f of d.fiados || []) {
    for (const ab of f.abonos || []) {
      if (n(ab.monto) <= 0) continue;
      out.push({
        id: 'abonoFiado:' + f.id + ':' + ab.id,
        fecha: ab.fecha,
        refTipo: 'abonoFiado',
        refId: f.id,
        concepto: 'Abono de fiado: ' + (f.cliente || 'sin nombre'),
        cuentaDebe: CUENTAS.CAJA,
        cuentaHaber: CUENTAS.POR_COBRAR,
        monto: m(n(ab.monto)),
      });
    }
  }

  // 10) Devoluciones (#1, mercado 2): el cliente trae el producto y se
  //     le devuelve el dinero. Es la reversión EXACTA de la venta (4):
  //     el ingreso se revierte (debe Ingresos, haber Caja) y el costo
  //     también (debe Inventario, haber Costo de ventas). La venta
  //     original sigue con su total y sus asientos: la devolución es
  //     un hecho posterior con sus propios asientos, no un borrado.
  //     Solo se devuelven ventas en efectivo (el servicio lo garantiza):
  //     el dinero que sale es de caja. El movCaja espejo se salta en (7).
  for (const dev of d.devoluciones || []) {
    if (n(dev.monto) <= 0) continue;
    out.push({
      id: 'devolucion:' + dev.id,
      fecha: dev.fecha,
      refTipo: 'devolucion',
      refId: dev.id,
      concepto: 'Devolución: ' + (dev.motivo || 'sin motivo'),
      cuentaDebe: CUENTAS.INGRESOS,
      cuentaHaber: CUENTAS.CAJA,
      monto: m(n(dev.monto)),
    });
    if (n(dev.costoDevuelto) > 0) {
      out.push({
        id: 'devolucionCosto:' + dev.id,
        fecha: dev.fecha,
        refTipo: 'devolucion',
        refId: dev.id,
        concepto: 'Costo devuelto al inventario: ' + (dev.motivo || 'sin motivo'),
        cuentaDebe: CUENTAS.INVENTARIO,
        cuentaHaber: CUENTAS.COSTO,
        monto: m(n(dev.costoDevuelto)),
      });
    }
  }

  return out.sort((x, y) => (x.fecha < y.fecha ? -1 : x.fecha > y.fecha ? 1 : 0));
}
