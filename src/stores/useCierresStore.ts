/**
 * Store de Cierres de Período
 * Gestiona cierres contables y cálculos de período
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Cierre } from '../types';
import { diferenciaCobroDeVenta, devolucionesVenta, estadoFiadoDe, saldoPendienteDe, sumaDevoluciones } from '../types';
import { n, m } from '../utils/numero';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { useVentasStore } from './useVentasStore';
import { useGastosStore } from './useGastosStore';
import { useLotesStore } from './useLotesStore';
import { useConfigStore } from './useConfigStore';
import { useComprasStore } from './useComprasStore';
import { useAjustesStore } from './useAjustesStore';
import { useCajaStore } from './useCajaStore';
import { diasEntre, fmtFecha } from '../utils/formato';
import { inicioDiaLocal, crearEnPeriodo, fechaMs, ahoraISO } from '../utils/fecha';
import { esVentaTardiaSinContar } from '../services/conflictos';
import { sumaAporteAjustes } from '../services/aporteAjustes';
import { compararPeriodos, type ComparacionPeriodo } from '../services/comparacion';
import { resumenCierreDia, type PresenciaCierre, type ResumenCierreDia } from '../services/cierreDia';
import { crearRegistroCargas } from './cargaPerezosa';
import { cargaInicioFallida } from './cargaInicio';
import { agregadoVigente, agregadosArranque } from './agregadosArranque';
import {
  cierreCuentaEnGanancia,
  esCierreVigente,
  idsCierresEnConflictoSolape,
  componenteSolape,
  avancePeriodoSinHueco,
  rangoMsCierre,
  sumaGananciaCierresDe,
  ultimoCierreVigente,
} from '../services/cierres';

/**
 * Ajustes de arqueo del período según useCajaStore, con el tipo de
 * retorno explícito. Sin él, el computed de cierres que lo lee cerraría
 * un ciclo de inferencia de tipos (cierres → caja → capital → cierres)
 * y vue-tsc colapsaba los tres stores a `any`: la anotación rompe el
 * ciclo, igual que la llamada perezosa dentro de cerrarPeriodo().
 */
function ajustesArqueoDelPeriodo(): number {
  return useCajaStore().ajustesArqueoPeriodo;
}

