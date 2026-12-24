/**
 * Libro diario en ResumenesView (oleada 4: extraído de la vista, sin
 * cambio de comportamiento): balanza, balance general, diagnóstico y
 * últimos asientos, siguiendo el período del cuadre hasta que se
 * tocan sus fechas.
 */
import { ref, reactive, watch } from 'vue';
import { m } from '../../utils/numero';
import { EPSILON_DINERO } from '../../utils/dinero';
import { useCapitalStore } from '../../stores/useCapitalStore';
import { useCierresStore } from '../../stores/useCierresStore';
import { useCajaStore } from '../../stores/useCajaStore';
import { useLotesStore } from '../../stores/useLotesStore';
import { useFiadosStore } from '../../stores/useFiadosStore';
import {
  balanzaDeComprobacion,
  balanceGeneral,
  asientosEnPeriodo,
  CUENTAS,
  type Asiento,
  type BalanceGeneral,
} from '../../services/libroDiario';
import type { useCuadre } from '../../composables/useCuadre';

export function useLibroDiarioResumen(rep: ReturnType<typeof useCuadre>['rep']) {
  const capitalStore = useCapitalStore();
  const cajaStore = useCajaStore();
  const lotesStore = useLotesStore();
  const fiadosStore = useFiadosStore();

  // ===== LIBRO DIARIO =====
  const libroAbierto = ref(false);
  const cargandoLibro = ref(false);
  // El Libro Diario arranca en el período del cuadre y lo sigue
  // (2026-12-09, hallazgo 6) MIENTRAS no se toquen sus fechas: tocarlas
  // (o «Ver todo el historial») lo desengancha y su filtro queda
  // independiente, como dice el texto de la tarjeta y el Manual
  // (oleada 2: antes el texto decía «mismo período que el cuadre»
  // aunque el filtro ya fuera otro, y el watcher pisaba el filtro
  // manual al cambiar el cuadre). «Usar el período del cuadre» lo
  // vuelve a enganchar. `libroListo` evita que el watcher corra antes
  // de que los asientos estén cargados (el primer sync lo hace onMounted).
  const libroListo = ref(false);
  const libroSigueCuadre = ref(true);
  const libro = reactive({
    asientos: [] as Asiento[],
    filtroDesde: '',
    filtroHasta: '',
    asientosFiltrados: [] as Asiento[],
    balanza: [] as ReturnType<typeof balanzaDeComprobacion>,
    balanzaTotal: [] as ReturnType<typeof balanzaDeComprobacion>,
    // Balance general de TODO el historial (foto del momento) y su
    // versión acotada al filtro (M8): con filtro, el que se muestra es
    // el acotado; el diagnóstico siempre usa el del historial completo.
    bg: {
      caja: 0,
      inventario: 0,
      porCobrar: 0,
      totalActivo: 0,
      capital: 0,
      resultado: 0,
      sobrantes: 0,
      retirosGanancia: 0,
      fueraCaja: 0,
      totalPasivo: 0,
      totalPatrimonio: 0,
      cuadra: true,
    } as BalanceGeneral,
    bgFiltrado: {
      caja: 0,
      inventario: 0,
      porCobrar: 0,
      totalActivo: 0,
      capital: 0,
      resultado: 0,
      sobrantes: 0,
      retirosGanancia: 0,
      fueraCaja: 0,
      totalPasivo: 0,
      totalPatrimonio: 0,
      cuadra: true,
    } as BalanceGeneral,
    bgMostrado: {
      caja: 0,
      inventario: 0,
      porCobrar: 0,
      totalActivo: 0,
      capital: 0,
      resultado: 0,
      sobrantes: 0,
      retirosGanancia: 0,
      fueraCaja: 0,
      totalPasivo: 0,
      totalPatrimonio: 0,
      cuadra: true,
    } as BalanceGeneral,
    filtroActivo: false,
    totalDebe: 0,
    totalHaber: 0,
    balanceado: true,
    cajaLibro: 0,
    cajaSistema: 0,
    cajaOk: true,
    invLibro: 0,
    invSistema: 0,
    invOk: true,
    resultado: 0,
    acumuladas: 0,
    resOk: true,
    porCobrarLibro: 0,
    porCobrarFiados: 0,
    porCobrarOk: true,
    ultimos: [] as Asiento[],
  });

  function saldoDe(cuenta: string): number {
    const f = libro.balanzaTotal.find((x) => x.cuenta === cuenta);
    return f ? f.saldo : 0;
  }

  /** Asientos dentro del filtro por período (o todos si no hay filtro). */
  function asientosEnFiltro(): Asiento[] {
    return asientosEnPeriodo(libro.asientos, libro.filtroDesde || '', libro.filtroHasta || '');
  }

  function limpiarFiltroLibro() {
    libroSigueCuadre.value = false;
    libro.filtroDesde = '';
    libro.filtroHasta = '';
    refrescarLibro();
  }

  /** Tocar las fechas del libro lo desengancha del cuadre. */
  function alCambiarFiltroLibro() {
    libroSigueCuadre.value = false;
    refrescarLibro();
  }

  /** Volver a enganchar el libro al período del cuadre. */
  function seguirCuadreLibro() {
    libroSigueCuadre.value = true;
    libro.filtroDesde = rep.fechaInicio;
    libro.filtroHasta = rep.fechaFin;
    refrescarLibro();
  }

  // El Libro Diario sigue el período del cuadre (2026-12-09, hallazgo 6):
  // el filtro del libro se pone en el mismo rango que el cuadre al cambiar
  // de período, para que la balanza no siga mostrando todo el historial.
  // El filtro propio del libro sigue editable a mano (sus inputs solo
  // llaman a refrescarLibro) y «Ver todo el historial» lo vacía.
  watch(
    () => [rep.fechaInicio, rep.fechaFin],
    () => {
      if (!libroListo.value || !libroSigueCuadre.value) return;
      if (libro.filtroDesde !== rep.fechaInicio || libro.filtroHasta !== rep.fechaFin) {
        libro.filtroDesde = rep.fechaInicio;
        libro.filtroHasta = rep.fechaFin;
        refrescarLibro();
      }
    }
  );

  function refrescarLibro() {
    // La balanza y los últimos asientos siguen el filtro por período; el
    // balance general y el diagnóstico son de todo el historial (foto
    // del momento, no flujo del período) — salvo que el filtro esté
    // activo, en cuyo caso el balance que se MUESTRA es el acotado (M8).
    libro.asientosFiltrados = asientosEnFiltro();
    libro.filtroActivo = Boolean(libro.filtroDesde || libro.filtroHasta);
    libro.balanza = balanzaDeComprobacion(libro.asientosFiltrados);
    libro.balanzaTotal = balanzaDeComprobacion(libro.asientos);
    const bal = libro.balanza;
    libro.totalDebe = m(bal.reduce((s, f) => s + f.debe, 0));
    libro.totalHaber = m(bal.reduce((s, f) => s + f.haber, 0));
    libro.balanceado = Math.abs(libro.totalDebe - libro.totalHaber) < EPSILON_DINERO;

    // Balance general (estado de situación): identidad Σdeudores = Σacreedores
    libro.bg = balanceGeneral(libro.asientos);
    libro.bgFiltrado = balanceGeneral(libro.asientosFiltrados);
    libro.bgMostrado = libro.filtroActivo ? libro.bgFiltrado : libro.bg;

    // Diagnóstico: saldos del libro contra los cálculos del sistema
    libro.cajaLibro = saldoDe(CUENTAS.CAJA);
    libro.cajaSistema = cajaStore.saldoCaja;
    libro.cajaOk = Math.abs(libro.cajaLibro - libro.cajaSistema) < EPSILON_DINERO;

    libro.invLibro = saldoDe(CUENTAS.INVENTARIO);
    libro.invSistema = lotesStore.valorInventario;
    libro.invOk = Math.abs(libro.invLibro - libro.invSistema) < EPSILON_DINERO;

    // Resultado neto histórico según el libro: la MISMA regla que
    // balanceGeneral().resultado (ingresos − costo − gastos − mermas
    // − ajustes de caja; los sobrantes van aparte, frente 44). El
    // acumulado comparable resta los sobrantes que los cierres
    // anteriores a ese cambio ya sumaron en su ganancia fijada: sin
    // eso, un sobrante viejo vendido hoy dejaba un ≠ permanente.
    libro.resultado = libro.bg.resultado;
    libro.acumuladas = m(capitalStore.gananciasAcumuladas - useCierresStore().sumaSobrantesCierres);
    libro.resOk = Math.abs(libro.resultado - libro.acumuladas) < EPSILON_DINERO;

    // M9: por cobrar del libro contra la suma de saldoPendiente de los
    // fiados pendientes (misma definición que totalPorCobrar).
    libro.porCobrarLibro = saldoDe(CUENTAS.POR_COBRAR);
    libro.porCobrarFiados = fiadosStore.totalPorCobrar;
    libro.porCobrarOk = Math.abs(libro.porCobrarLibro - libro.porCobrarFiados) < EPSILON_DINERO;

    libro.ultimos = libro.asientosFiltrados.slice(-30).reverse();
  }

  return {
    libroAbierto,
    cargandoLibro,
    libroListo,
    libroSigueCuadre,
    libro,
    saldoDe,
    asientosEnFiltro,
    limpiarFiltroLibro,
    alCambiarFiltroLibro,
    seguirCuadreLibro,
    refrescarLibro,
  };
}
