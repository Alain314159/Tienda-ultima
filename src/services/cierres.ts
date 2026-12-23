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
import { n, m } from '../utils/numero';
import { fechaMs } from '../utils/fecha';

/** ¿El cierre sigue vigente (ni deshecho ni descartado por solape)? */
export function esCierreVigente(c: Cierre): boolean {
  return !c.deshechoEn && !c.descartadoPorSolape;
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
  if (!ra || !rb) return false;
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
