/**
 * Store de Caja
 * Gestiona el saldo de caja, arqueos y movimientos
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Arqueo, MovCaja } from '../types';
import {
  idMovCorreccionArqueo,
  MOTIVO_CORRECCION_MAX,
  MOTIVO_CORRECCION_PRESELECCIONADO,
  type CorreccionArqueo,
} from '../types/correcciones';
import { n, m } from '../utils/numero';
import { fmt, fmtFecha } from '../utils/formato';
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

/** Resultado de corregir un arqueo (salida a errores §3.3). */
export interface ResultadoCorreccionArqueo {
  /** Fila del arqueo ya corregida (o la vigente si fue no-op). */
  arqueo: Arqueo;
  /**
   * Movimiento compensatorio fechado hoy (`mc-corr-arq-<id>`), o null
   * si no hubo nada que corregir (doble toque / mismo valor).
   */
  compensatorio: MovCaja | null;
  /** Cuánto se mueve la caja con esta corrección (con signo). */
  deltaCaja: number;
  /** true si el valor ya era el destino: no se escribió nada. */
  yaEstaba: boolean;
}

/**
 * Prepara la corrección de un arqueo sin tocar la base (función pura:
 * la usa `corregirArqueo` dentro de su transacción y los tests de dos
 * teléfonos la usan para construir lo que escribiría cada uno).
 *
 * Mecanismo (diseño §0.3 y §3.3, un solo camino en período actual y
 * cerrado): la fila del arqueo se corrige en su sitio (contado y
 * diferencia nuevos, rastro en `correcciones[]`, conteo por billetes
 * retirado al rastro porque su suma debe cuadrar con `cajaFisica`) y
 * el efecto en caja/ganancia va en un movimiento compensatorio
 * fechado hoy con id determinista `mc-corr-arq-<arqueoId>` y concepto
 * que empieza por «Ajuste por arqueo», para que todos los lectores
 * actuales (saldo, ajustes del período, cierre, libro) lo cuenten en
 * el período actual sin cambiar una línea de lectores. El cierre de
 * un período ya cerrado no se reescribe: la corrección entra hoy.
 *
 * El compensatorio se recalcula siempre contra la diferencia
 * ORIGINAL (la de la primera corrección, o la de la fila si nunca se
 * corrigió): corregir dos veces reutiliza la misma fila y nunca se
 * apila otra reversión. Si el delta total queda en 0 el compensatorio
 * queda con monto 0 (no se borra: sin lápidas ni resurrecciones al
 * re-corregir o al sincronizar).
 *
 * Anular es llevar el contado a lo que el sistema esperaba
 * (`cajaSistema` original): diferencia 0 y `anulado: true`. Llega
 * igual por el botón «Anular» que tecleando ese valor a mano
 * (`anulando: false` en el diálogo): aquí manda el valor, no el
 * botón. Un arqueo anulado se revive escribiendo otro contado.
 *
 * Devuelve null si no hay nada que corregir (mismo contado que ya
 * hay, incluido un arqueo que cuadró): el doble toque es no-op y no
 * añade rastro ni compensatorio en 0.
 */
