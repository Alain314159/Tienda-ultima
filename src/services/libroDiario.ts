/**
 * Libro diario de partida doble (asientos automáticos).
 *
 * Diseño: los asientos NO se escriben en cada operación, sino que se
 * REGENERAN a partir del estado actual de las tablas fuente (ventas,
 * compras, gastos, capital, retiros, movCaja, ajustes, cfg). Hay dos vías:
 *   - COMPLETA (`regenerarAsientos`): 9 toArray() + clear() + bulkPut().
 *     Es la red de seguridad (recarga explícita, arranque de CajaView,
 *     fallback de la incremental): auto-reparable e idempotente.
 *   - INCREMENTAL POR REF (`regenerarAsientosPorRefs`, P2-B 4.4): solo los
 *     asientos afectados por los refs que la disparan se borran y se
 *     regeneran, leyendo solo sus filas fuente (+ la fecha mínima global
 *     para el asiento de capital inicial). Si detecta un caso que no puede
 *     resolver sin el historial (p. ej. un gasto borrado sin rastro de su
 *     movCaja espejo), cae a la completa y lo deja en el log.
 * Esto lo hace:
 *   - auto-reparable: cualquier drift se corrige en la próxima regeneración
 *   - idempotente: mismo estado de origen => mismos asientos (IDs estables)
 *   - innecesario respaldarlo: se excluye de los backups y se reconstruye
 *
 * Cada asiento es una partida equilibrada: un cargo (debe) y un abono
 * (haber) por el mismo monto, por lo que el libro SIEMPRE balancea.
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
  RefTipoAsiento,
  Fiado,
  Devolucion,
} from '../types';
import { metodoPagoDeVenta, itemsVenta, esCapitalInicial } from '../types';
import { n, m } from '../utils/numero';
import { db } from '../db';

// Re-exportar para conveniencia de los consumidores (UI, tests)
export type { Asiento, RefTipoAsiento };
// C-P7 (lote r15): alias RefTipo borrado (0 usos; el canónico
// RefTipoAsiento es el que se usa).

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

/** Fila de la balanza de comprobación (sumas y saldo por cuenta). */
export interface FilaBalanza {
  cuenta: string;
  debe: number;
  haber: number;
  saldo: number; // + = deudor (como Caja), - = acreedor (como Ingresos)
}

/** Balanza de comprobación: sumas de debe/haber y saldo por cuenta. */
export function balanzaDeComprobacion(asientos: Asiento[]): FilaBalanza[] {
  const map = new Map<string, FilaBalanza>();
  for (const a of asientos) {
    for (const [cuenta, esDebe] of [
      [a.cuentaDebe, true],
      [a.cuentaHaber, false],
    ] as [string, boolean][]) {
      let f = map.get(cuenta);
      if (!f) {
        f = { cuenta, debe: 0, haber: 0, saldo: 0 };
        map.set(cuenta, f);
      }
      if (esDebe) f.debe = m(f.debe + a.monto);
      else f.haber = m(f.haber + a.monto);
    }
  }
  const filas: FilaBalanza[] = [];
  map.forEach((f) => {
    filas.push({ cuenta: f.cuenta, debe: f.debe, haber: f.haber, saldo: m(f.debe - f.haber) });
  });
  return filas.sort((x, y) => x.cuenta.localeCompare(y.cuenta));
}

/** Total de cargos (debe). Debe ser idéntico al total de abonos (haber). */
export function sumaDebe(asientos: Asiento[]): number {
  return m(asientos.reduce((s, a) => s + a.monto, 0));
}

/** Balance general (estado de situación) derivado de la balanza.
 *  Identidad contable: Σ saldos deudores = Σ saldos acreedores, luego
 *  Activo (Caja + Inventario + Cuentas por cobrar) = Pasivo (Pagos fuera
 *  de caja: lo que la tienda debe a quien pagó un gasto por fuera) +
 *  Patrimonio (Capital + Resultado integral − Retiros de ganancia). El
 *  resultado integral añade al P&L clásico los sobrantes de inventario y
 *  los ajustes de arqueo (sus cuentas de contrapartida). Sin Por cobrar en
 *  el activo, una venta fiada rompía la identidad: el ingreso subía el
 *  patrimonio sin subir el activo. */
