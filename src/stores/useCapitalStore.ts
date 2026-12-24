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
import { EPSILON_DINERO } from '../utils/dinero';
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
import {
  claveIntencion,
  huellaDe,
  idAporteDeCapitalizacion,
  idRetiroDeCapitalizacion,
  limpiarIntencion,
  prepararIntencion,
} from '../services/diarioIntencion';
import { agregadoVigente } from './agregadosArranque';
import { useSociosStore } from './useSociosStore';
import { fmt } from '../utils/formato';
import {
  CONCEPTO_TRASPASO,
  detectarHuerfanosTraspaso,
  fantasmaTraspaso,
  type HuerfanoTraspaso,
} from '../services/traspasoGanancia';
import {
  MOTIVO_CORRECCION_MAX,
  MOTIVO_CORRECCION_PRESELECCIONADO,
  type CorreccionMovDueno,
} from '../types/correcciones';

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
 * concepto, «movimiento del dueño» (añadir inversión / retirar). Por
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
  if (n(monto) > disponible + EPSILON_DINERO) return null;
  const deGanancia = m(Math.min(n(monto), Math.max(0, n(gananciaDisponible)), disponible));
  const deCapital = m(n(monto) - deGanancia);
  return { deGanancia, deCapital, disponible };
}

/**
 * Dos sacos netos (revisión oleada 2, ronda 2): la pérdida come
 * primero la inversión y un capital ya retirado de más come la
 * ganancia, para que ningún saco prometa patrimonio que no queda.
 * `inversionBase` es capital disponible ya sin el fantasma de un
 * medio par. Ejemplo: inversión puesta 1000 y gasto/pérdida 200 ->
 * ganancia -200, inversión que queda 800 (no 1000): el total de los
 * dos sacos es el patrimonio sacable, nunca más.
 */
