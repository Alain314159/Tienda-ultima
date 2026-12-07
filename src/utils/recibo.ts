/**
 * Recibo digital por venta (falta 4 del análisis de mercado).
 *
 * Funciones puras: a partir de una Venta ya guardada (sin inventar
 * datos) arman el texto del recibo para compartir por WhatsApp y el
 * detalle del pago (recibido / vuelto / falta). No dependen de stores
 * ni del DOM: el texto es el mismo que se muestra en el modal, se
 * comparte y se guarda en PDF.
 */
import { n, m } from './numero';
import { fmt, fmtCant, fmtFH } from './formato';
import type { Venta, MetodoPagoVenta } from '../types';
import { metodoPagoDeVenta } from '../types';

/** Datos que necesita un recibo: la venta tal como quedó guardada. */
export interface DatosRecibo {
  venta: Venta;
  nombreTienda: string;
  /**
   * Dinero en efectivo que entregó el cliente (0 o ausente = pago
   * exacto, sin vuelto que mostrar). Solo tiene sentido en efectivo:
   * en transferencia / tarjeta / fiado no hay billetes ni vuelto.
   */
  recibido?: number;
  /** Cliente del fiado (solo cuando el método es fiado). */
  cliente?: string;
}

const ETIQUETAS_METODO_PAGO: Record<MetodoPagoVenta, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
  fiado: 'Fiado',
};

/** Etiqueta legible del método de pago de una venta. */
export function etiquetaMetodoPagoRecibo(metodo?: MetodoPagoVenta | string): string {
  return ETIQUETAS_METODO_PAGO[metodo as MetodoPagoVenta] || 'Efectivo';
}

/**
 * Detalle del pago en efectivo: lo recibido, el vuelto y lo que falta.
 * `recibido` 0 o ausente = pago exacto: no hay vuelto ni falta.
 * Fuera del efectivo no hay dinero contado: todo en 0.
 */
export function detallePago(d: DatosRecibo): { recibido: number; vuelto: number; falta: number } {
  const recibido = metodoPagoDeVenta(d.venta) === 'efectivo' ? n(d.recibido) : 0;
  // Sin monto recibido (0 o ausente) el cobro fue exacto: no hay vuelto
  // ni falta que mostrar. Un 0 NO es «el cliente no pagó nada».
  if (recibido <= 0) return { recibido: 0, vuelto: 0, falta: 0 };
  const diff = m(recibido - n(d.venta.total));
  return {
    recibido,
    vuelto: diff > 0.01 ? diff : 0,
    falta: diff < -0.01 ? Math.abs(diff) : 0,
  };
}

/**
 * Texto del recibo, listo para WhatsApp (mismo estilo que la lista de
 * precios: *negritas* y _cursiva_). Ejemplo:
 *
 * 🧾 *TIENDA PRO*
 * _Recibo · 06/12/26 21:24_
 *
 * • Refresco × 2 — $50.00
 * • Aceite × 1 — $120.00
 *
 * Total: $170.00
 * Pago: Efectivo
 * Recibido: $200.00
 * Vuelto: $30.00
 *
 * ¡Gracias por su compra!
 */
export function generarTextoRecibo(d: DatosRecibo): string {
  const nombre = (d.nombreTienda || 'Tienda Pro').trim() || 'Tienda Pro';
  const fecha = fmtFH(d.venta.fecha);
  const metodo = metodoPagoDeVenta(d.venta);
  const { recibido, vuelto, falta } = detallePago(d);

  const lineas: string[] = [];
  lineas.push('🧾 *' + nombre.toUpperCase() + '*');
  lineas.push('_Recibo' + (fecha ? ' · ' + fecha : '') + '_');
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
  lineas.push('Total: ' + fmt(d.venta.total));
  lineas.push('Pago: ' + etiquetaMetodoPagoRecibo(metodo));
  if (metodo === 'fiado' && (d.cliente || '').trim()) lineas.push('Cliente: ' + d.cliente!.trim());
  if (recibido > 0) lineas.push('Recibido: ' + fmt(recibido));
  if (vuelto > 0) lineas.push('Vuelto: ' + fmt(vuelto));
  if (falta > 0) lineas.push('Falta: ' + fmt(falta));

  lineas.push('');
  lineas.push('¡Gracias por su compra!');

  return lineas.join('\n');
}
