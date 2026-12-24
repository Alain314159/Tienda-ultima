/**
 * Qué cierres cuentan (oleada 2, frente 17 piezas 3 y 4).
 *
 * Una sola regla para todas las sumas de ganancia cerrada:
 * - Un cierre DESHECHO (`deshechoEn`) no cuenta: su período se reabrió
 *   y su ganancia vuelve a ser ganancia del período abierto. La fila
 *   se conserva como rastro y como lápida que viaja por sync (borrarla
 *   dejaría al otro teléfono con el período avanzado y sin cierre).
 * - Un cierre DESCARTADO por solape (`descartadoPorSolape`) no cuenta:
 *   era el mismo período que el cierre elegido.
 * - Dos cierres vigentes que SOLAPAN (dos teléfonos cerraron el mismo
 *   período sin verse) no cuentan ninguno hasta que el dueño elige con
 *   cuál quedarse: sumarlos duplicaría la ganancia, y descartar uno en
 *   silencio podría tirar el legítimo.
 *
 * Módulo hoja puro: lo usan el store de cierres, las ganancias frescas
 * de IndexedDB, los agregados de arranque y el resolutor de conflictos
 * sin crear ciclos entre stores.
 */
import type { Cierre } from '../types';
import { clasificarCierre, inalcanzable } from '../types';
import { n, m } from '../utils/numero';
import { fechaMs } from '../utils/fecha';

/** ¿El cierre sigue vigente (ni deshecho ni descartado por solape)? */
export function esCierreVigente(c: Cierre): boolean {
  const clasificado = clasificarCierre(c);
  switch (clasificado.clase) {
    case 'vigente':
      return true;
    case 'deshecho':
    case 'descartado':
      return false;
    default:
      return inalcanzable(clasificado);
  }
}

/** Rango [inicio, fin] en ms de un cierre, o null si no trae instantes. */
export function rangoMsCierre(c: Cierre): { iniMs: number; finMs: number } | null {
  const iniMs = fechaMs(c.periodoInicio || '');
  const finMs = fechaMs(c.periodoFin || c.fecha || '');
  if (!iniMs || !finMs) return null;
  return { iniMs, finMs };
}

/**
 * ¿Dos cierres cubren parte del mismo tiempo? Que uno termine justo
 * cuando empieza el otro es encadenado normal, no solape.
 */
export function cierresSolapan(a: Cierre, b: Cierre): boolean {
  if (a.id === b.id) return false;
  const ra = rangoMsCierre(a);
  const rb = rangoMsCierre(b);
  if (!ra || !rb) {
    // Cierre viejo o importado sin rango completo: sin instantes no
    // se puede probar el solape, pero el mismo período escrito o el
    // mismo inicio sí prueban que es el mismo cierre hecho en los
    // dos teléfonos. Sin esto ambos sumaban la ganancia dos veces.
    if (a.periodo && b.periodo && a.periodo === b.periodo) return true;
    return Boolean(a.periodoInicio && b.periodoInicio && a.periodoInicio === b.periodoInicio);
  }
  // Rango degenerado (inicio = fin, cierre instantáneo): solapa si
  // el instante cae dentro del otro período o es el mismo instante;
  // justo en el borde es encadenado normal, no solape.
  const aPunto = ra.iniMs === ra.finMs;
  const bPunto = rb.iniMs === rb.finMs;
  if (aPunto && bPunto) return ra.iniMs === rb.iniMs;
  if (aPunto) return rb.iniMs < ra.iniMs && ra.iniMs < rb.finMs;
  if (bPunto) return ra.iniMs < rb.iniMs && rb.iniMs < ra.finMs;
  return ra.iniMs < rb.finMs && rb.iniMs < ra.finMs;
}

