/**
 * Utilidades de fecha para períodos contables.
 */
import { isValid, parseISO } from 'date-fns';

/**
 * Normaliza una fecha ISO al INICIO del día LOCAL (medianoche).
 *
 * Los períodos de la app (periodoInicio, cierres) comienzan "el día X", no
 * "a las 16:09:41 del día X": comparar contra el momento exacto de arranque
 * excluía del período a los registros de ese mismo día con fecha local-mediodía
 * (gastos/compras guardan fecha+T12:00:00). Normalizar a medianoche local
 * hace que todo lo registrado el día inicial pertenezca al período, con
 * independencia de la hora a la que se inicializó o cerró.
 */
export function inicioDiaLocal(iso: string | number | Date): Date {
  // Un 'YYYY-MM-DD' sin hora se parsea como medianoche UTC: en zonas UTC-4
  // eso es las 20:00 del día anterior en local, y setHours(0) caería en ese
  // día anterior. Un día sin hora es un día del calendario local.
  if (typeof iso === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  const d = new Date(iso);
  if (isNaN(d.getTime())) return new Date(0);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Fecha (YYYY-MM-DD) del calendario LOCAL de un momento cualquiera.
 *
 * `toISOString().split('T')[0]` da la fecha UTC: en zonas con desfase
 * negativo (Cuba UTC-4/-5) por la tarde/noche devuelve "mañana".
 * Todo prefill de formularios, display e input type=date debe usar esta.
 */
export function fechaLocal(d: string | number | Date): string {
  const x = new Date(d);
  if (isNaN(x.getTime())) return '';
  const mm = String(x.getMonth() + 1).padStart(2, '0');
  const dd = String(x.getDate()).padStart(2, '0');
  return x.getFullYear() + '-' + mm + '-' + dd;
}

/** Fecha de HOY (YYYY-MM-DD) según el calendario local. */
export function hoyLocal(): string {
  return fechaLocal(new Date());
}

/** Instante actual en ISO (para isoFin, periodoFin o fecha de cierre). */
export function ahoraISO(): string {
  return new Date().toISOString();
}

/**
 * Fecha local (YYYY-MM-DD) de hoy menos `dias` días. Aritmética de
 * calendario (`setDate`), no `7 * 86400000`: el cambio de horario no
 * mueve el día.
 */
export function fechaLocalHaceDias(dias: number): string {
  const d = new Date();
  d.setDate(d.getDate() - dias);
  return fechaLocal(d);
}

/** Primer día del mes actual (YYYY-MM-DD, calendario local). */
export function inicioMesActual(): string {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-01';
}

/** Primer día del año actual (YYYY-MM-DD, calendario local). */
export function inicioAnioActual(): string {
  return new Date().getFullYear() + '-01-01';
}

/** Primer y último día del mes anterior (YYYY-MM-DD, calendario local). */
export function mesAnteriorRango(): { inicio: string; fin: string } {
  const ahora = new Date();
  return {
    inicio: fechaLocal(new Date(ahora.getFullYear(), ahora.getMonth() - 1, 1)),
    fin: fechaLocal(new Date(ahora.getFullYear(), ahora.getMonth(), 0)),
  };
}

/**
 * ¿La fecha es válida? (H-M4)
 *
 * `fechaMs` convierte una fecha inválida en 0 (época) para no romper los
 * filtros de período, pero eso esconde los registros corruptos: caen en
 * «Anteriores al primer cierre» sin señalarse. Este predicado es el que
 * distingue «fecha real» de «fecha corrupta»: un 'YYYY-MM-DD' con día
 * imposible (2026-02-30), un ISO que no parsea, un Date inválido o un
 * número no finito son inválidos. Se usa en los historiales
 * (`useHistorial.agrupar`), que agrupan los inválidos aparte con marca
 * visible en vez de mezclarlos con el histórico.
 *
 * Implementado con `date-fns` (veredicto del informe de librerías:
 * código nuevo de fechas con date-fns 4.4.0): `parseISO` rechaza días
 * imposibles y `isValid` cubre Date/número. Los formatos no ISO caen al
 * `new Date()` clásico como último recurso.
 */
export function fechaValida(fecha: string | number | Date | unknown): boolean {
  if (fecha instanceof Date) return isValid(fecha);
  if (typeof fecha === 'number') return Number.isFinite(fecha);
  if (typeof fecha !== 'string') return false;
  const texto = fecha.trim();
  if (!texto) return false;
  const iso = parseISO(texto);
  if (isValid(iso)) return true;
  // Con forma ISO ('YYYY-MM-DD…' o ISO completo) manda el veredicto de
  // parseISO: el `new Date()` clásico hace rollover ('2026-02-30' → 2 de
  // marzo) y marcaría como válido un día imposible. Solo los formatos no
  // ISO (p. ej. '07/12/2026') caen al parse clásico como último recurso.
  if (/^\d{4}-\d{2}-\d{2}/.test(texto)) return false;
  return !isNaN(new Date(texto).getTime());
}

/**
 * Timestamp (ms) de una fecha, con el mismo contrato que inicioDiaLocal:
 * un 'YYYY-MM-DD' sin hora es un día del calendario LOCAL (medianoche
 * local), nunca medianoche UTC; un ISO completo, un Date o un número son
 * el instante exacto que dicen. Fecha inválida → 0 (época: incluye todo
 * el histórico, igual que inicioDiaLocal).
 *
 * Es el parse ÚNICO que deben usar los filtros de período: parsear con
 * `new Date()` crudo un 'YYYY-MM-DD' desplaza el día 4-5 h en Cuba.
 */
export function fechaMs(fecha: string | number | Date): number {
  if (typeof fecha === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.test(fecha.trim())) {
    return inicioDiaLocal(fecha).getTime();
  }
  if (fecha instanceof Date) {
    const t = fecha.getTime();
    return isNaN(t) ? 0 : t;
  }
  if (typeof fecha === 'number') return isNaN(fecha) ? 0 : fecha;
  const t = new Date(fecha).getTime();
  return isNaN(t) ? 0 : t;
}

/**
 * Ordena una COPIA por fecha, parseando cada fecha UNA sola vez con
 * `fechaMs` (REN-P5): un comparador con `new Date()` (o `fechaMs()`)
 * dentro parsea 2 fechas por comparación — O(n log n) parses por
 * evaluación —; aquí son n parses y el resto son restas de números.
 * Fecha inválida → 0 (época), nunca NaN: no rompe el orden como el
 * comparador viejo. Por defecto descendente (más reciente primero);
 * `desc = false` para FIFO (el lote más viejo primero) con `desempate`
 * opcional (p. ej. por id cuando dos lotes comparten fecha).
 */
export function ordenarPorFecha<T>(
  items: readonly T[],
  fechaDe: (it: T) => string | number | Date,
  desc = true,
  desempate?: (a: T, b: T) => number
): T[] {
  const conMs = items.map((it) => ({ it, ms: fechaMs(fechaDe(it)) }));
  conMs.sort((a, b) => (desc ? b.ms - a.ms : a.ms - b.ms) || (desempate ? desempate(a.it, b.it) : 0));
  return conMs.map(({ it }) => it);
}

/**
 * Predicado «en el período»: fecha >= inicio y (si hay fin) fecha <= fin.
 *
 * El inicio es el INSTANTE que dice periodoInicio, sin normalizarlo a
 * medianoche: tras un cierre el nuevo período arranca en el momento exacto
 * del cierre y un registro de ese mismo día pero anterior al cierre
 * pertenece al período CERRADO (contarlo también aquí sería doble conteo
 * de ganancia). El primer período ya viene normalizado a medianoche local
 * (default del config + migración one-shot en cargarCierres), así que el
 * instante exacto y la medianoche coinciden ahí.
 */
export function enPeriodo(
  fecha: string | number | Date,
  inicio: string | number | Date,
  fin?: string | number | Date
): boolean {
  const f = fechaMs(fecha);
  if (f < fechaMs(inicio)) return false;
  if (fin !== undefined && f > fechaMs(fin)) return false;
  return true;
}

/**
 * Fábrica del predicado «en el período» con los límites pre-parseados
 * UNA sola vez. Para filtros sobre muchos registros: parsear el inicio
 * (y el fin) en cada registro es el coste que se evita con esto.
 */
export function crearEnPeriodo(
  inicio: string | number | Date,
  fin?: string | number | Date
): (fecha: string | number | Date) => boolean {
  const ini = fechaMs(inicio);
  const hasta = fin === undefined ? Infinity : fechaMs(fin);
  return (fecha: string | number | Date) => {
    const f = fechaMs(fecha);
    return f >= ini && f <= hasta;
  };
}

/**
 * Interpreta un 'YYYY-MM-DD' (input type=date) como día del calendario
 * LOCAL: medianoche local si `fin` es falso, 23:59:59.999 local si es true.
 *
 * `new Date('YYYY-MM-DD')` parsea como medianoche UTC: en Cuba (UTC-4/-5)
 * el "fin del día" caía en el día anterior al elegido y el reporte
 * perdía el último día entero. Este parse es el contrato del input.
 */
export function diaLocal(fecha: string, fin = false): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((fecha || '').trim());
  if (!m) return fin ? new Date(23, 59, 59) : new Date(0);
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (isNaN(d.getTime())) return fin ? new Date(23, 59, 59) : new Date(0);
  if (fin) d.setHours(23, 59, 59, 999);
  return d;
}

/**
 * Aritmética de calendario local centralizada (oleada 3, punto 13):
 * gráficos e insights construían sus límites con `new Date()` crudo
 * repartido por el código (y parseaban `v.fecha` por registro). Estos
 * helpers son el único sitio que construye fechas de calendario; los
 * filtros comparan timestamps (`fechaMs`), no objetos Date.
 * Todos devuelven copias nuevas: nunca mutan la fecha recibida.
 */

/** Instante actual como Date (para límites de calendario). */
export function momentoActual(): Date {
  return new Date();
}

/** Copia de `fecha` desplazada `dias` días de calendario (conserva la hora). */
export function desplazarDias(fecha: Date, dias: number): Date {
  const d = new Date(fecha);
  d.setDate(d.getDate() + dias);
  return d;
}

/** Medianoche local del día de `fecha` (copia). */
export function inicioDiaDe(fecha: Date): Date {
  const d = new Date(fecha);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Último instante del día local de `fecha`: 23:59:59.999 (copia). */
export function finDiaDe(fecha: Date): Date {
  const d = new Date(fecha);
  d.setHours(23, 59, 59, 999);
  return d;
}

/** Primer día (medianoche local) del mes de `fecha` desplazado `meses`. */
export function inicioMesRelativo(fecha: Date, meses: number): Date {
  return new Date(fecha.getFullYear(), fecha.getMonth() + meses, 1, 0, 0, 0, 0);
}

/**
 * Último instante del mes de `fecha` desplazado `meses`.
 * Con `conMilisegundos` (defecto) es 23:59:59.999; sin él, 23:59:59.000
 * (el límite histórico de insights para el mes anterior).
 */
export function finMesRelativo(fecha: Date, meses: number, conMilisegundos = true): Date {
  return new Date(fecha.getFullYear(), fecha.getMonth() + meses + 1, 0, 23, 59, 59, conMilisegundos ? 999 : 0);
}

/** Clave de día local (`toDateString`) de un timestamp: agrupa por día. */
export function claveDiaLocal(ts: number): string {
  return new Date(ts).toDateString();
}

/** Día de la semana local (0 = domingo) de un timestamp. */
export function diaSemanaLocal(ts: number): number {
  return new Date(ts).getDay();
}

/** Número de días del mes de `fecha` (calendario local). */
export function diasEnMesDe(fecha: Date): number {
  return new Date(fecha.getFullYear(), fecha.getMonth() + 1, 0).getDate();
}
