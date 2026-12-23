/**
 * Store de Capital y Patrimonio
 * Gestiona capital inicial, aportes y retiros. Los socios, sus
 * repartos y las distribuciones viven en `useSociosStore` (C-M4,
 * lote r16): este store se quedaba con 4 tablas y 29 funciones.
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { MovCapital, Retiro } from '../types';
import { esCapitalInicial, ID_CAPITAL_INICIAL } from '../types';
import { n, m } from '../utils/numero';
import { ordenarPorFecha } from '../utils/fecha';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { programarRegeneracionAsientos } from '../services/libroDiario';
import { useConfigStore } from './useConfigStore';
import { useCierresStore } from './useCierresStore';
import { saldoCajaFresco } from '../services/saldoCaja';
import { mensajeMaximoSacar, puedesSacarAhora } from '../services/puedesSacar';
import { gananciasAcumuladasFrescas, capitalTotalFresco } from '../services/ganancias';
import { crearRegistroCargas } from './cargaPerezosa';
import { agregadoVigente } from './agregadosArranque';
import { useSociosStore } from './useSociosStore';

/**
 * ¿Es un aporte de capital "sin asignar" (pendiente de migrar a un
 * socio)? No lo es si ya tiene socio, si es un aporte conservado de un
 * socio eliminado (lote C1/P4: el dinero sigue en el negocio, pero el
 * socio ya no existe) ni si es un conservado viejo, que solo se
 * reconoce por su nota (antes de C1 no se guardaba `socioId`).
 */
export function esAporteSinAsignar(x: MovCapital): boolean {
  // P14: la fila portadora del capital inicial no es un aporte (tampoco
  // "sin asignar"): no se puede migrar a un socio.
  if (x.socioId || x.socioEliminado || esCapitalInicial(x)) return false;
  return !(x.nota || '').startsWith('Aporte conservado');
}

/**
 * ADR-0016 (sin socios, 2026-12-22): en la superficie hay UN solo
 * concepto, «movimiento del dueño» (meter dinero / sacar dinero). Por
 * dentro el modelo NO cambia: una salida se sigue guardando en la tabla
 * `retiros` con los `tipoRetiro` de siempre ('ganancia' / 'capital'),
 * porque otro teléfono en la versión anterior durante la OTA, un
 * respaldo viejo y el libro diario ya entienden esos dos valores — un
 * tipo nuevo ('dueno') quedaría fuera de sus sumatorios de disponible.
 *
 * Esta función decide el reparto interno de una salida: primero de la
 * ganancia disponible y el resto del capital disponible. El tope es la
 * suma de ambos (el patrimonio que queda del dueño): con pérdida
 * (ganancia negativa) la salida sale del capital, y con capital ya
 * retirado de más (datos viejos) sale de la ganancia, pero nunca por
 * encima de la suma. Devuelve null si el monto supera ese tope.
 */