/** Ids de cierres vigentes en conflicto de solape con otro vigente. */
export function idsCierresEnConflictoSolape(cierres: Cierre[]): Set<string> {
  const vigentes = cierres.filter(esCierreVigente);
  const ids = new Set<string>();
  for (let i = 0; i < vigentes.length; i++) {
    for (let j = i + 1; j < vigentes.length; j++) {
      const a = vigentes[i];
      const b = vigentes[j];
      if (a && b && cierresSolapan(a, b)) {
        ids.add(a.id);
        ids.add(b.id);
      }
    }
  }
  return ids;
}

/** ¿Este cierre suma hoy en la ganancia cerrada? */
export function cierreCuentaEnGanancia(c: Cierre, enConflicto: Set<string>): boolean {
  return esCierreVigente(c) && !enConflicto.has(c.id);
}

/** Suma de ganancia de los cierres que cuentan (ver cabecera). */
export function sumaGananciaCierresDe(cierres: Cierre[]): number {
  const enConflicto = idsCierresEnConflictoSolape(cierres);
  return m(cierres.filter((c) => cierreCuentaEnGanancia(c, enConflicto)).reduce((s, c) => s + n(c.ganancia), 0));
}

/**
 * Último cierre vigente por fecha de cierre (deshechos y descartados
 * no son «el último»: su período no está cerrado por ellos). Los que
 * están en conflicto de solape sí cuentan como último: hay un período
 * cerrado, solo falta elegir cuál de los dos lo representa.
 */
export function ultimoCierreVigente(cierres: Cierre[]): Cierre | null {
  let ultimo: Cierre | null = null;
  let ultimoTs = -Infinity;
  for (const c of cierres) {
    if (!esCierreVigente(c)) continue;
    const ts = fechaMs(c.fecha || c.fechaCierre || '');
    if (!ultimo || ts > ultimoTs) {
      ultimo = c;
      ultimoTs = ts;
    }
  }
  return ultimo;
}

/**
 * Componente conexa de solapes de un cierre entre los vigentes
 * (P2-4): A solapa B y B solapa C aunque A y C no se toquen; elegir
 * A tiene que descartar B y C, porque C cubre tiempo que solo
 * «cerraba» a través de B. Devolver solo los vecinos directos
 * dejaba C vigente y el período saltaba el hueco entre A y C.
 */
export function componenteSolape(cierres: Cierre[], id: string): Cierre[] {
  const vigentes = cierres.filter(esCierreVigente);
  const semilla = vigentes.find((c) => c.id === id);
  if (!semilla) return [];
  const dentro = new Map<string, Cierre>([[semilla.id, semilla]]);
  let crecio = true;
  while (crecio) {
    crecio = false;
    for (const c of vigentes) {
      if (dentro.has(c.id)) continue;
      for (const d of dentro.values()) {
        if (cierresSolapan(c, d)) {
          dentro.set(c.id, c);
          crecio = true;
          break;
        }
      }
    }
  }
  return [...dentro.values()];
}

/**
 * Hasta dónde puede avanzar `periodoInicio` desde `inicioMs` siguiendo
 * cierres vigentes contiguos, sin saltar un hueco (P2-4): un cierre
 * solo empuja el inicio si su rango cubre el punto alcanzado
 * (ini <= alcanzado < fin). Si el siguiente cierre empieza después
 * del punto alcanzado, ese hueco sigue siendo período abierto y su
 * ganancia no se pierde. Devuelve null si no avanza nada.
 */
export function avancePeriodoSinHueco(cierres: Cierre[], inicioMs: number): { ms: number; iso: string } | null {
  let alcanzado = inicioMs;
  let avance: { ms: number; iso: string } | null = null;
  for (;;) {
    let mejor: { ms: number; iso: string } | null = null;
    for (const c of cierres) {
      if (!esCierreVigente(c)) continue;
      const rango = rangoMsCierre(c);
      if (!rango || rango.iniMs > alcanzado || rango.finMs <= alcanzado) continue;
      if (!mejor || rango.finMs > mejor.ms) mejor = { ms: rango.finMs, iso: c.periodoFin || c.fecha || '' };
    }
    if (!mejor) break;
    alcanzado = mejor.ms;
    avance = mejor;
  }
  return avance;
}