export const useCierresStore = defineStore('cierres', () => {
  // ===== STORES DEPENDIENTES =====
  // C-P2 (lote r14): NINGÚN store se instancia en el setup. Cada getter
  // y cada acción llama a useXStore() dentro, donde lo usa (patrón lazy
  // de la skill pinia y de useTurnosStore). useCajaStore ya era lazy
  // (ver ajustesArqueoDelPeriodo y cerrarPeriodo); ahora ventas, gastos,
  // lotes, config, compras y ajustes también lo son.
  // NOTA: useCajaStore NO se instancia a nivel de setup: capital → cierres →
  // caja → capital crearía un ciclo de inicialización. Se usa lazy dentro de
  // cerrarPeriodo(), cuando todos los stores ya están creados.

  // ===== ESTADO =====
  const cierres = ref<Cierre[]>([]);
  const _cerrando = ref(false);

  const cargas = crearRegistroCargas({ cierres: cargarCierres });

  // ===== GETTERS =====

  /**
   * Sobrantes de inventario del período: ajustes de entrada
   * valorados desde su lote origen (compraId 'aj-<idAjuste>'), la
   * misma valoración que el libro diario (ver generarAsientos §8).
   * Sin lote origen el valor es 0, igual que en el libro. Es dato
   * informativo (frente 44): NO suma en la ganancia del período,
   * porque la mercancía que apareció no es ganancia hasta venderla.
   */
  const sobrantesPeriodo = computed<number>(() => {
    const enPeriodoActual = crearEnPeriodo(useConfigStore().periodoInicio);
    // Sin ajustes en memoria, el agregado trae los ids de sobrantes del
    // período; la valoración sigue saliendo del lote origen (lotes sí
    // se carga entero al arrancar).
    const ajustesStore = useAjustesStore();
    if (!ajustesStore.cargado && ajustesStore.ajustes.length === 0) {
      const a = agregadoVigente(useConfigStore().periodoInicio);
      if (!a) return agregadosArranque.value ? 0 : m(0);
      return m(
        a.ajustes.sobrantesPeriodoIds.reduce((s, id) => {
          const lote = useLotesStore().lotes.find((l) => l.compraId === 'aj-' + id);
          return s + (lote ? n(lote.cantidadInicial) * n(lote.costo) : 0);
        }, 0)
      );
    }
    return m(
      ajustesStore.ajustes
        .filter((a) => n(a.cantidad) > 0 && enPeriodoActual(a.fecha))
        .reduce((s, a) => {
          const lote = useLotesStore().lotes.find((l) => l.compraId === 'aj-' + a.id);
          return s + (lote ? n(lote.cantidadInicial) * n(lote.costo) : 0);
        }, 0)
    );
  });

  /**
   * Ajustes de arqueo del período (lote C1/E10): sobrantes de caja (+)
   * y faltantes (−). Lazy: useCajaStore NO se instancia en el setup
   * (capital → cierres → caja → capital crearía un ciclo de
   * inicialización); la llamada ocurre al evaluar el computed, con
   * todos los stores ya creados (mismo patrón que cerrarPeriodo).
   */
  const ajustesArqueoPeriodo = computed<number>(() => ajustesArqueoDelPeriodo());

  /**
   * Ganancia neta del período actual.
   * UNA SOLA REGLA, coherente con el resultado del balance general
   * del libro diario: bruta − gastos − mermas + ajustes de arqueo −
   * diferencias de cobro (falta confirmada, Ajustes de caja en el
   * libro; sin restarlas la ganancia disponible incluía dinero que
   * no entró). Los sobrantes de inventario NO suman (frente 44): al
   * vender esa mercancía la bruta ya trae precio − costo, y sumarlos
   * al entrar adelantaba ganancia retirable sin vender nada. Los
   * retiros de ganancia NO se restan aquí: son distribuciones del
   * beneficio (no gastos) y ya los descuenta gananciaDisponible en
   * useCapitalStore; restarlos aquí sería doble conteo.
   */
  /**
   * Aporte de los ajustes del período a la ganancia: mermas en
   * negativo, sobrantes 0 (frente 44) y compensatorios de correcciones
   * de período cerrado con su aporteGanancia declarado. Sin ajustes
   * en memoria manda el agregado de arranque, calculado con la misma
   * regla.
   */
  const aporteAjustesPeriodo = computed<number>(() => {
    const ajustesStore = useAjustesStore();
    if (!ajustesStore.cargado && ajustesStore.ajustes.length === 0) {
      const a = agregadoVigente(useConfigStore().periodoInicio);
      if (a) return a.ajustes.aporteAjustesPeriodo;
      if (agregadosArranque.value) return 0;
    }
    return sumaAporteAjustes(
      ajustesStore.ajustes,
      useLotesStore().lotes,
      crearEnPeriodo(useConfigStore().periodoInicio)
    );
  });

  const gananciaNetaPeriodo = computed<number>(() => {
    const bruta = useVentasStore().gananciaBrutaPeriodo;
    const gastos = useGastosStore().gastosOpPeriodo;
    const diferencias = useVentasStore().diferenciasCobroPeriodo;
    return m(bruta - gastos + aporteAjustesPeriodo.value + ajustesArqueoPeriodo.value - diferencias);
  });

  /**
   * Ventas del período actual
   */
  const ventasPeriodo = computed(() => {
    return useVentasStore().ventasPeriodo;
  });

  /**
   * Compras del período actual (no anuladas)
   */
  const comprasPeriodo = computed(() => {
    return useComprasStore().comprasPeriodo;
  });

  /**
   * Margen del período
   */
  const margenPeriodo = computed(() => {
    return ventasPeriodo.value > 0 ? ((gananciaNetaPeriodo.value / ventasPeriodo.value) * 100).toFixed(2) : '0.00';
  });

  /**
   * Cierres ordenados por fecha
   */
  const cierresOrdenados = computed(() => {
    // Pre-parseo a timestamp (P2-B, 4.2): el comparador hacía
    // `new Date()` por comparación (O(n log n) parseos).
    return cierres.value
      .map((c) => ({ c, ts: fechaMs(c.fecha || c.fechaCierre || '') }))
      .sort((a, b) => b.ts - a.ts)
      .map((x) => x.c);
  });

  /**
   * Último cierre VIGENTE (oleada 2): un cierre deshecho o descartado
   * por solape no es el último, su período no está cerrado por él.
   */
  const ultimoCierre = computed(() => {
    if (!cargas.cierres.cargado.value && cierres.value.length === 0) {
      const a = agregadoVigente();
      if (a) return a.cierres.ultimo;
    }
    return ultimoCierreVigente(cierres.value);
  });

  /**
   * Cierres vigentes en conflicto de solape (dos teléfonos cerraron el
   * mismo período): ninguno suma hasta que el dueño elige uno.
   */
  const cierresEnConflictoSolape = computed<Cierre[]>(() => {
    const ids = idsCierresEnConflictoSolape(cierres.value);
    return cierresOrdenados.value.filter((c) => ids.has(c.id));
  });

  /**
   * Suma de ganancias de los cierres que cuentan (agregado si no
   * cargaron): fuera deshechos, descartados y solapados sin elegir,
   * para que la ganancia nunca se duplique (services/cierres.ts).
   */
  const sumaGananciaCierres = computed<number>(() =>
    cargas.cierres.cargado.value || cierres.value.length > 0
      ? sumaGananciaCierresDe(cierres.value)
      : (agregadoVigente()?.cierres.sumaGanancia ?? 0)
  );

  /**
   * Comparación del período actual con el anterior (#16): ventas y
   * ganancia neta contra el último cierre. Sin cierres aún, null: no
   * hay período anterior contra qué comparar.
   */
  /**
   * Sobrantes que los cierres vigentes anteriores al frente 44 ya
   * sumaron en su ganancia fijada. Solo lo usa el diagnóstico del
   * libro (resultado sin sobrantes contra acumulado comparable): los
   * cierres nuevos llevan `sobrantesEnGanancia: false` y no cuentan.
   */
  const sumaSobrantesCierres = computed<number>(() => {
    // Misma regla que la ganancia: un cierre en conflicto de solape
    // (dos teléfonos cerraron el mismo período) no suma tampoco sus
    // sobrantes hasta que el dueño elige; si no, el diagnóstico del
    // libro contaba el sobrante dos veces.
    const enConflicto = idsCierresEnConflictoSolape(cierres.value);
    return m(
      cierres.value
        .filter((c) => cierreCuentaEnGanancia(c, enConflicto) && c.sobrantesEnGanancia !== false)
        .reduce((s, c) => s + n(c.sobrantes), 0)
    );
  });

  const comparacionPeriodoAnterior = computed<ComparacionPeriodo | null>(() => {
    const anterior = ultimoCierre.value;
    if (!anterior) return null;
    return compararPeriodos(
      { ventas: ventasPeriodo.value, ganancia: gananciaNetaPeriodo.value },
      { ventas: n(anterior.ventas ?? 0), ganancia: n(anterior.ganancia ?? 0), periodo: anterior.periodo }
    );
  });

  /**
   * Días desde el último cierre
   */
  const diasDesdeUltimoCierre = computed(() => {
    if (!ultimoCierre.value) return 0;
    return diasEntre(ultimoCierre.value.fecha, ahoraISO());
  });

  // ===== ACCIONES =====

  // Carga perezosa (4.8): la vista asegura la tabla al entrar; el arranque
  // solo la carga si forma parte del conjunto de inicio (ver recarga.ts).

  /**
   * Carga los cierres desde IndexedDB
   */
  async function cargarCierres() {
    const configStore = useConfigStore();
    try {
      cierres.value = await db.cierres.toArray();
      cargas.cierres.marcarCargado();
    } catch (e) {
      console.error('Error cargando cierres:', e);
      throw e;
    }
    // Migración one-shot para BDs creadas antes de la normalización: sin
    // cierres, el período inicial debe arrancar a medianoche local del día
    // de alta (con la hora exacta de instalación, los registros de ese día
    // con fecha local-mediodía quedaban fuera de los totales). Con cierres,
    // periodoInicio es el momento exacto del último cierre y NO se toca.
    if (cierres.value.length === 0 && configStore.cfg.periodoInicio) {
      const norm = inicioDiaLocal(configStore.cfg.periodoInicio);
      if (fechaMs(configStore.cfg.periodoInicio) !== norm.getTime()) {
        configStore.actualizarCfg({ periodoInicio: norm.toISOString() });
        void configStore.guardarCfg();
      }
    } else if (cierres.value.length > 0) {
      await reconciliarPeriodoConCierres();
    }
  }

  /**
   * Deja `periodoInicio` y los sellos de ventas coherentes con los
   * cierres que hay en la BD (propios o llegados por sync/respaldo).
   * Corre al cargar cierres: tras cada sincronización los stores se
   * recargan y en el arranque. Idempotente: aplicarla dos veces no
   * cambia nada la segunda.
   *
   * - W-E1: un cierre vigente remoto avanza el período local a su fin
   *   (antes el otro teléfono seguía contando el mismo período abierto
   *   y la ganancia se duplicaba).
   * - Deshecho remoto (oleada 2): si el período local había avanzado
   *   justo hasta el fin de un cierre que ahora viene deshecho y no
   *   hay un cierre vigente posterior que lo sostenga, el período
   *   retrocede a donde empezaba ese cierre y se limpian sus sellos
   *   (las tardías que contó vuelven a estar pendientes). Si aquí ya
   *   se cerró otro período encima, no se retrocede nada: el deshecho
   *   simplemente deja de sumar y la salida es deshacer en orden.
   * - Descartado por solape remoto: las ventas selladas por el
   *   perdedor pasan al ganador si caen en su rango; si no, quedan sin
   *   sello y cuentan en el período abierto (o como tardías).
   */
  async function reconciliarPeriodoConCierres() {
    const configStore = useConfigStore();
    const inicioIso = configStore.cfg.periodoInicio;
    const inicioMs = fechaMs(inicioIso);
    if (!inicioMs) return;
    const vigentes = cierres.value.filter(esCierreVigente);
    const deshechos = cierres.value.filter((c) => c.deshechoEn);
    const descartados = cierres.value.filter((c) => c.descartadoPorSolape && !c.deshechoEn);

    let nuevoInicioIso = inicioIso;
    // P2-4: avanzar solo por cierres contiguos desde el inicio
    // actual; saltar al fin más lejano cruzaba huecos sin cerrar y su
    // ganancia dejaba de contar en ningún sitio.
    const avance = avancePeriodoSinHueco(vigentes, inicioMs);
    if (avance && avance.ms > inicioMs) {
      nuevoInicioIso = avance.iso;
    } else {
      // Retroceso solo si el inicio actual ES el fin de un deshecho:
      // es la evidencia de que este teléfono avanzó por ese cierre.
      const deshechoQueAvanzó = deshechos
        .filter((c) => fechaMs(c.periodoFin || c.fecha || '') === inicioMs)
        .sort((a, b) => fechaMs(b.periodoInicio || '') - fechaMs(a.periodoInicio || ''))[0];
      const hayVigentePosterior = vigentes.some((c) => fechaMs(c.periodoFin || c.fecha || '') >= inicioMs);
      if (deshechoQueAvanzó && !hayVigentePosterior && deshechoQueAvanzó.periodoInicio) {
        const iniDeshechoMs = fechaMs(deshechoQueAvanzó.periodoInicio);
        const avanceTrasDeshacer = avancePeriodoSinHueco(vigentes, iniDeshechoMs);
        nuevoInicioIso =
          avanceTrasDeshacer && avanceTrasDeshacer.ms > iniDeshechoMs
            ? avanceTrasDeshacer.iso
            : deshechoQueAvanzó.periodoInicio;
      }
    }
    const nuevoInicioMs = fechaMs(nuevoInicioIso);

    // Sellos a limpiar/reestampar. Solo se leen ventas si hay algún
    // deshecho o descartado: el camino normal no paga la lectura.
    const idsDeshechos = new Set(deshechos.map((c) => c.id));
    const ganadorPorDescartado = new Map(descartados.map((c) => [c.id, c.descartadoPorSolape as string]));
    const ventasATocar: { id: string; cambios: Record<string, unknown> }[] = [];
    if (idsDeshechos.size > 0 || ganadorPorDescartado.size > 0) {
      const ventas = await db.ventas.toArray();
      for (const v of ventas) {
        const sello = v.contadaEnCierre || v.tardiaContadaEnCierre || null;
        if (!sello) continue;
        if (idsDeshechos.has(sello)) {
          const eraTardia = v.tardiaContadaEnCierre === sello;
          ventasATocar.push({
            id: v.id,
            cambios: {
              contadaEnCierre: v.contadaEnCierre === sello ? null : v.contadaEnCierre,
              tardiaContadaEnCierre: eraTardia ? null : v.tardiaContadaEnCierre,
              // La tardía vuelve a estar pendiente si su fecha sigue
              // en historia cerrada; si el período reabierto ya la
              // incluye por fecha, cuenta normal sin marca.
              estadoConflicto:
                eraTardia && !v.resolucionConflicto && fechaMs(v.fecha) < nuevoInicioMs
                  ? 'fuera-periodo'
                  : v.estadoConflicto,
            },
          });
        } else if (ganadorPorDescartado.has(sello)) {
          const ganador = cierres.value.find((c) => c.id === ganadorPorDescartado.get(sello));
          const rango = ganador ? rangoMsCierre(ganador) : null;
          const fMs = fechaMs(v.fecha);
          const enGanador = Boolean(rango && fMs >= rango.iniMs && fMs <= rango.finMs);
          ventasATocar.push({
            id: v.id,
            cambios: enGanador
              ? {
                  contadaEnCierre: ganador?.id,
                  tardiaContadaEnCierre: v.tardiaContadaEnCierre === sello ? ganador?.id : v.tardiaContadaEnCierre,
                }
              : {
                  contadaEnCierre: v.contadaEnCierre === sello ? null : v.contadaEnCierre,
                  tardiaContadaEnCierre: v.tardiaContadaEnCierre === sello ? null : v.tardiaContadaEnCierre,
                  estadoConflicto: !v.resolucionConflicto && fMs < nuevoInicioMs ? 'fuera-periodo' : v.estadoConflicto,
                },
          });
        }
      }
    }

    if (nuevoInicioIso === inicioIso && ventasATocar.length === 0) return;
    await configStore.asegurarPinHasheado();
    await db.transaction('rw', [db.ventas, db.config, db.cambios], async () => {
      for (const t of ventasATocar) {
        const v = await db.ventas.get(t.id);
        if (v) await P(db.ventas, { ...v, ...t.cambios });
      }
      if (nuevoInicioIso !== inicioIso) {
        await configStore.guardarCfgEnTx({ ...configStore.cfg, periodoInicio: nuevoInicioIso });
      }
    });
    if (nuevoInicioIso !== inicioIso) configStore.cfg.periodoInicio = nuevoInicioIso;
    if (ventasATocar.length > 0) {
      const ventasStore = useVentasStore();
      if (ventasStore.cargado) await ventasStore.cargarVentas();
    }
  }

  /**
   * Cierra el período actual
   *
   * M7 (lote C2): con un turno abierto, cerrar el período lo deja fuera
   * del historial del período (su cuadre queda a medias): se BLOQUEA
   * salvo confirmación explícita (`turnoAbiertoConfirmado`). La vista ya
   * avisaba con un cartel, pero el store no frenaba nada.
   */
  /**
   * Deja en memoria TODAS las tablas que lee el snapshot, frescas de
   * la BD (frente 17 pieza 1, reforzado en oleada 2): si la tabla ya
   * cargó alguna vez se RELEE, porque otra pestaña o una sync pudo
   * escribir después y cerrar desde memoria vieja congelaría una
   * ganancia parcial en silencio. Solo se respeta la memoria sin
   * releer cuando la tabla nunca cargó y ya trae filas (datos puestos
   * por otra vía en esta sesión; releerlos desde una BD que aún no los
   * tiene los perdería). Si la carga de inicio falló o una relectura
   * rechaza, no se cierra.
   */
  async function asegurarDatosCierre() {
    if (cargaInicioFallida()) {
      throw new Error(
        'No se pudo cargar todo: reintenta la carga desde el aviso de arriba antes de cerrar el período, para no congelar números incompletos.'
      );
    }
    const ventasStore = useVentasStore();
    const comprasStore = useComprasStore();
    const gastosStore = useGastosStore();
    const ajustesStore = useAjustesStore();
    const lotesStore = useLotesStore();
    const cajaStore = useCajaStore();
    const releer = (cargado: boolean, filas: number, cargar: () => Promise<void>) =>
      cargado || filas === 0 ? cargar() : Promise.resolve();
    await Promise.all([
      releer(ventasStore.cargado, ventasStore.ventas.length, ventasStore.cargarVentas),
      releer(comprasStore.cargado, comprasStore.compras.length, comprasStore.cargarCompras),
      releer(gastosStore.cargado, gastosStore.gastos.length, gastosStore.cargarGastos),
      releer(ajustesStore.cargado, ajustesStore.ajustes.length, ajustesStore.cargarAjustes),
      releer(lotesStore.cargado, lotesStore.lotes.length, lotesStore.cargarLotes),
      releer(cajaStore.movCajaCargado, cajaStore.movCaja.length, cajaStore.cargarMovCaja),
    ]);
    // Capital/retiros/socios alimentan cajaFinal: misma relectura,
    // perezosa para no crear el ciclo capital → cierres → capital.
    const { useCapitalStore } = await import('./useCapitalStore');
    const { useSociosStore } = await import('./useSociosStore');
    const capitalStore = useCapitalStore();
    const sociosStore = useSociosStore();
    await Promise.all([
      releer(capitalStore.cargas.capital.cargado, capitalStore.capital.length, capitalStore.cargarCapital),
      releer(capitalStore.cargas.retiros.cargado, capitalStore.retiros.length, capitalStore.cargarRetiros),
      releer(sociosStore.cargas.socios.cargado, sociosStore.socios.length, sociosStore.cargarSocios),
    ]);
  }

  /** Cifras que se congelarían al cerrar ahora (para el diálogo). */
  interface FotoCierre {
    periodoInicio: string;
    ventas: number;
    numVentas: number;
    compras: number;
    cogs: number;
    gananciaBruta: number;
    gastos: number;
    mermas: number;
    sobrantes: number;
    aporteAjustes: number;
    ajustesArqueo: number;
    diferenciasCobro: number;
    ganancia: number;
  }

  /**
   * Calcula la foto del cierre desde la memoria ya asegurada. La usa
   * el diálogo de confirmación (prepararCierre) y el cierre mismo:
   * las cifras que el dueño confirma son las que se congelan, y si
   * algo se mueve entre el diálogo y el toque final, cerrarPeriodo
   * lo detecta contra esta foto y avisa en vez de congelar otra cosa.
   */
  function calcularFotoCierre(ini: string, f: string): FotoCierre & { ventasRangoIds: string[] } {
    const ventasStore = useVentasStore();
    const comprasStore = useComprasStore();
    const gastosStore = useGastosStore();
    const ajustesStore = useAjustesStore();
    const lotesStore = useLotesStore();
    const cajaStore = useCajaStore();
    const enRango = crearEnPeriodo(ini, f);
    // Lote A8: las ventas tardías cuentan en ESTE cierre aunque su
    // fecha sea anterior a `ini` (ver esVentaTardiaSinContar).
    const ventasRango = ventasStore.ventas.filter(
      (v) => !v.anulada && (enRango(v.fecha) || esVentaTardiaSinContar(v, ini))
    );
    const comprasRango = comprasStore.compras.filter((c) => !c.anulada && enRango(c.fecha));
    const gastosRango = gastosStore.gastos.filter((g) => enRango(g.fecha));
    const mermasRango = ajustesStore.ajustes.filter((a) => a.cantidad < 0 && enRango(a.fecha));
    // Devoluciones fechadas en el rango netean ventas y COGS (la
    // corrección cuenta en el período en que se devuelve, también si
    // la venta era de un período cerrado). COGS original de las
    // ventas del rango = ítems que quedan + costo ya devuelto.
    const devRango = sumaDevoluciones(ventasStore.ventas, enRango);
    const totVentas = m(ventasRango.reduce((s, v) => s + n(v.total), 0) - devRango.total);
    const cogs = m(
      ventasRango.reduce(
        (s, v) =>
          s +
          v.items.reduce((ss, it) => ss + (it.anulado ? 0 : n(it.costo)), 0) +
          devolucionesVenta(v).reduce((ss, d) => ss + n(d.costoDevuelto), 0),
        0
      ) - devRango.costo
    );
    const bruta = m(totVentas - cogs);
    const totGastos = m(gastosRango.reduce((s, g) => s + n(g.monto), 0));
    const totMermas = m(mermasRango.reduce((s, a) => s + n(a.costoPerdida), 0));
    const sobrantesRango = ajustesStore.ajustes.filter((a) => n(a.cantidad) > 0 && enRango(a.fecha));
    const totSobrantes = m(
      sobrantesRango.reduce((s, a) => {
        const lote = lotesStore.lotes.find((l) => l.compraId === 'aj-' + a.id);
        return s + (lote ? n(lote.cantidadInicial) * n(lote.costo) : 0);
      }, 0)
    );
    const totAjustesArqueo = m(
      cajaStore.movCaja
        .filter((x) => enRango(x.fecha) && (x.concepto || '').startsWith('Ajuste por arqueo'))
        .reduce((s, x) => s + (x.tipo === 'ingreso' ? n(x.monto) : -n(x.monto)), 0)
    );
    const totDiferencias = m(
      ventasRango.reduce((s, v) => s + diferenciaCobroDeVenta(v), 0) - devRango.diferenciaExtinguida
    );
    const aporteAjustes = sumaAporteAjustes(ajustesStore.ajustes, lotesStore.lotes, enRango);
    return {
      periodoInicio: ini,
      ventas: totVentas,
      numVentas: ventasRango.length,
      compras: m(comprasRango.reduce((s, c) => s + n(c.total), 0)),
      cogs,
      gananciaBruta: bruta,
      gastos: totGastos,
      mermas: totMermas,
      sobrantes: totSobrantes,
      aporteAjustes,
      ajustesArqueo: totAjustesArqueo,
      diferenciasCobro: totDiferencias,
      ganancia: m(bruta - totGastos + aporteAjustes + totAjustesArqueo - totDiferencias),
      ventasRangoIds: ventasRango.map((v) => v.id),
    };
  }

  /**
   * Foto previa del cierre con datos frescos, para mostrar las cifras
   * exactas en el diálogo de confirmación. No escribe nada.
   */
  async function prepararCierre(): Promise<FotoCierre> {
    await asegurarDatosCierre();
    const ini = useConfigStore().periodoInicio;
    if (!fechaMs(ini)) throw new Error('periodoInicio inválido');
    const { ventasRangoIds: _ids, ...foto } = calcularFotoCierre(ini, ahoraISO());
    return foto;
  }

  async function cerrarPeriodo(opciones?: { turnoAbiertoConfirmado?: boolean; fotoEsperada?: FotoCierre }) {
    if (_cerrando.value) return;

    _cerrando.value = true;

    // C-P2: stores dependientes, perezosos al inicio de la acción.
    const configStore = useConfigStore();
    const ventasStore = useVentasStore();
    const lotesStore = useLotesStore();

    try {
      await asegurarDatosCierre();

      // M7: turno abierto como guarda del cierre. Se lee de la tabla
      // (dormir de verdad, ADR-0015: el store de turnos es un chunk
      // dormido fuera del precache y cerrar el período no puede
      // depender de descargarlo; la tabla además es la verdad fresca
      // si otra pestaña abrió el turno).
      const turnoAbierto = (await db.turnos.where('estado').equals('abierto').first()) ?? null;
      if (turnoAbierto && !opciones?.turnoAbiertoConfirmado) {
        throw new Error(
          'Hay un turno abierto (' +
            (turnoAbierto.vendedor || 'sin nombre') +
            '). Ciérralo antes de cerrar el período, o confirma que quieres cerrar el período con el turno abierto.'
        );
      }

      // Filtros del período: desde el MOMENTO EXACTO de periodoInicio
      // (tras un cierre, un registro de ese día pero anterior al cierre
      // pertenece al período cerrado; el primer período ya viene
      // normalizado a medianoche local, así que ahí coincide).
      // periodoInicio es un ISO EXACTO y se preserva tal cual (contrato
      // testeado: el cierre guarda el ISO que había); la normalización a
      // día aplica solo al filtrar. `f` es el instante de cierre. Sin
      // `new Date()` crudos (P2-B, 4.2): los límites van pre-parseados
      // por crearEnPeriodo y los ISO se guardan como cadenas.
      const ini = configStore.periodoInicio;
      if (!fechaMs(ini)) throw new Error('periodoInicio inválido');
      const f = ahoraISO();

      // W-E1 + oleada 2: rechazar si ya existe un cierre VIGENTE cuyo
      // rango solape [periodoInicio, ahora]. Sin esto, el teléfono B
      // cerraba el mismo período que A ya cerró y el doble conteo
      // quedaba permanente. Un cierre deshecho o descartado NO bloquea:
      // re-cerrar el período reabierto es justo su salida. Se lee
      // fresco de la BD: el store puede no tener los cierres remotos.
      const cierresDB = await db.cierres.toArray();
      const iniMs = fechaMs(ini);
      const fMs = fechaMs(f);
      const solapa = cierresDB.filter(esCierreVigente).some((c) => {
        const cIni = fechaMs(c.periodoInicio || c.fecha || '');
        const cFin = fechaMs(c.periodoFin || c.fecha || '');
        return Boolean(cIni && cFin && cIni <= fMs && cFin > iniMs);
      });
      if (solapa) {
        throw new Error(
          'Ya existe un cierre que cubre parte de este período. Sincroniza para actualizar el período antes de cerrar de nuevo.'
        );
      }
      if (idsCierresEnConflictoSolape(cierresDB).size > 0) {
        throw new Error(
          'Hay dos cierres del mismo tiempo, uno de cada teléfono. Elige primero con cuál te quedas en el historial de cierres y después cierra este período.'
        );
      }

      // La foto sale de la memoria recién releída de la BD. Si el
      // diálogo mostró una foto y algo se movió desde entonces (una
      // venta en otro teléfono, un gasto), no se congela otra cifra
      // en silencio: se avisa y se vuelve a mirar.
      const foto = calcularFotoCierre(ini, f);
      const esperada = opciones?.fotoEsperada;
      if (
        esperada &&
        (esperada.periodoInicio !== ini ||
          esperada.ventas !== foto.ventas ||
          esperada.numVentas !== foto.numVentas ||
          esperada.gastos !== foto.gastos ||
          esperada.compras !== foto.compras ||
          esperada.mermas !== foto.mermas ||
          esperada.sobrantes !== foto.sobrantes ||
          esperada.aporteAjustes !== foto.aporteAjustes ||
          esperada.ajustesArqueo !== foto.ajustesArqueo ||
          esperada.diferenciasCobro !== foto.diferenciasCobro ||
          esperada.ganancia !== foto.ganancia)
      ) {
        throw new Error(
          'Los números cambiaron desde que viste el resumen (llegó un movimiento nuevo). No se cerró nada: vuelve a tocar «Cerrar período» para ver las cifras nuevas.'
        );
      }
      const ventasRango = ventasStore.ventas.filter((v) => foto.ventasRangoIds.includes(v.id));
      const cajaFinal = useCajaStore().saldoCaja;

      // P1 (parte de datos): lo que deben los clientes al cerrar. Se lee
      // fresco de la BD (la vista de fiados es perezosa y el store puede
      // no estar cargado): saldo derivado de la fuente de cada fiado
      // (misma definición que totalPorCobrar; un saldado aporta 0).
      // Solo se guarda el dato en el cierre; mostrarlo es de
      // Resúmenes/Caja.
      const fiadosDB = await db.fiados.toArray();
      const fiadosPend = fiadosDB.filter((fiado) => estadoFiadoDe(fiado) === 'pendiente');
      const porCobrar = m(fiadosPend.reduce((s, fiado) => s + saldoPendienteDe(fiado), 0));

      const cierre: Cierre = {
        id: genId('c'),
        periodo: `Período ${fmtFecha(ini, 'largo')} al ${fmtFecha(f, 'largo')}`,
        periodoInicio: ini,
        periodoFin: f,
        fecha: f,
        ventas: foto.ventas,
        numVentas: foto.numVentas,
        compras: foto.compras,
        cogs: foto.cogs,
        gananciaBruta: foto.gananciaBruta,
        gastos: foto.gastos,
        mermas: foto.mermas,
        sobrantes: foto.sobrantes,
        sobrantesEnGanancia: false,
        aporteAjustes: foto.aporteAjustes,
        ajustesArqueo: foto.ajustesArqueo,
        diferenciasCobro: foto.diferenciasCobro,
        ganancia: foto.ganancia,
        porCobrar,
        fiadosPendientes: fiadosPend.length,
        valorInventario: lotesStore.valorInventario,
        cajaFinal,
      };

      // ATÓMICO (P1-A): el cierre y el avance del período van en UNA sola
      // transacción Dexie (cierres + config + cambios + ventas). Antes eran dos
      // escrituras seguidas (P(cierres) y luego guardarCfg): un apagón
      // entre ambas dejaba el cierre guardado con el período sin avanzar
      // y el siguiente cierre volvía a contar las mismas ventas (doble
      // conteo). Ahora, si la escritura de config falla, la transacción
      // revierte y no queda ni cierre ni entrada en `cambios`: el cierre
      // se puede reintentar tal cual.
      //
      // Lote A8: en la MISMA transacción se limpian las marcas
      // 'fuera-periodo' de las ventas tardías que este cierre contó: si
      // el cierre se guarda pero la marca no se limpia, el siguiente
      // cierre las volvería a contar (doble conteo).
      // FIX-A (R2 E1): limpiar la marca NO basta — el resolutor la
      // volvía a poner (la fecha sigue siendo anterior al período
      // nuevo) y la venta se contaba en TODOS los cierres siguientes.
      // Se marca además `tardiaContadaEnCierre` con el id de este
      // cierre: `esVentaTardiaSinContar` es false para siempre y el
      // resolutor ya no la vuelve a marcar. La resolución del jefe
      // (fiado/encargo) NO se borra: queda registrada como antes.
      //
      // Dos detalles que lo harían fallar si se hicieran como antes:
      // - guardarCfg() TRAGA sus errores (console.error sin relanzar):
      //   un fallo ahí confirmaría la transacción con el cierre pero sin
      //   el avance. Por eso aquí va guardarCfgEnTx(), que lanza.
      // - actualizarCfg() dispara además un guardarCfg() aparte
      //   (fire-and-forget) que escribiría el nuevo período fuera de la
      //   transacción. Por eso el período en memoria solo se avanza
      //   DESPUÉS de confirmar, y dentro de la transacción se escribe
      //   una copia de cfg con el nuevo período, sin tocar el store.
      // El hash del PIN (asíncrono) se hace ANTES de abrir la transacción.
      const nuevoInicio = f;
      await configStore.asegurarPinHasheado();
      await db.transaction('rw', [db.cierres, db.config, db.cambios, db.ventas], async () => {
        // Auditoría 20: revalidar DENTRO de la transacción (las tx de
        // otra pestaña se serializan): si el período ya avanzó o ya
        // hay un cierre solapado, esta pestaña llega tarde.
        const cfgDB = (await db.config.get('cfg'))?.value as { periodoInicio?: string } | undefined;
        if (cfgDB?.periodoInicio && cfgDB.periodoInicio !== ini)
          throw new Error('El período ya fue cerrado en otra pestaña o dispositivo.');
        const cierresTx = await db.cierres.toArray();
        const solapaTx = cierresTx.filter(esCierreVigente).some((c) => {
          const cIni = fechaMs(c.periodoInicio || c.fecha || '');
          const cFin = fechaMs(c.periodoFin || c.fecha || '');
          return Boolean(cIni && cFin && cIni <= fMs && cFin > iniMs);
        });
        if (solapaTx)
          throw new Error('Ya existe un cierre que cubre parte de este período. Sincroniza antes de cerrar de nuevo.');
        await P(db.cierres, cierre);
        await configStore.guardarCfgEnTx({ ...configStore.cfg, periodoInicio: nuevoInicio });
        // Lote A8 + FIX-A: las ventas tardías contadas en este cierre
        // ya no están pendientes: su marca se limpia y quedan marcadas
        // como contadas en este cierre (misma transacción).
        // 2026-12-09 (hallazgo 2, prueba en dos pestañas): el estampado
        // vale para TODAS las ventas que cuenta el cierre, no solo las
        // tardías. Sin él, el resolutor veía la fecha de una venta contada
        // (anterior al nuevo periodoInicio) y la marcaba 'fuera-periodo'
        // como falso positivo — y el cierre siguiente la contaba otra vez.
        // `contadaEnCierre` es la marca que el resolutor respeta.
        for (const v of ventasRango) {
          const tardia = esVentaTardiaSinContar(v, ini);
          await P(db.ventas, {
            ...v,
            estadoConflicto: tardia ? null : v.estadoConflicto,
            tardiaContadaEnCierre: tardia ? cierre.id : v.tardiaContadaEnCierre,
            contadaEnCierre: cierre.id,
          });
        }
      });

      // Solo con la transacción confirmada: avanzar el período en memoria
      // y recargar la lista de cierres.
      configStore.cfg.periodoInicio = nuevoInicio;
      await cargarCierres();
      // Lote A8: las marcas 'fuera-periodo' se limpiaron en la BD; dejar
      // las ventas en memoria al día (los objetos de `ventasRango` SON
      // los del store, así que basta limpiarles la marca: sin recargar
      // toda la lista desde la BD). 2026-12-09: igual que en la
      // transacción, TODAS las ventas contadas quedan estampadas con
      // `contadaEnCierre` (las tardías, además, con
      // `tardiaContadaEnCierre`).
      for (const v of ventasRango) {
        if (esVentaTardiaSinContar(v, ini)) {
          v.estadoConflicto = null;
          v.tardiaContadaEnCierre = cierre.id;
        }
        v.contadaEnCierre = cierre.id;
      }

      _cerrando.value = false;

      return cierre;
    } catch (e) {
      _cerrando.value = false;
      console.error('Error cerrando período:', e);
      throw e;
    }
  }

  const _deshaciendo = ref(false);

  /**
   * Cuántos movimientos hay ya en el período nuevo (después del fin
   * del último cierre vigente). Solo para avisar en el diálogo de
   * deshacer: esos movimientos no se borran ni se mueven, pasan a ser
   * del período reabierto.
   */
  async function movimientosTrasUltimoCierre(): Promise<number> {
    const ultimo = ultimoCierreVigente(await db.cierres.toArray());
    const finMs = ultimo ? fechaMs(ultimo.periodoFin || ultimo.fecha || '') : 0;
    if (!finMs) return 0;
    const [ventas, gastos, compras, retiros, capital] = await Promise.all([
      db.ventas.toArray(),
      db.gastos.toArray(),
      db.compras.toArray(),
      db.retiros.toArray(),
      db.capital.toArray(),
    ]);
    const tras = (fecha?: string) => fechaMs(fecha || '') > finMs;
    return (
      ventas.filter((v) => !v.anulada && tras(v.fecha)).length +
      gastos.filter((g) => tras(g.fecha)).length +
      compras.filter((c) => !c.anulada && tras(c.fecha)).length +
      retiros.filter((r) => tras(r.fecha)).length +
      capital.filter((x) => tras(x.fecha)).length
    );
  }

  /**
   * Deshace el ÚLTIMO cierre vigente (oleada 2, frente 17 pieza 4).
   *
   * No borra la fila: la marca `deshechoEn` y ese put viaja por sync,
   * que es la lápida que el otro teléfono necesita para retroceder su
   * período y limpiar los mismos sellos (config no viaja). En una sola
   * transacción: marca, sellos de ventas limpiados (las tardías que
   * ese cierre contó vuelven a estar pendientes si su fecha sigue en
   * historia cerrada) y `periodoInicio` de vuelta a donde empezaba.
   * Los movimientos ya hechos en el período nuevo se quedan donde
   * están: pasan a ser del período reabierto, sin tocarlos. Los
   * retiros ya hechos contra esa ganancia no bloquean (el dinero ya
   * salió); la ganancia disponible puede quedar negativa y se muestra
   * así, sin recortar a cero.
   *
   * Guardas, en llano: solo el último vigente (si hay uno posterior,
   * se deshace primero ese, en orden); si el último está en conflicto
   * de solape, primero se elige con cuál quedarse; doble toque no
   * deshace dos veces.
   */
  async function deshacerUltimoCierre(cierreId: string, motivo = 'Me equivoqué al cerrar') {
    if (_deshaciendo.value) return undefined;
    _deshaciendo.value = true;
    const configStore = useConfigStore();
    try {
      await configStore.asegurarPinHasheado();
      let deshecho: Cierre | null = null;
      await db.transaction(
        'rw',
        [db.cierres, db.config, db.cambios, db.ventas, db.gastos, db.compras, db.retiros, db.capital],
        async () => {
          const cierresDB = await db.cierres.toArray();
          const objetivo = cierresDB.find((c) => c.id === cierreId);
          if (!objetivo) throw new Error('Ese cierre ya no existe. Vuelve a cargar el historial.');
          if (objetivo.deshechoEn) throw new Error('Ese cierre ya está deshecho: el período ya está abierto.');
          if (objetivo.descartadoPorSolape)
            throw new Error(
              'Ese cierre quedó descartado porque era el mismo período que otro. No hay nada que deshacer ahí.'
            );
          if (idsCierresEnConflictoSolape(cierresDB).has(objetivo.id))
            throw new Error(
              'Hay dos cierres del mismo tiempo, uno de cada teléfono. Elige primero con cuál te quedas y después podrás deshacerlo si hace falta.'
            );
          const finObjetivoMs = fechaMs(objetivo.periodoFin || objetivo.fecha || '');
          const posterior = cierresDB
            .filter((c) => esCierreVigente(c) && c.id !== objetivo.id)
            .filter((c) => fechaMs(c.periodoFin || c.fecha || '') > finObjetivoMs)
            .sort((a, b) => fechaMs(a.periodoFin || a.fecha || '') - fechaMs(b.periodoFin || b.fecha || ''))[0];
          if (posterior)
            throw new Error(
              'Solo se puede deshacer el último cierre. Después de este ya cerraste otro período: deshaz primero ese cierre, en orden, y luego este.'
            );
          if (!objetivo.periodoInicio || !fechaMs(objetivo.periodoInicio))
            throw new Error(
              'Ese cierre es muy viejo y no guarda dónde empezaba su período, así que no se puede deshacer sin arriesgar los números.'
            );
          const cfgDB = (await db.config.get('cfg'))?.value as { periodoInicio?: string } | undefined;
          const inicioActualMs = fechaMs(cfgDB?.periodoInicio || configStore.cfg.periodoInicio);
          if (inicioActualMs > finObjetivoMs)
            throw new Error(
              'El período de ahora empezó después de este cierre y ya tiene su propio camino. Deshacer este cierre mezclaría los dos períodos, así que no se deshace.'
            );

          deshecho = { ...objetivo, deshechoEn: ahoraISO(), deshechoMotivo: motivo };
          await P(db.cierres, deshecho);
          const iniMs = fechaMs(objetivo.periodoInicio);
          const ventas = await db.ventas.toArray();
          for (const v of ventas) {
            const sello = v.contadaEnCierre || v.tardiaContadaEnCierre || null;
            if (sello !== objetivo.id) continue;
            const eraTardia = v.tardiaContadaEnCierre === objetivo.id;
            await P(db.ventas, {
              ...v,
              contadaEnCierre: v.contadaEnCierre === objetivo.id ? null : v.contadaEnCierre,
              tardiaContadaEnCierre: eraTardia ? null : v.tardiaContadaEnCierre,
              estadoConflicto:
                eraTardia && !v.resolucionConflicto && fechaMs(v.fecha) < iniMs ? 'fuera-periodo' : v.estadoConflicto,
            });
          }
          if (inicioActualMs >= iniMs) {
            await configStore.guardarCfgEnTx({ ...configStore.cfg, periodoInicio: objetivo.periodoInicio });
          }
        }
      );
      const resultado = deshecho as Cierre | null;
      if (resultado?.periodoInicio && fechaMs(configStore.cfg.periodoInicio) >= fechaMs(resultado.periodoInicio)) {
        configStore.cfg.periodoInicio = resultado.periodoInicio;
      }
      await cargarCierres();
      const ventasStore = useVentasStore();
      if (ventasStore.cargado) await ventasStore.cargarVentas();
      return resultado as Cierre;
    } finally {
      _deshaciendo.value = false;
    }
  }

  /**
   * Elige con qué cierre quedarse cuando dos teléfonos cerraron el
   * mismo período (frente 17 pieza 3). El perdedor queda marcado
   * `descartadoPorSolape` (visible, sin sumar, y la marca viaja); las
   * ventas que solo contó el perdedor quedan sin sello y cuentan en
   * el período abierto, y `periodoInicio` pasa al fin del ganador (o
   * de un cierre vigente posterior, si lo hay).
   */
  async function elegirCierreSolape(ganadorId: string) {
    if (_deshaciendo.value) return undefined;
    _deshaciendo.value = true;
    const configStore = useConfigStore();
    try {
      await configStore.asegurarPinHasheado();
      let nuevoInicio = '';
      await db.transaction('rw', [db.cierres, db.config, db.cambios, db.ventas], async () => {
        const cierresDB = await db.cierres.toArray();
        const ganador = cierresDB.find((c) => c.id === ganadorId);
        if (!ganador || !esCierreVigente(ganador))
          throw new Error('Ese cierre ya no está vigente. Vuelve a cargar el historial.');
        // P2-4: toda la componente conexa, no solo los vecinos
        // directos del ganador (cadena A-B-C: elegir A descarta B y C).
        const perdedores = componenteSolape(cierresDB, ganador.id).filter((c) => c.id !== ganador.id);
        if (perdedores.length === 0)
          throw new Error('Ese cierre ya no está en conflicto: ya se eligió con cuál quedarse.');
        for (const p of perdedores) await P(db.cierres, { ...p, descartadoPorSolape: ganador.id });
        const idsPerdedores = new Set(perdedores.map((p) => p.id));
        const rango = rangoMsCierre(ganador);
        const ventas = await db.ventas.toArray();
        for (const v of ventas) {
          const sello = v.contadaEnCierre || v.tardiaContadaEnCierre || null;
          if (!sello || !idsPerdedores.has(sello)) continue;
          const fMs = fechaMs(v.fecha);
          const enGanador = Boolean(rango && fMs >= rango.iniMs && fMs <= rango.finMs);
          await P(db.ventas, {
            ...v,
            contadaEnCierre: enGanador ? ganador.id : v.contadaEnCierre === sello ? null : v.contadaEnCierre,
            tardiaContadaEnCierre: enGanador
              ? v.tardiaContadaEnCierre === sello
                ? ganador.id
                : v.tardiaContadaEnCierre
              : v.tardiaContadaEnCierre === sello
                ? null
                : v.tardiaContadaEnCierre,
            estadoConflicto:
              !enGanador && !v.resolucionConflicto && rango && fMs < rango.finMs ? 'fuera-periodo' : v.estadoConflicto,
          });
        }
        const vigentesTras = cierresDB.filter((c) => esCierreVigente(c) && !idsPerdedores.has(c.id));
        // P2-4: el período avanza desde el inicio del ganador solo
        // por cierres contiguos; un cierre posterior tras un hueco
        // no hace saltar el hueco (su ganancia sigue abierta).
        const avance = rango ? avancePeriodoSinHueco(vigentesTras, rango.iniMs) : null;
        if (avance) {
          nuevoInicio = avance.iso;
          await configStore.guardarCfgEnTx({ ...configStore.cfg, periodoInicio: nuevoInicio });
        }
      });
      if (nuevoInicio) configStore.cfg.periodoInicio = nuevoInicio;
      await cargarCierres();
      const ventasStore = useVentasStore();
      if (ventasStore.cargado) await ventasStore.cargarVentas();
      return true;
    } finally {
      _deshaciendo.value = false;
    }
  }

  /**
   * Carga todos los datos de cierres
   */
  async function cargarTodo() {
    await cargarCierres();
  }

  // ===== EXPORTS =====
  return {
    cierres,
    _cerrando,
    gananciaNetaPeriodo,
    aporteAjustesPeriodo,
    sobrantesPeriodo,
    ajustesArqueoPeriodo,
    ventasPeriodo,
    comprasPeriodo,
    margenPeriodo,
    cierresOrdenados,
    ultimoCierre,
    cierresEnConflictoSolape,
    sumaGananciaCierres,
    sumaSobrantesCierres,
    comparacionPeriodoAnterior,
    diasDesdeUltimoCierre,
    cargarCierres,
    cargado: cargas.cierres.cargado,
    asegurarCierres: cargas.cierres.asegurar,
    prepararCierre,
    cerrarPeriodo,
    deshacerUltimoCierre,
    elegirCierreSolape,
    movimientosTrasUltimoCierre,
    _deshaciendo,
    pedirPendientesCierre,
    cargarTodo,
    cargas,
  };
});