export interface BalanceGeneral {
  caja: number;
  inventario: number;
  /** Lo que deben los clientes por ventas fiadas (saldo deudor de Por cobrar). */
  porCobrar: number;
  totalActivo: number;
  capital: number;
  resultado: number;
  retirosGanancia: number;
  /** Pagos fuera de caja: PASIVO, no patrimonio. El gasto lo pagó alguien
   * por fuera de la caja (bolsillo o transferencia del dueño), así que la
   * tienda se lo debe: es una cuenta por pagar. Antes del lote C3
   * (P13, 2026-12-06) se sumaba al patrimonio. */
  fueraCaja: number;
  /** Total del pasivo: hoy solo los pagos fuera de caja. No hay más deudas
   * con asiento: la tabla `pasivos` no genera asientos (ver P15). */
  totalPasivo: number;
  totalPatrimonio: number;
  cuadra: boolean;
}

export function balanceGeneral(asientos: Asiento[]): BalanceGeneral {
  const saldos = new Map<string, number>();
  for (const a of asientos) {
    saldos.set(a.cuentaDebe, m((saldos.get(a.cuentaDebe) || 0) + a.monto));
    saldos.set(a.cuentaHaber, m((saldos.get(a.cuentaHaber) || 0) - a.monto));
  }
  const s = (c: string) => saldos.get(c) || 0;

  const caja = s(CUENTAS.CAJA);
  const inventario = s(CUENTAS.INVENTARIO);
  const porCobrar = s(CUENTAS.POR_COBRAR);
  const capital = -s(CUENTAS.CAPITAL);
  const resultado = m(
    -s(CUENTAS.INGRESOS) -
      s(CUENTAS.SOBRANTES) -
      s(CUENTAS.COSTO) -
      s(CUENTAS.GASTOS) -
      s(CUENTAS.MERMAS) -
      s(CUENTAS.AJUSTES_CAJA)
  );
  const retirosGanancia = s(CUENTAS.RETIROS_GANANCIA);
  // «Pagos fuera de caja» es PASIVO (P13, lote C3): el gasto lo pagó
  // alguien por fuera, así que la tienda se lo debe. NO va al patrimonio.
  // El `|| 0` convierte el -0 (sin gastos fuera de caja) en 0.
  const fueraCaja = -s(CUENTAS.FUERA_CAJA) || 0;

  const totalActivo = m(caja + inventario + porCobrar);
  const totalPasivo = fueraCaja;
  const totalPatrimonio = m(capital + resultado - retirosGanancia);
  return {
    caja,
    inventario,
    porCobrar,
    totalActivo,
    capital,
    resultado,
    retirosGanancia,
    fueraCaja,
    totalPasivo,
    totalPatrimonio,
    cuadra: Math.abs(totalActivo - (totalPasivo + totalPatrimonio)) < 0.01,
  };
}

/** Estadística de regeneraciones (diagnóstico y tests): cuántas fueron incrementales, cuántas completas y cuántas incrementales acabaron en fallback a completa. */
export const statsRegeneracion = { incremental: 0, completa: 0, fallback: 0 };

/** Regenera la tabla asientos en IndexedDB a partir del estado actual.
 * @returns número de asientos escritos */
