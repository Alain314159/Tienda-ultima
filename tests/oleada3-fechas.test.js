/**
 * Oleada 3 (punto 13): helpers de calendario de utils/fecha que
 * sustituyen los `new Date()` crudos de gráficos e insights.
 * Equivalencia exacta con la construcción anterior, incluidos los
 * bordes de mes/año y el fin de mes sin milisegundos de insights.
 */
import { describe, it, expect } from 'vitest';
import {
  desplazarDias,
  inicioDiaDe,
  finDiaDe,
  inicioMesRelativo,
  finMesRelativo,
  claveDiaLocal,
  diaSemanaLocal,
  diasEnMesDe,
} from '../src/utils/fecha';

describe('oleada 3 — helpers de calendario (gráficos/insights sin new Date crudo)', () => {
  const base = new Date(2026, 11, 15, 13, 30, 45, 123); // 15 dic 2026 local

  it('desplazarDias conserva la hora, cruza mes/año y no muta el original', () => {
    expect(desplazarDias(base, -13)).toEqual(new Date(2026, 11, 2, 13, 30, 45, 123));
    expect(desplazarDias(base, 20)).toEqual(new Date(2027, 0, 4, 13, 30, 45, 123));
    expect(base).toEqual(new Date(2026, 11, 15, 13, 30, 45, 123));
  });

  it('inicioDiaDe / finDiaDe son la medianoche y el último instante local', () => {
    expect(inicioDiaDe(base)).toEqual(new Date(2026, 11, 15, 0, 0, 0, 0));
    expect(finDiaDe(base)).toEqual(new Date(2026, 11, 15, 23, 59, 59, 999));
    expect(base.getHours()).toBe(13);
  });

  it('inicioMesRelativo / finMesRelativo coinciden con los buckets de gráficos', () => {
    expect(inicioMesRelativo(base, 0)).toEqual(new Date(2026, 11, 1, 0, 0, 0, 0));
    expect(inicioMesRelativo(base, -5)).toEqual(new Date(2026, 6, 1, 0, 0, 0, 0));
    expect(finMesRelativo(base, 0)).toEqual(new Date(2026, 11, 31, 23, 59, 59, 999));
    // Febrero bisiesto y no bisiesto.
    expect(finMesRelativo(new Date(2028, 1, 10), 0)).toEqual(new Date(2028, 1, 29, 23, 59, 59, 999));
    expect(finMesRelativo(new Date(2026, 1, 10), 0)).toEqual(new Date(2026, 1, 28, 23, 59, 59, 999));
  });

  it('finMesRelativo sin milisegundos reproduce el límite de insights (23:59:59.000)', () => {
    expect(finMesRelativo(base, -1, false)).toEqual(new Date(2026, 10, 30, 23, 59, 59, 0));
  });

  it('claveDiaLocal / diaSemanaLocal / diasEnMesDe', () => {
    const ts = new Date(2026, 11, 15, 10, 0).getTime(); // martes
    expect(claveDiaLocal(ts)).toBe(new Date(ts).toDateString());
    expect(diaSemanaLocal(ts)).toBe(2);
    expect(diasEnMesDe(base)).toBe(31);
    expect(diasEnMesDe(new Date(2028, 1, 1))).toBe(29);
    expect(diasEnMesDe(new Date(2026, 3, 1))).toBe(30);
  });

  it('la semana de insights: anterior termina 1 ms antes de que empiece la actual', () => {
    const semanaActualI = inicioDiaDe(desplazarDias(base, -6)).getTime();
    const semanaAnteriorI = inicioDiaDe(desplazarDias(base, -13)).getTime();
    expect(new Date(semanaAnteriorI)).toEqual(new Date(2026, 11, 2, 0, 0, 0, 0));
    expect(new Date(semanaActualI)).toEqual(new Date(2026, 11, 9, 0, 0, 0, 0));
  });
});
