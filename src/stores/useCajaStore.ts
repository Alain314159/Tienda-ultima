/**
 * Store de Caja
 * Gestiona el saldo de caja, arqueos y movimientos
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Arqueo, MovCaja } from '../types';
import { n, m } from '../utils/numero';
import { P, genId } from '../utils/id';
import { db } from '../db';
import { regenerarAsientosPorRefs } from '../services/libroDiario';
import { useVentasStore } from './useVentasStore';
import { useCapitalStore } from './useCapitalStore';
import { useConfigStore } from './useConfigStore';
import { useComprasStore } from './useComprasStore';
import { crearCargaPerezosa } from './cargaPerezosa';

export const useCajaStore = defineStore('caja', () => {
  // ===== STORES DEPENDIENTES =====
  const ventasStore = useVentasStore();
  const capitalStore = useCapitalStore();
  const configStore = useConfigStore();
  const comprasStore = useComprasStore();

  // ===== ESTADO =====
  const movCaja = ref<MovCaja[]>([]);
  const arqueos = ref<Arqueo[]>([]);

  // ===== GETTERS =====

  /**
   * Saldo actual de caja
   * Fórmula: ini + aportes + ventas - compras - retiros + ajustes de movCaja
   *
   * La caja es un saldo ACUMULATIVO (balance de efectivo físico), NO un total
   * de período: usa ventas/compras de todo el histórico porque el efectivo de
   * períodos ya cerrados sigue en el cajón. Mezclarlo con totales de período
   * descuadraría sistemáticamente los arqueos tras cada cierre.
   */
  const saldoCaja = computed(() => {
    const ini = n(configStore.capitalInicial);
    // Solo los aportes adicionales: capitalTotal ya incluye capitalInicial
    // y sumarlo aquí duplicaría el efectivo inicial en caja.
    const aportes = capitalStore.aportesTotal;
    const retiros = capitalStore.retirosTotal;
    // Compras históricas no anuladas (mismo criterio que ventasTotal)
    const compras = comprasStore.comprasTotal;
    const arq = calcularSaldoArqueos();

    // Solo las ventas EN EFECTIVO entran a caja: transferencia/tarjeta/
    // fiado no son dinero en el cajón (ver ventasEfectivoTotal).
    return m(ini + aportes + ventasStore.ventasEfectivoTotal - compras - retiros + arq);
  });

  /**
   * Calcula el saldo de arqueos (ingresos - egresos)
   */
  function calcularSaldoArqueos() {
    const ingresos = movCaja.value.filter((mov) => mov.tipo === 'ingreso').reduce((s, mov) => s + n(mov.monto), 0);

    const egresos = movCaja.value.filter((mov) => mov.tipo === 'egreso').reduce((s, mov) => s + n(mov.monto), 0);

    return m(ingresos - egresos);
  }

  /**
   * Movimientos de caja ordenados por fecha
   */
  const movimientosOrdenados = computed(() => {
    return movCaja.value.slice().sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime());
  });

  /**
   * Arqueos ordenados por fecha
   */
  const arqueosOrdenados = computed(() => {
    return arqueos.value.slice().sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime());
  });

  /**
   * Verifica si la caja está negativa
   */
  const cajaNegativa = computed(() => {
    return n(saldoCaja.value) < 0;
  });

  // ===== ACCIONES =====

  // Carga perezosa (4.8): la vista asegura la tabla al entrar; el arranque
  // solo la carga si forma parte del conjunto de inicio (ver recarga.ts).
  const cargaMovCaja = crearCargaPerezosa(cargarMovCaja);
  const cargaArqueos = crearCargaPerezosa(cargarArqueos);

  /**
   * Carga los movimientos de caja desde IndexedDB
   */
  async function cargarMovCaja() {
    try {
      movCaja.value = await db.movCaja.toArray();
      cargaMovCaja.marcarCargado();
    } catch (e) {
      console.error('Error cargando movimientos de caja:', e);
    }
  }

  /**
   * Carga los arqueos desde IndexedDB
   */
  async function cargarArqueos() {
    try {
      arqueos.value = await db.arqueos.toArray();
      cargaArqueos.marcarCargado();
    } catch (e) {
      console.error('Error cargando arqueos:', e);
    }
  }

  /**
   * Registra un movimiento de caja
   */
  async function registrarMovimiento(tipo: MovCaja['tipo'], monto: number, concepto = '', metodoPago = 'efectivo') {
    try {
      await P(db.movCaja, {
        id: genId('mc'),
        fecha: new Date().toISOString(),
        tipo,
        monto: n(monto),
        concepto,
        metodoPago,
      });

      await cargarMovCaja();
    } catch (e) {
      console.error('Error registrando movimiento de caja:', e);
      throw e;
    }
  }

  /**
   * Realiza un arqueo de caja.
   *
   * ATÓMICO (P1-A): el arqueo y su movimiento de ajuste van en UNA sola
   * transacción Dexie (arqueos + movCaja + cambios). Antes eran dos
   * escrituras seguidas (P(arqueos) y luego registrarMovimiento): un
   * apagón entre ambas dejaba el arqueo guardado sin su movimiento y
   * el saldo descuadrado hasta el próximo arqueo. Ahora, si la segunda
   * escritura falla, la transacción revierte y no queda ni arqueo ni
   * movimiento ni entrada en `cambios`: la operación se puede reintentar
   * tal cual. Las recargas del estado en memoria van DESPUÉS de confirmar,
   * así que un fallo no deja el store a medias.
   */
  async function hacerArqueo(cajaFisica: number, faltanteSobrante: number, nota = '') {
    try {
      // isFinite: valores ∞ en el conteo físico corromperían caja/arqueos
      if (!isFinite(n(cajaFisica)) || !isFinite(n(faltanteSobrante))) {
        throw new Error('Valores de arqueo inválidos');
      }
      const arqueo = {
        id: genId('arq'),
        fecha: new Date().toISOString(),
        cajaSistema: n(saldoCaja.value),
        cajaFisica: n(cajaFisica),
        faltanteSobrante: n(faltanteSobrante),
        nota,
      };

      // Movimiento de ajuste por la diferencia (mismo contenido que
      // registrarMovimiento con metodoPago 'efectivo', su valor por defecto)
      const diferencia = n(faltanteSobrante);
      const ajuste: MovCaja | null =
        Math.abs(diferencia) > 0.01
          ? {
              id: genId('mc'),
              fecha: new Date().toISOString(),
              tipo: diferencia > 0 ? 'ingreso' : 'egreso',
              monto: Math.abs(diferencia),
              concepto: `Ajuste por arqueo: ${nota || 'Diferencia de caja'}`,
              metodoPago: 'efectivo',
            }
          : null;

      await db.transaction('rw', [db.arqueos, db.movCaja, db.cambios], async () => {
        await P(db.arqueos, arqueo);
        if (ajuste) await P(db.movCaja, ajuste);
      });

      await cargarArqueos();
      await cargarMovCaja();
      // El ajuste de arqueo entra al libro diario: solo su asiento (P2-B,
      // 4.4). Sin diferencia no hay movimiento: nada que regenerar.
      if (ajuste)
        regenerarAsientosPorRefs([{ tabla: 'movCaja', id: ajuste.id }]).catch((e) =>
          console.warn('regenerar asientos', e)
        );

      return arqueo;
    } catch (e) {
      console.error('Error haciendo arqueo:', e);
      throw e;
    }
  }

  /**
   * Carga todos los datos de caja
   */
  async function cargarTodo() {
    await Promise.all([cargarMovCaja(), cargarArqueos()]);
  }

  // ===== EXPORTS =====
  return {
    movCaja,
    arqueos,
    saldoCaja,
    movimientosOrdenados,
    arqueosOrdenados,
    cajaNegativa,
    cargarMovCaja,
    movCajaCargado: cargaMovCaja.cargado,
    asegurarMovCaja: cargaMovCaja.asegurar,
    cargarArqueos,
    arqueosCargado: cargaArqueos.cargado,
    asegurarArqueos: cargaArqueos.asegurar,
    registrarMovimiento,
    hacerArqueo,
    cargarTodo,
  };
});

// ===== EXPORTS =====

export default useCajaStore;