export async function regenerarAsientos(): Promise<number> {
  const [ventas, compras, gastos, capital, retiros, movCaja, ajustes, lotes, socios, fiados, devoluciones, cfgRow] =
    await Promise.all([
      db.ventas.toArray(),
      db.compras.toArray(),
      db.gastos.toArray(),
      db.capital.toArray(),
      db.retiros.toArray(),
      db.movCaja.toArray(),
      db.ajustes.toArray(),
      db.lotes.toArray(),
      db.socios.toArray(),
      db.fiados.toArray(),
      db.devoluciones.toArray(),
      db.config.get('cfg'),
    ]);

  const asientos = generarAsientos({
    capitalInicial: (cfgRow?.value as { capitalInicial?: number | string } | undefined)?.capitalInicial || 0,
    ventas,
    compras,
    gastos,
    capital,
    retiros,
    movCaja,
    ajustes,
    lotes,
    socios,
    fiados,
    devoluciones,
  });

  await db.transaction('rw', db.asientos, async () => {
    await db.asientos.clear();
    if (asientos.length > 0) await db.asientos.bulkPut(asientos);
  });

  statsRegeneracion.completa++;
  return asientos.length;
}

// ============================================================
// Regeneración incremental por ref (P2-B, 4.4)
// ============================================================
// La completa cuesta 9 toArray() + clear() + bulkPut() de TODOS los
// asientos en cada venta/compra/ajuste. La incremental solo toca los
// asientos de los refs que la disparan: los borra por id y los regenera
// con generarAsientos() sobre un snapshot parcial (la misma función pura
// que la completa, con la fechaRef global ya calculada), dentro de UNA
// transacción. Si un ref no se puede resolver sin el historial, devuelve
// null y el llamador cae a la completa (nunca deja el libro a medias).
//
// Límites conocidos (documentados en MEJORAS-PENDIENTES.md 4.4):
// - La fecha mínima global se lee con 7 seeks por índice `fecha` (no es
//   un escaneo), y el asiento de capital inicial se repone siempre: un
//   registro más viejo que todo lo anterior mueve su fecha.
// - El espejo gasto↔movCaja se resuelve por el movId del lote o con un
//   scan de `gastos` (sin índice `movId`): la tabla es pequeña y solo se
//   escanea para refs movCaja/gasto, no en cada regeneración.
// - Un gasto borrado sin su movId conocido, o un lote borrado (su compraId
//   se perdió con él), obligan al fallback a completa.

/** Tablas fuente del libro diario (las que generan asientos). */
export type TablaFuenteLibro =
  | 'ventas'
  | 'compras'
  | 'gastos'
  | 'capital'
  | 'retiros'
  | 'movCaja'
  | 'ajustes'
  | 'lotes'
  | 'socios'
  | 'fiados'
  | 'devoluciones'
  | 'cfg';

const TABLAS_FUENTE_LIBRO: ReadonlySet<string> = new Set([
  'ventas',
  'compras',
  'gastos',
  'capital',
  'retiros',
  'movCaja',
  'ajustes',
  'lotes',
  'socios',
  'fiados',
  'devoluciones',
  'cfg',
]);

/**
 * Una fila fuente cuyos asientos hay que recalcular.
 * `movId` solo vale para gastos: id del movCaja espejo si se conoce. Sin
 * él, un gasto borrado obliga al fallback a completa (su espejo podría
 * necesitar volver a ser ajuste de caja y no se sabría cuál es).
 */
export interface RefAfectado {
  tabla: TablaFuenteLibro;
  /** Id de la fila (para 'cfg' se ignora: es el capital inicial). */
  id: string;
  movId?: string;
}

/** Snapshot vacío (capitalInicial aparte): base de la generación parcial por ref. */
function snapshotVacio(capitalInicial: number | string): DatosLibro {
  return {
    capitalInicial,
    ventas: [],
    compras: [],
    gastos: [],
    capital: [],
    retiros: [],
    movCaja: [],
    ajustes: [],
    lotes: [],
    socios: [],
    fiados: [],
    devoluciones: [],
  };
}

/**
 * Fecha mínima (lexicográfica = cronológica en ISO) entre las 7 tablas que
 * la aportan a fechaRef, con 7 seeks por índice `fecha` (sin escaneos).
 * Devuelve null si hay una fecha no textual: la mínima del sort() completo
 * no se puede asegurar sin leerlo todo.
 */
