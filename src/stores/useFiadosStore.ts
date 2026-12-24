/**
 * Store de Fiados (ventas a crédito / por cobrar).
 *
 * Un fiado nace con una venta a crédito: el cliente (solo un nombre
 * escrito al vender, sin catálogo) debe el total y lo paga en abonos.
 * La venta fiada NO entra a caja; cada abono SÍ entra como ingreso en
 * caja (movCaja espejo, enlazado por `movId` en el abono) y genera su
 * asiento en el libro diario (debe Caja, haber Cuentas por cobrar).
 *
 * El fiado y su abono se escriben en UNA transacción (fiados + movCaja
 * + cambios): si el abono falla, no queda ni abono ni ingreso en caja
 * ni entrada en `cambios` (mismo criterio que el arqueo atómico).
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Fiado, AbonoFiado, MovCaja, Venta } from '../types';
import { clasificarFiado, inalcanzable } from '../types';
import { pesosGuardados, restoSaldado, validarMonto, type PesosGuardados } from '../utils/dinero';
import { MOTIVO_CORRECCION_MAX, MOTIVO_CORRECCION_PRESELECCIONADO } from '../types/correcciones';
import { n, m } from '../utils/numero';
import { fmt } from '../utils/formato';
import { genId } from '../utils/id';
import { db, seguimiento } from '../db';
import { firmaAbono } from '../services/modoEmpleado';
import { empleadoParaFirmar } from './empleadosDormidos';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { fechaLocal, fechaMs, fechaValida, hoyLocal, ordenarPorFecha } from '../utils/fecha';
import { claveNombreCliente } from '../utils/clienteNombre';
import { regenerarAsientosPorRefs } from '../services/libroDiario';
import { useCajaStore } from './useCajaStore';
import { useClientesStore } from './useClientesStore';
import { useConfigStore } from './useConfigStore';
import { crearRegistroCargas } from './cargaPerezosa';
import {
  claveIntencion,
  huellaDe,
  leerIntencion,
  limpiarIntencion,
  prepararIntencion,
  idFiadoDeVenta,
  idAbonoInicialDeVenta,
  idMovDeAbono,
  verificarEspejo,
} from '../services/diarioIntencion';

/** Saldo pendiente derivado: total − abonado. */
export function saldoPendienteDe(f: Fiado): PesosGuardados {
  return pesosGuardados(m(n(f.total) - n(f.abonado)));
}

/**
 * Último abono de un fiado (el más reciente, para su recibo). Salta
 * los anulados (salida a errores §5.6): el recibo nunca sale de un
 * abono que quedó en 0. Sin abonos vivos devuelve undefined: el fiado
 * aún no tiene comprobante.
 */
export function ultimoAbonoDe(f: Fiado): AbonoFiado | undefined {
  // Por fecha del HECHO (un abono retroactivo registrado hoy no es el
  // «último» si pagó ayer y ya había uno de hoy); desempate por
  // registradaEn y luego por orden en el arreglo. No se reordena el
  // arreglo: viaja entero por sync (LWW del fiado).
  const vivos = (f.abonos || []).map((a, i) => ({ a, i })).filter(({ a }) => !a.anulado && n(a.monto) > 0);
  vivos.sort(
    (x, y) =>
      fechaMs(x.a.fecha) - fechaMs(y.a.fecha) ||
      fechaMs(x.a.registradaEn || x.a.fecha) - fechaMs(y.a.registradaEn || y.a.fecha) ||
      x.i - y.i
  );
  return vivos.length ? vivos[vivos.length - 1]?.a : undefined;
}

/**
 * Abono recién registrado (el de este toque): manda `registradaEn`,
 * no la fecha del hecho. Es el del toast/recibo tras registrar,
 * también si fue retroactivo.
 */
export function abonoRecienRegistradoDe(f: Fiado): AbonoFiado | undefined {
  const vivos = (f.abonos || []).map((a, i) => ({ a, i })).filter(({ a }) => !a.anulado && n(a.monto) > 0);
  vivos.sort((x, y) => fechaMs(x.a.registradaEn || x.a.fecha) - fechaMs(y.a.registradaEn || y.a.fecha) || x.i - y.i);
  return vivos.length ? vivos[vivos.length - 1]?.a : undefined;
}

/** Fecha del hecho + registro resueltos para un abono (doble fecha). */
export interface FechaAbonoResuelta {
  /** Cuándo pagó (hoy = hora real; día pasado = mediodía local). */
  fecha: string;
  /** Cuándo se registra: siempre ahora. */
  registradaEn: string;
  /** El día elegido fue el del cierre: cuenta en el período actual. */
  avisoPeriodoActual: boolean;
}

/**
 * Guardas de la fecha retroactiva del abono (frente 48), función pura:
 * no futura, no anterior a la venta y no en un período cerrado. El
 * período cerrado es un INSTANTE: si el día elegido es el día en que
 * cerró y el mediodía cae antes del cierre, la hora se fija justo
 * después del cierre (mismo día visible, cuenta en el período actual)
 * y se avisa; un día anterior se rechaza con salida en texto llano.
 */
export function resolverFechaAbono(
  diaElegido: string | null | undefined,
  opciones: { ahora?: string; periodoInicio?: string | null; fechaVenta?: string | null } = {}
): FechaAbonoResuelta {
  const ahora = opciones.ahora || new Date().toISOString();
  const hoy = fechaLocal(ahora);
  const dia = (diaElegido || '').trim().slice(0, 10);
  if (!dia || dia === hoy) return { fecha: ahora, registradaEn: ahora, avisoPeriodoActual: false };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || !fechaValida(dia)) {
    throw new Error('Esa fecha no es válida. Revisa el día.');
  }
  if (dia > hoy) throw new Error('Esa fecha todavía no ha llegado. Revisa el día.');
  if (opciones.fechaVenta && dia < fechaLocal(opciones.fechaVenta)) {
    throw new Error('Ese abono es de antes de la venta. Revisa el día.');
  }
  const mediodia = new Date(dia + 'T12:00:00');
  let fechaMsResuelta = mediodia.getTime();
  let avisoPeriodoActual = false;
  const periodoInicio = opciones.periodoInicio || '';
  if (periodoInicio && fechaValida(periodoInicio)) {
    if (dia < fechaLocal(periodoInicio)) {
      throw new Error('Ese día ya está cerrado. Regístralo con fecha de hoy o deshaz el último cierre.');
    }
    if (fechaMsResuelta < fechaMs(periodoInicio)) {
      fechaMsResuelta = fechaMs(periodoInicio) + 1;
      avisoPeriodoActual = true;
    }
  }
  // P3: venta el mismo día después del mediodía (p. ej. 15:00) y
  // abono retroactivo a ese día: el mediodía quedaría ANTES de la
  // venta. Se pega justo después de la venta, nunca antes del hecho.
  if (opciones.fechaVenta && dia === fechaLocal(opciones.fechaVenta)) {
    const ventaMs = fechaMs(opciones.fechaVenta);
    if (ventaMs && fechaMsResuelta <= ventaMs) fechaMsResuelta = ventaMs + 1;
  }
  return { fecha: new Date(fechaMsResuelta).toISOString(), registradaEn: ahora, avisoPeriodoActual };
}

