/**
 * Billetes y monedas: denominaciones del conteo de efectivo y suma del total.
 *
 * Fuente única de verdad de las denominaciones (antes vivían en
 * useCobro.ts y solo servían al cobro). La calculadora de billetes del
 * cobro y el conteo por denominación del arqueo (#9, mercado 2) usan
 * estas mismas: un cambio aquí cambia los dos sitios a la vez.
 */
import { n, m } from './numero';

/** Denominaciones en CUP, de menor a mayor (monedas de 1 y 5 incluidas). */
export const DENOMINACIONES = [1, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];

/** Conteo por denominación: cuántos billetes/monedas de cada valor. */
export type ConteoBilletes = Record<number, number | string>;

/**
 * Total contado a partir del conteo por denominación. Las cantidades
 * inválidas (texto, negativas, Infinity) cuentan como 0: el conteo
 * nunca rompe la suma ni produce un total absurdo.
 */
export function totalBilletes(conteo: ConteoBilletes | null | undefined): number {
  if (!conteo) return 0;
  return m(DENOMINACIONES.reduce((s, d) => s + d * Math.max(0, n(conteo[d]) || 0), 0));
}

/** ¿El conteo tiene al menos un billete/moneda? */
export function conteoVacio(conteo: ConteoBilletes | null | undefined): boolean {
  if (!conteo) return true;
  return !DENOMINACIONES.some((d) => n(conteo[d]) > 0);
}

/**
 * Limpia un conteo: solo denominaciones conocidas, solo cantidades
 * enteras ≥ 0 (lo demás se descarta, no se guarda basura en la BD).
 */
export function limpiarConteo(conteo: ConteoBilletes | null | undefined): Record<number, number> {
  const out: Record<number, number> = {};
  if (!conteo) return out;
  for (const d of DENOMINACIONES) {
    const c = Math.floor(n(conteo[d]) || 0);
    if (c > 0) out[d] = c;
  }
  return out;
}