async function fechaRefMinima(): Promise<string | null> {
  const tablas = ['ventas', 'compras', 'gastos', 'capital', 'retiros', 'movCaja', 'ajustes'];
  let min: string | null = null;
  for (const nombre of tablas) {
    const primera = await db.table(nombre).where('fecha').above('').first();
    const f = (primera as { fecha?: unknown } | undefined)?.fecha;
    if (f === undefined || f === null || f === '') continue;
    if (typeof f !== 'string') return null;
    if (min === null || f < min) min = f;
  }
  return min ?? new Date().toISOString();
}

/**
 * Regeneración incremental SIN fallback: devuelve el total de asientos o
 * null si detecta un caso que solo la completa resuelve. Todo (lecturas,
 * decisiones y escrituras) va en UNA transacción y las escrituras solo
 * ocurren al final: un null o un error no deja medio libro escrito.
 */
async function regenerarPorRefsTx(refs: RefAfectado[]): Promise<number | null> {
  // Normalizar refs (un ref por tabla+id; el movId sobrevive si alguno lo trae).
  const porClave = new Map<string, RefAfectado>();
  for (const r of refs) {
    const k = r.tabla + '\u0000' + r.id;
    const prev = porClave.get(k);
    if (prev) {
      if (!prev.movId && r.movId) prev.movId = r.movId;
    } else porClave.set(k, { ...r });
  }
  const lista = [...porClave.values()];
  if (lista.some((r) => !TABLAS_FUENTE_LIBRO.has(r.tabla))) return null;

  return db.transaction(
    'rw',
    [
      db.asientos,
      db.ventas,
      db.compras,
      db.gastos,
      db.capital,
      db.retiros,
      db.movCaja,
      db.ajustes,
      db.lotes,
      db.socios,
      db.fiados,
      db.devoluciones,
      db.config,
    ],
    async () => {
      // --- 1. Lectura de las filas afectadas (por tabla, en bloque) ---
      const porTabla = new Map<string, string[]>();
      for (const r of lista) {
        if (r.tabla === 'cfg') continue;
        const ids = porTabla.get(r.tabla);
        if (ids) ids.push(r.id);
        else porTabla.set(r.tabla, [r.id]);
      }
      const filas = new Map<string, Record<string, unknown> | undefined>();
      for (const [tabla, ids] of porTabla) {
        const leidas = await db.table(tabla).bulkGet(ids);
        ids.forEach((id, i) => filas.set(tabla + '\u0000' + id, leidas[i] as Record<string, unknown> | undefined));
      }
      const fila = <T>(tabla: string, id: string): T | undefined => filas.get(tabla + '\u0000' + id) as T | undefined;

      const idsBorrar = new Set<string>();
      const nuevosPorId = new Map<string, Asiento>();
      const poner = (asientos: Asiento[]) => {
        for (const a of asientos) nuevosPorId.set(a.id, a);
      };
      // movIds de gastos presentes en este lote (para el espejo sin escanear gastos).
      const espejosDelLote = new Set<string>();
      for (const r of lista) {
        if (r.tabla !== 'gastos') continue;
        const movId = fila<Gasto>('gastos', r.id)?.movId;
        if (movId) espejosDelLote.add(movId);
      }
      // movIds de abonos de fiado presentes en este lote (mismo espejo).
      const espejosAbonoDelLote = new Set<string>();
      for (const r of lista) {
        if (r.tabla !== 'fiados') continue;
        const f = fila<Fiado>('fiados', r.id);
        for (const ab of f?.abonos || []) if (ab.movId) espejosAbonoDelLote.add(ab.movId);
      }
      // movIds de devoluciones presentes en este lote (mismo espejo).
      const espejosDevolucionDelLote = new Set<string>();
      for (const r of lista) {
        if (r.tabla !== 'devoluciones') continue;
        const movId = fila<Devolucion>('devoluciones', r.id)?.movId;
        if (movId) espejosDevolucionDelLote.add(movId);
      }

      // --- 2. Fecha de referencia global + capital inicial (siempre: un
      // ref más viejo que todo lo anterior mueve fechaRef y con ella el
      // asiento de capital inicial).
      const fechaRef = await fechaRefMinima();
      if (fechaRef === null) return null;
      const cfgRow = await db.config.get('cfg');
      const capitalInicial = (cfgRow?.value as { capitalInicial?: number | string } | undefined)?.capitalInicial || 0;
      idsBorrar.add('capitalInicial:cfg');
      poner(generarAsientos(snapshotVacio(capitalInicial), { fechaRef }));

      const generar = (parcial: DatosLibro): Asiento[] => generarAsientos(parcial, { fechaRef });

      // --- 3. Un trabajo por ref (borrar sus asientos y regenerarlos de su fila actual) ---
      for (const r of lista) {
        switch (r.tabla) {
          case 'ventas': {
            const v = fila<Venta>('ventas', r.id);
            idsBorrar.add('venta:' + r.id);
            idsBorrar.add('costo:' + r.id);
            if (v) poner(generar({ ...snapshotVacio(0), ventas: [v] }));
            break;
          }
          case 'compras': {
            const c = fila<Compra>('compras', r.id);
            idsBorrar.add('compra:' + r.id);
            if (c) poner(generar({ ...snapshotVacio(0), compras: [c] }));
            break;
          }
          case 'capital': {
            const x = fila<MovCapital>('capital', r.id);
            idsBorrar.add('aporte:' + r.id);
            if (x) poner(generar({ ...snapshotVacio(0), capital: [x] }));
            break;
          }
          case 'retiros': {
            const x = fila<Retiro>('retiros', r.id);
            idsBorrar.add('retiro:' + r.id);
            if (x) poner(generar({ ...snapshotVacio(0), retiros: [x] }));
            break;
          }
          case 'socios': {
            const s = fila<Socio>('socios', r.id);
            idsBorrar.add('aporteInicial:' + r.id);
            if (s) poner(generar({ ...snapshotVacio(0), socios: [s] }));
            break;
          }
          case 'gastos': {
            const g = fila<Gasto>('gastos', r.id);
            idsBorrar.add('gasto:' + r.id);
            if (g) {
              poner(generar({ ...snapshotVacio(0), gastos: [g] }));
              // Su espejo nunca tiene asiento: si por drift lo tenía, se repara.
              if (g.movId) idsBorrar.add('ajusteCaja:' + g.movId);
            } else if (r.movId) {
              // Gasto borrado con espejo conocido: el espejo deja de serlo.
              const mov = (await db.table('movCaja').get(r.movId)) as MovCaja | undefined;
              idsBorrar.add('ajusteCaja:' + r.movId);
              if (mov && !espejosDelLote.has(r.movId)) {
                const espejo = await db.gastos.filter((x) => x.movId === r.movId).first();
                if (!espejo) poner(generar({ ...snapshotVacio(0), movCaja: [mov] }));
              }
            } else {
              // Gasto borrado sin rastro de su espejo: solo la completa
              // sabe si algún movCaja debe reaparecer como ajuste.
              return null;
            }
            break;
          }
          case 'movCaja': {
            const mov = fila<MovCaja>('movCaja', r.id);
            idsBorrar.add('ajusteCaja:' + r.id);
            if (mov) {
              // Espejo si algún gasto del lote lo referencia o si queda un
              // gasto en la BD con ese movId (scan de gastos: sin índice
              // movId; la tabla es pequeña y solo se escanea para este ref).
              // Igual para el abono de un fiado: su espejo nunca tiene
              // asiento de ajuste de caja (su asiento propio es (9)).
              // Igual para la devolución: su espejo nunca tiene asiento
              // de ajuste de caja (su asiento propio es (10)).
              const espejo =
                espejosDelLote.has(r.id) ||
                espejosAbonoDelLote.has(r.id) ||
                espejosDevolucionDelLote.has(r.id) ||
                (await db.gastos.filter((x) => x.movId === r.id).first()) !== undefined ||
                (await db.fiados.filter((x) => (x.abonos || []).some((a) => a.movId === r.id)).first()) !== undefined ||
                (await db.devoluciones.filter((x) => x.movId === r.id).first()) !== undefined;
              if (!espejo) poner(generar({ ...snapshotVacio(0), movCaja: [mov] }));
            }
            break;
          }
          case 'fiados': {
            const f = fila<Fiado>('fiados', r.id);
            // Fiado borrado: sus abonos (y con ellos los ids de sus
            // asientos) se perdieron con él: solo la completa sabe
            // cuáles borrar (mismo criterio que el gasto sin movId).
            if (!f) return null;
            for (const ab of f.abonos || []) idsBorrar.add('abonoFiado:' + r.id + ':' + ab.id);
            poner(generar({ ...snapshotVacio(0), fiados: [f] }));
            break;
          }
          case 'devoluciones': {
            const dev = fila<Devolucion>('devoluciones', r.id);
            idsBorrar.add('devolucion:' + r.id);
            idsBorrar.add('devolucionCosto:' + r.id);
            // Devolución borrada: su movCaja espejo dejaría de serlo y
            // solo la completa sabe si debe reaparecer como ajuste de
            // caja (mismo criterio que el fiado sin abonos).
            if (!dev) return null;
            poner(generar({ ...snapshotVacio(0), devoluciones: [dev] }));
            break;
          }
          case 'ajustes': {
            const a = fila<Ajuste>('ajustes', r.id);
            idsBorrar.add('merma:' + r.id);
            idsBorrar.add('sobrante:' + r.id);
            if (a) {
              // El sobrante se valora desde su lote origen (compraId 'aj-<id>').
              const lote = await db.lotes
                .where('compraId')
                .equals('aj-' + r.id)
                .first();
              poner(generar({ ...snapshotVacio(0), ajustes: [a], lotes: lote ? [lote] : [] }));
            }
            break;
          }
          case 'lotes': {
            const l = fila<Lote>('lotes', r.id);
            // Lote borrado: su compraId (¿'aj-'?) se perdió con él.
            if (!l) return null;
            if (typeof l.compraId === 'string' && l.compraId.startsWith('aj-')) {
              const ajusteId = l.compraId.slice(3);
              idsBorrar.add('merma:' + ajusteId);
              idsBorrar.add('sobrante:' + ajusteId);
              const a = (await db.table('ajustes').get(ajusteId)) as Ajuste | undefined;
              if (a) poner(generar({ ...snapshotVacio(0), ajustes: [a], lotes: [l] }));
            }
            break;
          }
          case 'cfg': {
            // Solo dispara el recálculo global del punto 2 (capital inicial).
            break;
          }
        }
      }

      // --- 4. Escritura: borrar lo afectado y reponer solo lo regenerado ---
      if (idsBorrar.size > 0) await db.asientos.bulkDelete([...idsBorrar]);
      const nuevos = [...nuevosPorId.values()];
      if (nuevos.length > 0) await db.asientos.bulkPut(nuevos);
      return db.asientos.count();
    }
  );
}