/**
 * Deuda TOTAL de un cliente: suma de saldos de TODOS sus fiados
 * pendientes (#21 pruebas web: con varias deudas del mismo cliente,
 * los avisos decían «debe $100» debiendo $300 y «ya no debe nada»
 * debiendo $100 porque miraban un solo fiado). Si la referencia tiene
 * `clienteId`, solo casan fiados con ese mismo `clienteId`: un fiado
 * viejo sin ligar que comparte nombre NO se suma a un cliente con id
 * (P3 revisión oleada 1: puede ser otra persona con el mismo nombre).
 * Solo si a la referencia le falta `clienteId` se casa por nombre
 * normalizado. `excluirId` deja fuera un fiado concreto (p. ej. el
 * que se está corrigiendo).
 */
export function deudaTotalCliente(
  fiados: Fiado[],
  referencia: { clienteId?: string | null; cliente: string },
  excluirId?: string
): number {
  const nombre = claveNombreCliente(referencia.cliente || '');
  let total = 0;
  for (const f of fiados) {
    if (excluirId && f.id === excluirId) continue;
    // Clasificado al leer: saldado no debe (saldo literal 0) y un
    // inconsistente no suma deuda inventada; solo pendiente suma.
    const clasificado = clasificarFiado(f);
    let saldo: number;
    switch (clasificado.clase) {
      case 'pendiente':
        saldo = clasificado.saldo;
        break;
      case 'saldado':
      case 'inconsistente':
        continue;
      default:
        inalcanzable(clasificado);
    }
    const mismo = referencia.clienteId
      ? referencia.clienteId === f.clienteId
      : claveNombreCliente(f.cliente || '') === nombre;
    if (mismo) total += saldo;
  }
  return m(total);
}

/** ¿Es del mismo cliente? Misma regla que `deudaTotalCliente`. */
function esDelCliente(f: Fiado, referencia: { clienteId?: string | null; cliente: string }): boolean {
  return referencia.clienteId
    ? referencia.clienteId === f.clienteId
    : claveNombreCliente(f.cliente || '') === claveNombreCliente(referencia.cliente || '');
}

/** Una parte del reparto de un abono a la deuda total. */
export interface ParteAbonoDeudaTotal {
  fiado: Fiado;
  /** Saldo de este fiado antes del abono. */
  saldoAntes: number;
  /** Lo que le toca de este pago (nunca más que su saldo). */
  monto: number;
}

/**
 * Reparte un pago a la deuda TOTAL del cliente entre sus fiados
 * pendientes, del más viejo al más nuevo (fecha de venta; desempate
 * por id para que el orden sea estable). Función pura: la usan el
 * modal (para enseñar el reparto antes de guardar) y el store dentro
 * de la transacción con los fiados frescos. El pago se limita a la
 * deuda total, igual que un abono suelto se limita al saldo (P11):
 * a caja nunca entra más de lo que el cliente debe.
 */
export function repartirAbonoDeudaTotal(
  fiados: Fiado[],
  referencia: { clienteId?: string | null; cliente: string },
  monto: number
): ParteAbonoDeudaTotal[] {
  let queda = m(Math.max(n(monto), 0));
  if (queda <= 0) return [];
  const pendientes = fiados
    .filter((f) => esDelCliente(f, referencia))
    .map((f) => ({ f, clasificado: clasificarFiado(f) }))
    .filter((x) => x.clasificado.clase === 'pendiente')
    .sort((a, b) => fechaMs(a.f.fechaVenta) - fechaMs(b.f.fechaVenta) || String(a.f.id).localeCompare(String(b.f.id)));
  const partes: ParteAbonoDeudaTotal[] = [];
  for (const { f, clasificado } of pendientes) {
    if (queda <= 0) break;
    if (clasificado.clase !== 'pendiente') continue;
    const saldo = clasificado.saldo;
    const parte = m(Math.min(queda, saldo));
    if (parte <= 0) continue;
    partes.push({ fiado: f, saldoAntes: saldo, monto: parte });
    queda = m(queda - parte);
  }
  return partes;
}

/** Resultado de abonar a la deuda total (para el toast y los tests). */
export interface ResultadoAbonoDeudaTotal {
  cliente: string;
  /** Lo que entró a caja en total (limitado a la deuda). */
  montoRegistrado: number;
  /** Lo que el cliente sigue debiendo tras el pago. */
  deudaRestante: number;
  /** Una entrada por fiado tocado, del más viejo al más nuevo. */
  partes: { fiado: Fiado; abono: AbonoFiado; monto: number }[];
}

/**
 * Días que lleva un fiado pendiente SIN fecha de vencimiento, desde
 * el día de la venta (por fecha local). -1 si tiene vencimiento o ya
 * no debe: no es deuda sin fecha.
 */
export function diasSinVencimientoDe(f: Fiado, hoy = hoyLocal()): number {
  if (clasificarFiado(f).clase !== 'pendiente') return -1;
  const v = typeof f.fechaVencimiento === 'string' ? f.fechaVencimiento.slice(0, 10) : '';
  if (v !== '') return -1;
  const venta = fechaLocal(f.fechaVenta);
  if (!fechaValida(venta) || !fechaValida(hoy)) return -1;
  const dias = Math.round((fechaMs(hoy + 'T12:00:00') - fechaMs(venta + 'T12:00:00')) / 86400000);
  return Math.max(dias, 0);
}

/**
 * Deuda sin vencimiento que ya avisa: fiados pendientes sin fecha
 * que llevan al menos `diasAviso` días desde la venta, del más viejo
 * al más nuevo. `diasAviso` 0 (o inválido) = aviso apagado, como el
 * resto de umbrales configurables.
 */
export function fiadosSinVencimientoQueAvisan(fiados: Fiado[], diasAviso: number, hoy = hoyLocal()): Fiado[] {
  const umbral = Math.floor(n(diasAviso));
  if (!isFinite(umbral) || umbral <= 0) return [];
  return fiados
    .filter((f) => diasSinVencimientoDe(f, hoy) >= umbral)
    .sort((a, b) => fechaMs(a.fechaVenta) - fechaMs(b.fechaVenta) || String(a.id).localeCompare(String(b.id)));
}

/**
 * Guardas de prorrogar el vencimiento (función pura): el fiado debe
 * seguir debiendo, la fecha nueva debe ser válida, no puede haber
 * pasado ya (prorrogar a ayer lo dejaría vencido al instante) y, si
 * ya tenía fecha vigente, la nueva debe ser posterior: prorrogar es
 * dar más tiempo, no quitarlo. Sin fecha anterior, ponerle una.
 * Devuelve la fecha normalizada (YYYY-MM-DD) o lanza en texto llano.
 */
export function validarProrrogaVencimiento(f: Fiado, nuevaFecha: string, hoy = hoyLocal()): string {
  if (clasificarFiado(f).clase !== 'pendiente') {
    throw new Error('Este fiado ya está pagado: no hay vencimiento que prorrogar.');
  }
  const dia = (nuevaFecha || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || !fechaValida(dia)) {
    throw new Error('Esa fecha no es válida. Revisa el día.');
  }
  if (dia < hoy) {
    throw new Error('Esa fecha ya pasó: el fiado quedaría vencido. Elige una fecha de hoy en adelante.');
  }
  const actual = typeof f.fechaVencimiento === 'string' ? f.fechaVencimiento.slice(0, 10) : '';
  if (actual && dia <= actual) {
    throw new Error('La fecha nueva debe ser posterior al vencimiento actual (' + actual + ').');
  }
  return dia;
}

/**
 * Frase tras saldar un fiado, sin mentir con varias deudas (#21):
 * solo dice «ya no debe nada» si la deuda total del cliente es 0.
 */
