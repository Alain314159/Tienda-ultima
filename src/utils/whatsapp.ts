/**
 * Recordatorios de fiados por WhatsApp (falta #2 del segundo informe de
 * mercado).
 *
 * Funciones puras: arman el texto del recordatorio (nombre del cliente,
 * lo que debe, desde cuándo y el vencimiento) y la URL wa.me. No envían
 * nada solas: el jefe ve el mensaje y lo envía (nada de envío
 * automático). No dependen de stores ni del DOM, así que el texto es el
 * mismo que se muestra, se comparte y se abre en WhatsApp.
 */
import { fmt, fmtFecha } from './formato';

/**
 * Normaliza un teléfono para wa.me (formato internacional sin '+'):
 * quita espacios, guiones y paréntesis. Un móvil cubano de 8 dígitos
 * que empieza por 5 se completa con el código de país 53. Devuelve ''
 * si no queda un número utilizable (menos de 8 o más de 15 dígitos).
 */
export function normalizarTelefonoWa(telefono: string): string {
  let digitos = String(telefono || '').replace(/[^0-9]/g, '');
  // Prefijo internacional '00' -> se quita ('0053...' = '53...').
  if (digitos.startsWith('00')) digitos = digitos.slice(2);
  // Móvil cubano sin código de país (8 dígitos, empieza por 5).
  if (/^5\d{7}$/.test(digitos)) digitos = '53' + digitos;
  if (!/^\d{8,15}$/.test(digitos)) return '';
  return digitos;
}

/**
 * URL de WhatsApp con el texto ya escrito. Con teléfono abre el chat de
 * ese contacto; sin teléfono abre el selector (el jefe elige a quién).
 */
export function urlWhatsApp(texto: string, telefono?: string): string {
  const numero = normalizarTelefonoWa(telefono || '');
  const base = numero ? 'https://wa.me/' + numero : 'https://wa.me/';
  return base + '?text=' + encodeURIComponent(texto);
}

/** Fecha corta dd/mm/aa a partir de ISO o YYYY-MM-DD, sin el desfase de
 * zona horaria que da `new Date('YYYY-MM-DD')` (se interpreta en UTC y
 * en Cuba -04 cae al día anterior). */
export function fechaCortaSinZona(fecha?: string | null): string {
  if (!fecha) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(fecha);
  if (m) {
    const [, anio, mes, dia] = m;
    if (anio && mes && dia) return dia + '/' + mes + '/' + anio.slice(2);
  }
  return fmtFecha(fecha);
}

/** Datos que necesita el recordatorio de UN fiado. */
export interface DatosRecordatorioFiado {
  nombreTienda: string;
  cliente: string;
  /** Saldo pendiente del fiado. */
  saldo: number;
  /** Fecha de la venta (ISO). */
  fechaVenta: string;
  /** Fecha límite de pago (YYYY-MM-DD), opcional. */
  fechaVencimiento?: string | null | undefined;
  /**
   * Compras fiadas pendientes del cliente. Si son varias, `saldo` es
   * el total de todas y el texto lo dice (no atribuye el total a la
   * compra de referencia).
   */
  cantidadFiados?: number;
  /** La fecha límite ya pasó: el texto lo dice sin rodeos ni amenazas. */
  vencido?: boolean;
}

/**
 * Texto del recordatorio de un fiado, listo para WhatsApp (mismo estilo
 * que la lista de precios: *negritas*). Ejemplo:
 *
 * Hola María, te escribe *Tienda Pro*.
 *
 * Te recordamos que tienes un saldo pendiente de *$1,500.00* por tu
 * compra del 02/12/26.
 * Fecha límite de pago: 09/12/26.
 *
 * Puedes pasar por la tienda a abonar o saldar cuando te convenga.
 * Si ya pagaste, ignora este mensaje. ¡Gracias!
 */
