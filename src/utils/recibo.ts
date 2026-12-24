/**
 * Recibo digital por venta (falta 4 del análisis de mercado).
 *
 * Funciones puras: a partir de una Venta ya guardada (sin inventar
 * datos) arman el texto del recibo para compartir por WhatsApp y el
 * detalle del pago (recibido / vuelto / falta). No dependen de stores
 * ni del DOM: el texto es el mismo que se muestra en el modal, se
 * comparte o se copia como texto.
 */
import { n, m } from './numero';
import { EPSILON_DINERO } from './dinero';
import { fmt, fmtCant, fmtFecha, fmtFH } from './formato';
import type { Venta, MetodoPagoVenta } from '../types';
import { metodoPagoDeVenta, etiquetaMetodoPago } from '../types';

/** Datos que necesita un recibo: la venta tal como quedó guardada. */
export interface DatosReciboVenta {
  /** Venta: solo en el recibo de venta (el de abono no lleva venta). */
  venta: Venta;
  nombreTienda: string;
  /**
   * Dinero en efectivo que entregó el cliente (0 o ausente = pago
   * exacto, sin vuelto que mostrar). Solo tiene sentido en efectivo:
   * en transferencia / tarjeta / fiado no hay billetes ni vuelto.
   */
  recibido?: number | undefined;
  /** Cliente del fiado (solo cuando el método es fiado). */
  cliente?: string | undefined;
}

/**
 * Datos que necesita un recibo de ABONO (falta #8 del segundo informe
 * de mercado): quién pagó, cuánto, cuánto queda por pagar y la fecha.
 * El abono ya quedó guardado en el fiado: aquí solo se lee, no se
 * inventa nada.
 */
export interface DatosAbonoRecibo {
  cliente: string;
  /** Monto de este abono. */
  monto: number;
  /** Saldo pendiente del fiado DESPUÉS de este abono. */
  saldoRestante: number;
  /** Fecha del abono (ISO). */
  fecha: string;
  /** Total del fiado (la venta que lo originó). */
  totalFiado: number;
  /** Abonado acumulado del fiado DESPUÉS de este abono. */
  abonadoTotal: number;
  /** Fecha de la venta que originó el fiado (ISO). */
  fechaVenta: string;
  /** Nota del abono, si la tiene. */
  nota?: string | undefined;
}

/** Recibo de abono: sin venta, solo el abono y el nombre de la tienda. */
export interface DatosReciboAbono {
  tipo: 'abono';
  nombreTienda: string;
  abono: DatosAbonoRecibo;
}

/**
 * Datos de un recibo: de venta o de abono. El `tipo` distingue: el
 * recibo de venta lleva `venta`; el de abono lleva `abono`. Los
 * recibos viejos (sin `tipo`, siempre de venta) siguen funcionando.
 */
export type DatosRecibo = DatosReciboVenta | DatosReciboAbono;

/** ¿Este recibo es de un abono? (discriminador del union). */
export function esReciboAbono(d: DatosRecibo): d is DatosReciboAbono {
  return (d as DatosReciboAbono).tipo === 'abono';
}

/** Etiqueta legible del método de pago de una venta (canónica en types). */
export function etiquetaMetodoPagoRecibo(metodo?: MetodoPagoVenta | string): string {
  return etiquetaMetodoPago(metodo);
}

/**
 * Detalle del pago en efectivo: lo recibido, el vuelto y lo que falta.
 * `recibido` 0 o ausente = pago exacto: no hay vuelto ni falta.
 * Fuera del efectivo no hay dinero contado: todo en 0.
 */
export function detallePago(d: DatosReciboVenta): { recibido: number; vuelto: number; falta: number } {
  // En el fiado parcial el recibido es el pago inicial: hay recibido y
  // falta (= lo que debe), nunca vuelto. En fiado del total no se pasa
  // recibido y todo queda en 0, como antes.
  const metodo = metodoPagoDeVenta(d.venta);
  const recibido = metodo === 'efectivo' || metodo === 'fiado' ? n(d.recibido) : 0;
  // Sin monto recibido (0 o ausente) el cobro fue exacto: no hay vuelto
  // ni falta que mostrar. Un 0 NO es «el cliente no pagó nada».
  if (recibido <= 0) return { recibido: 0, vuelto: 0, falta: 0 };
  const diff = m(recibido - n(d.venta.total));
  return {
    recibido,
    vuelto: metodo === 'efectivo' && diff > EPSILON_DINERO ? diff : 0,
    falta: diff < -EPSILON_DINERO ? Math.abs(diff) : 0,
  };
}