/**
 * Preparación del cierre de período con empleados (Lote A10): pide a cada teléfono de
 * empleado sus cambios pendientes (por la red local y por la nube),
 * espera a que lleguen y devuelve el resumen por empleado (ventas y
 * efectivo de hoy, último contacto, ventas sin sincronizar). El jefe
 * decide con el resumen si esperar o cerrar con lo que hay: las
 * ventas que lleguen tarde caen en el período siguiente (Lote A8).
 *
 * `esperaMs` es lo que se espera a que lleguen los deltas tras pedirlos
 * (por defecto 8 s: en red local llegan en menos de 1 s; por nube, lo
 * que tarde la vuelta). Solo para las pruebas se pasa otra cosa.
 */
async function pedirPendientesCierre(esperaMs = 8000): Promise<ResumenCierreDia> {
  // 0. Sin empleados activos no hay a quién pedir nada (prueba
  // 2026-12-09, punto 10): resolver DE INMEDIATO, sin pedir por la red
  // local, sin vuelta de nube y sin la espera de 8 s. El resumen vacío
  // es el mensaje: la vista muestra «No hay empleados activos».
  // Con empleados, el flujo de siempre (pedir + esperar) no cambia.
  const { useEquipoStore } = await import('./useEquipoStore');
  const equipoPrevio = useEquipoStore();
  await equipoPrevio.cargarTodo();
  if (equipoPrevio.empleadosActivos.length === 0) {
    return resumenCierreDia([], [], []);
  }
  // 1. Pedir por la red local (el otro lado responde con un delta) y
  //    por la nube (una vuelta trae lo que el empleado ya subió).
  try {
    const { useRedTiendaStore } = await import('./useRedTiendaStore');
    await useRedTiendaStore().pedirCambiosPendientes();
  } catch {
    // Best-effort: sin red local no hay nada que pedir.
  }
  try {
    const { useNubeStore } = await import('./useNubeStore');
    await useNubeStore().sincronizarAhora({ origen: 'manual' });
  } catch {
    // Best-effort: sin nube, el resumen se hace con lo local.
  }
  // 2. Esperar a que lleguen los deltas pedidos.
  if (esperaMs > 0) await new Promise((r) => setTimeout(r, esperaMs));
  // 3. Resumen con lo que hay ahora en la base + presencia en vivo.
  const { useRedTiendaStore } = await import('./useRedTiendaStore');
  const equipo = useEquipoStore();
  await equipo.cargarTodo();
  const red = useRedTiendaStore();
  const ventas = await db.ventas.toArray();
  const presencia: PresenciaCierre[] = Object.values(red.presencia).map((p) => ({
    empleadoId: p.empleadoId,
    conectadoLocal: p.conectadoLocal,
    ultimoContacto: p.ultimoContacto,
    pendientes: p.pendientes ?? null,
  }));
  return resumenCierreDia(equipo.empleadosActivos, ventas, presencia);
}

export default useCierresStore;
