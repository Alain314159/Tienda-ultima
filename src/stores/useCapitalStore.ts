/**
 * Store de Capital y Patrimonio
 * Gestiona capital inicial, aportes, retiros y socios
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { MovCapital, Retiro, Socio, Distribucion } from '../types';
import { n, m } from '../utils/numero';
import { ordenarPorFecha } from '../utils/fecha';
import { P, genId, clean } from '../utils/id';
import { db } from '../db';
import { programarRegeneracionAsientos } from '../services/libroDiario';
import { useConfigStore } from './useConfigStore';
import { useCierresStore } from './useCierresStore';
import { saldoCajaFresco } from '../services/saldoCaja';
import { recargarStoresRefs } from './recarga';
import { crearCargaPerezosa } from './cargaPerezosa';

/**
 * ¿Es un aporte de capital "sin asignar" (pendiente de migrar a un
 * socio)? No lo es si ya tiene socio, si es un aporte conservado de un
 * socio eliminado (lote C1/P4: el dinero sigue en el negocio, pero el
 * socio ya no existe) ni si es un conservado viejo, que solo se
 * reconoce por su nota (antes de C1 no se guardaba `socioId`).
 */
export function esAporteSinAsignar(x: MovCapital): boolean {
  if (x.socioId || x.socioEliminado) return false;
  return !(x.nota || '').startsWith('Aporte conservado');
}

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