export function generarTextoRecordatorioFiado(d: DatosRecordatorioFiado): string {
  const tienda = (d.nombreTienda || 'Tienda Pro').trim() || 'Tienda Pro';
  const cliente = (d.cliente || '').trim();
  const vencimiento = fechaCortaSinZona(d.fechaVencimiento);
  const cantidad = Math.max(0, Math.floor(d.cantidadFiados || 0));
  const lineas: string[] = [];
  lineas.push('Hola ' + cliente + ', te escribe *' + tienda + '*.');
  lineas.push('');
  if (cantidad > 1) {
    lineas.push(
      'Te recordamos que tienes un saldo pendiente total de *' +
        fmt(d.saldo) +
        '* en ' +
        cantidad +
        ' compras fiadas. La compra de referencia es del ' +
        fmtFecha(d.fechaVenta) +
        '.'
    );
  } else {
    lineas.push(
      'Te recordamos que tienes un saldo pendiente de *' +
        fmt(d.saldo) +
        '* por tu compra del ' +
        fmtFecha(d.fechaVenta) +
        '.'
    );
  }
  if (vencimiento) {
    lineas.push(
      d.vencido
        ? 'La fecha límite de pago era el ' + vencimiento + ' y ya venció.'
        : 'Fecha límite de pago: ' + vencimiento + '.'
    );
  }
  lineas.push('');
  lineas.push('Puedes pasar por la tienda a abonar o saldar cuando te convenga. Si ya pagaste, ignora este mensaje.');
  lineas.push('¡Gracias!');
  return lineas.join('\n');
}

/** Datos que necesita el recordatorio de UN cliente (todos sus fiados). */
export interface DatosRecordatorioCliente {
  nombreTienda: string;
  cliente: string;
  /** Saldo pendiente total del cliente (suma de sus fiados). */
  saldoTotal: number;
  /** Fecha de su compra fiada más antigua (ISO), si se conoce. */
  fechaMasAntigua?: string | null;
  /** Vencimiento más cercano de sus fiados pendientes (YYYY-MM-DD). */
  vencimientoMasCercano?: string | null;
  /** Compras fiadas pendientes que suma el saldo total. */
  cantidadFiados?: number;
  /** El vencimiento más cercano ya pasó. */
  vencido?: boolean;
}

/**
 * Texto del recordatorio de un cliente con varios fiados: el saldo
 * total, desde cuándo debe (su compra más antigua) y el vencimiento
 * más cercano, si lo hay.
 */
export function generarTextoRecordatorioCliente(d: DatosRecordatorioCliente): string {
  const tienda = (d.nombreTienda || 'Tienda Pro').trim() || 'Tienda Pro';
  const cliente = (d.cliente || '').trim();
  const desde = d.fechaMasAntigua ? fmtFecha(d.fechaMasAntigua) : '';
  const vencimiento = fechaCortaSinZona(d.vencimientoMasCercano);
  const lineas: string[] = [];
  lineas.push('Hola ' + cliente + ', te escribe *' + tienda + '*.');
  lineas.push('');
  const cantidad = Math.max(0, Math.floor(d.cantidadFiados || 0));
  lineas.push(
    'Te recordamos que tienes un saldo pendiente total de *' +
      fmt(d.saldoTotal) +
      '* por tus compras fiadas' +
      (cantidad > 1 ? ' (' + cantidad + ' compras pendientes)' : '') +
      '.'
  );
  if (desde) lineas.push('Tu compra más antigua es del ' + desde + '.');
  if (vencimiento) {
    lineas.push(
      d.vencido
        ? 'La fecha límite más cercana era el ' + vencimiento + ' y ya venció.'
        : 'La fecha límite más cercana es el ' + vencimiento + '.'
    );
  }
  lineas.push('');
  lineas.push('Puedes pasar por la tienda a abonar o saldar cuando te convenga. Si ya pagaste, ignora este mensaje.');
  lineas.push('¡Gracias!');
  return lineas.join('\n');
}
