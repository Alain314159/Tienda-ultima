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
  AbonoFiado,
  Pasivo,
  CorreccionAbono,
  CorreccionAjuste,
  CorreccionMovDueno,
  RefTipoAsiento,
} from '../types';
import {
  metodoPagoDeVenta,
  itemsVenta,
  esCapitalInicial,
  diferenciaCobroDeVenta,
  devolucionesVenta,
  abonosDeFiado,
} from '../types';
import { n, m } from '../utils/numero';
import { EPSILON_DINERO } from '../utils/dinero';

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

/**
 * Cuenta que se acredita al pagar un gasto según cómo se pagó.
 * FIX-A (R1 E7): el haber ya no depende solo de `saleDeCaja`. Un gasto
 * por transferencia acredita Banco y uno con tarjeta, Tarjeta (el
 * dinero sale de ahí, no de la caja). Solo el efectivo pagado por
 * fuera (bolsillo del dueño) u 'otro' acreditan «Pagos fuera de caja».
 */
export function cuentaHaberGasto(g: Gasto): string {
  if (g.saleDeCaja !== false) return CUENTAS.CAJA;
  switch (g.metodoPago) {
    case 'transferencia':
      return CUENTAS.BANCO;
    case 'tarjeta':
      return CUENTAS.TARJETA;
    default:
      return CUENTAS.FUERA_CAJA;
  }
}
// ============================================================
// Correcciones (salida a errores §2.4): asiento original + reversión
// + asiento nuevo fechado en la corrección, desde el rastro
// `correcciones[]` embebido en la fila. Solo abono y ajuste corregido
// EN SU FILA: el arqueo y el ajuste de período cerrado ya compensan
// con un movimiento/fila fechado hoy, cuyo asiento sale por las vías
// normales (7) y (8) sin tocar nada aquí. Neto = valor corregido,
// cuentas correctas y rastro visible en el libro.
// ============================================================

/** Correcciones aprovechables del rastro (defensa ante filas viejas o
 * importadas con el campo corrupto: lo que no es objeto se ignora y
 * la fila asienta por su valor vigente, como antes de esta corrida). */
function correccionesDe<T extends { id: string; fecha: string; motivo: string }>(lista: T[] | undefined): T[] {
  if (!Array.isArray(lista)) return [];
  return lista.filter((c) => c !== null && typeof c === 'object');
}

/** Id de una corrección para formar el id de asiento; sin id (rastro
 * corrupto) se usa su posición, determinista entre regeneraciones. */
function idCorreccion(c: { id: string }, indice: number): string {
  return typeof c.id === 'string' && c.id ? c.id : 'sin-id-' + indice;
}

/** Fecha de una corrección; sin fecha válida, la del registro. */
function fechaCorreccion(c: { fecha: string }, fechaRegistro: string): string {
  return typeof c.fecha === 'string' && c.fecha ? c.fecha : fechaRegistro;
}

/** Concepto de reversión/nuevo: «Corrección de abono: María · Error al teclear». */
function conceptoCorreccion(pieza: string, quien: string, motivo: string): string {
  const motivoLimpio = typeof motivo === 'string' ? motivo.trim() : '';
  return 'Corrección de ' + pieza + ': ' + quien + (motivoLimpio ? ' · ' + motivoLimpio : '');
}

/**
 * Asientos de un abono: sin correcciones, el de siempre (monto
 * vigente, fecha del abono). Con correcciones, el original con el
 * `antesMonto` de la primera y, por cada corrección, reversión del
 * antes y asiento del después fechados en la corrección. Anulado
 * (después 0): neto 0 con el rastro completo.
 */
