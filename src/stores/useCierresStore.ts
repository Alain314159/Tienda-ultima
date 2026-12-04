/**
 * Store de Cierres de Período
 * Gestiona cierres contables y cálculos de período
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Cierre } from '../types';
import { n, m } from '../utils/numero';
import { P, genId } from '../utils/id';
import { db } from '../db';
import { useVentasStore } from './useVentasStore';
import { useGastosStore } from './useGastosStore';
import { useLotesStore } from './useLotesStore';
import { useConfigStore } from './useConfigStore';
import { useComprasStore } from './useComprasStore';
import { useAjustesStore } from './useAjustesStore';
import { useCajaStore } from './useCajaStore';
import { diasEntre, formatoDisplay } from '../utils/formato';
import { inicioDiaLocal, crearEnPeriodo, fechaMs, ahoraISO } from '../utils/fecha';
import { crearCargaPerezosa } from './cargaPerezosa';

export const useCierresStore = defineStore('cierres', () => {
  // ===== STORES DEPENDIENTES =====
  const ventasStore = useVentasStore();
  const gastosStore = useGastosStore();
  const lotesStore = useLotesStore();
  const configStore = useConfigStore();
  const comprasStore = useComprasStore();
  const ajustesStore = useAjustesStore();
  // NOTA: useCajaStore NO se instancia a nivel de setup: capital → cierres →
  // caja → capital crearía un ciclo de inicialización. Se usa lazy dentro de
  // cerrarPeriodo(), cuando todos los stores ya están creados.

  // ===== ESTADO =====
  const cierres = ref<Cierre[]>([]);
  const _cerrando = ref(false);

  // ===== GETTERS =====

  /**
   * Ganancia neta del período actual
   * Fórmula alineada con el cuadre: bruta - gastos - mermas.
   * Los retiros de ganancia NO se restan aquí: son distribuciones del
   * beneficio (no gastos) y ya los descuenta gananciaDisponible en
   * useCapitalStore; restarlos aquí sería doble conteo.
   */
  const gananciaNetaPeriodo = computed(() => {
    // Ganancia bruta de ventas del período
    const bruta = ventasStore.gananciaBrutaPeriodo;

    // Gastos del período
    const gastos = gastosStore.gastosOpPeriodo;

    // Mérmas del período (ajustes de salida valorados a costo)
    const mermas = ajustesStore.mermasPeriodo;

    return m(bruta - gastos - mermas);
  });

  /**
   * Ventas del período actual
   */
  const ventasPeriodo = computed(() => {
    return ventasStore.ventasPeriodo;
  });

  /**
   * Compras del período actual (no anuladas)
   */
  const comprasPeriodo = computed(() => {
    return comprasStore.comprasPeriodo;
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
    return cierresOrdenados.value[0] || null;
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
  const cargaCierres = crearCargaPerezosa(cargarCierres);

  /**
   * Carga los cierres desde IndexedDB
   */
  async function cargarCierres() {
    try {
      cierres.value = await db.cierres.toArray();
      cargaCierres.marcarCargado();
    } catch (e) {
      console.error('Error cargando cierres:', e);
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
    }
  }

  /**
   * Cierra el período actual
   */
  async function cerrarPeriodo() {
    if (_cerrando.value) return;

    _cerrando.value = true;

    try {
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

      // Filtrar datos del período (límites pre-parseados una sola vez)
      const enRango = crearEnPeriodo(ini, f);
      const ventasRango = ventasStore.ventas.filter((v) => !v.anulada && enRango(v.fecha));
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
      const gananciaNeta = m(bruta - totGastos - totMermas);

      const totCompras = m(comprasRango.reduce((s, c) => s + n(c.total), 0));
      // Lazy para evitar el ciclo de stores (ver nota arriba)
      const cajaFinal = useCajaStore().saldoCaja;

      const cierre = {
        id: genId('c'),
        periodo: `Período ${formatoDisplay(ini)} al ${formatoDisplay(f)}`,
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
        ganancia: gananciaNeta,
        valorInventario: lotesStore.valorInventario,
        cajaFinal,
      };

      // ATÓMICO (P1-A): el cierre y el avance del período van en UNA sola
      // transacción Dexie (cierres + config + cambios). Antes eran dos
      // escrituras seguidas (P(cierres) y luego guardarCfg): un apagón
      // entre ambas dejaba el cierre guardado con el período sin avanzar
      // y el siguiente cierre volvía a contar las mismas ventas (doble
      // conteo). Ahora, si la escritura de config falla, la transacción
      // revierte y no queda ni cierre ni entrada en `cambios`: el cierre
      // se puede reintentar tal cual.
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
      await db.transaction('rw', [db.cierres, db.config, db.cambios], async () => {
        await P(db.cierres, cierre);
        await configStore.guardarCfgEnTx({ ...configStore.cfg, periodoInicio: nuevoInicio });
      });

      // Solo con la transacción confirmada: avanzar el período en memoria
      // y recargar la lista de cierres.
      configStore.cfg.periodoInicio = nuevoInicio;
      await cargarCierres();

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
    ventasPeriodo,
    comprasPeriodo,
    margenPeriodo,
    cierresOrdenados,
    ultimoCierre,
    diasDesdeUltimoCierre,
    cargarCierres,
    cargado: cargaCierres.cargado,
    asegurarCierres: cargaCierres.asegurar,
    cerrarPeriodo,
    cargarTodo,
  };
});

export default useCierresStore;