/**
 * Regenera el libro solo para los refs indicados, con fallback a la
 * completa si la incremental no puede resolver el caso. Devuelve el total
 * de asientos, igual que regenerarAsientos().
 */
export async function regenerarAsientosPorRefs(refs: RefAfectado[]): Promise<number> {
  if (refs.length === 0) return regenerarAsientos();
  try {
    const total = await regenerarPorRefsTx(refs);
    if (total === null) {
      statsRegeneracion.fallback++;
      console.warn(
        'libro diario: regeneración incremental inviable, fallback a completa',
        refs.map((r) => r.tabla + ':' + r.id)
      );
      return regenerarAsientos();
    }
    statsRegeneracion.incremental++;
    return total;
  } catch (e) {
    statsRegeneracion.fallback++;
    console.warn('libro diario: regeneración incremental falló, fallback a completa', e);
    return regenerarAsientos();
  }
}

// ============================================================
// Coalescing / debounce de la regeneración (4.4)
// ============================================================
// La regeneración es idempotente (mismo estado => mismos asientos), pero
// la completa cuesta 9 toArray() + clear() + bulkPut(). Antes cada
// venta/compra/retiro disparaba una: 3 ventas seguidas eran 3
// reconstrucciones completas. Las peticiones que llegan en la misma
// ventana comparten UNA regeneración; si llega una mientras otra corre,
// se programa otra al terminar (los cambios de en medio no se pierden).
// La ruta de recarga explícita (recarga.ts) sigue usando
// regenerarAsientos() directo: ahí quien llama espera el libro al día.
// P2-B: la ventana acumula además los refs de cada petición; la vuelta
// que dispara el temporizador regenera solo esos refs (incremental) y
// solo cae a la completa si no llega ningún ref o la incremental no puede.
const REGENERACION_DEBOUNCE_MS = 250;

