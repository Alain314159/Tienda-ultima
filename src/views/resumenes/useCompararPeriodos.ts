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
    // buenoSiSube (Z09-62): subir gastos/mermas/costo/diferencias no
    // es verde. Las filas de arqueo/diferencias/otros ajustes
    // (Z09-61) hacen que la neta se pueda rehacer a mano:
    // neta = bruta − gastos − mermas + arqueo − diferencias + otros.
    // «Otros» es el resto exacto del aporte de ajustes (compensatorios
    // de correcciones) que no es merma; solo sale si no es cero.
    const otros = (t: typeof a) =>
      m(t.ganancia - (t.bruta - t.gastos - t.mermas + t.ajustesArqueo - t.diferenciasCobro));
    const fila = (concepto: string, va: number, vb: number, buenoSiSube = true, esCantidad = false) => ({
      concepto,
      a: va,
      b: vb,
      diferencia: m(va - vb),
      pct: variacionPct(va, vb),
      esCantidad,
      buenoSiSube,
    });
    const filas = [
      fila('Ventas', a.ventas, b.ventas),
      fila('Nº de ventas', a.numVentas, b.numVentas, true, true),
      fila('Costo de lo vendido', a.costo, b.costo, false),
      fila('Ganancia bruta', a.bruta, b.bruta),
      fila('Gastos', a.gastos, b.gastos, false),
      fila('Mermas', a.mermas, b.mermas, false),
      fila('Ajustes de arqueo', a.ajustesArqueo, b.ajustesArqueo),
      fila('Diferencias de cobro (no entraron a caja)', a.diferenciasCobro, b.diferenciasCobro, false),
    ];
    if (otros(a) !== 0 || otros(b) !== 0) filas.push(fila('Otros ajustes de inventario', otros(a), otros(b)));
    filas.push(fila('Ganancia neta', a.ganancia, b.ganancia));
    return filas;
  });

  return { cmpA, cmpB, comparacion, aplicarAtajoComparacion };
}