export function sacosDueno(
  gananciaDisponible: number,
  inversionBase: number
): { ganancia: number; inversion: number; perdida: number } {
  const ganancia = n(gananciaDisponible);
  const base = n(inversionBase);
  return {
    ganancia: m(Math.max(0, ganancia + Math.min(0, base))),
    inversion: m(Math.max(0, base + Math.min(0, ganancia))),
    perdida: m(ganancia < 0 ? Math.min(Math.max(0, base), -ganancia) : 0),
  };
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
   * Ganancia acumulada sin retirar, ANTES de repartir en sacos: es la
   * entrada interna de `sacosDueno`, no un saldo mostrable. Si la
   * inversión base quedó negativa (capital retirado de más en datos
   * viejos, o un medio par fantasma), esta cifra promete más de lo
   * que queda: lo que se muestra como «Ganancia disponible» —y el
   * máximo retirable y capitalizable— es `gananciaSinRetirar`.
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
  /**
   * Medios pares de capitalización llegados por sync (frente 05):
   * aviso + reparación guiada en Caja. Solo con filas cargadas; el
   * detector corre al abrir Caja (asegura capital/retiros) y tras
   * cada recarga de esas tablas.
   */
  const huerfanosTraspaso = computed<HuerfanoTraspaso[]>(() =>
    cargas.capital.cargado.value && cargas.retiros.cargado.value
      ? detectarHuerfanosTraspaso(capital.value, retiros.value)
      : []
  );

  /** Dinero fantasma de medios pares solo-aporte: capa lo sacable. */
  const fantasmaDejado = computed(() =>
    cargas.capital.cargado.value && cargas.retiros.cargado.value ? fantasmaTraspaso(capital.value, retiros.value) : 0
  );

  /** Lo sacado de verdad (Dashboard): sin la mitad retiro del traspaso,
   * que no salió de la tienda. `retirosTotal` sigue siendo el total
   * de la tabla (agregados de arranque y compatibilidad). */
  const sacadoTotal = computed(() => {
    if (!cargas.retiros.cargado.value && retiros.value.length === 0) return retirosTotal.value;
    return m(retiros.value.filter((r) => !r.traspasoId).reduce((s, x) => s + n(x.monto), 0));
  });

  const disponibleDueno = computed(() =>
    m(Math.max(0, gananciaDisponible.value + capitalDisponible.value - fantasmaDejado.value))
  );

  /**
   * Dos saldos separados (Alain 2026-12-23): inversión neta y
   * ganancia disponible. Nunca un saco único en la superficie: cada
   * retiro elige su saco y tiene su máximo propio. El fantasma de un
   * medio par no es inversión sacable.
   */
  const sacos = computed(() => sacosDueno(gananciaDisponible.value, capitalDisponible.value - fantasmaDejado.value));
  const inversionDisponible = computed(() => sacos.value.inversion);
  /** La «Ganancia disponible» de la tarjeta: única fuente mostrable. */
  const gananciaSinRetirar = computed(() => sacos.value.ganancia);
  /**
   * Máximo de «Capitalizar ganancias»: la misma ganancia disponible
   * mostrada, nunca la bruta interna `gananciaDisponible`.
   */
  const gananciaCapitalizable = gananciaSinRetirar;
  /** Inversión registrada neta de retiros, antes de descontar la pérdida. */
  const inversionPuesta = computed(() => m(Math.max(0, capitalDisponible.value - fantasmaDejado.value)));
  /** Pérdida que ya redujo parte de la inversión registrada. */
  const perdidaInversion = computed(() => sacos.value.perdida);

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

    // Idempotencia fuerte (tanda 4, patrón del cobro): intención
    // persistida antes de cualquier chequeo de disponible — tras un
    // apagón que sí guardó, el disponible ya bajó y el pre-check
    // rechazaría el reintento como si no cupiera, o peor, un segundo
    // retiro igual cabría y duplicaría la salida de dinero.
    const clave = claveIntencion('retiro');
    const huella = huellaDe(['retiro', monto, concepto, tipo, datos.socioId || null]);
    const { id: retiroId, reutilizada } = prepararIntencion({
      clave,
      tipo: 'retiro',
      huella,
      resumen: 'el retiro de ' + fmt(monto),
      prefijoId: 'r',
    });
    if (reutilizada && (await db.retiros.get(retiroId))) {
      limpiarIntencion(clave, retiroId);
      await cargarRetiros();
      return { exito: true, tipo, yaEstaba: true };
    }

    const max = tipo === 'capital' ? capitalDisponible.value : gananciaDisponible.value;
    // #3/#28: el máximo que se anuncia nunca supera el efectivo real.
    const cajaFrescaAntes = await saldoCajaFresco();
    if (monto > puedesSacarAhora(max, cajaFrescaAntes) + EPSILON_DINERO) {
      limpiarIntencion(clave, retiroId);
      throw new Error(mensajeMaximoSacar(max, cajaFrescaAntes));
    }

    // El id ya se decidió en la intención (arriba): lo necesita la
    // regeneración incremental del libro (P2-B, 4.4).
    try {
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
          const fantasma = tipo === 'capital' ? fantasmaTraspaso(await db.capital.toArray(), frescos) : 0;
          const disponibleReal = m(acumulado - yaRetirado - fantasma);
          // E2: la caja es el límite físico del retiro — con datos FRESCOS
          // (otra pestaña pudo vender/comprar/retirar después del snapshot).
          const cajaFresca = await saldoCajaFresco();
          if (monto > puedesSacarAhora(disponibleReal, cajaFresca) + EPSILON_DINERO)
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
    } catch (e) {
      // Revirtió entera o el pre-check interno rechazó: no quedó
      // retiro y el error se muestra; la intención no sobrevive.
      limpiarIntencion(clave, retiroId);
      throw e;
    }

    await cargarRetiros();
    limpiarIntencion(clave, retiroId);
    // Los retiros entran al libro diario: solo su asiento (P2-B, 4.4)
    programarRegeneracionAsientos(250, [{ tabla: 'retiros', id: retiroId }]).catch((e) =>
      console.warn('regenerar asientos', e)
    );

    // C-P6: el formulario vive en la vista; es ella quien lo limpia al
    // recibir el éxito (el store ya no tiene estado de UI que resetear).
    return { exito: true, tipo };
  }

  /**
   * Retirar del dueño eligiendo saco: ganancias o inversión (2026-12-23).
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
  async function registrarSalidaDueno(
    datos: { monto?: string | number; concepto?: string; saco?: 'ganancia' | 'inversion' } = {}
  ) {
    const { retiroSchema, validar } = await import('../schemas/index');
    const v = validar(retiroSchema, { monto: datos.monto, concepto: datos.concepto ?? '' });
    if (!v.ok) throw new Error(v.error);
    const monto = v.data.monto;
    const concepto = (v.data.concepto || '').trim();
    if (!concepto) throw new Error('Concepto obligatorio');
    // Dos sacos (Alain 2026-12-23): la salida nueva elige explícito
    // «Retirar ganancias» o «Retirar inversión». Sin división
    // automática ganancia→capital: eso solo queda para corregir
    // salidas viejas con grupo.
    if (datos.saco !== 'ganancia' && datos.saco !== 'inversion')
      throw new Error('Elige si retiras ganancias o inversión');
    const saco = datos.saco;
    // Idempotencia fuerte (tanda 4): misma intención que el retiro,
    // antes del pre-check de máximo; el grupo deriva del id.
    const clave = claveIntencion('retiro');
    const huella = huellaDe(['salida-dueno', monto, concepto, saco]);
    const { id, reutilizada } = prepararIntencion({
      clave,
      tipo: 'retiro',
      huella,
      resumen: 'el retiro de ' + fmt(monto),
      prefijoId: 'r',
    });
    const grupoId = 'grp-' + id;
    if (reutilizada) {
      const yaGuardado = await db.retiros.get(id);
      if (yaGuardado) {
        limpiarIntencion(clave, id);
        await cargarRetiros();
        return { exito: true, filas: 1, grupoId: yaGuardado.grupoId || grupoId, ids: [id], saco, yaEstaba: true };
      }
    }
    const nombreSaco = saco === 'ganancia' ? 'la ganancia disponible' : 'la inversión';
    const maximoSaco = saco === 'ganancia' ? gananciaSinRetirar.value : inversionDisponible.value;
    const cajaFrescaAntes = await saldoCajaFresco();
    const maximoAhora = m(Math.min(maximoSaco, Math.max(0, cajaFrescaAntes)));
    // Con pérdida, el error lo dice: la inversión registrada ya no vale
    // entera y el saco es lo puesto menos la pérdida (ronda 2).
    const frasePerdida = (perdida: number) =>
      saco === 'inversion' && perdida > 0
        ? ' Hay ' + fmt(perdida) + ' de pérdida registrada: la inversión disponible es menor que el importe aportado.'
        : '';
    if (monto > maximoAhora + EPSILON_DINERO) {
      limpiarIntencion(clave, id);
      throw new Error(
        'El retiro máximo de ' +
          nombreSaco +
          ' es ' +
          fmt(maximoAhora) +
          '. Saldo disponible: ' +
          fmt(maximoSaco) +
          '. Efectivo en caja: ' +
          fmt(Math.max(0, cajaFrescaAntes)) +
          '. El importe en mercancía o cuentas por cobrar aún no es efectivo.' +
          frasePerdida(perdidaInversion.value)
      );
    }

    try {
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
          const { gananciaDisp, capitalDisp } = await disponiblesFrescosExcluyendo(new Set());
          // Saco neto fresco: la pérdida también manda dentro de la
          // transacción, no solo en el pre-check reactivo.
          const sacosFrescos = sacosDueno(gananciaDisp, capitalDisp);
          const dispSaco = saco === 'ganancia' ? sacosFrescos.ganancia : sacosFrescos.inversion;
          const cajaFresca = await saldoCajaFresco();
          const maximoFresco = m(Math.min(dispSaco, Math.max(0, cajaFresca)));
          if (monto > maximoFresco + EPSILON_DINERO)
            throw new Error(
              'El retiro máximo de ' +
                nombreSaco +
                ' es ' +
                fmt(maximoFresco) +
                '. Saldo disponible: ' +
                fmt(m(dispSaco)) +
                '. Efectivo en caja: ' +
                fmt(Math.max(0, cajaFresca)) +
                '. El importe en mercancía o cuentas por cobrar aún no es efectivo.' +
                frasePerdida(sacosFrescos.perdida)
            );
          await P(db.retiros, {
            id,
            fecha: new Date().toISOString(),
            monto,
            concepto,
            tipoRetiro: saco === 'ganancia' ? 'ganancia' : 'capital',
            socioId: null,
            grupoId,
          });
        }
      );
    } catch (e) {
      limpiarIntencion(clave, id);
      throw e;
    }

    await cargarRetiros();
    limpiarIntencion(clave, id);
    programarRegeneracionAsientos(250, [{ tabla: 'retiros', id }]).catch((e) => console.warn('regenerar asientos', e));
    return { exito: true, filas: 1, grupoId, ids: [id], saco };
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
    const nota = datos.nota || '';
    const socioId = datos.socioId || null;

    // Idempotencia fuerte (diario de intención): «Añadir inversión»
    // no la tenía; un apagón tras guardar dejaba al reintento creando
    // una segunda inversión igual y la caja inflada. El id nace en la
    // intención persistida (también lo necesita la regeneración
    // incremental del libro, P2-B 4.4): el reintento con la misma
    // huella reutiliza el id y, si la fila ya quedó, no duplica.
    const clave = claveIntencion('aporte');
    const huella = huellaDe(['aporte', monto, nota, socioId]);
    const { id: aporteId, reutilizada } = prepararIntencion({
      clave,
      tipo: 'aporte',
      huella,
      resumen: 'la inversión de ' + fmt(monto),
      prefijoId: 'k',
    });
    if (reutilizada && (await db.capital.get(aporteId))) {
      limpiarIntencion(clave, aporteId);
      await cargarCapital();
      return true;
    }
    try {
      await P(db.capital, {
        id: aporteId,
        fecha: new Date().toISOString(),
        monto,
        nota,
        socioId,
      });
    } catch (e) {
      limpiarIntencion(clave, aporteId);
      throw e;
    }

    await cargarCapital();
    limpiarIntencion(clave, aporteId);
    // Los aportes entran al libro diario: solo su asiento (P2-B, 4.4)
    programarRegeneracionAsientos(250, [{ tabla: 'capital', id: aporteId }]).catch((e) =>
      console.warn('regenerar asientos', e)
    );

    // C-P6: el formulario vive en la vista; es ella quien lo limpia.
    return true;
  }

  // ============================================================
  // OLEADA 2 (capital): capitalizar ganancias, corregir movimiento del
  // dueño y reparar medios pares. Todo en transacción con datos
  // frescos, rastro antes/después+motivo como abono/ajuste/arqueo,
  // nada se borra en duro (anular = monto 0 + `anulado`).
  // ============================================================

  const TABLAS_DINERO_DUENO = () => [
    db.capital,
    db.retiros,
    db.cambios,
    db.ventas,
    db.compras,
    db.socios,
    db.movCaja,
    db.config,
    db.cierres,
    db.gastos,
    db.ajustes,
    db.lotes,
  ];

  function motivoFinalDueno(motivo?: string): string {
    return (motivo || '').trim().slice(0, MOTIVO_CORRECCION_MAX) || MOTIVO_CORRECCION_PRESELECCIONADO;
  }

  function rastroDueno(
    antesMonto: number,
    despuesMonto: number,
    motivo: string,
    totales?: { antesTotal: number; despuesTotal: number }
  ): CorreccionMovDueno {
    return {
      id: genId('corr'),
      fecha: new Date().toISOString(),
      motivo: motivoFinalDueno(motivo),
      antesMonto: m(antesMonto),
      despuesMonto: m(despuesMonto),
      ...(totales ? { antesTotal: m(totales.antesTotal), despuesTotal: m(totales.despuesTotal) } : {}),
    };
  }

  /** Ganancia/capital disponibles frescos excluyendo filas dadas. */
  async function disponiblesFrescosExcluyendo(excluirRetiroIds: Set<string>) {
    const frescos = await db.retiros.toArray();
    const utiles = frescos.filter((r) => !excluirRetiroIds.has(r.id));
    const retiradoGanancia = m(
      utiles.filter((r) => (r.tipoRetiro || 'ganancia') === 'ganancia').reduce((s, r) => s + n(r.monto), 0)
    );
    const retiradoCapital = m(utiles.filter((r) => r.tipoRetiro === 'capital').reduce((s, r) => s + n(r.monto), 0));
    const gananciaDisp = m((await gananciasAcumuladasFrescas(useConfigStore().periodoInicio)) - retiradoGanancia);
    const fantasma = fantasmaTraspaso(await db.capital.toArray(), frescos);
    const capitalDisp = m((await capitalTotalFresco(useConfigStore().capitalInicial)) - retiradoCapital - fantasma);
    return { gananciaDisp, capitalDisp, fantasma };
  }

  function regenerarRefsDueno(refs: { tabla: 'capital' | 'retiros'; id: string }[]) {
    programarRegeneracionAsientos(250, refs).catch((e) => console.warn('regenerar asientos', e));
  }

  /**
   * «Capitalizar ganancias» (frente 05): monto manual que
   * decide Alain cada vez, un solo movimiento. Por dentro, par
   * enlazado con tipos de siempre en UNA transacción y SIN guarda de
   * efectivo (no se mueve un billete: la ganancia puede estar en
   * mercancía o por cobrar). Guarda única: no más que la ganancia
   * disponible MOSTRADA fresca (el saco, no la bruta interna: con la
   * inversión base negativa la bruta promete de más). Se fecha hoy
   * (período abierto): nunca reescribe un período cerrado.
   *
   * Idempotencia fuerte (diario de intención): el traspasoId nace en
   * la intención persistida y las dos mitades derivan de él, así que
   * un apagón tras guardar + reintento encuentra el par y no crea
   * otro; antes duplicaba la capitalización.
   */
  async function dejarGananciaEnTienda(datos: { monto?: string | number; nota?: string } = {}) {
    const { retiroSchema, validar } = await import('../schemas/index');
    const v = validar(retiroSchema, { monto: datos.monto });
    if (!v.ok) throw new Error(v.error);
    const monto = v.data.monto;
    const nota = (datos.nota || '').trim();
    const clave = claveIntencion('capitalizar');
    const huella = huellaDe(['capitalizar', monto, nota]);
    const { id: traspasoId, reutilizada } = prepararIntencion({
      clave,
      tipo: 'capitalizar',
      huella,
      resumen: 'la capitalización de ganancias de ' + fmt(monto),
      prefijoId: 'trasp',
    });
    const retiroId = idRetiroDeCapitalizacion(traspasoId);
    const aporteId = idAporteDeCapitalizacion(traspasoId);
    if (reutilizada) {
      const [retiroYa, aporteYa] = await Promise.all([db.retiros.get(retiroId), db.capital.get(aporteId)]);
      if (retiroYa || aporteYa) {
        // Ya quedó guardada (apagón tras el commit): éxito sin duplicar
        // y sin revalidar el máximo, que ya bajó por este mismo par.
        // Si solo llegó una mitad por sync, la reparación de registro
        // incompleto de Caja la resuelve; no se crea un segundo par.
        limpiarIntencion(clave, traspasoId);
        await Promise.all([cargarCapital(), cargarRetiros()]);
        return {
          exito: true,
          traspasoId,
          retiroId,
          aporteId,
          monto,
          gananciaDespues: gananciaSinRetirar.value,
          yaEstaba: true,
        };
      }
    }
    let gananciaDespues = 0;
    let yaEstaba = false;
    try {
      await db.transaction('rw', TABLAS_DINERO_DUENO(), async () => {
        // Doble llamada simultánea: las transacciones se serializan y
        // la segunda encuentra el par ya escrito con los ids derivados.
        // Es la misma operación: confirma sin revalidar el máximo (que
        // ya bajó por este par) y sin escribir un segundo par.
        const [retiroYa, aporteYa] = await Promise.all([db.retiros.get(retiroId), db.capital.get(aporteId)]);
        const { gananciaDisp, capitalDisp } = await disponiblesFrescosExcluyendo(new Set());
        if (retiroYa || aporteYa) {
          yaEstaba = true;
          gananciaDespues = sacosDueno(gananciaDisp, capitalDisp).ganancia;
          return;
        }
        const maximo = sacosDueno(gananciaDisp, capitalDisp).ganancia;
        if (monto > maximo + EPSILON_DINERO) {
          throw new Error(
            'El monto máximo a capitalizar es ' +
              fmt(maximo) +
              ', equivalente a la ganancia disponible. Escribe ese monto o uno menor.'
          );
        }
        // La ganancia mostrada tras capitalizar: con inversión base
        // negativa parte del aporte rellena el hueco y no baja 1:1.
        gananciaDespues = sacosDueno(gananciaDisp - monto, capitalDisp + monto).ganancia;
        const fecha = new Date().toISOString();
        const concepto = nota ? CONCEPTO_TRASPASO + ': ' + nota : CONCEPTO_TRASPASO;
        await P(db.retiros, {
          id: retiroId,
          fecha,
          monto,
          concepto,
          tipoRetiro: 'ganancia',
          socioId: null,
          traspasoId,
        });
        await P(db.capital, { id: aporteId, fecha, monto, nota: concepto, socioId: null, traspasoId });
      });
    } catch (e) {
      // Revirtió entera o el máximo rechazó: no quedó par y la
      // intención no sobrevive (el reintento corregido nace limpio).
      limpiarIntencion(clave, traspasoId);
      throw e;
    }
    await Promise.all([cargarCapital(), cargarRetiros()]);
    limpiarIntencion(clave, traspasoId);
    regenerarRefsDueno([
      { tabla: 'retiros', id: retiroId },
      { tabla: 'capital', id: aporteId },
    ]);
    return { exito: true, traspasoId, retiroId, aporteId, monto, gananciaDespues, ...(yaEstaba ? { yaEstaba } : {}) };
  }

  /**
   * Reparte un total destino entre las filas que ya existen de una
   * mitad/tipo (P1-1 revisión oleada 2): dos teléfonos que reparan o
   * corrigen sin verse pueden dejar filas duplicadas del mismo par o
   * grupo, y corregir poniendo CADA fila al total multiplicaba el
   * dinero. Aquí el destino es el TOTAL: las primeras filas (orden
   * por id, determinista) conservan hasta cubrirlo, las sobrantes
   * quedan en 0 (anuladas con rastro) y si el destino supera la suma
   * actual el exceso va a la primera fila. Nunca fila = total salvo
   * que haya una sola fila.
   */
  function repartirDestinoFilas<T extends { id: string; monto: number }>(
    filas: T[],
    destino: number
  ): Map<string, number> {
    const ordenadas = filas.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const reparto = new Map<string, number>();
    let restante = m(destino);
    for (const f of ordenadas) {
      const queda = m(Math.min(Math.max(n(f.monto), 0), Math.max(restante, 0)));
      reparto.set(f.id, queda);
      restante = m(restante - queda);
    }
    if (restante > 0 && ordenadas[0]) {
      reparto.set(ordenadas[0].id, m((reparto.get(ordenadas[0].id) || 0) + restante));
    }
    return reparto;
  }

  /**
   * Corrige el par de ganancia dejada como unidad (también es el
   * Deshacer: nuevo 0). Nuevo monto ≤ ganancia disponible excluyendo
   * el par. Idempotente: mismo monto = no-op sin rastro nuevo.
   */
  async function corregirDejarGanancia(traspasoId: string, montoNuevo: number, motivo: string) {
    const nuevo = m(n(montoNuevo));
    if (!isFinite(n(montoNuevo)) || nuevo < 0) throw new Error('Escribe un monto de 0 o más');
    const resultado = { cambiado: false, antesMonto: 0, despuesMonto: nuevo };
    const refs: { tabla: 'capital' | 'retiros'; id: string }[] = [];
    await db.transaction('rw', TABLAS_DINERO_DUENO(), async () => {
      const caps = await db.capital.filter((x) => x.traspasoId === traspasoId).toArray();
      const rets = await db.retiros.filter((x) => x.traspasoId === traspasoId).toArray();
      if (caps.length === 0 && rets.length === 0)
        throw new Error('Ese movimiento ya no está. Revisa el historial e inténtalo de nuevo.');
      const enCapital = m(caps.reduce((s, x) => s + n(x.monto), 0));
      const enRetiros = m(rets.reduce((s, x) => s + n(x.monto), 0));
      const antes = m(Math.max(enCapital, enRetiros));
      resultado.antesMonto = antes;
      const completo = Math.abs(enCapital - enRetiros) <= EPSILON_DINERO;
      if (nuevo === antes && completo) return; // doble toque / mismo valor
      const { gananciaDisp, capitalDisp, fantasma } = await disponiblesFrescosExcluyendo(
        new Set(rets.map((r) => r.id))
      );
      // Máximo = ganancia disponible mostrada SIN este par: fuera la
      // mitad retiro (ya excluida) y fuera la mitad inversión de la
      // base. `capitalDisp` ya resta el fantasma de medios pares; si
      // este par es medio (solo inversión), su fantasma ya lo descontó
      // y restar `enCapital` otra vez contaría doble.
      const fantasmaDeEstePar = Math.max(0, m(enCapital - enRetiros));
      const baseSinPar = m(capitalDisp - enCapital + Math.min(fantasma, fantasmaDeEstePar));
      const maximo = sacosDueno(gananciaDisp, baseSinPar).ganancia;
      if (nuevo > maximo + EPSILON_DINERO) {
        throw new Error(
          'El monto máximo a capitalizar es ' +
            fmt(maximo) +
            ', equivalente a la ganancia disponible. Escribe ese monto o uno menor.'
        );
      }
      const totales = { antesTotal: antes, despuesTotal: nuevo };
      // Por TOTALES, no por fila (P1-1): con duplicados de sync el
      // destino se reparte y las filas sobrantes se anulan.
      const repartoCapital = repartirDestinoFilas(caps, nuevo);
      const repartoRetiros = repartirDestinoFilas(rets, nuevo);
      for (const x of caps) {
        const destinoFila = repartoCapital.get(x.id) ?? 0;
        if (m(n(x.monto)) === destinoFila && (destinoFila > 0 || x.anulado)) continue;
        const corregida: MovCapital = {
          ...x,
          monto: destinoFila,
          correcciones: [...(x.correcciones || []), rastroDueno(n(x.monto), destinoFila, motivo, totales)],
        };
        if (destinoFila === 0) corregida.anulado = true;
        else delete corregida.anulado;
        await P(db.capital, corregida);
        refs.push({ tabla: 'capital', id: x.id });
      }
      for (const r of rets) {
        const destinoFila = repartoRetiros.get(r.id) ?? 0;
        if (m(n(r.monto)) === destinoFila && (destinoFila > 0 || r.anulado)) continue;
        const corregida: Retiro = {
          ...r,
          monto: destinoFila,
          correcciones: [...(r.correcciones || []), rastroDueno(n(r.monto), destinoFila, motivo, totales)],
        };
        if (destinoFila === 0) corregida.anulado = true;
        else delete corregida.anulado;
        await P(db.retiros, corregida);
        refs.push({ tabla: 'retiros', id: r.id });
      }
      // Medio par corregido: se completa la mitad que falta para que
      // la corrección deje el par entero, nunca una sola mitad.
      const fecha = rets[0]?.fecha || caps[0]?.fecha || new Date().toISOString();
      if (caps.length === 0) {
        // Id determinista (traspasoId+tipo): si los dos teléfonos
        // completan el mismo medio par sin verse, crean LA MISMA fila
        // y gana una sola por LWW, no dos aportes que duplican.
        const id = idAporteDeCapitalizacion(traspasoId);
        await P(db.capital, {
          id,
          fecha,
          monto: nuevo,
          nota: CONCEPTO_TRASPASO,
          socioId: null,
          traspasoId,
          ...(nuevo === 0 ? { anulado: true } : {}),
        });
        refs.push({ tabla: 'capital', id });
      }
      if (rets.length === 0) {
        const id = idRetiroDeCapitalizacion(traspasoId);
        await P(db.retiros, {
          id,
          fecha,
          monto: nuevo,
          concepto: CONCEPTO_TRASPASO,
          tipoRetiro: 'ganancia',
          socioId: null,
          traspasoId,
          ...(nuevo === 0 ? { anulado: true } : {}),
        });
        refs.push({ tabla: 'retiros', id });
      }
      resultado.cambiado = true;
    });
    if (resultado.cambiado) {
      await Promise.all([cargarCapital(), cargarRetiros()]);
      regenerarRefsDueno(refs);
    }
    return resultado;
  }

  /** Deshacer la capitalización: anula el par como unidad (rastro incluido). */
  async function deshacerDejarGanancia(traspasoId: string) {
    return corregirDejarGanancia(traspasoId, 0, 'Deshacer capitalización de ganancias');
  }

  /**
   * Reparación guiada de un medio par (sync parcial): completar la
   * mitad que falta (defecto: la intención fue capitalizar) o
   * deshacer la mitad presente. Una transacción, con rastro.
   */
  async function repararTraspasoHuerfano(traspasoId: string, modo: 'completar' | 'deshacer') {
    const caps0 = await db.capital.filter((x) => x.traspasoId === traspasoId).toArray();
    const rets0 = await db.retiros.filter((x) => x.traspasoId === traspasoId).toArray();
    const enCapital = m(caps0.reduce((s, x) => s + n(x.monto), 0));
    const enRetiros = m(rets0.reduce((s, x) => s + n(x.monto), 0));
    let destino = modo === 'completar' ? Math.max(enCapital, enRetiros) : Math.min(enCapital, enRetiros);
    // Duplicados de sync (2 aportes de 600 y 1 retiro de 600): el
    // máximo (1200) puede no estar respaldado por ganancia real y
    // completar rebotaría dejando el huérfano sin salida por ese
    // botón. Si el máximo no cabe en la ganancia disponible, se
    // converge a la parte común (600): el par queda entero y el
    // duplicado se anula, sin inventar capital.
    if (modo === 'completar' && enCapital > 0 && enRetiros > 0 && enCapital !== enRetiros) {
      const { gananciaDisp, capitalDisp, fantasma } = await disponiblesFrescosExcluyendo(
        new Set(rets0.map((r) => r.id))
      );
      const fantasmaDeEstePar = Math.max(0, m(enCapital - enRetiros));
      const baseSinPar = m(capitalDisp - enCapital + Math.min(fantasma, fantasmaDeEstePar));
      const maximo = sacosDueno(gananciaDisp, baseSinPar).ganancia;
      if (destino > maximo + EPSILON_DINERO) destino = Math.min(enCapital, enRetiros);
    }
    return corregirDejarGanancia(
      traspasoId,
      destino,
      modo === 'completar'
        ? 'Completar capitalización de ganancias incompleta'
        : 'Deshacer capitalización de ganancias incompleta'
    );
  }

  /**
   * Corregir un movimiento del dueño (frente 19): aporte («meter») o
   * salida («sacar», 1-2 filas con grupo, atómica). Mismo patrón que
   * abono: en el sitio, mismos ids, rastro antes/después+motivo,
   * anular = 0 sin borrar en duro, validación fresca excluyendo el
   * propio movimiento, doble toque = no-op. La fecha no se mueve
   * (un movimiento de período cerrado corrige monto sin reescribir
   * el cierre). Capital inicial y socios dormidos no se corrigen aquí.
   */
  async function corregirMovimientoDueno(datos: {
    tipo: 'meter' | 'sacar';
    ids: string[];
    montoNuevo: number;
    motivo: string;
  }) {
    const nuevo = m(n(datos.montoNuevo));
    if (!isFinite(n(datos.montoNuevo)) || nuevo < 0) throw new Error('Escribe un monto de 0 o más');
    const resultado = { cambiado: false, antesMonto: 0, despuesMonto: nuevo };
    const refs: { tabla: 'capital' | 'retiros'; id: string }[] = [];
    await db.transaction('rw', TABLAS_DINERO_DUENO(), async () => {
      if (datos.tipo === 'meter') {
        const x = datos.ids[0] ? await db.capital.get(datos.ids[0]) : undefined;
        if (!x) throw new Error('Ese movimiento ya no está. Revisa el historial e inténtalo de nuevo.');
        if (x.gastoId)
          throw new Error(
            'Ese importe se aportó con fondos personales para un gasto o una compra y no se corrige como inversión añadida. Edita el gasto o la compra que lo creó; el aporte se ajustará automáticamente.'
          );
        if (esCapitalInicial(x) || x.socioId || x.traspasoId) throw new Error('Ese dinero no se corrige desde aquí.');
        const antes = m(n(x.monto));
        resultado.antesMonto = antes;
        if (nuevo === antes) return;
        // Bajar/anular un aporte ya gastado dejaría la caja (o lo
        // tuyo) en negativo en silencio: se bloquea con la salida.
        const cajaFresca = await saldoCajaFresco();
        const cajaDespues = m(cajaFresca + (nuevo - antes));
        if (cajaDespues < -EPSILON_DINERO) {
          throw new Error(
            'No es posible: el efectivo en caja es ' +
              fmt(Math.max(0, cajaFresca)) +
              ' y ese importe ya se gastó o se retiró. El monto mínimo de esta inversión es ' +
              fmt(Math.max(0, m(antes - cajaFresca))) +
              '.'
          );
        }
        const { gananciaDisp, capitalDisp } = await disponiblesFrescosExcluyendo(new Set());
        if (m(gananciaDisp + capitalDisp + (nuevo - antes)) < -EPSILON_DINERO) {
          throw new Error('No es posible: ese importe ya salió de la tienda en mercancía o retiros.');
        }
        const corregida: MovCapital = {
          ...x,
          monto: nuevo,
          correcciones: [
            ...(x.correcciones || []),
            rastroDueno(antes, nuevo, datos.motivo, { antesTotal: antes, despuesTotal: nuevo }),
          ],
        };
        if (nuevo === 0) corregida.anulado = true;
        else delete corregida.anulado;
        await P(db.capital, corregida);
        refs.push({ tabla: 'capital', id: x.id });
        resultado.cambiado = true;
        return;
      }
      // Sacar: filas del grupo (o la fila suelta vieja).
      const filas: Retiro[] = [];
      for (const id of datos.ids) {
        const r = await db.retiros.get(id);
        if (r) filas.push(r);
      }
      if (filas.length === 0) throw new Error('Ese movimiento ya no está. Revisa el historial e inténtalo de nuevo.');
      if (filas.some((r) => r.socioId || r.traspasoId)) throw new Error('Ese dinero no se corrige desde aquí.');
      const antes = m(filas.reduce((s, r) => s + n(r.monto), 0));
      resultado.antesMonto = antes;
      // Guardar sin cambiar = no-op sin rastro (ronda 2): aunque el
      // reparto viejo no sea el que saldría hoy, no se re-divide ni
      // se toca ninguna fila por guardar el mismo monto.
      if (nuevo === antes) return;
      const { gananciaDisp, capitalDisp } = await disponiblesFrescosExcluyendo(new Set(filas.map((r) => r.id)));
      const cajaFresca = await saldoCajaFresco();
      // Efectivo que puede respaldar este retiro: lo que hay en caja
      // más lo que este retiro ya sacó (al corregirlo, vuelve).
      const efectivoParaEste = m(Math.max(0, cajaFresca + antes));
      // Saco original (ronda 2): un retiro de un solo saco se corrige
      // DENTRO de ese saco; nunca se re-divide ganancia primero ni
      // se crea capital/ganancia al corregir. El reparto
      // ganancia→capital solo queda para grupos viejos ya mixtos
      // (filas de los dos tipos, aunque una mitad esté anulada).
      const tiposPresentes = new Set(filas.map((r) => r.tipoRetiro || 'ganancia'));
      const esMixto = tiposPresentes.has('ganancia') && tiposPresentes.has('capital');
      let destinoPorTipo: Record<'ganancia' | 'capital', number>;
      if (!esMixto) {
        const tipoSaco = tiposPresentes.has('capital') ? 'capital' : 'ganancia';
        const sacosExcl = sacosDueno(gananciaDisp, capitalDisp);
        const enSaco = tipoSaco === 'capital' ? sacosExcl.inversion : sacosExcl.ganancia;
        const maximo = m(Math.min(enSaco, efectivoParaEste));
        if (nuevo > maximo + EPSILON_DINERO) {
          const nombreSaco = tipoSaco === 'capital' ? 'la inversión' : 'la ganancia disponible';
          throw new Error(
            'El monto supera ' +
              nombreSaco +
              ': este retiro se cargó solo a ese saldo y puede corregirse hasta un máximo de ' +
              fmt(maximo) +
              '. Saldo disponible contando este retiro: ' +
              fmt(enSaco) +
              '. Efectivo en caja disponible para este retiro: ' +
              fmt(efectivoParaEste) +
              '. Escribe ese monto o uno menor.' +
              (tipoSaco === 'capital' && sacosExcl.perdida > 0
                ? ' Hay ' +
                  fmt(sacosExcl.perdida) +
                  ' de pérdida registrada: la inversión disponible es menor que el importe aportado.'
                : '')
          );
        }
        destinoPorTipo = tipoSaco === 'capital' ? { ganancia: 0, capital: nuevo } : { ganancia: nuevo, capital: 0 };
      } else {
        const division = dividirSalidaDueno(nuevo, gananciaDisp, capitalDisp);
        if (!division || nuevo > efectivoParaEste + EPSILON_DINERO) {
          throw new Error(
            'No es posible: el efectivo en caja es ' +
              fmt(Math.max(0, cajaFresca)) +
              ' y el saldo disponible para retirar es ' +
              fmt(Math.max(0, m(gananciaDisp + capitalDisp))) +
              '. Escribe un monto menor.'
          );
        }
        destinoPorTipo = { ganancia: division.deGanancia, capital: division.deCapital };
      }
      const totales = { antesTotal: antes, despuesTotal: nuevo };
      // Grupo determinista desde la primera fila si la salida vieja
      // no lo trae: dos teléfonos que la corrigen sin verse agrupan
      // igual y la fila creada (grupoId+tipo) es la misma.
      const primeraFila = filas[0];
      if (!primeraFila) throw new Error('Ese movimiento ya no está. Revisa el historial e inténtalo de nuevo.');
      const grupoId = filas.find((r) => r.grupoId)?.grupoId || 'grp-' + primeraFila.id;
      const fecha = primeraFila.fecha;
      const concepto = primeraFila.concepto;
      for (const tipo of ['ganancia', 'capital'] as const) {
        const destino = destinoPorTipo[tipo];
        const delTipo = filas.filter((r) => (r.tipoRetiro || 'ganancia') === tipo);
        if (delTipo.length > 0) {
          // Por TOTALES del tipo (P1-1): duplicados del mismo tipo se
          // reparten el destino y las sobrantes se anulan; nunca cada
          // fila al total ni una duplicada intacta sumando de más.
          const reparto = repartirDestinoFilas(delTipo, destino);
          for (const existente of delTipo) {
            const destinoFila = reparto.get(existente.id) ?? 0;
            if (m(n(existente.monto)) === destinoFila && existente.grupoId === grupoId) continue;
            const corregida: Retiro = {
              ...existente,
              monto: destinoFila,
              grupoId,
              correcciones: [
                ...(existente.correcciones || []),
                rastroDueno(n(existente.monto), destinoFila, datos.motivo, totales),
              ],
            };
            if (destinoFila === 0) corregida.anulado = true;
            else delete corregida.anulado;
            await P(db.retiros, corregida);
            refs.push({ tabla: 'retiros', id: existente.id });
          }
        } else if (destino > 0) {
          // Solo un grupo viejo ya mixto puede necesitar la otra
          // mitad (un saco solo nunca crea fila del otro): fila nueva
          // con el mismo grupo, fecha y concepto; rastro desde 0. Id
          // determinista (grupoId+tipo): los dos teléfonos crean la
          // misma fila y no se duplica la mitad al sincronizar.
          const id = 'r-grupo-' + grupoId + '-' + tipo;
          await P(db.retiros, {
            id,
            fecha,
            monto: destino,
            concepto,
            tipoRetiro: tipo,
            socioId: null,
            grupoId,
            correcciones: [rastroDueno(0, destino, datos.motivo, totales)],
          });
          refs.push({ tabla: 'retiros', id });
        }
      }
      resultado.cambiado = true;
    });
    if (resultado.cambiado) {
      await Promise.all([cargarCapital(), cargarRetiros()]);
      regenerarRefsDueno(refs);
    }
    return resultado;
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
    inversionDisponible,
    inversionPuesta,
    perdidaInversion,
    gananciaSinRetirar,
    gananciaCapitalizable,
    disponibleDueno,
    movPatrimonio,
    cargas,
    cargarCapital,
    cargarRetiros,
    totalRetiradoPorSocio,
    registrarRetiro,
    registrarSalidaDueno,
    registrarAporte,
    huerfanosTraspaso,
    fantasmaDejado,
    sacadoTotal,
    dejarGananciaEnTienda,
    corregirDejarGanancia,
    deshacerDejarGanancia,
    repararTraspasoHuerfano,
    corregirMovimientoDueno,
    cargarTodo,
  };
});

export default useCapitalStore;