export function prepararCorreccionArqueo(
  arqueo: Arqueo,
  fisicaNueva: number,
  motivo: string,
  ahoraISO: string,
  correccionId: string
): ResultadoCorreccionArqueo | null {
  if (!isFinite(fisicaNueva) || fisicaNueva < 0) {
    throw new Error('Escribe cuánto efectivo hay, 0 o más.');
  }
  const sistema = arqueo.cajaSistema;
  if (sistema === undefined || sistema === null || !isFinite(Number(sistema)) || Number(sistema) < 0) {
    throw new Error(
      'Este arqueo no guarda lo que el sistema esperaba, así que no se puede corregir. Haz un arqueo nuevo para dejar la caja como está hoy.'
    );
  }
  const cajaSistema = m(sistema);
  // Contado vigente: el de la fila; en filas viejas sin cajaFisica se
  // deriva de sistema + diferencia guardada.
  const antesFisica =
    arqueo.cajaFisica !== undefined && arqueo.cajaFisica !== null && isFinite(Number(arqueo.cajaFisica))
      ? m(arqueo.cajaFisica)
      : m(cajaSistema + n(arqueo.faltanteSobrante));
  const despuesFisica = m(fisicaNueva);
  const antesDiferencia = m(antesFisica - cajaSistema);
  const despuesDiferencia = m(despuesFisica - cajaSistema);
  const quedaAnulado = despuesDiferencia === 0;
  // Mismo contado que ya hay: no-op aunque la marca `anulado` no
  // coincida. Un arqueo que cuadró (diferencia 0, sin marca) no se
  // «anula» corrigiéndolo al mismo valor: no escribe rastro ni
  // compensatorio en 0. Anular es llevarlo a lo esperado desde una
  // diferencia distinta de 0, y revivir es escribir otro contado.
  if (despuesFisica === antesFisica && arqueo.cajaFisica !== undefined && arqueo.cajaFisica !== null) {
    return null;
  }
  const previas = Array.isArray(arqueo.correcciones) ? arqueo.correcciones : [];
  // Rastro malformado (fila ajena/corrupta que la validación no
  // revisa por dentro): sin un antesDiferencia finito no se puede
  // reconstruir el original; se toma la diferencia vigente como
  // original de esta corrección en vez de inventar un 0 que
  // movería la caja de más.
  const diferenciaOriginal =
    previas.length > 0 && isFinite(Number(previas[0]?.antesDiferencia))
      ? m(previas[0].antesDiferencia)
      : antesDiferencia;
  const motivoFinal = (motivo || '').trim().slice(0, MOTIVO_CORRECCION_MAX) || MOTIVO_CORRECCION_PRESELECCIONADO;
  const billetesAntes = arqueo.billetes && Object.keys(arqueo.billetes).length > 0 ? { ...arqueo.billetes } : undefined;
  const correccion: CorreccionArqueo = {
    id: correccionId,
    fecha: ahoraISO,
    motivo: motivoFinal,
    antesFisica,
    despuesFisica,
    antesDiferencia,
    despuesDiferencia,
    ...(billetesAntes ? { billetesAntes } : {}),
  };
  const { billetes: _billetesQuitados, ...sinBilletes } = arqueo;
  const arqueoCorregido: Arqueo = {
    ...sinBilletes,
    cajaSistema,
    cajaFisica: despuesFisica,
    faltanteSobrante: despuesDiferencia,
    correcciones: [...previas, correccion],
    anulado: quedaAnulado,
  };
  const deltaTotal = m(despuesDiferencia - diferenciaOriginal);
  const fechaArqueo = fmtFecha(arqueo.fecha);
  const compensatorio: MovCaja = {
    id: idMovCorreccionArqueo(arqueo.id),
    fecha: ahoraISO,
    tipo: deltaTotal >= 0 ? 'ingreso' : 'egreso',
    monto: Math.abs(deltaTotal),
    concepto:
      'Ajuste por arqueo: corrección del arqueo ' +
      (fechaArqueo ? 'del ' + fechaArqueo : 'anterior') +
      ' · ' +
      motivoFinal,
    metodoPago: 'efectivo',
  };
  return {
    arqueo: arqueoCorregido,
    compensatorio,
    deltaCaja: m(despuesDiferencia - antesDiferencia),
    yaEstaba: false,
  };
}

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
          arqueo = {
            id: genId('arq'),
            fecha: new Date().toISOString(),
            cajaSistema: sistema,
            cajaFisica: n(cajaFisica),
            faltanteSobrante: diferencia,
            nota,
            // Salida a errores §5.4: el arqueo guarda el id de su
            // movimiento (antes el enlace era solo el prefijo del
            // concepto y la fecha parecida). Sin diferencia no hay
            // movimiento y el campo queda ausente.
            ...(ajuste ? { movId: ajuste.id } : {}),
            ...(billetesLimpios && Object.keys(billetesLimpios).length > 0 ? { billetes: billetesLimpios } : {}),
          };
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
   * Corrige el efectivo contado de un arqueo ya registrado (salida a
   * errores §3.3): tecleó 10.000 y eran 1.000, contó mal, o anula el
   * arqueo llevando el contado a lo que el sistema esperaba.
   *
   * Atómico: fila del arqueo corregida + movimiento compensatorio
   * fechado hoy (`mc-corr-arq-<id>`) en UNA transacción con `cambios`
   * en el alcance, escrituras adyacentes arqueo → compensatorio para
   * que en sync gane el mismo teléfono en las dos filas. Relee el
   * arqueo fresco dentro de la transacción: si otro teléfono o
   * pestaña ya lo corrigió, manda el estado fresco, no la foto del
   * diálogo. Doble toque: si el contado ya es el destino, no-op sin
   * rastro nuevo.
   *
   * Vale igual en período actual y cerrado (un solo camino): el
   * compensatorio fechado hoy entra en la caja y en la ganancia del
   * período actual; un cierre apoyado en ese arqueo no se reescribe.
   * La caja puede quedar negativa al revertir (ese dinero ya se usó):
   * se permite, el resumen del diálogo lo avisa antes de guardar;
   * bloquear dejaría el error sin salida.
   */
  async function corregirArqueo(
    arqueoId: string,
    fisicaNueva: number,
    motivo: string
  ): Promise<ResultadoCorreccionArqueo> {
    try {
      if (cargaInicioFallida()) {
        throw new Error('No se pudo cargar la caja: reintenta la carga desde el aviso de arriba antes de corregir.');
      }
      let resultado!: ResultadoCorreccionArqueo;
      await db.transaction('rw', [db.arqueos, db.movCaja, db.cambios], async () => {
        const fresco = await db.arqueos.get(arqueoId);
        if (!fresco) {
          throw new Error('Ese arqueo ya no está en el historial. Vuelve a abrir Caja y revisa los últimos arqueos.');
        }
        const preparado = prepararCorreccionArqueo(
          fresco,
          fisicaNueva,
          motivo,
          new Date().toISOString(),
          genId('corr')
        );
        if (!preparado) {
          resultado = { arqueo: fresco, compensatorio: null, deltaCaja: 0, yaEstaba: true };
          return;
        }
        await P(db.arqueos, preparado.arqueo);
        if (preparado.compensatorio) await P(db.movCaja, preparado.compensatorio);
        resultado = preparado;
      });

      if (!resultado.yaEstaba) {
        await cargarArqueos();
        await cargarMovCaja();
        // El compensatorio entra al libro como ajuste de caja fechado
        // hoy; si quedó en monto 0, la regeneración borra el asiento
        // que hubiera. Si el libro falla, los totales ya están bien y
        // la próxima regeneración lo repara (es idempotente).
        if (resultado.compensatorio) {
          await regenerarAsientosPorRefs([{ tabla: 'movCaja', id: resultado.compensatorio.id }]).catch((e) =>
            console.warn('regenerar asientos', e)
          );
        }
      }
      return resultado;
    } catch (e) {
      console.error('Error corrigiendo arqueo:', e);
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
    corregirArqueo,
    cargarTodo,
    cargas,
  };
});

// ===== EXPORTS =====

export default useCajaStore;
