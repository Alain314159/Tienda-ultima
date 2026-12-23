/**
 * Store de Cierres de Período
 * Gestiona cierres contables y cálculos de período
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Cierre } from '../types';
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
import { compararPeriodos, type ComparacionPeriodo } from '../services/comparacion';
import { resumenCierreDia, type PresenciaCierre, type ResumenCierreDia } from '../services/cierreDia';
import { crearRegistroCargas } from './cargaPerezosa';
import { cargaInicioFallida } from './cargaInicio';
import { agregadoVigente, agregadosArranque } from './agregadosArranque';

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
   * Sobrantes de inventario del período (lote C1/E10): ajustes de
   * entrada valorados desde su lote origen (compraId 'aj-<idAjuste>'),
   * la misma valoración que el libro diario (ver generarAsientos §8).
   * Sin lote origen el valor es 0, igual que en el libro.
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
   * UNA SOLA REGLA (lote C1/E10), coherente con el resultado del
   * balance general del libro diario: bruta − gastos − mermas +
   * sobrantes de inventario + ajustes de arqueo. Los retiros de
   * ganancia NO se restan aquí: son distribuciones del beneficio (no
   * gastos) y ya los descuenta gananciaDisponible en useCapitalStore;
   * restarlos aquí sería doble conteo.
   */
  const gananciaNetaPeriodo = computed<number>(() => {
    // Ganancia bruta de ventas del período
    const bruta = useVentasStore().gananciaBrutaPeriodo;

    // Gastos del período
    const gastos = useGastosStore().gastosOpPeriodo;

    // Mérmas del período (ajustes de salida valorados a costo)
    const mermas = useAjustesStore().mermasPeriodo;

    return m(bruta - gastos - mermas + sobrantesPeriodo.value + ajustesArqueoPeriodo.value);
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
   * Último cierre
   */
  const ultimoCierre = computed(() => {
    if (!cargas.cierres.cargado.value && cierres.value.length === 0) {
      const a = agregadoVigente();
      if (a) return a.cierres.ultimo;
    }
    return cierresOrdenados.value[0] || null;
  });

  /** Suma de ganancias de todos los cierres (agregado si no cargaron). */
  const sumaGananciaCierres = computed<number>(() =>
    cargas.cierres.cargado.value || cierres.value.length > 0
      ? m(cierres.value.reduce((s, c) => s + n(c.ganancia), 0))
      : (agregadoVigente()?.cierres.sumaGanancia ?? 0)
  );

  /**
   * Comparación del período actual con el anterior (#16): ventas y
   * ganancia neta contra el último cierre. Sin cierres aún, null: no
   * hay período anterior contra qué comparar.
   */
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
      // W-E1: al recibir un cierre remoto, el período local debe avanzar
      // con él. Antes solo se avanzaba al cerrar en este teléfono, así
      // que el otro seguía contando el mismo período abierto y la
      // ganancia se duplicaba (cierre recibido + período aún abierto).
      // Se avanza a max(periodoInicio, periodoFin del último cierre):
      // un cierre propio ya dejó periodoInicio en su periodoFin, así
      // que en ese caso no cambia nada. Corre al cargar (tras cada
      // sincronización los stores se recargan) y en el arranque.
      const inicioMs = fechaMs(configStore.cfg.periodoInicio);
      let maxFin: { ms: number; iso: string } | null = null;
      for (const c of cierres.value) {
        const finIso = c.periodoFin || c.fecha || '';
        const finMs = fechaMs(finIso);
        if (finMs && (!maxFin || finMs > maxFin.ms)) maxFin = { ms: finMs, iso: finIso };
      }
      if (maxFin && inicioMs && maxFin.ms > inicioMs) {
        configStore.actualizarCfg({ periodoInicio: maxFin.iso });
      }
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
  async function cerrarPeriodo(opciones?: { turnoAbiertoConfirmado?: boolean }) {
    if (_cerrando.value) return;

    _cerrando.value = true;

    // C-P2: stores dependientes, perezosos al inicio de la acción.
    const configStore = useConfigStore();
    const ventasStore = useVentasStore();
    const comprasStore = useComprasStore();
    const gastosStore = useGastosStore();
    const ajustesStore = useAjustesStore();
    const lotesStore = useLotesStore();

    try {
      // Frente 17 (pieza 1): no congelar números incompletos. Si la
      // carga de inicio falló, la memoria puede estar vacía o parcial;
      // y antes de filtrar memoria se aseguran todas las tablas que el
      // snapshot lee. Si asegurar rechaza, no se cierra.
      if (cargaInicioFallida()) {
        throw new Error(
          'No se pudo cargar todo: reintenta la carga desde el aviso de arriba antes de cerrar el período, para no congelar números incompletos.'
        );
      }
      // Solo se asegura lo que está vacío en memoria: si ya hay filas,
      // la tabla cargó (cargar marca y trae todo); asegurar de nuevo
      // recargaría desde la BD y pisaría lo que otra vía ya puso en
      // memoria. Vacío puede ser «aún sin cargar»: eso sí se asegura.
      const cajaStorePre = useCajaStore();
      const asegurarSiVacio = (filas: number, asegurar: () => Promise<void>) =>
        filas > 0 ? Promise.resolve() : asegurar();
      await Promise.all([
        asegurarSiVacio(ventasStore.ventas.length, ventasStore.asegurarVentas),
        asegurarSiVacio(comprasStore.compras.length, comprasStore.asegurarCompras),
        asegurarSiVacio(gastosStore.gastos.length, gastosStore.asegurarGastos),
        asegurarSiVacio(ajustesStore.ajustes.length, ajustesStore.asegurarAjustes),
        asegurarSiVacio(lotesStore.lotes.length, lotesStore.asegurarLotes),
        asegurarSiVacio(cajaStorePre.movCaja.length, cajaStorePre.asegurarMovCaja),
        // Cierres no se asegura aquí: el solape se lee fresco de la BD
        // más abajo y cargarCierres normaliza/avanza periodoInicio.
      ]);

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

      // W-E1: rechazar si ya existe un cierre cuyo rango solape
      // [periodoInicio, ahora]. Sin esto, el teléfono B cerraba el mismo
      // período que A ya cerró (su periodoInicio no había avanzado) y el
      // doble conteo quedaba permanente en ambos. Se lee fresco de la BD
      // (como fiadosDB más abajo): el store puede no tener los cierres
      // remotos cargados. Un cierre que termina justo en periodoInicio es
      // el período anterior, no un solape.
      const cierresDB = await db.cierres.toArray();
      const iniMs = fechaMs(ini);
      const fMs = fechaMs(f);
      const solapa = cierresDB.some((c) => {
        const cIni = fechaMs(c.periodoInicio || c.fecha || '');
        const cFin = fechaMs(c.periodoFin || c.fecha || '');
        return Boolean(cIni && cFin && cIni <= fMs && cFin > iniMs);
      });
      if (solapa) {
        throw new Error(
          'Ya existe un cierre que cubre parte de este período. Sincroniza para actualizar el período antes de cerrar de nuevo.'
        );
      }

      // Filtrar datos del período (límites pre-parseados una sola vez)
      const enRango = crearEnPeriodo(ini, f);
      // Lote A8: las ventas tardías cuentan en ESTE cierre aunque su fecha
      // sea anterior a `ini`: llegaron cuando su período ya estaba cerrado
      // y su dinero aún no se contó en ningún período (ver
      // `esVentaTardiaSinContar`). Una sola vez: el cierre limpia la marca
      // (ver la transacción atómica más abajo).
      const ventasRango = ventasStore.ventas.filter(
        (v) => !v.anulada && (enRango(v.fecha) || esVentaTardiaSinContar(v, ini))
      );
      const comprasRango = comprasStore.compras.filter((c) => !c.anulada && enRango(c.fecha));
      const gastosRango = gastosStore.gastos.filter((g) => enRango(g.fecha));
      const mermasRango = ajustesStore.ajustes.filter((a) => a.cantidad < 0 && enRango(a.fecha));

      // Calcular totales
      const totVentas = m(ventasRango.reduce((s, v) => s + n(v.total), 0));
      // it.costo es el costo TOTAL de la línea (así lo guarda useCobro y lo
      // lee useCuadre): no se multiplica por cantidad otra vez.
      // Los ítems anulados se revierten en lotes: excluidos del COGS (idem libro diario)
      const cogs = m(
        ventasRango.reduce((s, v) => s + v.items.reduce((ss, it) => ss + (it.anulado ? 0 : n(it.costo)), 0), 0)
      );
      const bruta = m(totVentas - cogs);
      const totGastos = m(gastosRango.reduce((s, g) => s + n(g.monto), 0));
      const totMermas = m(mermasRango.reduce((s, a) => s + n(a.costoPerdida), 0));
      // E10: sobrantes de inventario (valorados desde su lote origen,
      // igual que el libro diario) y ajustes de arqueo (sobrante de caja
      // +, faltante −) entran en la ganancia del período.
      const sobrantesRango = ajustesStore.ajustes.filter((a) => n(a.cantidad) > 0 && enRango(a.fecha));
      const totSobrantes = m(
        sobrantesRango.reduce((s, a) => {
          const lote = lotesStore.lotes.find((l) => l.compraId === 'aj-' + a.id);
          return s + (lote ? n(lote.cantidadInicial) * n(lote.costo) : 0);
        }, 0)
      );
      const cajaStore = useCajaStore();
      const totAjustesArqueo = m(
        cajaStore.movCaja
          .filter((x) => enRango(x.fecha) && (x.concepto || '').startsWith('Ajuste por arqueo'))
          .reduce((s, x) => s + (x.tipo === 'ingreso' ? n(x.monto) : -n(x.monto)), 0)
      );
      const gananciaNeta = m(bruta - totGastos - totMermas + totSobrantes + totAjustesArqueo);

      const totCompras = m(comprasRango.reduce((s, c) => s + n(c.total), 0));
      // Lazy para evitar el ciclo de stores (ver nota arriba)
      const cajaFinal = cajaStore.saldoCaja;

      // P1 (parte de datos): lo que deben los clientes al cerrar. Se lee
      // fresco de la BD (la vista de fiados es perezosa y el store puede
      // no estar cargado): saldo = total − abonado de cada fiado
      // pendiente (misma definición que totalPorCobrar). Solo se guarda
      // el dato en el cierre; mostrarlo es de Resúmenes/Caja.
      const fiadosDB = await db.fiados.toArray();
      const fiadosPend = fiadosDB.filter((fiado) => fiado.estado === 'pendiente');
      const porCobrar = m(fiadosPend.reduce((s, fiado) => s + (n(fiado.total) - n(fiado.abonado)), 0));

      const cierre: Cierre = {
        id: genId('c'),
        periodo: `Período ${fmtFecha(ini, 'largo')} al ${fmtFecha(f, 'largo')}`,
        periodoInicio: ini,
        periodoFin: f,
        fecha: f,
        ventas: totVentas,
        numVentas: ventasRango.length,
        compras: totCompras,
        cogs,
        gananciaBruta: bruta,
        gastos: totGastos,
        mermas: totMermas,
        sobrantes: totSobrantes,
        ajustesArqueo: totAjustesArqueo,
        ganancia: gananciaNeta,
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
        const solapaTx = cierresTx.some((c) => {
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
    sobrantesPeriodo,
    ajustesArqueoPeriodo,
    ventasPeriodo,
    comprasPeriodo,
    margenPeriodo,
    cierresOrdenados,
    ultimoCierre,
    sumaGananciaCierres,
    comparacionPeriodoAnterior,
    diasDesdeUltimoCierre,
    cargarCierres,
    cargado: cargas.cierres.cargado,
    asegurarCierres: cargas.cierres.asegurar,
    cerrarPeriodo,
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