let _promesaProgramada: Promise<number> | null = null;
let _enCurso: Promise<number> | null = null;
let _pedidaDuranteCurso = false;
/** Refs acumulados en la ventana de debounce (un ref por tabla+id). */
const _refsPendientes = new Map<string, RefAfectado>();

function tomarRefsPendientes(): RefAfectado[] {
  const refs = [..._refsPendientes.values()];
  _refsPendientes.clear();
  return refs;
}

function acumularRefs(refs: RefAfectado[]): void {
  for (const r of refs) {
    const k = r.tabla + '\u0000' + r.id;
    const prev = _refsPendientes.get(k);
    if (prev) {
      if (!prev.movId && r.movId) prev.movId = r.movId;
    } else _refsPendientes.set(k, { ...r });
  }
}

/** ¿Hay una regeneración programada (en espera) o en curso? */
export function hayRegeneracionAsientosPendiente(): boolean {
  return _promesaProgramada !== null || _enCurso !== null;
}

/**
 * Programa una regeneración del libro diario, coalescando las peticiones
 * que lleguen dentro de `retrasoMs` en una sola ejecución. Devuelve la
 * promesa compartida de esa ejecución (mismo objeto para todas las
 * peticiones de la ventana). Con `refs`, la ejecución es incremental por
 * esos refs; sin refs, completa e idempotente como antes. Los refs que
 * llegan mientras una regeneración corre se acumulan para la vuelta
 * siguiente (sus peticionarios quedan encadenados a ella).
 */