/**
 * Texto del recibo, listo para WhatsApp (mismo estilo que la lista de
 * precios: *negritas* y _cursiva_). Despacha al texto de abono cuando
 * el recibo es de un abono. Ejemplo (venta):
 *
 * *TIENDA PRO*
 * _Recibo de venta · 06/12/26 21:24_
 *
 * • Refresco × 2 — $50.00
 * • Aceite × 1 — $120.00
 *
 * *Total: $170.00*
 * Pago: Efectivo
 * Recibido: $200.00
 * Vuelto: $30.00
 *
 * ¡Gracias por su compra!
 */
export function generarTextoRecibo(d: DatosRecibo): string {
  if (esReciboAbono(d)) return generarTextoReciboAbono(d.abono, d.nombreTienda);
  const nombre = (d.nombreTienda || 'Tienda Pro').trim() || 'Tienda Pro';
  const fecha = fmtFH(d.venta.fecha);
  const metodo = metodoPagoDeVenta(d.venta);
  const { recibido, vuelto, falta } = detallePago(d);

  const lineas: string[] = [];
  lineas.push('*' + nombre.toUpperCase() + '*');
  lineas.push('_Recibo de venta' + (fecha ? ' · ' + fecha : '') + '_');
  lineas.push('');

  for (const it of d.venta.items) {
    const unidad = (it.unidad || '').trim();
    lineas.push(
      '• ' +
        it.nombre +
        ' × ' +
        fmtCant(it.cantidad) +
        (unidad ? ' ' + unidad : '') +
        ' — ' +
        fmt(n(it.precio) * n(it.cantidad))
    );
  }

  lineas.push('');
  lineas.push('*Total: ' + fmt(d.venta.total) + '*');
  lineas.push('Pago: ' + etiquetaMetodoPagoRecibo(metodo));
  if (metodo === 'fiado' && (d.cliente || '').trim()) lineas.push('Cliente: ' + d.cliente!.trim());
  if (recibido > 0) lineas.push('Recibido: ' + fmt(recibido));
  if (vuelto > 0) lineas.push('Vuelto: ' + fmt(vuelto));
  if (falta > 0) lineas.push((metodo === 'fiado' ? 'Debe: ' : 'Falta: ') + fmt(falta));

  lineas.push('');
  lineas.push('¡Gracias por su compra!');

  return lineas.join('\n');
}

/**
 * Texto del recibo de ABONO (falta #8 del segundo informe de mercado),
 * listo para WhatsApp: quién pagó, cuánto, cuánto queda por pagar y la
 * fecha. Ejemplo:
 *
 * *TIENDA PRO*
 * _Recibo de abono · 07/12/26 10:30_
 *
 * Cliente: María
 * Venta del: 02/12/26
 * Abono: $500.00
 * Total del fiado: $2,000.00
 * Abonado: $1,500.00
 * Queda por pagar: $500.00
 *
 * ¡Gracias por su pago!
 */
export function generarTextoReciboAbono(a: DatosAbonoRecibo, nombreTienda: string): string {
  const nombre = (nombreTienda || 'Tienda Pro').trim() || 'Tienda Pro';
  const fecha = fmtFH(a.fecha);
  const lineas: string[] = [];
  lineas.push('*' + nombre.toUpperCase() + '*');
  lineas.push('_Recibo de abono' + (fecha ? ' · ' + fecha : '') + '_');
  lineas.push('');
  lineas.push('Cliente: ' + (a.cliente || '').trim());
  const fechaVenta = fmtFecha(a.fechaVenta);
  if (fechaVenta) lineas.push('Venta del: ' + fechaVenta);
  lineas.push('*Abono: ' + fmt(a.monto) + '*');
  lineas.push('Total del fiado: ' + fmt(a.totalFiado));
  lineas.push('Abonado: ' + fmt(a.abonadoTotal));
  lineas.push('*Queda por pagar: ' + fmt(a.saldoRestante) + '*');
  if ((a.nota || '').trim()) lineas.push('Nota: ' + a.nota!.trim());
  lineas.push('');
  lineas.push(a.saldoRestante > EPSILON_DINERO ? '¡Gracias por su pago!' : '¡Fiado pagado, gracias!');
  return lineas.join('\n');
}
