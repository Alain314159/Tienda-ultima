/**
 * SSOT del fiado (frente z17-datos-ssot): la fuente única es
 * `total + abonos[]`. `abonado`, `saldoPendiente` y `estado` son
 * COPIAS derivadas que se guardan en la fila (para filtrar, sumar y
 * que un teléfono viejo lea la fila igual), pero nunca mandan: todo
 * lector deriva de la fuente con estas funciones y todo escritor
 * reconcilia las copias con `reconciliarFiado` en la misma escritura.
 * Si una copia viene vieja o contradictoria (merge LWW, respaldo
 * antiguo, un escritor que no reconciliaba), la lectura ya sale
 * reconciliada sin tocar la fila guardada.
 *
 * Puente legado: un fiado de antes del historial (o de un respaldo
 * viejo) puede traer `abonado` mayor que la suma de `abonos[]`: ese
 * excedente es dinero ya cobrado sin abono que lo cuente. Derivar
 * solo de `abonos[]` resucitaría esa deuda, así que el excedente se
 * conserva como base sin historial (`baseSinHistorialDe`) y los
 * escritores la preservan al añadir o corregir abonos. Cuando la
 * suma de abonos supera la copia `abonado`, manda la suma: la copia
 * estaba vieja.
 *
 * Centavo saldado (regla histórica de los escritores): resto ≤ 0,01
 * con algo abonado salda el fiado —`abonado` sube al total y el saldo
 * queda 0 literal, aunque la suma de abonos quede hasta un centavo
 * por debajo—. Sin nada abonado, un total de 0,01 se debe entero
 * (así nace en `nuevoFiado`); un total ≤ 0 no debe nada: pagado.
 */
import type { AbonoFiado, EstadoFiado, Fiado } from './compras-clientes';
import { n, m } from '../utils/numero';
import { EPSILON_DINERO, pesosGuardados, restoSaldado, type PesosGuardados } from '../utils/dinero';

/** Lo mínimo de un fiado para derivar sus copias (la fuente). */
export interface FuenteFiado {
  total: number;
  /** Copia guardada; solo aporta la base legada sin historial. */
  abonado?: number | null;
  /** Solo el monto manda para derivar (la búsqueda global trae esto). */
  abonos?: readonly { monto: number }[] | null;
}

/** Las tres copias derivadas de la fuente, listas para guardar. */
export interface CopiasFiado {
  abonado: number;
  saldoPendiente: number;
  estado: EstadoFiado;
}

/** Suma de los abonos del historial (un anulado vale 0: así lo deja
 *  la corrección; el monto vigente es la fuente, no la marca). */
export function sumaAbonosDe(f: Pick<FuenteFiado, 'abonos'>): number {
  return m((Array.isArray(f.abonos) ? f.abonos : []).reduce((s, a) => s + n(a?.monto), 0));
}

/**
 * Dinero cobrado sin abono que lo cuente (legado): cuánto supera la
 * copia `abonado` a la suma de abonos. Excepción: el centavo del
 * saldado no es base — si los abonos ya dejan el resto en ≤ 0,01,
 * `abonado` subió al total por la regla del centavo y ese excedente
 * no se preserva al corregir un abono (corregir a menos vuelve a
 * deber el resto exacto). Sin abonos no hay centavo que valga: un
 * total de 0,01 con `abonado` 0,01 está pagado, no debe el centavo.
 */
export function baseSinHistorialDe(f: FuenteFiado): number {
  const suma = sumaAbonosDe(f);
  const diferencia = m(n(f.abonado) - suma);
  if (diferencia <= 0) return 0;
  const restoSinBase = m(n(f.total) - suma);
  const centavoSaldado = suma > 0 && restoSinBase >= 0 && restoSinBase <= EPSILON_DINERO;
  return centavoSaldado ? 0 : diferencia;
}

/** Lo cobrado de verdad según la fuente: abonos + base legada. */
export function sumaEfectivaDe(f: FuenteFiado): number {
  return m(Math.max(0, sumaAbonosDe(f) + baseSinHistorialDe(f)));
}

/**
 * Copias que corresponden a un total y una suma efectiva. Una sola
 * definición de la regla de saldado para todos los escritores y
 * lectores: antes cada escritor la reimplementaba y alguna dejaba
 * `estado: 'pagado'` con saldo sub-centavo o `abonado` sin subir.
 */
export function copiasFiadoDe(total: number, sumaEfectiva: number): CopiasFiado {
  const totalGuardado = m(n(total));
  const suma = m(Math.max(0, n(sumaEfectiva)));
  const resto = m(totalGuardado - suma);
  const saldado = restoSaldado(resto) && (suma > 0 || totalGuardado <= 0);
  return saldado
    ? { abonado: totalGuardado, saldoPendiente: 0, estado: 'pagado' }
    : { abonado: suma, saldoPendiente: resto, estado: 'pendiente' };
}

/** Copias derivadas de la fuente de un fiado tal como está guardado. */
export function copiasDerivadasDe(f: FuenteFiado): CopiasFiado {
  return copiasFiadoDe(f.total, sumaEfectivaDe(f));
}

/** Lo abonado derivado (no la copia guardada). */
export function abonadoDe(f: FuenteFiado): PesosGuardados {
  return pesosGuardados(copiasDerivadasDe(f).abonado);
}

/** Saldo pendiente derivado: 0 literal si está saldado. */
export function saldoPendienteDe(f: FuenteFiado): PesosGuardados {
  return pesosGuardados(copiasDerivadasDe(f).saldoPendiente);
}

/** Estado derivado de la fuente (no la copia guardada). */
export function estadoFiadoDe(f: FuenteFiado): EstadoFiado {
  return copiasDerivadasDe(f).estado;
}

/**
 * Fiado con las copias reconciliadas desde la fuente, aplicando antes
 * los cambios de fuente que trae el escritor (`total` nuevo por una
 * devolución/anulación, `abonos` nuevos por un abono o su
 * corrección). La base legada sin historial se preserva: corregir o
 * añadir un abono no resucita ni borra lo cobrado antes del
 * historial. Devuelve la misma referencia si ya cuadraba y no hay
 * cambios, para que reconciliar al leer sea barato e idempotente.
 */
export function reconciliarFiado<T extends Fiado>(f: T, cambios: { total?: number; abonos?: AbonoFiado[] } = {}): T {
  const total = cambios.total === undefined ? m(n(f.total)) : m(n(cambios.total));
  const abonos = cambios.abonos === undefined ? f.abonos || [] : cambios.abonos;
  const sumaEfectiva = m(Math.max(0, sumaAbonosDe({ abonos }) + baseSinHistorialDe(f)));
  const copias = copiasFiadoDe(total, sumaEfectiva);
  if (
    cambios.total === undefined &&
    cambios.abonos === undefined &&
    m(n(f.abonado)) === copias.abonado &&
    m(n(f.saldoPendiente)) === copias.saldoPendiente &&
    f.estado === copias.estado
  ) {
    return f;
  }
  return { ...f, total, abonos, ...copias };
}