export function textoTrasSaldar(cliente: string, monto: number, deudaRestante: number): string {
  if (m(n(deudaRestante)) > 0) {
    return 'Saldado ' + fmt(monto) + '. ' + cliente + ' aún debe ' + fmt(deudaRestante) + ' en total.';
  }
  return 'Saldado. ' + cliente + ' ya no debe nada.';
}

/**
 * Tope de un abono al corregirlo: lo máximo que puede quedar sin que
 * el cliente haya pagado más de lo que debe (total − los demás
 * abonos). Nunca por debajo del monto actual: si un dato viejo ya
 * supera el total, corregir hacia abajo siempre se puede.
 */
export function maximoCorreccionAbono(f: Fiado, abonoId: string): number {
  const abonos = f.abonos || [];
  const actual = abonos.find((a) => a.id === abonoId);
  const otros = abonos.filter((a) => a.id !== abonoId).reduce((s, a) => s + n(a.monto), 0);
  return m(Math.max(n(f.total) - otros, actual ? n(actual.monto) : 0, 0));
}

/**
 * Resumen en una frase simple de corregir un abono (salida a errores
 * §3.1): cuánto volverá a deber el cliente y cuánto subirá o bajará
 * la caja. Si la caja quedaría negativa se avisa en la misma frase
 * (se permite guardar: bloquear dejaría el error sin salida).
 * `montoEnCajaAntes` es lo que el espejo de caja tiene hoy (normalmente
 * el monto del abono; 0 si un abono viejo no tenía espejo).
 */
export function resumenCorreccionAbono(
  f: Fiado,
  abono: AbonoFiado,
  valorNuevo: number,
  saldoCajaActual: number,
  montoEnCajaAntes: number = n(abono.monto),
  /** Deuda del cliente en OTROS fiados (#21): sin esto, «ya no deberá
   *  nada» mentía cuando le quedaba otra deuda. */
  deudaOtrosFiados: number = 0
): string {
  const antes = m(n(abono.monto));
  const valor = m(n(valorNuevo));
  const otros = (f.abonos || []).filter((a) => a.id !== abono.id).reduce((s, a) => s + n(a.monto), 0);
  const resto = m(n(f.total) - otros - valor);
  const deuda = restoSaldado(resto) ? 0 : resto;
  const deltaCaja = m(valor - n(montoEnCajaAntes));
  const parteCaja =
    deltaCaja > 0.005
      ? 'la caja subirá ' + fmt(deltaCaja)
      : deltaCaja < -0.005
        ? 'la caja bajará ' + fmt(-deltaCaja)
        : 'la caja no cambiará';
  const otrosTotal = m(Math.max(n(deudaOtrosFiados), 0));
  let parteDeuda: string;
  if (valor === 0) {
    parteDeuda =
      'El abono quedará anulado: ' +
      f.cliente +
      ' volverá a deber ' +
      fmt(deuda) +
      (otrosTotal > 0 ? ' de este fiado (' + fmt(m(deuda + otrosTotal)) + ' en total)' : '');
  } else if (antes === 0) {
    parteDeuda =
      'El abono volverá a contar: ' +
      f.cliente +
      (deuda === 0
        ? otrosTotal > 0
          ? ' no deberá nada de este fiado, pero seguirá debiendo ' + fmt(otrosTotal) + ' en total'
          : ' ya no deberá nada'
        : ' quedará debiendo ' +
          fmt(deuda) +
          (otrosTotal > 0 ? ' de este fiado (' + fmt(m(deuda + otrosTotal)) + ' en total)' : ''));
  } else if (deuda === 0) {
    parteDeuda =
      otrosTotal > 0
        ? 'Este fiado quedará pagado, pero ' + f.cliente + ' seguirá debiendo ' + fmt(otrosTotal) + ' en total'
        : f.cliente + ' ya no deberá nada';
  } else if (valor < antes) {
    parteDeuda =
      f.cliente +
      ' volverá a deber ' +
      fmt(deuda) +
      (otrosTotal > 0 ? ' de este fiado (' + fmt(m(deuda + otrosTotal)) + ' en total)' : '');
  } else {
    parteDeuda =
      f.cliente +
      ' quedará debiendo ' +
      fmt(deuda) +
      (otrosTotal > 0 ? ' de este fiado (' + fmt(m(deuda + otrosTotal)) + ' en total)' : '');
  }
  let frase = parteDeuda + ' y ' + parteCaja;
  const cajaDespues = m(n(saldoCajaActual) + deltaCaja);
  if (cajaDespues < -0.005) {
    frase += '; ojo: la caja quedará en ' + fmt(cajaDespues) + ' porque ese dinero ya se usó';
  }
  return frase;
}

/**
 * Aviso de plausibilidad al abonar (salida a errores §3.1): si se
 * teclea más de lo que el cliente debe, antes se limitaba en silencio
 * al saldo. Ahora el modal lo dice antes de guardar, sin bloquear
 * saldar exacto (monto = saldo no avisa: es el caso normal).
 * Devuelve la frase o null si no hay nada que avisar.
 */
export function avisoPlausibilidadAbono(montoTecleado: number, saldo: number, cliente: string): string | null {
  const tecleado = n(montoTecleado);
  const debe = m(n(saldo));
  if (!isFinite(tecleado) || tecleado <= debe + 0.005 || debe <= 0) return null;
  return (
    cliente +
    ' debe ' +
    fmt(debe) +
    '. Si guardas ' +
    fmt(tecleado) +
    ', se registrarán ' +
    fmt(debe) +
    ' y el fiado quedará pagado. Revisa si tecleaste un cero de más.'
  );
}

/** Resultado de corregir un abono (para el toast y los tests). */
export interface ResultadoCorreccionAbono {
  fiado: Fiado;
  abono: AbonoFiado;
  antesMonto: number;
  despuesMonto: number;
  /** false = no-op (doble toque / mismo valor): no se escribió rastro. */
  cambiado: boolean;
}

/**
 * ¿Está vencido? Pendiente de pago, con saldo y con fecha de vencimiento
 * ya pasada (por fecha local, no por instante: vence al empezar el día
 * siguiente). 'vencido' no se guarda en la BD: se deriva aquí y en el
 * recordatorio de notificaciones, así nunca queda desactualizado.
 */
export function esFiadoVencido(f: Fiado, hoy = hoyLocal()): boolean {
  const clasificado = clasificarFiado(f);
  switch (clasificado.clase) {
    case 'pendiente':
      break;
    case 'saldado':
    case 'inconsistente':
      return false;
    default:
      inalcanzable(clasificado);
  }
  const v = typeof f.fechaVencimiento === 'string' ? f.fechaVencimiento.slice(0, 10) : '';
  return v !== '' && v < hoy;
}

/**
 * Construye el fiado de una venta a crédito (función pura: la usa
 * useCobro dentro de la transacción de la venta, así venta y fiado
 * nacen o mueren juntas).
 */