export const useCapitalStore = defineStore('capital', () => {
  // ===== STORES DEPENDIENTES =====
  // C-P2 (lote r14): NINGÚN store se instancia en el setup. Cada getter
  // llama a useXStore() dentro, donde lo usa (patrón lazy de la skill
  // pinia y de useTurnosStore): config solo lo usa capitalTotal y
  // cierres solo gananciasAcumuladas.

  // ===== ESTADO =====
  const capital = ref<MovCapital[]>([]);
  const retiros = ref<Retiro[]>([]);
  const socios = ref<Socio[]>([]);
  const distribuciones = ref<Distribucion[]>([]);

  // C-P6 (lote r15): los formularios de retiro/aporte ya NO viven aquí
  // (son estado de UI: viven locales en CajaView). Las acciones reciben
  // los valores como parámetros; los tests ya no presetan el store.
  // NOTA: el alta/edición de socios vive en CajaView (guardarSocio): el
  // aporte inicial es un hecho contable (Caja↔Capital) y la vista lo protege.
  // La vieja registrarSocio/socioForm de aquí estaba sin usar y permitía
  // editar el aporte libremente (descuadraba la caja en silencio).

  // ===== GETTERS =====

  /** Socios activos. */
  const sociosActivos = computed(() => socios.value.filter((s) => s.activo !== false));

  /**
   * Total de aportes: entradas de capital registradas MÁS los aportes
   * iniciales de los socios activos (dinero real que entró al negocio).
   * Antes el "Aporte inicial" del socio era solo metadato invisible: la caja
   * quedaba en $0 tras registrarlo y la compra saltaba "Caja insuficiente".
   */
  const aportesTotal = computed(() => {
    const capitalSum = capital.value.reduce((s, x) => s + n(x.monto), 0);
    const sociosSum = sociosActivos.value.reduce((s, x) => s + n(x.aporte), 0);
    return m(capitalSum + sociosSum);
  });

  /**
   * Total de capital (inicial + aportes)
   */
  const capitalTotal = computed(() => {
    return m(n(useConfigStore().capitalInicial) + aportesTotal.value);
  });

  /**
   * Total de retiros de capital
   */
  const retirosCapitalTotal = computed(() => {
    return m(retiros.value.filter((r) => r.tipoRetiro === 'capital').reduce((s, x) => s + n(x.monto), 0));
  });

  /**
   * Total de retiros de ganancia
   */
  const retirosGananciaTotal = computed(() => {
    return m(
      retiros.value.filter((r) => (r.tipoRetiro || 'ganancia') === 'ganancia').reduce((s, x) => s + n(x.monto), 0)
    );
  });

  /**
   * Total de todos los retiros
   */
  const retirosTotal = computed(() => {
    return m(retiros.value.reduce((s, x) => s + n(x.monto), 0));
  });

  /**
   * Capital disponible (para retiros)
   */
  const capitalDisponible = computed(() => {
    return m(capitalTotal.value - retirosCapitalTotal.value);
  });

  /**
   * Ganancias acumuladas (de cierres + período actual)
   */
  const gananciasAcumuladas = computed(() => {
    const cierresStore = useCierresStore();
    return m(cierresStore.cierres.reduce((s, c) => s + n(c.ganancia), 0) + cierresStore.gananciaNetaPeriodo);
  });

  /**
   * Ganancia disponible (para retiros)
   */
  const gananciaDisponible = computed(() => {
    return m(gananciasAcumuladas.value - retirosGananciaTotal.value);
  });

  /**
   * Socios ordenados por nombre
   */
  const sociosOrdenados = computed(() => {
    // (nombre || ''): un socio inyectado/imports sin nombre reventaba
    // localeCompare y mataba CajaView completa (render defensivo)
    return socios.value.slice().sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''));
  });

  /** Suma de porcentajes de participación de socios activos. */
  const sumaPorcentajes = computed(() => m(sociosActivos.value.reduce((acc, s) => acc + n(s.porcentaje), 0)));

  /** Total distribuido entre socios. */
  const totalDistribuido = computed(() => m(distribuciones.value.reduce((acc, d) => acc + n(d.monto), 0)));

  /**
   * Movimientos de patrimonio (aportes + retiros)
   */
  const movPatrimonio = computed(() => {
    const movs = [
      ...capital.value.map((x) => ({
        id: x.id,
        tipo: 'Aporte',
        fecha: x.fecha,
        monto: x.monto,
        nota: x.nota,
      })),
      ...retiros.value.map((x) => ({
        id: x.id,
        tipo: x.tipoRetiro === 'capital' ? 'Retiro (capital)' : 'Retiro (ganancia)',
        fecha: x.fecha,
        monto: x.monto,
        nota: x.concepto,
      })),
    ];

    return ordenarPorFecha(movs, (a) => a.fecha);
  });

  // ===== ACCIONES =====

  // Carga perezosa (4.8): la vista asegura la tabla al entrar; el arranque
  // solo la carga si forma parte del conjunto de inicio (ver recarga.ts).
  const cargaCapital = crearCargaPerezosa(cargarCapital);
  const cargaRetiros = crearCargaPerezosa(cargarRetiros);
  const cargaSocios = crearCargaPerezosa(cargarSocios);
  const cargaDistribuciones = crearCargaPerezosa(cargarDistribuciones);

  /**
   * Carga el capital desde IndexedDB
   */
  async function cargarCapital() {
    try {
      capital.value = await db.capital.toArray();
      cargaCapital.marcarCargado();
    } catch (e) {
      console.error('Error cargando capital:', e);
      throw e;
    }
  }

  /**
   * Carga los retiros desde IndexedDB
   */
  async function cargarRetiros() {
    try {
      retiros.value = await db.retiros.toArray();
      cargaRetiros.marcarCargado();
    } catch (e) {
      console.error('Error cargando retiros:', e);
      throw e;
    }
  }

  /**
   * Carga los socios desde IndexedDB
   */
  async function cargarSocios() {
    try {
      socios.value = await db.socios.toArray();
      cargaSocios.marcarCargado();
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
      cargaDistribuciones.marcarCargado();
    } catch (e) {
      console.error('Error cargando distribuciones:', e);
      throw e;
    }
  }

  /**
   * Registra un retiro.
   *
   * La validación contra `gananciaDisponible`/`capitalDisponible` (snapshot
   * reactivo) es solo UX: la re-validación autoritativa ocurre DENTRO de la
   * transacción con los retiros FRESCOS de la BD. Sin esto, dos pestañas
   * (o una restauración a mitad de camino) validaban contra el mismo
   * snapshot viejo y ambas pasaban → sobregiro (#16 red-team).
   *
   * E2 (lote C1): lo mismo vale para la CAJA. La ganancia disponible
   * puede ser mayor que el efectivo del cajón (ventas a crédito o por
   * transferencia cuentan como ganancia pero no entraron a caja), así
   * que un retiro por la ganancia disponible podía dejar la caja en
   * negativo. El monto se valida también contra `saldoCaja`, con datos
   * frescos dentro de la transacción, y se rechaza si lo supera.
   */
  async function registrarRetiro(datos: { monto?: string | number; concepto?: string; tipo?: string } = {}) {
    // C-P4 (lote r15): la validación del monto vive en retiroSchema
    // (finito y > 0); el concepto obligatorio es regla de negocio de
    // la vista y queda aquí (el schema lo deja opcional por diseño).
    // P2-A: import dinámico (ver useProductosStore): Zod no pesa en
    // el arranque; este store está en el grafo inicial.
    const { retiroSchema, validar } = await import('../schemas/index');
    const v = validar(retiroSchema, { monto: datos.monto, concepto: datos.concepto ?? '' });
    if (!v.ok) throw new Error(v.error);
    const monto = v.data.monto;
    const concepto = (v.data.concepto || '').trim();
    const tipo = datos.tipo || 'ganancia';

    if (!concepto) throw new Error('Concepto obligatorio');

    const max = tipo === 'capital' ? capitalDisponible.value : gananciaDisponible.value;
    if (monto > max + 0.01) throw new Error(`Máximo ${m(max)}`);
    // E2 (pre-check UX con datos frescos de la BD; la autoritativa va en la tx)
    const cajaFrescaAntes = await saldoCajaFresco();
    if (monto > cajaFrescaAntes + 0.01) throw new Error(`Caja insuficiente: hay ${m(cajaFrescaAntes)}`);

    // El id se decide antes de la transacción: lo necesita la
    // regeneración incremental del libro (P2-B, 4.4).
    const retiroId = genId('r');
    await db.transaction(
      'rw',
      [db.retiros, db.cambios, db.ventas, db.compras, db.capital, db.socios, db.movCaja, db.config],
      async () => {
        // Retiros FRESCOS: lo que la otra pestaña retiró después del snapshot
        const frescos = await db.retiros.toArray();
        const yaRetirado = m(
          frescos
            .filter((r) =>
              tipo === 'capital' ? r.tipoRetiro === 'capital' : (r.tipoRetiro || 'ganancia') === 'ganancia'
            )
            .reduce((s, r) => s + n(r.monto), 0)
        );
        const acumulado = tipo === 'capital' ? capitalTotal.value : gananciasAcumuladas.value;
        const disponibleReal = m(acumulado - yaRetirado);
        if (monto > disponibleReal + 0.01) throw new Error(`Máximo ${m(disponibleReal)}`);

        // E2: la caja es el límite físico del retiro — con datos FRESCOS
        // (otra pestaña pudo vender/comprar/retirar después del snapshot).
        const cajaFresca = await saldoCajaFresco();
        if (monto > cajaFresca + 0.01) throw new Error(`Caja insuficiente: hay ${m(cajaFresca)}`);

        await P(db.retiros, {
          id: retiroId,
          fecha: new Date().toISOString(),
          monto,
          concepto,
          tipoRetiro: tipo,
        });
      }
    );

    await cargarRetiros();
    // Los retiros entran al libro diario: solo su asiento (P2-B, 4.4)
    programarRegeneracionAsientos(250, [{ tabla: 'retiros', id: retiroId }]).catch((e) =>
      console.warn('regenerar asientos', e)
    );

    // C-P6: el formulario vive en la vista; es ella quien lo limpia al
    // recibir el éxito (el store ya no tiene estado de UI que resetear).
    return { exito: true, tipo };
  }

  /**
   * Registra un aporte
   */
  async function registrarAporte(datos: { monto?: string | number; nota?: string; socioId?: string } = {}) {
    // C-P4 (lote r15): la validación del monto vive en retiroSchema
    // (mismo schema que el retiro: monto finito > 0). P2-A: import
    // dinámico, Zod fuera del arranque.
    const { retiroSchema, validar } = await import('../schemas/index');
    const v = validar(retiroSchema, { monto: datos.monto });
    if (!v.ok) throw new Error(v.error);
    const monto = v.data.monto;

    // El id se decide antes de escribir: lo necesita la regeneración
    // incremental del libro (P2-B, 4.4).
    const aporteId = genId('k');
    await P(db.capital, {
      id: aporteId,
      fecha: new Date().toISOString(),
      monto,
      nota: datos.nota || '',
      socioId: datos.socioId || null,
    });

    await cargarCapital();
    // Los aportes entran al libro diario: solo su asiento (P2-B, 4.4)
    programarRegeneracionAsientos(250, [{ tabla: 'capital', id: aporteId }]).catch((e) =>
      console.warn('regenerar asientos', e)
    );

    // C-P6: el formulario vive en la vista; es ella quien lo limpia.
    return true;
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
    await db.transaction(
      'rw',
      [db.distribuciones, db.retiros, db.socios, db.cambios, db.ventas, db.compras, db.capital, db.movCaja, db.config],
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
        const disponibleReal = m(gananciasAcumuladas.value - yaRetirado);
        if (monto > disponibleReal + 0.01) throw new Error(`Máximo ${m(disponibleReal)}`);

        // E2: el reparto también saca efectivo del cajón: no puede
        // superar la caja real (datos FRESCOS dentro de la transacción).
        const cajaFresca = await saldoCajaFresco();
        if (monto > cajaFresca + 0.01) throw new Error(`Caja insuficiente: hay ${m(cajaFresca)}`);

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
    const s = socios.value.find((x) => x.id === id);
    if (!s) throw new Error('Socio no encontrado');
    const aporte = n(s.aporte);
    // El id del aporte conservado se decide antes de la transacción: lo
    // necesita la regeneración incremental del libro (P2-B, 4.4).
    const aporteConservadoId = genId('k');
    await db.transaction('rw', db.socios, db.capital, db.cambios, async () => {
      if (aporte > 0)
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
   * Carga todos los datos de capital
   */
  async function cargarTodo() {
    await Promise.all([cargarCapital(), cargarRetiros(), cargarSocios(), cargarDistribuciones()]);
  }

  // ===== EXPORTS =====
  return {
    capital,
    retiros,
    socios,
    distribuciones,
    capitalTotal,
    aportesTotal,
    retirosCapitalTotal,
    retirosGananciaTotal,
    retirosTotal,
    capitalDisponible,
    gananciasAcumuladas,
    gananciaDisponible,
    sociosOrdenados,
    sociosActivos,
    sumaPorcentajes,
    totalDistribuido,
    movPatrimonio,
    cargarCapital,
    capitalCargado: cargaCapital.cargado,
    asegurarCapital: cargaCapital.asegurar,
    cargarRetiros,
    retirosCargado: cargaRetiros.cargado,
    asegurarRetiros: cargaRetiros.asegurar,
    cargarSocios,
    sociosCargado: cargaSocios.cargado,
    asegurarSocios: cargaSocios.asegurar,
    cargarDistribuciones,
    distribucionesCargado: cargaDistribuciones.cargado,
    asegurarDistribuciones: cargaDistribuciones.asegurar,
    registrarRetiro,
    registrarReparto,
    registrarAporte,
    eliminarSocio,
    cargarTodo,
  };
});

export default useCapitalStore;