export function dividirSalidaDueno(
  monto: number,
  gananciaDisponible: number,
  capitalDisponible: number
): { deGanancia: number; deCapital: number; disponible: number } | null {
  const disponible = m(Math.max(0, n(gananciaDisponible) + n(capitalDisponible)));
  if (n(monto) > disponible + 0.01) return null;
  const deGanancia = m(Math.min(n(monto), Math.max(0, n(gananciaDisponible)), disponible));
  const deCapital = m(n(monto) - deGanancia);
  return { deGanancia, deCapital, disponible };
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

  // C-P6 (lote r15): los formularios de retiro/aporte ya NO viven aquí
  // (son estado de UI: viven locales en CajaView). Las acciones reciben
  // los valores como parámetros; los tests ya no presetan el store.
  // NOTA: el alta/edición de socios vive en CajaView (guardarSocio): el
  // aporte inicial es un hecho contable (Caja↔Capital) y la vista lo protege.
  // La vieja registrarSocio/socioForm de aquí estaba sin usar y permitía
  // editar el aporte libremente (descuadraba la caja en silencio).

  const cargas = crearRegistroCargas({ capital: cargarCapital, retiros: cargarRetiros });

  // ===== GETTERS =====

  /**
   * Total de aportes: entradas de capital registradas MÁS los aportes
   * iniciales de los socios activos (dinero real que entró al negocio).
   * Antes el "Aporte inicial" del socio era solo metadato invisible: la caja
   * quedaba en $0 tras registrarlo y la compra saltaba "Caja insuficiente".
   * P14: la fila portadora del capital inicial NO es un aporte (ya está
   * en `capitalInicial`): sumarla aquí duplicaría el capital inicial.
   */
  const aportesTotal = computed(() => {
    const capitalSum =
      cargas.capital.cargado.value || capital.value.length > 0
        ? capital.value.filter((x) => !esCapitalInicial(x)).reduce((s, x) => s + n(x.monto), 0)
        : (agregadoVigente()?.capital.aportes ?? 0);
    // C-P2 (lote r14): el store de socios se resuelve aquí dentro, no
    // en el setup (los aportes iniciales de los socios activos suman;
    // sin socios en memoria, su agregado de arranque).
    const sociosSum = useSociosStore().aportesActivosTotal;
    return m(capitalSum + sociosSum);
  });

  /**
   * Capital inicial SINCRONIZABLE (P14, Lote A11): el monto de la fila
   * portadora en la tabla `capital` (id ID_CAPITAL_INICIAL). 0 si aún no
   * hay fila (capital solo en cfg, legado, o sin capital). Es el mismo
   * valor que el espejo en cfg (ver establecerCapitalInicial): los
   * lectores de contabilidad siguen leyendo cfg, este getter es para la
   * UI y los tests que quieran el valor que viaja.
   */
  const capitalInicial = computed(() => {
    if (!cargas.capital.cargado.value && capital.value.length === 0) {
      const a = agregadoVigente();
      if (a) return a.capital.inicialFila;
    }
    const fila = capital.value.find((x) => esCapitalInicial(x));
    return m(n(fila?.monto));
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
    if (!cargas.retiros.cargado.value && retiros.value.length === 0) {
      const a = agregadoVigente();
      if (a) return a.retiros.capital;
    }
    return m(retiros.value.filter((r) => r.tipoRetiro === 'capital').reduce((s, x) => s + n(x.monto), 0));
  });

  /**
   * Total de retiros de ganancia
   */
  const retirosGananciaTotal = computed(() => {
    if (!cargas.retiros.cargado.value && retiros.value.length === 0) {
      const a = agregadoVigente();
      if (a) return a.retiros.ganancia;
    }
    return m(
      retiros.value.filter((r) => (r.tipoRetiro || 'ganancia') === 'ganancia').reduce((s, x) => s + n(x.monto), 0)
    );
  });

  /**
   * Total de todos los retiros
   */
  const retirosTotal = computed(() => {
    if (!cargas.retiros.cargado.value && retiros.value.length === 0) {
      const a = agregadoVigente();
      if (a) return a.retiros.total;
    }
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
    return m(cierresStore.sumaGananciaCierres + cierresStore.gananciaNetaPeriodo);
  });

  /**
   * Ganancia disponible (para retiros)
   */
  const gananciaDisponible = computed(() => {
    return m(gananciasAcumuladas.value - retirosGananciaTotal.value);
  });

  /**
   * ADR-0016: lo que el dueño puede sacar en total (ganancia disponible
   * + capital disponible, sin bajar de 0). Es el único «disponible» que
   * muestra la superficie; el desglose interno sigue existiendo para el
   * modelo y para dividir la salida (ver dividirSalidaDueno). El límite
   * físico sigue siendo el efectivo en caja, que se valida al registrar.
   */
  const disponibleDueno = computed(() => m(Math.max(0, gananciaDisponible.value + capitalDisponible.value)));

  /**
   * Movimientos de patrimonio (aportes + retiros). P14: la fila
   * portadora del capital inicial no es un movimiento: no aparece aquí
   * (el capital inicial se muestra en su sitio, no como un aporte).
   */
  const movPatrimonio = computed(() => {
    const movs = [
      ...capital.value
        .filter((x) => !esCapitalInicial(x))
        .map((x) => ({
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
  // C-M9: registro `cargas` en vez de 3 miembros por tabla. Las tablas
  // de socios viven en useSociosStore (su propio `cargas`).

  /**
   * Carga el capital desde IndexedDB
   */
  async function cargarCapital() {
    try {
      capital.value = await db.capital.toArray();
      // P14: si llegó la fila portadora de otro teléfono, adoptarla.
      await adoptarCapitalInicial();
      cargas.capital.marcarCargado();
    } catch (e) {
      console.error('Error cargando capital:', e);
      throw e;
    }
  }

  /**
   * Adopción del capital inicial sincronizable (P14): si la tabla trae
   * la fila portadora (id ID_CAPITAL_INICIAL), su monto pasa a ser el
   * capital inicial local (espejo en cfg, que es lo que leen el libro,
   * la caja y capitalTotal). La fila manda: es el valor que viaja.
   *
   * Sin fila NO se hace nada: un capital solo en cfg (legado, o puesto
   * a mano) sigue valiendo como antes y empieza a viajar la primera vez
   * que se establece con establecerCapitalInicial. Publicar la fila en
   * la carga sería un efecto secundario en una lectura (crearía una fila
   * en cada teléfono con un cfg viejo y rompería los conteos de filas de
   * los tests que siembran cfg; ver tests/hito4-resto.test.js).
   */
  async function adoptarCapitalInicial(): Promise<void> {
    const fila = await db.capital.get(ID_CAPITAL_INICIAL);
    if (!fila) return;
    const montoFila = m(n(fila.monto));
    const cfgRow = await db.config.get('cfg');
    const cfgIni = m(n((cfgRow?.value as { capitalInicial?: number } | undefined)?.capitalInicial));
    if (montoFila === cfgIni) return;
    const configStore = useConfigStore();
    configStore.cfg.capitalInicial = montoFila;
    await configStore.guardarCfg();
    // La regeneración parcial que corre tras la sync puede haber leído
    // la cfg vieja (la recarga corre en paralelo): esta programada
    // re-lee la nueva y refresca el asiento 'capitalInicial:cfg'.
    programarRegeneracionAsientos(250, [{ tabla: 'capital', id: ID_CAPITAL_INICIAL }]).catch((e) =>
      console.warn('regenerar asientos', e)
    );
  }

  /**
   * Establece el capital inicial SINCRONIZABLE (P14, Lote A11).
   *
   * DECISIÓN (ver tests/hito4-resto.test.js): el capital inicial viaja
   * como UNA fila en la tabla `capital` (que ya se sincroniza), con id
   * fijo y `tipo: 'inicial'` — no como tabla nueva. Así no hay versión
   * nueva de Dexie (v17 evitada), ni tabla nueva en
   * TABLAS_SINCRONIZABLES, ni cambio en el CHECK del servidor (la 0003
   * ya incluye 'capital'). La fila NO es un aporte: los sumatorios la
   * excluyen (aportesTotal, saldoCajaDe, libro, turnos).
   *
   * Doble escritura con UN solo valor: la fila (lo que viaja) y el
   * espejo en cfg.capitalInicial (lo que leen hoy el libro, la caja y
   * capitalTotal, que no se tocan). La fila se escribe primero: si el
   * proceso muere entre ambas, la adopción en la próxima carga arregla
   * el espejo desde la fila. El otro teléfono adopta la fila al cargar
   * capital tras sincronizar.
   *
   * Hoy ninguna vista edita el capital inicial (solo llega por respaldo
   * o a mano): este setter es la vía que debe usar la UI cuando la haya.
   * Un capital importado de un respaldo viejo (sin fila) sigue local
   * hasta que se re-establece por aquí.
   */
  async function establecerCapitalInicial(montoNum: number | string): Promise<number> {
    const monto = Number(montoNum);
    if (!isFinite(monto) || monto < 0) throw new Error('El capital inicial debe ser 0 o mayor');
    const montoRedondeado = m(monto);
    const existente = await db.capital.get(ID_CAPITAL_INICIAL);
    // P() registra el cambio en `cambios`: la fila viaja por sync (nube
    // y WiFi) como cualquier fila de `capital`.
    await P(db.capital, {
      id: ID_CAPITAL_INICIAL,
      fecha: existente?.fecha || new Date().toISOString(),
      monto: montoRedondeado,
      nota: 'Capital inicial',
      socioId: null,
      tipo: 'inicial',
    });
    const configStore = useConfigStore();
    configStore.cfg.capitalInicial = montoRedondeado;
    await configStore.guardarCfg();
    await cargarCapital();
    // Solo su asiento (P2-B, 4.4): la regeneración parcial re-lee el
    // capital inicial desde cfg y refresca 'capitalInicial:cfg'; la fila
    // portadora NO genera asiento de aporte (generarAsientos la salta).
    programarRegeneracionAsientos(250, [{ tabla: 'capital', id: ID_CAPITAL_INICIAL }]).catch((e) =>
      console.warn('regenerar asientos', e)
    );
    return montoRedondeado;
  }

  /**
   * Carga los retiros desde IndexedDB
   */
  async function cargarRetiros() {
    try {
      retiros.value = await db.retiros.toArray();
      cargas.retiros.marcarCargado();
    } catch (e) {
      console.error('Error cargando retiros:', e);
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
  /**
   * Total retirado por un socio (FIX-A, R1 P2): suma los retiros
   * individuales con `socioId` (los retiros sin socio no se atribuyen
   * a nadie). Lo usa CajaView.totalPorSocio junto a las distribuciones.
   */
  function totalRetiradoPorSocio(socioId: string): number {
    return m(retiros.value.filter((r) => r.socioId === socioId).reduce((s, x) => s + n(x.monto), 0));
  }

  /**
   * Registra un retiro (FIX-A, R1 P2: `datos.socioId` opcional atribuye
   * el retiro individual a un socio; sin socio queda como antes).
   */
  async function registrarRetiro(
    datos: { monto?: string | number; concepto?: string; tipo?: string; socioId?: string | null } = {}
  ) {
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
    // #3/#28: el máximo que se anuncia nunca supera el efectivo real.
    const cajaFrescaAntes = await saldoCajaFresco();
    if (monto > puedesSacarAhora(max, cajaFrescaAntes) + 0.01)
      throw new Error(mensajeMaximoSacar(max, cajaFrescaAntes));

    // El id se decide antes de la transacción: lo necesita la
    // regeneración incremental del libro (P2-B, 4.4).
    const retiroId = genId('r');
    await db.transaction(
      'rw',
      [
        db.retiros,
        db.cambios,
        db.ventas,
        db.compras,
        db.capital,
        db.socios,
        db.movCaja,
        db.config,
        db.cierres,
        db.gastos,
        db.ajustes,
        db.lotes,
      ],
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
        // Auditoría 23: acumulado fresco, no snapshot reactivo.
        const acumulado =
          tipo === 'capital'
            ? await capitalTotalFresco(useConfigStore().capitalInicial)
            : await gananciasAcumuladasFrescas(useConfigStore().periodoInicio);
        const disponibleReal = m(acumulado - yaRetirado);
        // E2: la caja es el límite físico del retiro — con datos FRESCOS
        // (otra pestaña pudo vender/comprar/retirar después del snapshot).
        const cajaFresca = await saldoCajaFresco();
        if (monto > puedesSacarAhora(disponibleReal, cajaFresca) + 0.01)
          throw new Error(mensajeMaximoSacar(disponibleReal, cajaFresca));

        await P(db.retiros, {
          id: retiroId,
          fecha: new Date().toISOString(),
          monto,
          concepto,
          tipoRetiro: tipo,
          socioId: datos.socioId || null,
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
   * ADR-0016: «sacar dinero» del dueño, sin elegir ganancia o capital.
   *
   * Escribe UNA fila en `retiros` (o dos si la salida cruza de la
   * ganancia al capital) con los `tipoRetiro` de siempre y `socioId`
   * nulo, en una sola transacción: un teléfono en la versión anterior
   * que reciba estas filas por sync las suma igual que un retiro de
   * ganancia/capital hecho allí, y el libro diario genera los mismos
   * asientos. La validación autoritativa (disponible total y efectivo
   * en caja) se hace con datos FRESCOS dentro de la transacción, igual
   * que registrarRetiro (#16/E2): otra pestaña no puede colar un
   * sobregiro entre el pre-check y la escritura.
   */
  async function registrarSalidaDueno(datos: { monto?: string | number; concepto?: string } = {}) {
    const { retiroSchema, validar } = await import('../schemas/index');
    const v = validar(retiroSchema, { monto: datos.monto, concepto: datos.concepto ?? '' });
    if (!v.ok) throw new Error(v.error);
    const monto = v.data.monto;
    const concepto = (v.data.concepto || '').trim();
    if (!concepto) throw new Error('Concepto obligatorio');

    // #3/#28: el máximo que se anuncia nunca supera el efectivo real.
    const cajaFrescaAntes = await saldoCajaFresco();
    if (monto > puedesSacarAhora(disponibleDueno.value, cajaFrescaAntes) + 0.01)
      throw new Error(mensajeMaximoSacar(disponibleDueno.value, cajaFrescaAntes));

    const ids: string[] = [];
    await db.transaction(
      'rw',
      [
        db.retiros,
        db.cambios,
        db.ventas,
        db.compras,
        db.capital,
        db.socios,
        db.movCaja,
        db.config,
        db.cierres,
        db.gastos,
        db.ajustes,
        db.lotes,
      ],
      async () => {
        const frescos = await db.retiros.toArray();
        const retiradoGanancia = m(
          frescos.filter((r) => (r.tipoRetiro || 'ganancia') === 'ganancia').reduce((s, r) => s + n(r.monto), 0)
        );
        const retiradoCapital = m(
          frescos.filter((r) => r.tipoRetiro === 'capital').reduce((s, r) => s + n(r.monto), 0)
        );
        const gananciaDisp = m((await gananciasAcumuladasFrescas(useConfigStore().periodoInicio)) - retiradoGanancia);
        const capitalDisp = m((await capitalTotalFresco(useConfigStore().capitalInicial)) - retiradoCapital);
        const cajaFresca = await saldoCajaFresco();
        const division = dividirSalidaDueno(monto, gananciaDisp, capitalDisp);
        if (!division || monto > puedesSacarAhora(division.disponible, cajaFresca) + 0.01)
          throw new Error(mensajeMaximoSacar(Math.max(0, gananciaDisp + capitalDisp), cajaFresca));

        const fecha = new Date().toISOString();
        if (division.deGanancia > 0) {
          const id = genId('r');
          ids.push(id);
          await P(db.retiros, {
            id,
            fecha,
            monto: division.deGanancia,
            concepto,
            tipoRetiro: 'ganancia',
            socioId: null,
          });
        }
        if (division.deCapital > 0) {
          const id = genId('r');
          ids.push(id);
          await P(db.retiros, { id, fecha, monto: division.deCapital, concepto, tipoRetiro: 'capital', socioId: null });
        }
      }
    );

    await cargarRetiros();
    for (const id of ids) {
      programarRegeneracionAsientos(250, [{ tabla: 'retiros', id }]).catch((e) =>
        console.warn('regenerar asientos', e)
      );
    }
    return { exito: true, filas: ids.length };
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
   * Carga todos los datos de capital
   */
  async function cargarTodo() {
    // C-P2 (lote r14): el store de socios se resuelve aquí dentro.
    const sociosStore = useSociosStore();
    await Promise.all([
      cargarCapital(),
      cargarRetiros(),
      sociosStore.cargarSocios(),
      sociosStore.cargarDistribuciones(),
    ]);
  }

  // ===== EXPORTS =====
  return {
    capital,
    retiros,
    capitalInicial,
    establecerCapitalInicial,
    capitalTotal,
    aportesTotal,
    retirosCapitalTotal,
    retirosGananciaTotal,
    retirosTotal,
    capitalDisponible,
    gananciasAcumuladas,
    gananciaDisponible,
    disponibleDueno,
    movPatrimonio,
    cargas,
    cargarCapital,
    cargarRetiros,
    totalRetiradoPorSocio,
    registrarRetiro,
    registrarSalidaDueno,
    registrarAporte,
    cargarTodo,
  };
});

export default useCapitalStore;
