/**
 * Comparar dos períodos lado a lado (oleada 2; extraído de
 * ResumenesView en la oleada 4, sin cambio de comportamiento).
 */
import { reactive, computed } from 'vue';
import { m } from '../../utils/numero';
import { hoyLocal, fechaLocalHaceDias, inicioMesActual, inicioAnioActual, mesAnteriorRango } from '../../utils/fecha';
import { variacionPct } from '../../services/comparacion';
import type { useCuadre } from '../../composables/useCuadre';

export function useCompararPeriodos(totalesRango: ReturnType<typeof useCuadre>['totalesRango']) {
  // ===== COMPARAR DOS PERÍODOS (oleada 2) =====
  interface PeriodoComparacion {
    atajo: string;
    inicio: string;
    fin: string;
  }
  // Por defecto: mes actual contra mes anterior (la comparación más pedida).
  const cmpA = reactive<PeriodoComparacion>({ atajo: 'mes', inicio: inicioMesActual(), fin: hoyLocal() });
  const cmpB = reactive<PeriodoComparacion>({
    atajo: 'mes-ant',
    inicio: mesAnteriorRango().inicio,
    fin: mesAnteriorRango().fin,
  });

  function aplicarAtajoComparacion(p: PeriodoComparacion) {
    if (p.atajo === 'hoy') {
      p.inicio = p.fin = hoyLocal();
    } else if (p.atajo === 'semana') {
      p.inicio = fechaLocalHaceDias(7);
      p.fin = hoyLocal();
    } else if (p.atajo === 'mes') {
      p.inicio = inicioMesActual();
      p.fin = hoyLocal();
    } else if (p.atajo === 'mes-ant') {
      const rango = mesAnteriorRango();
      p.inicio = rango.inicio;
      p.fin = rango.fin;
    } else if (p.atajo === 'anio') {
      p.inicio = inicioAnioActual();
      p.fin = hoyLocal();
    }
    // 'manual': las fechas quedan como están y se editan a mano.
  }

  const comparacion = computed(() => {
    const a = totalesRango(cmpA.inicio, cmpA.fin);
    const b = totalesRango(cmpB.inicio, cmpB.fin);
    if (!a || !b) return null;
    const fila = (concepto: string, va: number, vb: number, esCantidad = false) => ({
      concepto,
      a: va,
      b: vb,
      diferencia: m(va - vb),
      pct: variacionPct(va, vb),
      esCantidad,
    });
    return [
      fila('Ventas', a.ventas, b.ventas),
      fila('Nº de ventas', a.numVentas, b.numVentas, true),
      fila('Costo de lo vendido', a.costo, b.costo),
      fila('Ganancia bruta', a.bruta, b.bruta),
      fila('Gastos', a.gastos, b.gastos),
      fila('Mermas', a.mermas, b.mermas),
      fila('Ganancia neta', a.ganancia, b.ganancia),
    ];
  });

  return { cmpA, cmpB, comparacion, aplicarAtajoComparacion };
}
