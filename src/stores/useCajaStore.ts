/**
 * Store de Caja
 * Gestiona el saldo de caja, arqueos y movimientos
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Arqueo, MovCaja } from '../types';
import { n, m } from '../utils/numero';
import { fmt } from '../utils/formato';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { crearEnPeriodo, ordenarPorFecha } from '../utils/fecha';
import { totalBilletes, limpiarConteo } from '../utils/billetes';
import { regenerarAsientosPorRefs } from '../services/libroDiario';
import { useVentasStore } from './useVentasStore';
import { useCapitalStore } from './useCapitalStore';
import { useConfigStore } from './useConfigStore';
import { useComprasStore } from './useComprasStore';
import { crearRegistroCargas } from './cargaPerezosa';
import { agregadoVigente, agregadosArranque } from './agregadosArranque';
import { cargaInicioFallida } from './cargaInicio';
import { saldoCajaFresco } from '../services/saldoCaja';

export const useCajaStore = defineStore('caja', () => {
  // ===== STORES DEPENDIENTES =====
  // C-P2 (lote r14): NINGÚN store se instancia en el setup. Cada getter
  // y cada acción llama a useXStore() dentro, donde lo usa (patrón lazy
  // de la skill pinia y de useTurnosStore): así la creación de este
  // store no tira de ventas/capital/config/compras y no cierra el ciclo
  // capital → cierres → caja → capital en la inicialización.

  // ===== ESTADO =====
  const movCaja = ref<MovCaja[]>([]);
  const arqueos = ref<Arqueo[]>([]);

  const cargas = crearRegistroCargas({ movCaja: cargarMovCaja, arqueos: cargarArqueos });

  // ===== GETTERS =====

  /**
   * Saldo actual de caja (ver `saldoCajaDe` para la fórmula: es un saldo
   * ACUMULATIVO, no un total de período).
   */
  // Oleada 4: el saldo se compone de los totales de cada store, que a
  // su vez leen el agregado de arranque mientras su tabla no esté en
  // memoria. La fórmula es la de `saldoCajaDe` (ini + aportes +
  // efectivo − compras − retiros + arqueos), componente a componente:
  // aportesTotal ya es «capital sin la fila inicial + socios activos».
  const netoMovCaja = computed(() =>
    cargas.movCaja.cargado.value || movCaja.value.length > 0
      ? m(
          movCaja.value.filter((x) => x.tipo === 'ingreso').reduce((s, x) => s + n(x.monto), 0) -
            movCaja.value.filter((x) => x.tipo === 'egreso').reduce((s, x) => s + n(x.monto), 0)
        )
      : (agregadoVigente()?.movCaja.neto ?? 0)
  );
  const saldoCaja = computed(() =>
    m(
      n(useConfigStore().capitalInicial) +
        useCapitalStore().aportesTotal +
        useVentasStore().ventasEfectivoTotal -
        useComprasStore().comprasTotal -
        useCapitalStore().retirosTotal +
        netoMovCaja.value
    )
  );

  /**
   * Ajustes de arqueo del período actual (lote C1/E10): sobrantes de
   * caja (+) y faltantes (−) según los movimientos "Ajuste por arqueo"
   * que crea hacerArqueo. Es la contrapartida en el período de la
   * cuenta Ajustes de caja del libro diario: un sobrante es ingreso del
   * período y un faltante es gasto del período, así que entra en
   * gananciaNetaPeriodo (una sola regla, coherente con el balance
   * general). Los espejos de gastos/abonos no llevan ese concepto y
   * quedan fuera, igual que en el libro.
   */
  const ajustesArqueoPeriodo = computed(() => {
    if (!cargas.movCaja.cargado.value && movCaja.value.length === 0) {
      const a = agregadoVigente(useConfigStore().periodoInicio);
      if (a) return a.movCaja.ajustesArqueoPeriodo;
      if (agregadosArranque.value) return 0;
    }
    const enPeriodoActual = crearEnPeriodo(useConfigStore().periodoInicio);
    return m(
      movCaja.value
        .filter((x) => enPeriodoActual(x.fecha) && (x.concepto || '').startsWith('Ajuste por arqueo'))
        .reduce((s, x) => s + (x.tipo === 'ingreso' ? n(x.monto) : -n(x.monto)), 0)
    );
  });

  /**
   * Movimientos de caja ordenados por fecha
   */
  const movimientosOrdenados = computed(() => {
    return ordenarPorFecha(movCaja.value, (a) => a.fecha);
  });

  /**
   * Arqueos ordenados por fecha
   */
  const arqueosOrdenados = computed(() => {
    return ordenarPorFecha(arqueos.value, (a) => a.fecha);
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

  /**
   * Carga los movimientos de caja desde IndexedDB
   */
  async function cargarMovCaja() {
    try {
      movCaja.value = await db.movCaja.toArray();
      cargas.movCaja.marcarCargado();
    } catch (e) {
      console.error('Error cargando movimientos de caja:', e);
      throw e;
    }
  }

  /**
   * Carga los arqueos desde IndexedDB
   */
  async function cargarArqueos() {
    try {
      arqueos.value = await db.arqueos.toArray();
      cargas.arqueos.marcarCargado();
    } catch (e) {
      console.error('Error cargando arqueos:', e);
      throw e;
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
   *
   * `billetes` (#9, mercado 2): conteo por denominación del efectivo
   * contado (tantos billetes de 1.000, tantos de 500…); el total contado
   * es la suma y se guarda en `cajaFisica`. El desglose queda en el
   * registro para auditar el arqueo después. Sin él, el arqueo es el
   * de antes (total escrito a mano).
   */
  async function hacerArqueo(
    cajaFisica: number,
    faltanteSobrante: number,
    nota = '',
    billetes?: Record<number, number>
  ) {
    try {
      // H-E2 (lote r3): sin la carga de inicio, `saldoCaja` es 0 o
      // parcial y el arqueo confirmaría una diferencia inventada. Se
      // bloquea hasta que la carga tenga éxito (banner con Reintentar).
      if (cargaInicioFallida()) {
        throw new Error('No se pudo cargar la caja: reintenta la carga desde el aviso de arriba antes de arquear.');
      }
      // isFinite: valores ∞ en el conteo físico corromperían caja/arqueos
      if (!isFinite(n(cajaFisica)) || !isFinite(n(faltanteSobrante)) || n(cajaFisica) < 0) {
        throw new Error('Valores de arqueo inválidos');
      }
      // El desglose tiene que sumar el total contado: un conteo que no
      // cuadra con el físico es un error de tipeo, no un arqueo.
      const billetesLimpios = billetes ? limpiarConteo(billetes) : undefined;
      if (billetesLimpios && Object.keys(billetesLimpios).length > 0) {
        const totalContado = totalBilletes(billetesLimpios);
        if (Math.abs(totalContado - n(cajaFisica)) > 0.01) {
          throw new Error(
            'El conteo por billetes suma ' +
              fmt(totalContado) +
              ' y el total contado es ' +
              fmt(n(cajaFisica)) +
              ': revisa el conteo'
          );
        }
      }
      // Auditoría 22: la diferencia se recalcula contra el saldo
      // FRESCO dentro de la transacción; el parámetro
      // faltanteSobrante (congelado al abrir la confirmación) ya no
      // manda. Así cajaSistema + diferencia = cajaFisica siempre.
      let arqueo!: Arqueo;
      let ajuste: MovCaja | null = null;
      await db.transaction(
        'rw',
        [db.arqueos, db.movCaja, db.cambios, db.ventas, db.compras, db.capital, db.socios, db.retiros, db.config],
        async () => {
          const sistema = await saldoCajaFresco(n(useConfigStore().capitalInicial));
          const diferencia = m(n(cajaFisica) - sistema);
          arqueo = {
            id: genId('arq'),
            fecha: new Date().toISOString(),
            cajaSistema: sistema,
            cajaFisica: n(cajaFisica),
            faltanteSobrante: diferencia,
            nota,
            ...(billetesLimpios && Object.keys(billetesLimpios).length > 0 ? { billetes: billetesLimpios } : {}),
          };
          ajuste =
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
          await P(db.arqueos, arqueo);
          if (ajuste) await P(db.movCaja, ajuste);
        }
      );

      await cargarArqueos();
      await cargarMovCaja();
      // El ajuste de arqueo entra al libro diario: solo su asiento (P2-B,
      // 4.4). Sin diferencia no hay movimiento: nada que regenerar.
      const ajusteFinal = ajuste as MovCaja | null;
      if (ajusteFinal)
        regenerarAsientosPorRefs([{ tabla: 'movCaja', id: ajusteFinal.id }]).catch((e) =>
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
    ajustesArqueoPeriodo,
    movimientosOrdenados,
    arqueosOrdenados,
    cajaNegativa,
    cargarMovCaja,
    movCajaCargado: cargas.movCaja.cargado,
    asegurarMovCaja: cargas.movCaja.asegurar,
    cargarArqueos,
    arqueosCargado: cargas.arqueos.cargado,
    asegurarArqueos: cargas.arqueos.asegurar,
    registrarMovimiento,
    hacerArqueo,
    cargarTodo,
    cargas,
  };
});

// ===== EXPORTS =====

export default useCajaStore;
