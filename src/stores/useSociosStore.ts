/**
 * Store de Socios y repartos (C-M4, lote r16).
 *
 * Separado de `useCapitalStore`, que acumulaba 4 tablas (capital,
 * retiros, socios, distribuciones) y 29 funciones: un store por
 * responsabilidad (skill pinia). Gestiona socios, distribuciones
 * (repartos de ganancia entre socios) y sus cargas perezosas.
 *
 * Los consumidores importan de aquí directamente (sin fachada en
 * `useCapitalStore`): CajaView, recarga.ts, useCajaStore,
 * useTurnosStore, useCuadre, importacion.ts y App.vue.
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Socio, Distribucion } from '../types';
import { n, m } from '../utils/numero';
import { EPSILON_DINERO } from '../utils/dinero';
import { genId } from '../utils/id';
import { P, clean } from '../utils/persistencia';
import { db } from '../db';
import { saldoCajaFresco } from '../services/saldoCaja';
import { mensajeMaximoSacar, puedesSacarAhora } from '../services/puedesSacar';
import { gananciasAcumuladasFrescas } from '../services/ganancias';
import { useConfigStore } from './useConfigStore';
import { recargarStoresRefs } from './recarga';
import { crearRegistroCargas } from './cargaPerezosa';
import { agregadoVigente } from './agregadosArranque';

/**
 * Montos de un reparto entre socios (P3, HITO 3): cada socio recibe
 * m(monto × pct / 100) y el residuo del redondeo a 4 decimales
 * (monto − suma) se asigna al socio de mayor porcentaje (último en caso
 * de empate): la suma repartida es exactamente el monto. Misma regla
 * que registrarReparto; la vista la usa para el preview, para que lo
 * que se ve antes de ejecutar cuadre exacto con lo que se guarda.
 */
export function calcularMontosReparto(
  monto: number,
  socios: { id: string; porcentaje: number }[]
): { socioId: string; monto: number }[] {
  const montos = socios.map((s) => ({ socioId: s.id, monto: m((monto * n(s.porcentaje)) / 100) }));
  const suma = m(montos.reduce((s, d) => s + n(d.monto), 0));
  const residuo = m(monto - suma);
  if (Math.abs(residuo) > 0 && montos.length > 0) {
    let idxMayor = 0;
    socios.forEach((s, i) => {
      // idxMayor siempre apunta a un socio válido (empieza en 0 y solo
      // toma índices del propio forEach); la guarda es para el
      // compilador con noUncheckedIndexedAccess (C-M8, lote r14).
      const mayor = socios[idxMayor];
      if (mayor && n(s.porcentaje) >= n(mayor.porcentaje)) idxMayor = i;
    });
    const montoMayor = montos[idxMayor];
    if (montoMayor) montoMayor.monto = m(n(montoMayor.monto) + residuo);
  }
  return montos;
}