export function nuevoFiado(
  venta: Venta,
  cliente: string,
  fechaVencimiento?: string | null,
  clienteId?: string | null,
  /**
   * Pago inicial del fiado parcial («fiar lo que falta», frente 46):
   * pagó una parte en efectivo al comprar. El abono nace enlazado por
   * `movId` a su espejo de caja (lo crea useCobro en la misma
   * transacción) con fecha EXACTA de la venta: sin enlace, el libro
   * contaría el efectivo dos veces y caja/libro se separarían.
   */
  pagoInicial?: { monto: number; movId: string; cobradoPor?: string; dispositivo?: string } | null
): Fiado {
  const total = m(n(venta.total));
  const inicial = pagoInicial ? m(Math.min(Math.max(n(pagoInicial.monto), 0), total)) : 0;
  const abonos: AbonoFiado[] =
    pagoInicial && inicial > 0
      ? [
          {
            id: idAbonoInicialDeVenta(venta.id),
            fecha: venta.fecha,
            registradaEn: venta.fecha,
            monto: inicial,
            movId: pagoInicial.movId,
            nota: 'Pagó al comprar',
            ...(pagoInicial.cobradoPor ? { cobradoPor: pagoInicial.cobradoPor } : {}),
            ...(pagoInicial.dispositivo ? { dispositivo: pagoInicial.dispositivo } : {}),
          },
        ]
      : [];
  const resto = m(total - inicial);
  const saldado = restoSaldado(resto) && inicial > 0;
  return {
    // Id derivado de la venta (tanda 4): una venta tiene un solo
    // fiado; re-ejecutar el cobro (o recrear el fiado de la misma
    // venta) escribe la misma fila, nunca un fiado gemelo.
    id: idFiadoDeVenta(venta.id),
    ventaId: venta.id,
    cliente: cliente.trim(),
    clienteId: clienteId || null,
    total,
    abonado: saldado ? total : inicial,
    saldoPendiente: saldado ? 0 : resto,
    fechaVenta: venta.fecha,
    fechaVencimiento: fechaVencimiento ? fechaVencimiento.slice(0, 10) : null,
    estado: saldado ? 'pagado' : 'pendiente',
    abonos,
    actualizadoEn: Date.now(),
    ...(pagoInicial?.cobradoPor ? { cobradoPor: pagoInicial.cobradoPor } : {}),
    ...(pagoInicial?.dispositivo ? { dispositivo: pagoInicial.dispositivo } : {}),
  };
}

/**
 * Tras cobrar (abonar/saldar) o corregir un abono, el plan de avisos
 * se rehace al momento con el plan COMPLETO (arqueo + fiados + stock):
 * saldar el único vencido de noche ya no deja un aviso falso a las
 * 9:00 (frente 20), y deshacer el saldar lo vuelve a programar.
 * Fire-and-forget tras confirmar la transacción: un fallo de
 * notificaciones jamás tumba un cobro ya hecho. Import dinámico para
 * no crear ciclo ni cargar el store de avisos en el arranque.
 */
function reprogramarAvisosTrasCobro() {
  void import('./useNotificacionesStore')
    .then(({ useNotificacionesStore }) => useNotificacionesStore().reprogramarRecordatorios())
    .catch((e) => console.warn('reprogramar avisos tras cobro', e));
}