function asientosAbono(f: Fiado, ab: AbonoFiado): Asiento[] {
  const cliente = f.cliente || 'sin nombre';
  const base = { refTipo: 'abonoFiado' as const, refId: f.id };
  const correcciones = correccionesDe<CorreccionAbono>(ab.correcciones);
  if (correcciones.length === 0) {
    if (n(ab.monto) <= 0) return [];
    return [
      {
        ...base,
        id: 'abonoFiado:' + f.id + ':' + ab.id,
        fecha: ab.fecha,
        concepto: 'Abono de fiado: ' + cliente,
        cuentaDebe: CUENTAS.CAJA,
        cuentaHaber: CUENTAS.POR_COBRAR,
        monto: m(n(ab.monto)),
      },
    ];
  }
  const out: Asiento[] = [];
  const original = n(correcciones[0].antesMonto);
  if (original > 0) {
    out.push({
      ...base,
      id: 'abonoFiado:' + f.id + ':' + ab.id,
      fecha: ab.fecha,
      concepto: 'Abono de fiado: ' + cliente,
      cuentaDebe: CUENTAS.CAJA,
      cuentaHaber: CUENTAS.POR_COBRAR,
      monto: m(original),
    });
  }
  correcciones.forEach((c, i) => {
    const fecha = fechaCorreccion(c, ab.fecha);
    const concepto = conceptoCorreccion('abono', cliente, c.motivo);
    const prefijo = 'abonoFiadoCorr:' + f.id + ':' + ab.id + ':' + idCorreccion(c, i);
    if (n(c.antesMonto) > 0) {
      out.push({
        ...base,
        id: prefijo + ':rev',
        fecha,
        concepto,
        cuentaDebe: CUENTAS.POR_COBRAR,
        cuentaHaber: CUENTAS.CAJA,
        monto: m(n(c.antesMonto)),
      });
    }
    if (n(c.despuesMonto) > 0) {
      out.push({
        ...base,
        id: prefijo + ':nuevo',
        fecha,
        concepto,
        cuentaDebe: CUENTAS.CAJA,
        cuentaHaber: CUENTAS.POR_COBRAR,
        monto: m(n(c.despuesMonto)),
      });
    }
  });
  return out;
}

/** Qué asiento le toca a un ajuste según signo y valor; null si no
 * asienta (cantidad 0, o valor 0 como una merma sin costo). */
interface SpecAjuste {
  tipo: 'merma' | 'sobrante';
  cuentaDebe: string;
  cuentaHaber: string;
  monto: number;
}

function specAjuste(cantidad: number, valor: number): SpecAjuste | null {
  if (cantidad < 0 && valor > 0) {
    return { tipo: 'merma', cuentaDebe: CUENTAS.MERMAS, cuentaHaber: CUENTAS.INVENTARIO, monto: m(valor) };
  }
  if (cantidad > 0 && valor > 0) {
    return { tipo: 'sobrante', cuentaDebe: CUENTAS.INVENTARIO, cuentaHaber: CUENTAS.SOBRANTES, monto: m(valor) };
  }
  return null;
}

/**
 * Asientos de un ajuste. `valorVigente` es el valor con el que asienta
 * sin correcciones (costoPerdida en merma, lote `aj-` en sobrante).
 * Con correcciones manda el rastro (`antesValor`/`despuesValor`),
 * porque el lote ya refleja el después: original según el antes de la
 * primera, y por cada corrección en su fila reversión del antes y
 * asiento del después (puede cambiar de merma a sobrante si se
 * invirtió el signo; si el después es 0, solo reversión).
 * Una corrección con `compensatorioId` (período cerrado) NO emite
 * reversión ni nuevo: su efecto ya va en la fila compensatoria
 * fechada hoy, que asienta por esta misma función como ajuste normal.
 */