export const useSociosStore = defineStore('socios', () => {
  // ===== ESTADO =====
  const socios = ref<Socio[]>([]);
  const distribuciones = ref<Distribucion[]>([]);

  const cargas = crearRegistroCargas({ socios: cargarSocios, distribuciones: cargarDistribuciones });

  // ===== GETTERS =====

  /** Socios activos. */
  const sociosActivos = computed(() => socios.value.filter((s) => s.activo !== false));

  /**
   * Socios ordenados por nombre
   */
  const sociosOrdenados = computed(() => {
    // (nombre || ''): un socio inyectado/imports sin nombre reventaba
    // localeCompare y mataba CajaView completa (render defensivo)
    return socios.value.slice().sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''));
  });

  /** Suma de porcentajes de participación de socios activos. */
  const sumaPorcentajes = computed(() =>
    cargas.socios.cargado.value || socios.value.length > 0
      ? m(sociosActivos.value.reduce((acc, s) => acc + n(s.porcentaje), 0))
      : (agregadoVigente()?.socios.sumaPorcentajes ?? 0)
  );

  /** Aportes de socios activos (agregado de arranque si socios no cargó). */
  const aportesActivosTotal = computed(() =>
    cargas.socios.cargado.value || socios.value.length > 0
      ? m(sociosActivos.value.reduce((acc, s) => acc + n(s.aporte), 0))
      : (agregadoVigente()?.socios.aportesActivos ?? 0)
  );

  /** Total distribuido entre socios. */
  const totalDistribuido = computed(() => m(distribuciones.value.reduce((acc, d) => acc + n(d.monto), 0)));

  // ===== ACCIONES =====

  // Carga perezosa (4.8): la vista asegura la tabla al entrar; el arranque
  // solo la carga si forma parte del conjunto de inicio (ver recarga.ts).
  // C-M9: registro `cargas` en vez de 3 miembros por tabla.

  /**
   * Carga los socios desde IndexedDB
   */
  async function cargarSocios() {
    try {
      socios.value = await db.socios.toArray();
      cargas.socios.marcarCargado();
    } catch (e) {
      console.error('Error cargando socios:', e);
      throw e;
    }
  }

  /**
   * Carga las distribuciones desde IndexedDB
   */
  async function cargarDistribuciones() {
    try {
      distribuciones.value = await db.distribuciones.toArray();
      cargas.distribuciones.marcarCargado();
    } catch (e) {
      console.error('Error cargando distribuciones:', e);
      throw e;
    }
  }

  /**
   * Reparte ganancia entre socios activos según su porcentaje.
   *
   * Movida desde CajaView (antes SociosView; ronda 4 red-team, #16): la vista validaba
   * contra el snapshot reactivo (porcentajes y disponible) FUERA de la
   * transacción y luego escribía — otra pestaña que editara socios o
   * retirara en el medio producía repartos mal divididos o sobregiros.
   * Aquí todo se re-valida con datos FRESCOS dentro de la transacción.
   */
  async function registrarReparto(montoNum: number, conceptoTxt: string) {
    const monto = n(montoNum);
    const concepto = (conceptoTxt || '').trim() || 'Reparto de ganancia';
    if (!isFinite(monto) || monto <= 0) throw new Error('Monto inválido');

    let repartido = 0;
    // El id del retiro se decide antes de la transacción: lo necesita la
    // regeneración incremental del libro (P2-B, 4.4).
    const retiroRepartoId = genId('r');
    // C-P2 (lote r14): el store de capital se resuelve aquí dentro, no
    // en el setup. OJO: fuera del store, Pinia desenvuelve los computed:
    // `gananciasAcumuladas` ya es el número, no un ComputedRef (en
    // useCapitalStore era `.value` porque allí era el ref local).
    await db.transaction(
      'rw',
      [
        db.distribuciones,
        db.retiros,
        db.socios,
        db.cambios,
        db.ventas,
        db.compras,
        db.capital,
        db.movCaja,
        db.config,
        db.cierres,
        db.gastos,
        db.ajustes,
        db.lotes,
      ],
      async () => {
        // Socios FRESCOS: otra pestaña pudo editar porcentajes/activo
        const sociosFrescos = (await db.socios.toArray()).filter((s) => s && s.activo !== false);
        if (!sociosFrescos.length) throw new Error('Sin socios activos');
        const suma = m(sociosFrescos.reduce((acc, s) => acc + n(s.porcentaje), 0));
        if (Math.abs(suma - 100) > 0.01) throw new Error(`Los porcentajes deben sumar 100% (actual: ${suma}%)`);

        // Retiros de ganancia FRESCOS: otra pestaña pudo retirar
        const frescos = await db.retiros.toArray();
        const yaRetirado = m(
          frescos.filter((r) => (r.tipoRetiro || 'ganancia') === 'ganancia').reduce((s, r) => s + n(r.monto), 0)
        );
        // Auditoría 23: acumulado fresco dentro de la transacción.
        const disponibleReal = m((await gananciasAcumuladasFrescas(useConfigStore().periodoInicio)) - yaRetirado);
        // E2: el reparto también saca efectivo del cajón: no puede
        // superar la caja real (datos FRESCOS dentro de la transacción).
        // #3/#28: el máximo anunciado nunca supera ese efectivo.
        const cajaFresca = await saldoCajaFresco();
        if (monto > puedesSacarAhora(disponibleReal, cajaFresca) + EPSILON_DINERO)
          throw new Error(mensajeMaximoSacar(disponibleReal, cajaFresca));

        const montos = calcularMontosReparto(monto, sociosFrescos);
        const dists = sociosFrescos.map((s, i) => {
          // montos tiene la misma longitud que sociosFrescos (lo genera
          // calcularMontosReparto desde esa lista); la guarda es para el
          // compilador con noUncheckedIndexedAccess (C-M8, lote r14).
          const montoI = montos[i];
          if (!montoI) throw new Error('Reparto sin monto para el socio ' + s.id);
          return {
            id: genId('di'),
            fecha: new Date().toISOString(),
            socioId: s.id,
            socioNombre: s.nombre,
            montoTotal: monto,
            monto: montoI.monto,
            porcentaje: n(s.porcentaje),
            concepto,
          };
        });
        await db.distribuciones.bulkPut(dists.map((x) => clean(x)));
        await P(db.retiros, {
          id: retiroRepartoId,
          fecha: new Date().toISOString(),
          monto,
          concepto: 'Reparto a socios: ' + concepto,
          socios: dists.map((d) => ({ socioId: d.socioId, nombre: d.socioNombre, monto: d.monto })),
        });
        repartido = dists.length;
      }
    );

    // recarga.ts ya NO importa los stores estáticamente (C-P1, lote
    // r14): resuelve cada tabla con import dinámico dentro de su función,
    // así que el ciclo capital → recarga → capital no existe.
    // Solo el asiento del retiro del reparto (P2-B, 4.4).
    await recargarStoresRefs([{ tabla: 'retiros', id: retiroRepartoId }], 'distribuciones', 'retiros', 'asientos');
    return repartido;
  }

  /**
   * Elimina un socio CONSERVANDO su aporte como movimiento de capital.
   *
   * El aporte inicial es dinero que ya entró al negocio (está en la caja o
   * convertido en inventario): borrar el socio sin más lo hacía desaparecer
   * de aportesTotal y descuadraba saldoCaja en silencio. Se materializa como
   * movimiento de capital con nota explicativa: la caja no cambia.
   */
  async function eliminarSocio(id: string) {
    // Auditoría 24: releer dentro de la transacción; id determinista
    // del aporte conservado para que una doble eliminación no duplique.
    const aporteConservadoId = 'k-cons-' + id;
    let aporte = 0;
    await db.transaction('rw', db.socios, db.capital, db.cambios, async () => {
      const s = await db.socios.get(id);
      if (!s) throw new Error('Socio no encontrado');
      // Socio inactivo: su aporte no suma a caja, conservarlo crearía
      // dinero fantasma.
      aporte = s.activo !== false ? n(s.aporte) : 0;
      if (aporte > 0 && !(await db.capital.get(aporteConservadoId)))
        await P(db.capital, {
          id: aporteConservadoId,
          fecha: new Date().toISOString(),
          monto: aporte,
          nota: 'Aporte conservado (socio eliminado): ' + s.nombre,
          // P4: el aporte conserva su socio original (y la marca): así
          // no reaparece como "aporte sin asignar" (ver
          // esAporteSinAsignar) ni se puede migrar a otro socio.
          socioId: id,
          socioEliminado: true,
        });
      await db.socios.delete(id);
    });
    // Ídem registrarReparto (C-P1): recarga resuelve por import dinámico.
    // Solo los asientos afectados: el aporte conservado y el aporte inicial
    // del socio eliminado (P2-B, 4.4).
    await recargarStoresRefs(
      [
        ...(aporte > 0 ? [{ tabla: 'capital' as const, id: aporteConservadoId }] : []),
        { tabla: 'socios' as const, id },
      ],
      'socios',
      'capital',
      'asientos'
    );
    return aporte;
  }

  /**
   * Carga todos los datos de socios
   */
  async function cargarTodo() {
    await Promise.all([cargarSocios(), cargarDistribuciones()]);
  }

  // ===== EXPORTS =====
  return {
    socios,
    distribuciones,
    sociosOrdenados,
    sociosActivos,
    sumaPorcentajes,
    aportesActivosTotal,
    totalDistribuido,
    cargas,
    cargarSocios,
    cargarDistribuciones,
    registrarReparto,
    eliminarSocio,
    cargarTodo,
  };
});

export default useSociosStore;
