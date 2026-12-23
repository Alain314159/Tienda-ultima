/**
 * Formateadores de dinero, cantidades y fechas para la UI.
 */
import { n } from './numero';
import { Log } from '../services/logger';

// Log.warn?.(): algunos tests mockean el logger solo con init/evento;
// el ?. evita reventar ahí. En la app real Log.warn existe siempre.

// Crear el formateador es lo caro: se cachea una única instancia en el
// módulo (~5-10x más rápido que toLocaleString por llamada en listas largas).
const FMT_MONEDA = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Formato moneda: $1,234.56 */
export function fmt(v: unknown): string {
  try {
    return '$' + FMT_MONEDA.format(n(v));
  } catch (e) {
    Log.warn?.('formato: fmt', e);
    return '$0.00';
  }
}

/** Formato cantidad: recorta ceros no significativos. */
export function fmtCant(v: unknown): string {
  const num = parseFloat(String(v));
  if (isNaN(num)) return '0';
  return num % 1 === 0 ? String(num) : num.toFixed(4).replace(/\.?0+$/, '');
}

/**
 * Formato fecha: `dd/mm/aa` (`'corto'`, por defecto) o `dd/mm/yyyy`
 * (`'largo'`, períodos de cierre). Un solo formateador (C-M5, lote
 * r16): antes `fmtFecha` y `formatoDisplay` eran dos funciones para
 * «fecha legible» con salida inconsistente (una con ceros y año de 2
 * cifras, la otra sin ceros y año completo). Fecha corrupta → ''.
 */
export function fmtFecha(iso: string | Date, estilo: 'corto' | 'largo' = 'corto'): string {
  try {
    const d = new Date(iso);
    // Invalid Date NO lanza: getDate() devuelve NaN y el catch nunca
    // disparaba → la UI mostraba "NaN/NaN/aNaN" en cada registro corrupto
    if (isNaN(d.getTime())) return '';
    const dia = String(d.getDate()).padStart(2, '0');
    const mes = String(d.getMonth() + 1).padStart(2, '0');
    const anio = String(d.getFullYear());
    return estilo === 'largo' ? `${dia}/${mes}/${anio}` : `${dia}/${mes}/${anio.slice(2)}`;
  } catch (e) {
    Log.warn?.('formato: fmtFecha', e);
    return '';
  }
}

/** Formato fecha y hora: dd/mm/aa HH:mm. Fecha corrupta → '' (ídem). */
export function fmtFH(iso: string | Date): string {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return fmtFecha(iso) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  } catch (e) {
    Log.warn?.('formato: fmtFH', e);
    return '';
  }
}

/** Diferencia en días entre dos fechas (d2 - d1). Fechas inválidas → 0. */
export function diasEntre(fecha1: string | Date | undefined, fecha2: string | Date | undefined): number {
  const d1 = fecha1 === undefined ? NaN : new Date(fecha1).getTime();
  const d2 = fecha2 === undefined ? NaN : new Date(fecha2).getTime();
  if (isNaN(d1) || isNaN(d2)) return 0;
  return Math.floor((d2 - d1) / 86400000);
}

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/**
 * Fecha de la última sincronización, en lenguaje llano y SIEMPRE con
 * fecha (oleada 1, pieza 11; frente 29): «hoy 10:32», «ayer 21:05»,
 * «21 dic, 09:14» y, si es de otro año, «21 dic 2025, 09:14». Antes el
 * panel solo decía la hora («10:32» de hoy o de hace tres días, no se
 * sabía) y la cabecera no decía ni eso.
 *
 * Días LOCALES (medianoche local, no restar 24 h): una sync de ayer a
 * las 23:59 vista hoy a las 00:01 es «ayer», no «hoy». Una fecha
 * futura (reloj mal puesto) cae a fecha completa sin «hoy»: decir
 * «hoy» de algo que aún no pasó sería mentir (convive con avisoReloj).
 * Sin fecha o fecha corrupta → '' (quien llama decide el «aún no»).
 */
export function fmtUltimaSync(
  iso: string | number | Date | null | undefined,
  ahora: Date | number = new Date()
): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const ref = new Date(ahora);
    if (isNaN(d.getTime()) || isNaN(ref.getTime())) return '';
    const hora = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    const diaLocal = (f: Date) => Date.UTC(f.getFullYear(), f.getMonth(), f.getDate());
    const dias = Math.round((diaLocal(ref) - diaLocal(d)) / 86400000);
    if (dias === 0 && d.getTime() <= ref.getTime()) return `hoy ${hora}`;
    if (dias === 1) return `ayer ${hora}`;
    const fecha = `${d.getDate()} ${MESES_CORTOS[d.getMonth()]}`;
    return d.getFullYear() === ref.getFullYear() ? `${fecha}, ${hora}` : `${fecha} ${d.getFullYear()}, ${hora}`;
  } catch (e) {
    Log.warn?.('formato: fmtUltimaSync', e);
    return '';
  }
}