function asientosAjuste(a: Ajuste, valorVigente: number): Asiento[] {
  const correcciones = correccionesDe<CorreccionAjuste>(a.correcciones);
  // Compensatorio de período cerrado con aporteGanancia declarado
  // (frente 44): el inventario se mueve por el valor de la fila,
  // pero la contrapartida se parte — lo que mueve la ganancia va a
  // Mermas (resultado) y el resto a Sobrantes (patrimonio aparte,
  // mercancía que apareció y aún no se vende). Así el resultado del
  // libro y la ganancia retirable cuentan lo mismo al corregir una
  // merma cerrada a menos o un sobrante de cierre nuevo a menos.
  if (a.corrigeA && typeof a.aporteGanancia === 'number' && Number.isFinite(a.aporteGanancia)) {
    const cantidad = n(a.cantidad);
    const valor = m(Math.max(0, valorVigente));
    const aporte = m(a.aporteGanancia);
    if (cantidad === 0 && valor === 0 && aporte === 0) return [];
    const out: Asiento[] = [];
    const concepto = 'Corrección de ajuste: ' + (a.motivo || a.productoNombre);
    const empujar = (id: string, refTipo: 'merma' | 'sobrante', debe: string, haber: string, monto: number) => {
      if (monto > 0)
        out.push({
          id,
          fecha: a.fecha,
          refTipo,
          refId: a.id,
          concepto,
          cuentaDebe: debe,
          cuentaHaber: haber,
          monto: m(monto),
        });
    };
    if (cantidad > 0) {
      // Entra existencia: debe Inventario por el valor; haber Mermas
      // por lo que suma ganancia y haber Sobrantes por el resto
      // (con signos contrarios si el aporte supera el valor o es
      // negativo, casos de cambio de costo).
      empujar('sobrante:' + a.id, 'sobrante', CUENTAS.INVENTARIO, CUENTAS.SOBRANTES, valor - aporte);
      empujar('sobrante:' + a.id + ':rev', 'sobrante', CUENTAS.SOBRANTES, CUENTAS.INVENTARIO, aporte - valor);
      empujar('merma:' + a.id, 'merma', CUENTAS.INVENTARIO, CUENTAS.MERMAS, aporte);
      empujar('merma:' + a.id + ':rev', 'merma', CUENTAS.MERMAS, CUENTAS.INVENTARIO, -aporte);
    } else if (cantidad < 0) {
      // Sale existencia: haber Inventario por el valor; debe Mermas
      // por lo que resta ganancia y debe Sobrantes por el resto.
      empujar('merma:' + a.id, 'merma', CUENTAS.MERMAS, CUENTAS.INVENTARIO, -aporte);
      empujar('merma:' + a.id + ':rev', 'merma', CUENTAS.INVENTARIO, CUENTAS.MERMAS, aporte);
      empujar('sobrante:' + a.id, 'sobrante', CUENTAS.SOBRANTES, CUENTAS.INVENTARIO, valor + aporte);
      empujar('sobrante:' + a.id + ':rev', 'sobrante', CUENTAS.INVENTARIO, CUENTAS.SOBRANTES, -valor - aporte);
    } else {
      // Cantidad 0 con aporte: solo mueve resultado contra Sobrantes
      // (reversión pura sin existencia).
      empujar('merma:' + a.id, 'merma', CUENTAS.SOBRANTES, CUENTAS.MERMAS, aporte);
      empujar('merma:' + a.id + ':rev', 'merma', CUENTAS.MERMAS, CUENTAS.SOBRANTES, -aporte);
    }
    return out;
  }
  if (correcciones.length === 0) {
    const spec = specAjuste(n(a.cantidad), valorVigente);
    if (!spec) return [];
    return [
      {
        id: spec.tipo + ':' + a.id,
        fecha: a.fecha,
        refTipo: spec.tipo,
        refId: a.id,
        concepto: (spec.tipo === 'merma' ? 'Merma: ' : 'Sobrante: ') + (a.motivo || a.productoNombre),
        cuentaDebe: spec.cuentaDebe,
        cuentaHaber: spec.cuentaHaber,
        monto: spec.monto,
      },
    ];
  }
  const out: Asiento[] = [];
  const primera = correcciones[0];
  const specOriginal = specAjuste(n(primera.antesCantidad), n(primera.antesValor));
  if (specOriginal) {
    out.push({
      id: specOriginal.tipo + ':' + a.id,
      fecha: a.fecha,
      refTipo: specOriginal.tipo,
      refId: a.id,
      concepto: (specOriginal.tipo === 'merma' ? 'Merma: ' : 'Sobrante: ') + (a.motivo || a.productoNombre),
      cuentaDebe: specOriginal.cuentaDebe,
      cuentaHaber: specOriginal.cuentaHaber,
      monto: specOriginal.monto,
    });
  }
  correcciones.forEach((c, i) => {
    if (c.compensatorioId) return; // período cerrado: compensa la fila corr-<id>
    const fecha = fechaCorreccion(c, a.fecha);
    const concepto = conceptoCorreccion('ajuste', a.productoNombre || a.productoId, c.motivo);
    const specAntes = specAjuste(n(c.antesCantidad), n(c.antesValor));
    if (specAntes) {
      out.push({
        id: specAntes.tipo + 'Corr:' + a.id + ':' + idCorreccion(c, i) + ':rev',
        fecha,
        refTipo: specAntes.tipo,
        refId: a.id,
        concepto,
        cuentaDebe: specAntes.cuentaHaber,
        cuentaHaber: specAntes.cuentaDebe,
        monto: specAntes.monto,
      });
    }
    const specDespues = specAjuste(n(c.despuesCantidad), n(c.despuesValor));
    if (specDespues) {
      out.push({
        id: specDespues.tipo + 'Corr:' + a.id + ':' + idCorreccion(c, i) + ':nuevo',
        fecha,
        refTipo: specDespues.tipo,
        refId: a.id,
        concepto,
        cuentaDebe: specDespues.cuentaDebe,
        cuentaHaber: specDespues.cuentaHaber,
        monto: specDespues.monto,
      });
    }
  });
  return out;
}

