/**
 * Comparar el período actual con el anterior (falta #16 del análisis
 * de mercado). Solo lectura: el período anterior es el último cierre
 * guardado; el actual, los totales del período en curso.
 */

export interface TotalesPeriodo {
  ventas: number;
  ganancia: number;
}

export interface ComparacionPeriodo {
  /** Ventas del período actual. */
  ventasActual: number;
  /** Ventas del período anterior (cierre). */
  ventasAnterior: number;
  /** % de cambio en ventas (null si el anterior es 0: no se puede dividir). */
  ventasPct: number | null;
  /** Ganancia neta del período actual. */
  gananciaActual: number;
  /** Ganancia neta del período anterior (cierre). */
  gananciaAnterior: number;
  /** % de cambio en ganancia (null si el anterior es 0). */
  gananciaPct: number | null;
  /** Nombre del período anterior («Período … al …» del cierre). */
  periodoAnterior: string;
}

/** % de cambio de `actual` contra `anterior`; null si `anterior` es 0. */
export function variacionPct(actual: number, anterior: number): number | null {
  if (!anterior) return null;
  return ((actual - anterior) / Math.abs(anterior)) * 100;
}

/**
 * Compara el período actual contra el anterior. Sin período anterior
 * (aún no hay cierres) devuelve null: no hay contra qué comparar.
 */
export function compararPeriodos(
  actual: TotalesPeriodo,
  anterior: (TotalesPeriodo & { periodo: string }) | null
): ComparacionPeriodo | null {
  if (!anterior) return null;
  return {
    ventasActual: actual.ventas,
    ventasAnterior: anterior.ventas,
    ventasPct: variacionPct(actual.ventas, anterior.ventas),
    gananciaActual: actual.ganancia,
    gananciaAnterior: anterior.ganancia,
    gananciaPct: variacionPct(actual.ganancia, anterior.ganancia),
    periodoAnterior: anterior.periodo,
  };
}

/** Formatea un % de cambio («+12,5 %», «−8,0 %») o «—» si no se puede calcular. */
export function fmtVariacion(pct: number | null): string {
  if (pct === null || !isFinite(pct)) return '—';
  const signo = pct > 0 ? '+' : pct < 0 ? '−' : '';
  return signo + Math.abs(pct).toFixed(1).replace('.', ',') + ' %';
}