export function programarRegeneracionAsientos(
  retrasoMs = REGENERACION_DEBOUNCE_MS,
  refs: RefAfectado[] = []
): Promise<number> {
  acumularRefs(refs);
  // Una regeneración en curso ya leerá el estado que haya cuando corra...
  // salvo los cambios que lleguen DESPUÉS de sus lecturas: esos piden
  // otra vuelta al terminar, y sus peticionarios esperan a esa vuelta.
  if (_enCurso) {
    _pedidaDuranteCurso = true;
    return _enCurso.then(
      () => programarRegeneracionAsientos(retrasoMs),
      () => programarRegeneracionAsientos(retrasoMs)
    );
  }
  if (_promesaProgramada) return _promesaProgramada;

  _promesaProgramada = new Promise<number>((resolver, rechazar) => {
    setTimeout(() => {
      _promesaProgramada = null;
      // Los refs se toman al disparar: lo que llegó en la ventana va en esta vuelta.
      const refsPendientes = tomarRefsPendientes();
      _enCurso = refsPendientes.length > 0 ? regenerarAsientosPorRefs(refsPendientes) : regenerarAsientos();
      _enCurso.then(
        (count) => {
          _enCurso = null;
          resolver(count);
          if (_pedidaDuranteCurso) {
            _pedidaDuranteCurso = false;
            // Vuelta extra fire-and-forget: sus peticionarios ya están
            // encadenados a ella desde la rama _enCurso de arriba.
            void programarRegeneracionAsientos(retrasoMs);
          }
        },
        (e) => {
          _enCurso = null;
          rechazar(e);
          if (_pedidaDuranteCurso) {
            _pedidaDuranteCurso = false;
            void programarRegeneracionAsientos(retrasoMs);
          }
        }
      );
    }, retrasoMs);
  });
  return _promesaProgramada;
}