export const useFiadosStore = defineStore('fiados', () => {
  // ===== ESTADO =====
  const fiados = ref<Fiado[]>([]);
  // Doble toque en «Saldar $X» (1 toque, sin diálogo): el segundo
  // toque espera al primero y devuelve el mismo resultado, en vez de
  // registrar otro abono o enseñar «ya está pagado».
  const saldandoEnCurso = new Map<string, Promise<Fiado>>();
  // Doble toque en registrar abono (tanda 4): dos llamadas simultáneas
  // con la misma huella comparten promesa; sin esto ambas leerían el
  // diario vacío, nacerían dos ids y se abonarían dos veces.
  const abonosEnCurso = new Map<string, Promise<Fiado>>();
  // Doble toque en abonar a la deuda total: misma huella, misma promesa.
  const abonosTotalesEnCurso = new Map<string, Promise<ResultadoAbonoDeudaTotal>>();

  const cargas = crearRegistroCargas({ fiados: cargarFiados });

  // ===== GETTERS =====

  /** Fiados ordenados por fecha de venta (el más reciente primero). */
  const fiadosOrdenados = computed(() => {
    return ordenarPorFecha(fiados.value, (a) => a.fechaVenta);
  });

  /** Pendientes de pago (con saldo), el más reciente primero. */
  const fiadosPendientes = computed(() => fiadosOrdenados.value.filter((f) => f.estado === 'pendiente'));

  /** Vencidos: pendientes con fecha de vencimiento pasada y saldo > 0. */
  const fiadosVencidos = computed(() => fiadosPendientes.value.filter((f) => esFiadoVencido(f)));

  /** Pagados (historial), el más reciente primero. */
  const fiadosPagados = computed(() => fiadosOrdenados.value.filter((f) => f.estado === 'pagado'));

  /** Total por cobrar: suma de saldos pendientes. */
  const totalPorCobrar = computed(() => m(fiadosPendientes.value.reduce((s, f) => s + saldoPendienteDe(f), 0)));

  /** Total vencido: suma de saldos de los fiados vencidos. */
  const totalVencido = computed(() => m(fiadosVencidos.value.reduce((s, f) => s + saldoPendienteDe(f), 0)));

  /** Fiado de una venta, si lo tiene (una venta fiada tiene un solo fiado). */
  function fiadoDeVenta(ventaId: string): Fiado | undefined {
    return fiados.value.find((f) => f.ventaId === ventaId);
  }

  // ===== ACCIONES =====

  // Carga perezosa (4.8): `fiados` no se carga al arrancar (solo la usan
  // FiadosView y el aviso de vencido); cada vista la asegura al entrar.
  // `datosDeStores()` lee directamente de Dexie (W-M2) y no necesita
  // asegurar la tabla antes de fotografiar.

  /**
   * Carga los fiados desde IndexedDB y liga los viejos a su cliente
   * (migración one-shot del directorio, idempotente: solo los fiados
   * sin `clienteId` y con nombre válido; los sin nombre quedan como
   * están). Best-effort: si la migración falla, los fiados igual se
   * cargan y la próxima carga lo reintenta.
   */
  async function cargarFiados() {
    try {
      fiados.value = await db.fiados.toArray();
      cargas.fiados.marcarCargado();
      try {
        const mig = await useClientesStore().migrarDesdeFiados();
        if (mig.fiadosLigados > 0) {
          fiados.value = await db.fiados.toArray();
        }
      } catch (e) {
        console.warn('Migración de fiados a clientes pendiente:', e);
      }
    } catch (e) {
      console.error('Error cargando fiados:', e);
      throw e;
    }
  }

  /**
   * Registra un abono parcial (o total) de un fiado.
   *
   * El abono entra a caja como ingreso (movCaja espejo) y reduce el saldo
   * pendiente; al llegar a 0 el fiado queda pagado. Monto > 0.
   *
   * P11: el monto efectivo es min(monto, saldoPendiente) — si alguien abona
   * más de lo que debe, solo se registra hasta el saldo y el fiado queda
   * saldado. La caja NUNCA registra más de lo que se abona: el movCaja
   * espejo y el abono llevan el monto limitado, no el original.
   *
   * Fecha retroactiva (oleada 2, frente 48): `opciones.fecha` es el día
   * que pagó ('YYYY-MM-DD'); sin ella o hoy, la hora real. Las guardas
   * (no futura, no antes de la venta, no en período cerrado) se
   * comprueban DENTRO de la transacción con el fiado y la config
   * frescos. `registradaEn` = ahora siempre, en abono y espejo.
   *
   * ATÓMICO: fiado + movCaja + cambios en una sola transacción Dexie.
   *
   * Idempotencia fuerte (tanda 4, patrón del cobro): la intención
   * (id del abono + huella fiado/monto/nota/día) se persiste en el
   * diario ANTES de la transacción y el espejo de caja deriva del
   * id del abono. Un reintento tras apagón/timeout con la misma
   * huella reutiliza el id: si el abono ya quedó guardado se
   * devuelve el fiado sin abonar de nuevo; si no quedó, se registra
   * con ese mismo id. La intención se limpia al final, tras las
   * recargas: si algo falla después del commit, el reintento cae en
   * «ya estaba guardado» en vez de duplicar.
   */
  async function registrarAbono(
    fiadosId: string,
    monto: number,
    nota = '',
    opciones: { fecha?: string | null } = {}
  ): Promise<Fiado> {
    const huella = huellaDe([fiadosId, m(n(monto)), nota.trim(), (opciones.fecha || '').slice(0, 10)]);
    const claveEnCurso = claveIntencion('abono', fiadosId) + '|' + huella;
    const enCurso = abonosEnCurso.get(claveEnCurso);
    if (enCurso) return enCurso;
    const promesa = ejecutarAbono(fiadosId, monto, nota, opciones, huella);
    abonosEnCurso.set(claveEnCurso, promesa);
    try {
      return await promesa;
    } finally {
      abonosEnCurso.delete(claveEnCurso);
    }
  }

  async function ejecutarAbono(
    fiadosId: string,
    monto: number,
    nota: string,
    opciones: { fecha?: string | null },
    huella: string
  ): Promise<Fiado> {
    const montoValido = validarMonto(monto, { mensaje: 'El abono debe ser mayor que 0' });
    if (!montoValido.ok) throw new Error(montoValido.error.mensaje);
    const montoNum = n(monto);
    const clave = claveIntencion('abono', fiadosId);
    const clienteConocido = fiados.value.find((f) => f.id === fiadosId)?.cliente;
    const { id: abonoId, reutilizada } = prepararIntencion({
      clave,
      tipo: 'abono',
      huella,
      resumen: 'el abono de ' + fmt(montoNum) + (clienteConocido ? ' a ' + clienteConocido : ''),
      prefijoId: 'ab',
      extra: { fiadoId: fiadosId },
    });
    const movId = idMovDeAbono(abonoId);
    if (reutilizada) {
      // Reintento: si el intento anterior sí guardó el abono (apagón
      // o timeout tras el commit), no se abona de nuevo.
      const f = await db.fiados.get(fiadosId);
      if (f && (f.abonos || []).some((a) => a.id === abonoId)) {
        limpiarIntencion(clave, abonoId);
        await cargarFiados();
        await useCajaStore().cargarMovCaja();
        return f;
      }
    }
    const ahora = new Date().toISOString();
    let actualizado: Fiado | null = null;
    let montoEfectivoFinal = 0;
    let yaGuardado = false;
    // Lote A6: cada abono lleva quién lo cobró y desde qué teléfono.
    // El empleado identificado estampa su id (`cobradoPor`) y el
    // dispositivo, en el abono y a nivel de fiado (último abono); el
    // jefe no estampa cobradoPor (ausencia = jefe, D10) pero SÍ el
    // dispositivo. Se decide ANTES de la transacción: dentro no se lee
    // ningún store.
    // Dormir de verdad (ADR-0015): sin import estático del store de
    // empleados; con la llave encendida se espera a que el store
    // dormido cargue para firmar con el empleado, y con la llave
    // apagada cargar no importa nada y el reposo firma como jefe.
    // Best-effort: si el chunk no carga, el abono NO se cae; se firma
    // como jefe y se avisa tras registrarlo.
    const { empleado: empleadoStore, firmaSinSaber } = await empleadoParaFirmar();
    const firma = firmaAbono(
      empleadoStore.haySesionEmpleado ? empleadoStore.empleadoActivo : null,
      seguimiento.idDispositivo
    );

    const periodoInicioMemoria = useConfigStore().periodoInicio;
    try {
      await db.transaction('rw', [db.fiados, db.movCaja, db.cambios, db.config], async () => {
        // Lectura FRESCA: el saldo pudo cambiar en otra pestaña (abono
        // simultáneo) y validar contra el objeto reactivo permitiría
        // cobrar dos veces el mismo saldo.
        const f = await db.fiados.get(fiadosId);
        if (!f) throw new Error('El fiado no existe');
        // P1-1 (dos pestañas): el chequeo de reutilización de arriba
        // corre ANTES de la transacción y las dos pestañas lo pasan
        // (ninguna guardó aún); sin este chequeo DENTRO, la segunda
        // anexaba otro abono con el mismo id —la deuda bajaba doble—
        // y el espejo de caja, mismo id derivado, entraba una sola
        // vez. La transacción serializa: aquí el abono ya existe.
        const previo = (f.abonos || []).find((a) => a.id === abonoId);
        if (previo) {
          actualizado = f;
          montoEfectivoFinal = m(n(previo.monto));
          yaGuardado = true;
          return;
        }
        const saldo = saldoPendienteDe(f);
        if (f.estado === 'pagado' || saldo <= 0) throw new Error('El fiado ya está pagado');
        // Guardas de fecha con config fresca (el período pudo cerrarse
        // con el modal abierto); sin fila de config, la de memoria.
        const cfgRow = await db.config.get('cfg');
        const cfgValue = cfgRow?.value as { periodoInicio?: string } | undefined;
        const fechaAbono = resolverFechaAbono(opciones.fecha, {
          ahora,
          periodoInicio: cfgValue?.periodoInicio || periodoInicioMemoria,
          fechaVenta: f.fechaVenta,
        });
        // P11: limitar al saldo pendiente (antes se rechazaba > saldo + 0,01
        // y dentro de la tolerancia la caja registraba el monto completo).
        const montoEfectivo = m(Math.min(montoNum, saldo));
        montoEfectivoFinal = montoEfectivo;

        const mov = {
          id: movId,
          fecha: fechaAbono.fecha,
          registradaEn: fechaAbono.registradaEn,
          tipo: 'ingreso' as const,
          monto: montoEfectivo,
          concepto: 'Abono de fiado: ' + f.cliente,
          metodoPago: 'efectivo',
        };
        const abono: AbonoFiado = {
          id: abonoId,
          fecha: fechaAbono.fecha,
          registradaEn: fechaAbono.registradaEn,
          monto: montoEfectivo,
          movId,
          nota: nota.trim() || undefined,
          ...(firma.cobradoPor ? { cobradoPor: firma.cobradoPor } : {}),
          dispositivo: firma.dispositivo,
        };

        // Resto ≤ 0,01 se salda: evita saldos fantasma de $0,001 por redondeo.
        const resto = m(n(f.total) - (n(f.abonado) + montoEfectivo));
        const saldado = restoSaldado(resto);
        actualizado = {
          ...f,
          abonado: saldado ? m(n(f.total)) : m(n(f.abonado) + montoEfectivo),
          saldoPendiente: saldado ? 0 : resto,
          estado: saldado ? 'pagado' : 'pendiente',
          abonos: [...(f.abonos || []), abono],
          actualizadoEn: Date.now(),
        };
        // Nivel de fiado = quién cobró el ÚLTIMO abono: si lo cobró el
        // jefe, el campo vuelve a ausente (no se queda el empleado del
        // abono anterior).
        if (firma.cobradoPor) actualizado.cobradoPor = firma.cobradoPor;
        else delete actualizado.cobradoPor;
        actualizado.dispositivo = firma.dispositivo;
        await db.fiados.put(actualizado);
        await db.movCaja.put(mov);
      });
    } catch (e) {
      // La transacción revirtió entera: el abono NO quedó guardado y
      // el error ya se le muestra al usuario, así que la intención
      // no debe sobrevivir a avisar al arrancar que «quedó sin
      // terminar». Solo un apagón (sin catch) la deja viva.
      limpiarIntencion(clave, abonoId);
      throw e;
    }

    if (!actualizado) throw new Error('No se pudo registrar el abono');
    if (firmaSinSaber && !yaGuardado) {
      toastMsg(
        'No se pudo cargar quién cobra (¿sin internet?): el abono quedó firmado como jefe. Si lo cobró un empleado, no quedó a su nombre.',
        TOAST.WARN
      );
    }
    await cargarFiados();
    await useCajaStore().cargarMovCaja();
    // Solo los asientos del abono (fiado + su espejo de caja).
    regenerarAsientosPorRefs([
      { tabla: 'fiados', id: fiadosId },
      { tabla: 'movCaja', id: movId },
    ]).catch((e) => console.warn('regenerar asientos', e));
    reprogramarAvisosTrasCobro();
    // Invariante barato, sin bloquear: el espejo lleva el monto del abono.
    void verificarEspejo('movCaja', movId, montoEfectivoFinal);
    limpiarIntencion(clave, abonoId);
    return actualizado;
  }

  /**
   * Corrige el monto de un abono en su sitio (salida a errores §3.1):
   * el abono queda con el monto bueno dentro del fiado, su espejo de
   * caja (mismo `movId`) lleva el mismo monto y el rastro
   * `correcciones[]` guarda antes/después/motivo/fecha. Anular es
   * corregir a 0 (queda `anulado`, neto 0) y un anulado revive
   * escribiendo un monto. No hay guarda de período: un abono de un
   * período cerrado se corrige igual (no toca la ganancia, solo caja
   * y lo que debe el cliente; la foto del cierre viejo no se reescribe).
   * La caja puede quedar negativa al revertir: se permite (el aviso va
   * en el resumen del diálogo), nunca en silencio ni bloqueando.
   *
   * ATÓMICO: fiado + movCaja + cambios en una sola transacción, con
   * relectura fresca y escrituras adyacentes fiado→espejo (así, si los
   * dos teléfonos corrigen lo mismo a la vez, el ganador por LWW es el
   * mismo en las dos filas y no hay doble reversión). Doble toque: si
   * el valor ya es el destino, no-op sin rastro nuevo.
   */
  async function corregirAbono(
    fiadosId: string,
    abonoId: string,
    montoNuevo: number,
    motivo: string
  ): Promise<ResultadoCorreccionAbono> {
    const montoValido = validarMonto(montoNuevo, { permitirCero: true, mensaje: 'Escribe un monto de 0 o más' });
    if (!montoValido.ok) throw new Error(montoValido.error.mensaje);
    const nuevo = m(n(montoNuevo));
    const motivoFinal = (motivo || '').trim().slice(0, MOTIVO_CORRECCION_MAX) || MOTIVO_CORRECCION_PRESELECCIONADO;
    const ahora = new Date().toISOString();
    let resultado: ResultadoCorreccionAbono | null = null;
    let movIdFinal = '';
    let escribio = false;

    await db.transaction('rw', [db.fiados, db.movCaja, db.cambios], async () => {
      const f = await db.fiados.get(fiadosId);
      if (!f) throw new Error('Ese fiado ya no está. Revisa la lista e inténtalo de nuevo.');
      const abonos = f.abonos || [];
      const indice = abonos.findIndex((a) => a.id === abonoId);
      if (indice < 0) throw new Error('Ese abono ya no está. Revisa la lista e inténtalo de nuevo.');
      const abono = abonos[indice];
      const antes = m(n(abono.monto));

      // Tope: corregir hacia arriba no puede hacer que el cliente haya
      // pagado más de lo que debe. Hacia abajo siempre se puede.
      const otros = abonos.filter((a) => a.id !== abonoId).reduce((s, a) => s + n(a.monto), 0);
      const tope = m(n(f.total) - otros);
      if (nuevo > tope + 0.0001 && nuevo > antes) {
        throw new Error(
          'Lo máximo que puede quedar este abono es ' +
            fmt(Math.max(tope, 0)) +
            ', porque el resto ya está pagado. Escribe ese monto o menos.'
        );
      }

      // Espejo de caja: mismo movId; si el abono viejo no lo tenía (o
      // el movimiento no existe) se crea ahora y queda enlazado.
      const movId = abono.movId || genId('mc');
      movIdFinal = movId;
      const movExistente: MovCaja | undefined = abono.movId ? await db.movCaja.get(abono.movId) : undefined;
      const espejoOk =
        !!movExistente && movExistente.tipo === 'ingreso' && m(n(movExistente.monto)) === antes && !!abono.movId;

      if (nuevo === antes && espejoOk) {
        // Doble toque / mismo valor: no-op, sin rastro nuevo.
        resultado = { fiado: f, abono, antesMonto: antes, despuesMonto: nuevo, cambiado: false };
        return;
      }

      const abonoCorregido: AbonoFiado = {
        ...abono,
        monto: nuevo,
        movId,
        correcciones:
          nuevo === antes
            ? abono.correcciones
            : [
                ...(abono.correcciones || []),
                {
                  id: genId('corr'),
                  fecha: ahora,
                  motivo: motivoFinal,
                  antesMonto: antes,
                  despuesMonto: nuevo,
                },
              ],
      };
      if (nuevo === 0) abonoCorregido.anulado = true;
      else delete abonoCorregido.anulado;

      const abonosNuevos = abonos.map((a, i) => (i === indice ? abonoCorregido : a));
      const sumaAbonos = m(abonosNuevos.reduce((s, a) => s + n(a.monto), 0));
      // Misma regla que al registrar: resto ≤ 0,01 salda (pagado puede
      // volver a pendiente/vencido al corregir a menos, y al revés).
      const resto = m(n(f.total) - sumaAbonos);
      const saldado = restoSaldado(resto);
      const actualizado: Fiado = {
        ...f,
        abonado: saldado ? m(n(f.total)) : sumaAbonos,
        saldoPendiente: saldado ? 0 : resto,
        estado: saldado ? 'pagado' : 'pendiente',
        abonos: abonosNuevos,
        actualizadoEn: Date.now(),
      };
      const mov: MovCaja = {
        ...(movExistente || {}),
        id: movId,
        fecha: movExistente?.fecha || abono.fecha || ahora,
        registradaEn: movExistente?.registradaEn || abono.registradaEn || abono.fecha || ahora,
        tipo: 'ingreso',
        monto: nuevo,
        concepto: movExistente?.concepto || 'Abono de fiado: ' + f.cliente,
        metodoPago: movExistente?.metodoPago || 'efectivo',
      };
      // Adyacentes fiado→espejo: mismo orden de marcas para el LWW.
      await db.fiados.put(actualizado);
      await db.movCaja.put(mov);
      escribio = true;
      resultado = {
        fiado: actualizado,
        abono: abonoCorregido,
        antesMonto: antes,
        despuesMonto: nuevo,
        cambiado: nuevo !== antes,
      };
    });

    if (!resultado) throw new Error('No se pudo corregir el abono');
    const res: ResultadoCorreccionAbono = resultado;
    // No-op puro (doble toque): nada que recargar ni regenerar. Si
    // solo se reparó el espejo de un abono viejo, sí se refresca.
    if (!escribio) return res;
    await cargarFiados();
    await useCajaStore().cargarMovCaja();
    await useClientesStore()
      .actualizarSaldos()
      .catch((e) => console.warn('saldos de clientes tras corregir abono', e));
    // Libro diario: original + reversión + nuevo desde el rastro
    // (regeneración por refs; el espejo sigue sin asiento propio).
    await regenerarAsientosPorRefs([
      { tabla: 'fiados', id: fiadosId },
      { tabla: 'movCaja', id: movIdFinal },
    ]).catch((e) => console.warn('regenerar asientos', e));
    // Corregir/deshacer también mueve el aviso: si el fiado vuelve a
    // deber y está vencido, el recordatorio vuelve a programarse.
    reprogramarAvisosTrasCobro();
    return res;
  }

  /**
   * Salda un fiado: abona el saldo restante completo. Doble toque:
   * las llamadas simultáneas al mismo fiado comparten la promesa en
   * curso (un solo abono, un solo ingreso en caja).
   */
  async function saldarFiado(fiadosId: string, nota = ''): Promise<Fiado> {
    const enCurso = saldandoEnCurso.get(fiadosId);
    if (enCurso) return enCurso;
    const promesa = (async () => {
      // Reintento tras apagón (tanda 4): si el saldar anterior sí
      // guardó su abono, el saldo ya es 0 y registrarAbono(0)
      // lanzaría «debe ser mayor que 0» como si hubiera fallado.
      // La intención viva con su abono ya en el fiado = ya saldado.
      const clave = claveIntencion('abono', fiadosId);
      const intencion = leerIntencion(clave);
      if (intencion) {
        const fresco = await db.fiados.get(fiadosId);
        if (fresco && (fresco.abonos || []).some((a) => a.id === intencion.id)) {
          limpiarIntencion(clave, intencion.id);
          await cargarFiados();
          await useCajaStore().cargarMovCaja();
          return fresco;
        }
      }
      const f = fiados.value.find((x) => x.id === fiadosId) || (await db.fiados.get(fiadosId));
      if (!f) throw new Error('El fiado no existe');
      return registrarAbono(fiadosId, saldoPendienteDe(f), nota);
    })();
    saldandoEnCurso.set(fiadosId, promesa);
    try {
      return await promesa;
    } finally {
      saldandoEnCurso.delete(fiadosId);
    }
  }

  /**
   * Abona a la deuda TOTAL del cliente repartiendo el pago entre sus
   * fiados pendientes, del más viejo al más nuevo. Cada parte es un
   * abono normal en su fiado, con su propio espejo de caja y el mismo
   * `grupoAbonoId`: el rastro queda por fiado, la caja suma el pago
   * entero, el libro asienta parte a parte y corregir una parte
   * después sigue siendo `corregirAbono` sin tocar a las demás.
   *
   * ATÓMICO: todos los fiados tocados + todos sus espejos en UNA
   * transacción; o entra el pago entero o no entra nada. El monto se
   * limita a la deuda total (P11). Fecha retroactiva: las mismas
   * guardas del abono suelto, contra la venta MÁS NUEVA de las partes
   * (el pago no puede ser de antes de una venta que está pagando).
   * Idempotencia: intención `abonoTotal` con el grupo decidido antes
   * de la transacción; un reintento con la misma huella que ya quedó
   * guardado devuelve el resultado sin abonar de nuevo.
   */
  async function registrarAbonoDeudaTotal(
    referencia: { clienteId?: string | null; cliente: string },
    monto: number,
    nota = '',
    opciones: { fecha?: string | null } = {}
  ): Promise<ResultadoAbonoDeudaTotal> {
    const huella = huellaDe([
      referencia.clienteId || claveNombreCliente(referencia.cliente || ''),
      m(n(monto)),
      nota.trim(),
      (opciones.fecha || '').slice(0, 10),
    ]);
    const enCurso = abonosTotalesEnCurso.get(huella);
    if (enCurso) return enCurso;
    const promesa = ejecutarAbonoDeudaTotal(referencia, monto, nota, opciones, huella);
    abonosTotalesEnCurso.set(huella, promesa);
    try {
      return await promesa;
    } finally {
      abonosTotalesEnCurso.delete(huella);
    }
  }

  async function ejecutarAbonoDeudaTotal(
    referencia: { clienteId?: string | null; cliente: string },
    monto: number,
    nota: string,
    opciones: { fecha?: string | null },
    huella: string
  ): Promise<ResultadoAbonoDeudaTotal> {
    const montoValido = validarMonto(monto, { mensaje: 'El abono debe ser mayor que 0' });
    if (!montoValido.ok) throw new Error(montoValido.error.mensaje);
    const montoNum = n(monto);
    const claveCliente = referencia.clienteId || claveNombreCliente(referencia.cliente || '');
    const clave = claveIntencion('abonoTotal', claveCliente);
    // Los fiados que tocaría el reparto, para la intención: si un
    // apagón deja la operación a medias, el arranque sabe dónde mirar.
    const previstos = repartirAbonoDeudaTotal(fiados.value, referencia, montoNum).map((p) => p.fiado.id);
    const { id: grupoId, reutilizada } = prepararIntencion({
      clave,
      tipo: 'abonoTotal',
      huella,
      resumen: 'el abono de ' + fmt(montoNum) + ' a la deuda total de ' + referencia.cliente,
      prefijoId: 'abtot',
      extra: { fiadoIds: JSON.stringify(previstos) },
    });
    if (reutilizada) {
      const guardado = await resultadoAbonoTotalGuardado(grupoId, referencia);
      if (guardado) {
        limpiarIntencion(clave, grupoId);
        await cargarFiados();
        await useCajaStore().cargarMovCaja();
        return guardado;
      }
    }
    const ahora = new Date().toISOString();
    const { empleado: empleadoStore, firmaSinSaber } = await empleadoParaFirmar();
    const firma = firmaAbono(
      empleadoStore.haySesionEmpleado ? empleadoStore.empleadoActivo : null,
      seguimiento.idDispositivo
    );
    const periodoInicioMemoria = useConfigStore().periodoInicio;
    const notaParte = nota.trim()
      ? nota.trim() + ' · Parte de un abono a la deuda total'
      : 'Parte de un abono a la deuda total';
    let resultado: ResultadoAbonoDeudaTotal | null = null;
    let yaGuardado = false;
    try {
      await db.transaction('rw', [db.fiados, db.movCaja, db.cambios, db.config], async () => {
        // Reparto con datos FRESCOS dentro de la transacción: el saldo
        // pudo cambiar en otra pestaña con el modal abierto.
        const todos = await db.fiados.toArray();
        // P1-1 (dos pestañas): mismo gesto en las dos = mismo
        // grupoId del diario compartido, y el chequeo de reutilización
        // previo a la transacción lo pasan ambas. Sin este chequeo
        // DENTRO, la segunda repartía otra vez sobre la deuda ya
        // bajada —deuda doble— y los espejos, ids derivados del
        // grupo, entraban a caja una sola vez. La transacción
        // serializa: aquí el grupo ya está guardado y se devuelve
        // su resultado sin escribir nada.
        const guardado = resultadoAbonoTotalDesde(todos, grupoId, referencia);
        if (guardado) {
          resultado = guardado;
          yaGuardado = true;
          return;
        }
        const partes = repartirAbonoDeudaTotal(todos, referencia, montoNum);
        if (!partes.length) throw new Error(referencia.cliente + ' no debe nada ahora.');
        const cfgRow = await db.config.get('cfg');
        const cfgValue = cfgRow?.value as { periodoInicio?: string } | undefined;
        const ventaMasNueva = partes.reduce(
          (max, p) => (fechaMs(p.fiado.fechaVenta) > fechaMs(max) ? p.fiado.fechaVenta : max),
          partes[0]?.fiado.fechaVenta || ahora
        );
        const fechaAbono = resolverFechaAbono(opciones.fecha, {
          ahora,
          periodoInicio: cfgValue?.periodoInicio || periodoInicioMemoria,
          fechaVenta: ventaMasNueva,
        });
        const partesResultado: ResultadoAbonoDeudaTotal['partes'] = [];
        for (const parte of partes) {
          const f = parte.fiado;
          const abonoId = grupoId + '-' + f.id;
          const movId = idMovDeAbono(abonoId);
          const abono: AbonoFiado = {
            id: abonoId,
            fecha: fechaAbono.fecha,
            registradaEn: fechaAbono.registradaEn,
            monto: parte.monto,
            movId,
            nota: notaParte,
            grupoAbonoId: grupoId,
            ...(firma.cobradoPor ? { cobradoPor: firma.cobradoPor } : {}),
            dispositivo: firma.dispositivo,
          };
          const resto = m(n(f.total) - (n(f.abonado) + parte.monto));
          const saldado = restoSaldado(resto);
          const actualizado: Fiado = {
            ...f,
            abonado: saldado ? m(n(f.total)) : m(n(f.abonado) + parte.monto),
            saldoPendiente: saldado ? 0 : resto,
            estado: saldado ? 'pagado' : 'pendiente',
            abonos: [...(f.abonos || []), abono],
            actualizadoEn: Date.now(),
          };
          if (firma.cobradoPor) actualizado.cobradoPor = firma.cobradoPor;
          else delete actualizado.cobradoPor;
          actualizado.dispositivo = firma.dispositivo;
          // Fiado y su espejo adyacentes, como en el abono suelto.
          await db.fiados.put(actualizado);
          await db.movCaja.put({
            id: movId,
            fecha: fechaAbono.fecha,
            registradaEn: fechaAbono.registradaEn,
            tipo: 'ingreso' as const,
            monto: parte.monto,
            concepto: 'Abono de fiado: ' + f.cliente,
            metodoPago: 'efectivo',
          });
          partesResultado.push({ fiado: actualizado, abono, monto: parte.monto });
        }
        const montoRegistrado = m(partesResultado.reduce((s, p) => s + p.monto, 0));
        // Restante desde los fiados YA actualizados: un resto de
        // centavos que salda no debe figurar como deuda.
        const porId = new Map(partesResultado.map((p) => [p.fiado.id, p.fiado]));
        const todosDespues = todos.map((f) => porId.get(f.id) || f);
        resultado = {
          cliente: referencia.cliente,
          montoRegistrado,
          deudaRestante: deudaTotalCliente(todosDespues, referencia),
          partes: partesResultado,
        };
      });
    } catch (e) {
      limpiarIntencion(clave, grupoId);
      throw e;
    }
    if (!resultado) throw new Error('No se pudo registrar el abono');
    const res: ResultadoAbonoDeudaTotal = resultado;
    if (firmaSinSaber && !yaGuardado) {
      toastMsg(
        'No se pudo cargar quién cobra (¿sin internet?): el abono quedó firmado como jefe. Si lo cobró un empleado, no quedó a su nombre.',
        TOAST.WARN
      );
    }
    await cargarFiados();
    await useCajaStore().cargarMovCaja();
    await useClientesStore()
      .actualizarSaldos()
      .catch((e) => console.warn('saldos de clientes tras abonar a la deuda total', e));
    regenerarAsientosPorRefs(
      res.partes.flatMap((p) => [
        { tabla: 'fiados', id: p.fiado.id },
        { tabla: 'movCaja', id: p.abono.movId as string },
      ])
    ).catch((e) => console.warn('regenerar asientos', e));
    reprogramarAvisosTrasCobro();
    limpiarIntencion(clave, grupoId);
    return res;
  }

  /** Reconstruye el resultado de un abono total ya guardado (reintento). */
  async function resultadoAbonoTotalGuardado(
    grupoId: string,
    referencia: { clienteId?: string | null; cliente: string }
  ): Promise<ResultadoAbonoDeudaTotal | null> {
    return resultadoAbonoTotalDesde(await db.fiados.toArray(), grupoId, referencia);
  }

  /** Resultado del grupo si ya está en los fiados dados; null si no. */
  function resultadoAbonoTotalDesde(
    todos: Fiado[],
    grupoId: string,
    referencia: { clienteId?: string | null; cliente: string }
  ): ResultadoAbonoDeudaTotal | null {
    const partes: ResultadoAbonoDeudaTotal['partes'] = [];
    for (const f of todos) {
      for (const a of f.abonos || []) {
        if (a.grupoAbonoId === grupoId) partes.push({ fiado: f, abono: a, monto: m(n(a.monto)) });
      }
    }
    if (!partes.length) return null;
    partes.sort(
      (a, b) =>
        fechaMs(a.fiado.fechaVenta) - fechaMs(b.fiado.fechaVenta) ||
        String(a.fiado.id).localeCompare(String(b.fiado.id))
    );
    return {
      cliente: referencia.cliente,
      montoRegistrado: m(partes.reduce((s, p) => s + p.monto, 0)),
      deudaRestante: deudaTotalCliente(todos, referencia),
      partes,
    };
  }

  /**
   * Prorroga el vencimiento de un fiado (o le pone fecha si no tenía):
   * solo cambia `fechaVencimiento` y deja el rastro en `prorrogas[]`.
   * No toca dinero: ni caja, ni libro, ni saldo. Al mover la fecha, el
   * plan de avisos se rehace (un vencido prorrogado deja de avisar
   * como vencido y pasa a avisar en su fecha nueva).
   */
  async function prorrogarVencimiento(fiadosId: string, nuevaFecha: string): Promise<Fiado> {
    let actualizado: Fiado | null = null;
    await db.transaction('rw', [db.fiados, db.cambios], async () => {
      const f = await db.fiados.get(fiadosId);
      if (!f) throw new Error('Ese fiado ya no está. Revisa la lista e inténtalo de nuevo.');
      const dia = validarProrrogaVencimiento(f, nuevaFecha);
      const antes =
        typeof f.fechaVencimiento === 'string' && f.fechaVencimiento.slice(0, 10) !== ''
          ? f.fechaVencimiento.slice(0, 10)
          : null;
      actualizado = {
        ...f,
        fechaVencimiento: dia,
        prorrogas: [
          ...(f.prorrogas || []),
          { id: genId('prorroga'), fecha: new Date().toISOString(), antes, despues: dia },
        ],
        actualizadoEn: Date.now(),
      };
      await db.fiados.put(actualizado);
    });
    if (!actualizado) throw new Error('No se pudo prorrogar el vencimiento');
    await cargarFiados();
    reprogramarAvisosTrasCobro();
    return actualizado;
  }

  /**
   * Carga todos los datos de fiados
   */
  async function cargarTodo() {
    await cargarFiados();
  }

  // ===== EXPORTS =====
  return {
    fiados,
    fiadosOrdenados,
    fiadosPendientes,
    fiadosVencidos,
    fiadosPagados,
    totalPorCobrar,
    totalVencido,
    fiadoDeVenta,
    cargarFiados,
    fiadosCargado: cargas.fiados.cargado,
    asegurarFiados: cargas.fiados.asegurar,
    registrarAbono,
    registrarAbonoDeudaTotal,
    prorrogarVencimiento,
    corregirAbono,
    saldarFiado,
    cargarTodo,
    cargas,
  };
});

export default useFiadosStore;