/**
 * Asientos de un movimiento del dueño (aporte, retiro o par de
 * ganancia dejada en la tienda, oleada 2 capital). Sin correcciones,
 * el de siempre. Con rastro, original (antes de la primera) +
 * reversión + nuevo por corrección, como el abono: neto = monto
 * vigente y la corrección se ve en el libro con su motivo. Anulado
 * (vigente 0) deja el rastro completo con neto 0.
 */
function asientosMovDueno(datos: {
  idBase: string;
  refTipo: RefTipoAsiento;
  refId: string;
  fecha: string;
  concepto: string;
  cuentaDebe: string;
  cuentaHaber: string;
  montoVigente: number;
  correcciones?: CorreccionMovDueno[] | undefined;
  pieza: string;
}): Asiento[] {
  const correcciones = correccionesDe<CorreccionMovDueno>(datos.correcciones);
  const base = { refTipo: datos.refTipo, refId: datos.refId };
  if (correcciones.length === 0) {
    if (n(datos.montoVigente) <= 0) return [];
    return [
      {
        ...base,
        id: datos.idBase,
        fecha: datos.fecha,
        concepto: datos.concepto,
        cuentaDebe: datos.cuentaDebe,
        cuentaHaber: datos.cuentaHaber,
        monto: m(n(datos.montoVigente)),
      },
    ];
  }
  const out: Asiento[] = [];
  const original = n(correcciones[0].antesMonto);
  if (original > 0) {
    out.push({
      ...base,
      id: datos.idBase,
      fecha: datos.fecha,
      concepto: datos.concepto,
      cuentaDebe: datos.cuentaDebe,
      cuentaHaber: datos.cuentaHaber,
      monto: m(original),
    });
  }
  correcciones.forEach((c, i) => {
    const fecha = fechaCorreccion(c, datos.fecha);
    const concepto = conceptoCorreccion(datos.pieza, datos.concepto, c.motivo);
    const prefijo = datos.idBase + 'Corr:' + idCorreccion(c, i);
    if (n(c.antesMonto) > 0) {
      out.push({
        ...base,
        id: prefijo + ':rev',
        fecha,
        concepto,
        cuentaDebe: datos.cuentaHaber,
        cuentaHaber: datos.cuentaDebe,
        monto: m(n(c.antesMonto)),
      });
    }
    if (n(c.despuesMonto) > 0) {
      out.push({
        ...base,
        id: prefijo + ':nuevo',
        fecha,
        concepto,
        cuentaDebe: datos.cuentaDebe,
        cuentaHaber: datos.cuentaHaber,
        monto: m(n(c.despuesMonto)),
      });
    }
  });
  return out;
}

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
  /** Deudas a proveedores: sus pagos asientan (10); el alta ya asienta
   * como gasto devengado fuera de caja en (5) vía su gasto vinculado.
   * Los gastos recurrentes no asientan: son plantilla hasta pagarse. */
  pasivos?: Pasivo[];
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
    // Oleada 2: la mitad capital del par de capitalización asienta en
    // (6b) como traspaso sin Caja, no como aporte con efectivo.
    if (x.traspasoId) continue;
    out.push(
      ...asientosMovDueno({
        idBase: 'aporte:' + x.id,
        refTipo: 'aporte',
        refId: x.id,
        fecha: x.fecha,
        concepto: 'Aporte de capital' + (x.nota ? ': ' + x.nota : ''),
        cuentaDebe: CUENTAS.CAJA,
        cuentaHaber: CUENTAS.CAPITAL,
        montoVigente: n(x.monto),
        correcciones: x.correcciones,
        pieza: 'inversión añadida',
      })
    );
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
    if (v.anulada) continue;
    // Falta confirmada (frente dinero 2026-12-23): a Caja entra solo
    // lo recibido y la diferencia asienta aparte contra Ingresos en
    // Ajustes de caja, visible y descontada del resultado. Ingresos
    // sigue sumando el total vendido; efectivo nunca se inventa.
    // P2-1: una venta de total 0 (regalo, precio 0) no asienta
    // ingreso, pero su costo SÍ sale de Inventario: saltarla entera
    // dejaba el inventario inflado y el resultado sin la pérdida.
    const diferencia = diferenciaCobroDeVenta(v);
    const ingreso = m(n(v.total) - diferencia);
    // > 0, no > EPSILON: una venta de $0.01 es dinero real y su
    // asiento tiene que existir (las leyes de conservación lo cazaron).
    if (ingreso > 0) {
      out.push({
        id: 'venta:' + v.id,
        fecha: v.fecha,
        refTipo: 'venta',
        refId: v.id,
        concepto: 'Venta de ' + itemsVenta(v).filter((i) => !i.anulado).length + ' artículo(s)',
        cuentaDebe: cuentaDebeVenta(v),
        cuentaHaber: CUENTAS.INGRESOS,
        monto: ingreso,
      });
    }
    if (diferencia > 0) {
      out.push({
        id: 'diferenciaCobro:' + v.id,
        fecha: v.fecha,
        refTipo: 'venta',
        refId: v.id,
        concepto: 'Diferencia de cobro: se recibió menos que el total de la venta',
        cuentaDebe: CUENTAS.AJUSTES_CAJA,
        cuentaHaber: CUENTAS.INGRESOS,
        monto: diferencia,
      });
    }
    // COGS original: ítems que quedan + costo ya devuelto (el ítem
    // baja a lo vigente al devolver; la reversión va en su asiento).
    const cogs =
      itemsVenta(v)
        .filter((i) => !i.anulado)
        .reduce((s, i) => s + n(i.costo), 0) + devolucionesVenta(v).reduce((s, dev) => s + n(dev.costoDevuelto), 0);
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

  // 4b) Devoluciones/cambios: corrección fechada el día de devolver
  //     (también si la venta era de un período cerrado: su asiento
  //     original no se toca). Ingresos se revierte contra donde fue
  //     el dinero —Caja (reembolso), Por cobrar (baja de deuda),
  //     Ajustes (diferencia de cobro extinguida) o Banco/Tarjeta— y
  //     el costo vuelve a Inventario. El movCaja espejo del reembolso
  //     se salta en (7) por su id determinista `mc-dev-…`.
  for (const v of d.ventas) {
    if (v.anulada) continue;
    for (const dev of devolucionesVenta(v)) {
      const concepto =
        (dev.tipo === 'cambio' ? 'Cambio: ' : 'Devolución: ') +
        dev.lineas.map((l) => l.nombre).join(', ') +
        (dev.motivo ? ' · ' + dev.motivo : '');
      const base = { fecha: dev.fecha, refTipo: 'venta' as const, refId: v.id, concepto };
      const haber: [string, number, string][] = [
        [CUENTAS.CAJA, n(dev.reembolsoCaja), 'caja'],
        [CUENTAS.POR_COBRAR, n(dev.reduccionFiado), 'fiado'],
        [CUENTAS.AJUSTES_CAJA, n(dev.diferenciaExtinguida), 'ajuste'],
      ];
      if (dev.metodoPago === 'transferencia') haber.push([CUENTAS.BANCO, n(dev.totalDevuelto), 'banco']);
      if (dev.metodoPago === 'tarjeta') haber.push([CUENTAS.TARJETA, n(dev.totalDevuelto), 'tarjeta']);
      for (const [cuentaHaber, monto, sufijo] of haber) {
        if (monto <= 0) continue;
        out.push({
          ...base,
          id: 'devolucion:' + dev.id + ':' + sufijo,
          cuentaDebe: CUENTAS.INGRESOS,
          cuentaHaber,
          monto: m(monto),
        });
      }
      if (n(dev.costoDevuelto) > 0) {
        out.push({
          ...base,
          refTipo: 'costo',
          id: 'devolucionCosto:' + dev.id,
          cuentaDebe: CUENTAS.INVENTARIO,
          cuentaHaber: CUENTAS.COSTO,
          monto: m(n(dev.costoDevuelto)),
        });
      }
    }
  }

  // 5) Gastos: salen de caja o se pagan por fuera (transferencia/bolsillo).
  //    El haber lo decide cuentaHaberGasto: transferencia → Banco,
  //    tarjeta → Tarjeta, resto fuera de caja → Pagos fuera de caja.
  for (const g of d.gastos) {
    if (n(g.monto) <= 0) continue;
    out.push({
      id: 'gasto:' + g.id,
      fecha: g.fecha,
      refTipo: 'gasto',
      refId: g.id,
      concepto: 'Gasto: ' + (g.concepto || g.categoria),
      cuentaDebe: CUENTAS.GASTOS,
      cuentaHaber: cuentaHaberGasto(g),
      monto: m(n(g.monto)),
    });
  }

  // 6) Retiros: de capital o de ganancia (corregidos: rastro completo)
  for (const r of d.retiros) {
    if (r.traspasoId) continue; // mitad del par: asienta en (6b)
    out.push(
      ...asientosMovDueno({
        idBase: 'retiro:' + r.id,
        refTipo: 'retiro',
        refId: r.id,
        fecha: r.fecha,
        concepto: 'Retiro: ' + (r.concepto || 'sin concepto'),
        cuentaDebe: r.tipoRetiro === 'capital' ? CUENTAS.CAPITAL : CUENTAS.RETIROS_GANANCIA,
        cuentaHaber: CUENTAS.CAJA,
        montoVigente: n(r.monto),
        correcciones: r.correcciones,
        pieza: 'retiro',
      })
    );
  }

  // 6b) «Capitalizar ganancias» (oleada 2, frente 05): UN
  // asiento Debe Retiros de ganancia / Haber Capital por el par, sin
  // tocar Caja (no se mueve efectivo). Si sync dejó medio par, la
  // parte común asienta como traspaso y el exceso como aporte/retiro
  // normal con Caja: el libro refleja el dinero fantasma u oculto tal
  // cual está en las filas, igual que lo suman las fórmulas viejas.
  {
    const pares = new Map<string, { capital: MovCapital[]; retiros: Retiro[] }>();
    for (const x of d.capital) {
      if (!x.traspasoId || esCapitalInicial(x)) continue;
      const p = pares.get(x.traspasoId) ?? { capital: [], retiros: [] };
      p.capital.push(x);
      pares.set(x.traspasoId, p);
    }
    for (const r of d.retiros) {
      if (!r.traspasoId) continue;
      const p = pares.get(r.traspasoId) ?? { capital: [], retiros: [] };
      p.retiros.push(r);
      pares.set(r.traspasoId, p);
    }
    for (const [traspasoId, p] of pares) {
      const enCapital = m(p.capital.reduce((s, x) => s + n(x.monto), 0));
      const enRetiros = m(p.retiros.reduce((s, r) => s + n(r.monto), 0));
      const comun = Math.min(enCapital, enRetiros);
      // Correcciones divergentes (P2-1): si una mitad se corrigió a
      // 50 y la otra a 80, el rastro de una sola mitad asentaría su
      // neto (80) y no la parte común vigente (50), descuadrando el
      // libro contra las filas. El rastro solo manda si su neto ES
      // la parte común; si no, asienta un solo asiento por el total
      // vigente común y el exceso va en su línea a medias.
      const netoRastro = (fila?: { correcciones?: { despuesMonto: number }[] }) =>
        fila?.correcciones?.length ? n(fila.correcciones[fila.correcciones.length - 1].despuesMonto) : null;
      const candidataRastro =
        p.retiros.find((r) => (r.correcciones || []).length > 0) ??
        p.capital.find((x) => (x.correcciones || []).length > 0);
      const filaRastro =
        candidataRastro && Math.abs(m(netoRastro(candidataRastro) ?? -1) - comun) <= EPSILON_DINERO
          ? candidataRastro
          : undefined;
      const fecha = p.retiros[0]?.fecha || p.capital[0]?.fecha || fechaRef;
      if (comun > 0 || (filaRastro && (filaRastro.correcciones || []).length > 0)) {
        out.push(
          ...asientosMovDueno({
            idBase: 'traspasoGanancia:' + traspasoId,
            refTipo: 'traspasoGanancia',
            refId: traspasoId,
            fecha,
            concepto: 'Ganancias capitalizadas',
            cuentaDebe: CUENTAS.RETIROS_GANANCIA,
            cuentaHaber: CUENTAS.CAPITAL,
            montoVigente: comun,
            correcciones: filaRastro?.correcciones,
            pieza: 'capitalización de ganancias',
          })
        );
      }
      const excesoCapital = m(enCapital - comun);
      if (excesoCapital > 0 && p.capital[0]) {
        out.push({
          id: 'aporte:' + p.capital[0].id,
          fecha: p.capital[0].fecha,
          refTipo: 'aporte',
          refId: p.capital[0].id,
          concepto: 'Aporte de capital: ganancias capitalizadas (registro incompleto)',
          cuentaDebe: CUENTAS.CAJA,
          cuentaHaber: CUENTAS.CAPITAL,
          monto: excesoCapital,
        });
      }
      const excesoRetiro = m(enRetiros - comun);
      if (excesoRetiro > 0 && p.retiros[0]) {
        out.push({
          id: 'retiro:' + p.retiros[0].id,
          fecha: p.retiros[0].fecha,
          refTipo: 'retiro',
          refId: p.retiros[0].id,
          concepto: 'Retiro: ganancias capitalizadas (registro incompleto)',
          cuentaDebe: CUENTAS.RETIROS_GANANCIA,
          cuentaHaber: CUENTAS.CAJA,
          monto: excesoRetiro,
        });
      }
    }
  }

  // 7) Movimientos de caja que NO son espejo de un gasto (ajustes de arqueo
  //    y movimientos manuales). Los gastos con saleDeCaja ya se contabilizaron
  //    en (5) y su movCaja es su espejo: identificarlos por movId.
  //    Los abonos de fiado TAMBIÉN tienen su espejo en movCaja (el ingreso
  //    en caja): su asiento propio es (9) y el espejo aquí se salta, igual
  //    que el del gasto — sin esto cada abono se contaba DOS veces en caja
  //    (una como abono y otra como "ajuste de caja").
  //    Fallback por concepto: los respaldos de versiones anteriores a la
  //    migración traían gastos CON su movCaja espejo PERO sin el enlace movId
  //    — sin este fallback cada gasto viejo restaba DOS veces de la caja del
  //    libro (una en (5) y otra aquí como "ajuste de caja"). Ningún flujo
  //    actual crea movCaja con concepto libre (solo gastos y arqueos), así
  //    que el prefijo 'Gasto: ' es un identificador seguro del espejo.
  //    NOTA 2026-12-07: la sección Devoluciones se eliminó y su asiento
  //    propio (10) ya no existe; la salida de caja de una devolución VIEJA
  //    (concepto 'Devolución: ...') ya no se salta y cae aquí como ajuste
  //    de caja: el dinero sí salió de la caja y el libro lo refleja, solo
  //    que el ingreso de esa venta vieja ya no se revierte.
  const movIdsDeGastos = new Set(d.gastos.map((g) => g.movId).filter(Boolean) as string[]);
  const movIdsDeAbonos = new Set(
    (d.fiados || []).flatMap(
      (f) =>
        abonosDeFiado(f)
          .map((a) => a.movId)
          .filter(Boolean) as string[]
    )
  );
  // Espejos con id derivado (tanda 4) aunque la fuente aún no traiga el
  // enlace movId (merge LWW, reparación de arranque a medias): son el
  // espejo de esa fuente por construcción (`mc-gasto-<id>`, `mc-<abonoId>`,
  // ver diarioIntencion; aquí se forman sin importar ese servicio, que
  // depende de la BD y este módulo es puro).
  for (const g of d.gastos) movIdsDeGastos.add('mc-gasto-' + g.id);
  // Espejos de pago a proveedor (oleada calma): su asiento propio es
  // (10); sin saltarlos, cada pago contaba dos veces en la caja del
  // libro (pago + ajuste) mientras la pantalla lo contaba una.
  const movIdsDePagos = new Set(
    (d.pasivos || []).flatMap((x) => (x.pagos || []).map((pg) => pg.movId).filter(Boolean) as string[])
  );
  for (const x of d.pasivos || []) for (const pg of x.pagos || []) movIdsDePagos.add('mc-' + pg.id);
  for (const f of d.fiados || []) for (const a of abonosDeFiado(f)) movIdsDeAbonos.add('mc-' + (a.origenId || a.id));
  // Fallback por concepto solo si la fuente que lo explica existe (misma
  // fecha): un espejo huérfano sin fuente sí es un ajuste de caja y debe
  // contar igual que en pantalla, no desaparecer del libro.
  const fechasGasto = new Set(d.gastos.map((g) => g.fecha));
  const abonosPorConceptoFecha = new Set(
    (d.fiados || []).flatMap((f) => abonosDeFiado(f).map((a) => 'Abono de fiado: ' + (f.cliente || '') + '|' + a.fecha))
  );
  for (const mov of d.movCaja) {
    if (movIdsDeGastos.has(mov.id) || movIdsDeAbonos.has(mov.id) || movIdsDePagos.has(mov.id) || n(mov.monto) <= 0)
      continue;
    if (mov.id.startsWith('mc-dev-')) continue; // espejo de reembolso: asienta en (4b)
    if ((mov.concepto || '').startsWith('Gasto: ') && fechasGasto.has(mov.fecha)) continue; // espejo viejo sin enlace
    // Simétrico al gasto: el espejo viejo de un abono sin enlace también
    // se salta; sin esto el abono contaba dos veces en la caja del libro
    // (su asiento (9) y este «ajuste») mientras la pantalla lo contaba
    // una. La reparación de arranque lo enlaza y este fallback deja de
    // hacer falta, pero el libro no debe depender de que ya haya corrido.
    if (abonosPorConceptoFecha.has((mov.concepto || '') + '|' + mov.fecha)) continue;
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
  //    Corregido en su fila: original + reversión + nuevo desde el
  //    rastro (asientosAjuste); la fila compensatoria de período
  //    cerrado asienta aquí como un ajuste normal fechado hoy.
  const lotesPorOrigen = new Map(d.lotes.filter((l) => l.compraId).map((l) => [l.compraId as string, l]));
  for (const a of d.ajustes) {
    const loteAj = lotesPorOrigen.get('aj-' + a.id);
    const valorVigente =
      n(a.cantidad) < 0 ? n(a.costoPerdida) : loteAj ? n(loteAj.cantidadInicial) * n(loteAj.costo) : 0;
    out.push(...asientosAjuste(a, valorVigente));
  }

  // 9) Abonos de fiados: el cliente paga (parte de) lo que debía. El
  //    dinero SÍ entra a caja (su movCaja espejo se salta en (7)) y la
  //    deuda baja: debe Caja, haber Cuentas por cobrar. La venta fiada
  //    ya debitó Por cobrar en (4); sin este asiento el cobro nunca se
  //    reflejaría en el libro y Por cobrar crecería para siempre.
  //    Corregido: original + reversión + nuevo desde el rastro
  //    (asientosAbono), neto = monto vigente.
  for (const f of d.fiados || []) {
    for (const ab of abonosDeFiado(f)) {
      out.push(...asientosAbono(f, ab));
    }
  }

  // 10) Pagos a proveedores: el dinero sale de caja y la deuda baja.
  //     El alta ya debitó Gastos y acreditó «Pagos fuera de caja» por
  //     su gasto devengado vinculado (5), así que el pago debita ese
  //     pasivo: Debe Pagos fuera de caja, Haber Caja. Sin gasto
  //     vinculado (fila vieja anterior a la oleada) nunca se acreditó
  //     el pasivo: el pago debita Ajustes de caja y el resultado
  //     refleja la salida sin inventar un pasivo negativo. Su espejo
  //     en movCaja se salta en (7). Pagar no crea gasto: la ganancia
  //     ya bajó al registrar la deuda.
  for (const x of d.pasivos || []) {
    if (x.tipo === 'recurrente') continue;
    for (const pg of x.pagos || []) {
      if (n(pg.monto) <= 0) continue;
      out.push({
        id: 'pagoProveedor:' + x.id + ':' + pg.id,
        fecha: pg.fecha,
        refTipo: 'pagoProveedor',
        refId: x.id,
        concepto: 'Pago a proveedor: ' + (x.acreedor || 'sin nombre'),
        cuentaDebe: x.gastoId ? CUENTAS.FUERA_CAJA : CUENTAS.AJUSTES_CAJA,
        cuentaHaber: CUENTAS.CAJA,
        monto: m(n(pg.monto)),
      });
    }
  }

  return out.sort((x, y) => (x.fecha < y.fecha ? -1 : x.fecha > y.fecha ? 1 : 0));
}
