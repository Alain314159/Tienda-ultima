/**
 * Dispatcher de recarga selectiva de stores por nombre de tabla.
 * Orquesta la sincronización stores ↔ IndexedDB tras operaciones
 * de escritura, sin acoplar a un componente concreto.
 *
 * Carga perezosa (4.8): hay dos conjuntos distintos y no deben confundirse.
 *
 * - ARRANQUE (`cargarInicioStores`, oleada 4): enteras solo config,
 *   productos y lotes (catálogo + stock FIFO fila a fila). El historial
 *   (ventas, compras, ajustes, gastos, movCaja, capital, retiros,
 *   socios, cierres) NO se materializa: sus totales se calculan como
 *   agregados Dexie en streaming (`agregadosArranque.ts`) y los getters
 *   los leen mientras la tabla no esté cargada. El saldo de caja sigue
 *   siendo acumulativo y la ganancia disponible suma cierres + neta del
 *   período, con los mismos valores que con las tablas enteras.
 * - DIFERIDO: `arqueos` (solo Caja y el aviso de arqueo),
 *   `distribuciones` (solo CajaView) y `turnos` (solo Turnos y empleados y la
 *   barra de turno de Ventas) NO se cargan al arrancar: cada vista
 *   las asegura con `asegurarStores()` al entrar; `datosDeStores()` ya
 *   no las necesita asegurar: lee directamente de Dexie (W-M2), así que
 *   un respaldo nunca las fotografía vacías por no estar cargadas (la
 *   importación hace `clear()` + `bulkPut()` por tabla).
 *   `fiados` igual (solo FiadosView y el aviso de vencido).
 *   `asientos` tampoco se carga al arrancar: ResumenesView ya lo leía en su
 *   `onMounted`, y sigue igual.
 *
 * C-P1 (lote r14): este módulo NO importa ningún store estáticamente.
 * Antes importaba 12 stores y 3 stores lo importaban a él, cerrando 7
 * ciclos de imports (useVentasStore → recarga → useVentasStore, …) que
 * vue-tsc solo salvaba con parches locales (anotación de tipo en
 * useCierresStore, llamada perezosa en cerrarPeriodo). Cada entrada del
 * registro de abajo resuelve su store con `import()` dinámico DENTRO de
 * la función que lo usa, cuando ya pasaron la evaluación de módulos y la
 * creación de Pinia: el ciclo se rompe en este único punto y ningún otro
 * módulo tiene que cambiar. Los módulos se cachean tras el primer
 * import, así que la recarga repetida no re-evalúa nada.
 *
 * Excepción `pasivos`: su store sí importa este módulo (recarga
 * gastos/movCaja tras pagar), así que resolverlo aquí con `import()`
 * cerraba el ciclo recarga ↔ usePasivosStore que dependency-cruiser
 * marca en CI. Esa entrada lee el registro de
 * `registroCargaPasivos.ts`, donde el store se anota al crearse.
 */
import { getActivePinia } from 'pinia';
import { obtenerCargaPasivos } from './registroCargaPasivos';
import { errorCargaInicio } from './cargaInicio';
import { calcularAgregadosArranque } from './agregadosArranque';
import { regenerarAsientos, regenerarAsientosPorRefs } from '../services/libroDiario';
import type { RefAfectado } from '../services/libroDiario';

/** Carga forzada y carga bajo demanda de una tabla. */
interface EntradaRecarga {
  cargar: () => Promise<void>;
  asegurar: () => Promise<void>;
  /**
   * Estado de carga perezosa de la tabla (oleada batería/sync): con él
   * la recarga tras sync distingue tabla en memoria (se relee) de
   * historial dormido (se invalida sin materializarlo). Pinia
   * desenvuelve el ref anidado: `cargado` llega como booleano.
   */
  carga?: { cargado: boolean; invalidar: () => Promise<void> };
  /**
   * Refresco de una tabla dormida que SÍ tiene una foto parcial en
   * memoria (la ventana del historial de ventas): invalidar a secas
   * dejaría la ventana vieja en pantalla hasta remontar la vista.
   * Sin esta vía, dormida = invalidar y nada más.
   */
  recargarDormida?: () => Promise<void>;
}

/**
 * Registro perezoso tabla → store. Cada resolver importa su store de
 * forma dinámica y devuelve sus dos vías de carga ya ligadas a la
 * instancia; resolver dos tablas del mismo store (p. ej. capital y
 * socios) crea la misma instancia Pinia, no dos.
 */
const REGISTRO: Record<string, () => Promise<EntradaRecarga>> = {
  cfg: async () => {
    const { useConfigStore } = await import('./useConfigStore');
    const s = useConfigStore();
    return { cargar: () => s.cargarCfg(), asegurar: () => s.asegurarCfg(), carga: s.cargas.cfg };
  },
  ventas: async () => {
    const { useVentasStore } = await import('./useVentasStore');
    const s = useVentasStore();
    return {
      cargar: () => s.cargarVentas(),
      asegurar: () => s.asegurarVentas(),
      carga: s.cargas.ventas,
      // Con la ventana del historial en pantalla se refresca la
      // ventana (200 filas por índice), no la tabla entera; sin
      // ventana, invalidar basta y no se lee nada.
      recargarDormida: async () => {
        if (s.ventasVentana.length > 0) await s.cargarVentanaVentas();
        else await s.cargas.ventas.invalidar();
      },
    };
  },
  lotes: async () => {
    const { useLotesStore } = await import('./useLotesStore');
    const s = useLotesStore();
    return { cargar: () => s.cargarLotes(), asegurar: () => s.asegurarLotes(), carga: s.cargas.lotes };
  },
  compras: async () => {
    const { useComprasStore } = await import('./useComprasStore');
    const s = useComprasStore();
    return { cargar: () => s.cargarCompras(), asegurar: () => s.asegurarCompras(), carga: s.cargas.compras };
  },
  productos: async () => {
    const { useProductosStore } = await import('./useProductosStore');
    const s = useProductosStore();
    return { cargar: () => s.cargarProductos(), asegurar: () => s.asegurarProductos(), carga: s.cargas.productos };
  },
  ajustes: async () => {
    const { useAjustesStore } = await import('./useAjustesStore');
    const s = useAjustesStore();
    return { cargar: () => s.cargarAjustes(), asegurar: () => s.asegurarAjustes(), carga: s.cargas.ajustes };
  },
  cierres: async () => {
    const { useCierresStore } = await import('./useCierresStore');
    const s = useCierresStore();
    return { cargar: () => s.cargarCierres(), asegurar: () => s.asegurarCierres(), carga: s.cargas.cierres };
  },
  capital: async () => {
    const { useCapitalStore } = await import('./useCapitalStore');
    const s = useCapitalStore();
    return {
      cargar: () => s.cargas.capital.cargar(),
      asegurar: () => s.cargas.capital.asegurar(),
      carga: s.cargas.capital,
    };
  },
  socios: async () => {
    const { useSociosStore } = await import('./useSociosStore');
    const s = useSociosStore();
    return {
      cargar: () => s.cargas.socios.cargar(),
      asegurar: () => s.cargas.socios.asegurar(),
      carga: s.cargas.socios,
    };
  },
  distribuciones: async () => {
    const { useSociosStore } = await import('./useSociosStore');
    const s = useSociosStore();
    return {
      cargar: () => s.cargas.distribuciones.cargar(),
      asegurar: () => s.cargas.distribuciones.asegurar(),
      carga: s.cargas.distribuciones,
    };
  },
  retiros: async () => {
    const { useCapitalStore } = await import('./useCapitalStore');
    const s = useCapitalStore();
    return {
      cargar: () => s.cargas.retiros.cargar(),
      asegurar: () => s.cargas.retiros.asegurar(),
      carga: s.cargas.retiros,
    };
  },
  gastos: async () => {
    const { useGastosStore } = await import('./useGastosStore');
    const s = useGastosStore();
    return { cargar: () => s.cargarGastos(), asegurar: () => s.asegurarGastos(), carga: s.cargas.gastos };
  },
  movCaja: async () => {
    const { useCajaStore } = await import('./useCajaStore');
    const s = useCajaStore();
    return { cargar: () => s.cargarMovCaja(), asegurar: () => s.asegurarMovCaja(), carga: s.cargas.movCaja };
  },
  arqueos: async () => {
    const { useCajaStore } = await import('./useCajaStore');
    const s = useCajaStore();
    return { cargar: () => s.cargarArqueos(), asegurar: () => s.asegurarArqueos(), carga: s.cargas.arqueos };
  },
  turnos: async () => {
    const { useTurnosStore } = await import('./useTurnosStore');
    const s = useTurnosStore();
    return { cargar: () => s.cargarTurnos(), asegurar: () => s.asegurarTurnos(), carga: s.cargas.turnos };
  },
  fiados: async () => {
    const { useFiadosStore } = await import('./useFiadosStore');
    const s = useFiadosStore();
    return { cargar: () => s.cargarFiados(), asegurar: () => s.asegurarFiados(), carga: s.cargas.fiados };
  },
  clientes: async () => {
    const { useClientesStore } = await import('./useClientesStore');
    const s = useClientesStore();
    return { cargar: () => s.cargarClientes(), asegurar: () => s.asegurarClientes(), carga: s.cargas.clientes };
  },
  // Sin store creado en esta Pinia no hay memoria que refrescar:
  // la primera vista que lo asegure lee la BD fresca (ver
  // registroCargaPasivos.ts).
  pasivos: async () =>
    obtenerCargaPasivos(getActivePinia()) ?? { cargar: async () => undefined, asegurar: async () => undefined },
  // Avisos del jefe al empleado (Lote A10): la recarga tras cada sync
  // es lo que hace que la tarjeta aparezca en Ventas del empleado y
  // que el «visto» llegue a Equipo del jefe, por los dos caminos.
  avisos: async () => {
    const { useAvisosStore } = await import('./useAvisosStore');
    const s = useAvisosStore();
    return { cargar: () => s.cargarAvisos(), asegurar: () => s.cargaAvisos.asegurar(), carga: s.cargas.avisos };
  },
  // El libro diario se reconstruye completo desde las tablas fuente
  // (red de seguridad). Quien conoce el ref que cambió usa
  // recargarStoresRefs() y regenera solo sus asientos (P2-B, 4.4).
  asientos: async () => ({
    cargar: () => regenerarAsientos().then(() => undefined),
    asegurar: () => regenerarAsientos().then(() => undefined),
  }),
};

/**
 * Recarga solo los stores cuyas tablas cambiaron.
 * @param {...string} tables nombres de tabla: ventas, lotes, compras, productos,
 *   ajustes, cierres, capital, socios, distribuciones, retiros, gastos, movCaja, arqueos, turnos, fiados, clientes, avisos
 */
export async function recargarStores(...tables: string[]) {
  await Promise.all(
    tables.map(async (t) => {
      // El resolver se guarda en local: REGISTRO[t] indexado dos veces
      // sería `T | undefined` en la segunda lectura con
      // noUncheckedIndexedAccess (C-M8, lote r14).
      const resolver = REGISTRO[t];
      if (resolver) await (await resolver()).cargar();
    })
  );
}

/**
 * Como recargarStores, pero el libro diario se regenera solo para los refs
 * indicados (incremental por ref, P2-B 4.4): las tiendas se recargan igual
 * y los asientos solo se tocan en lo afectado. Si la incremental no puede
 * con algún ref, cae a la completa dentro de regenerarAsientosPorRefs.
 */
export async function recargarStoresRefs(refs: RefAfectado[], ...tables: string[]) {
  await recargarStores(...tables.filter((t) => t !== 'asientos'));
  if (tables.includes('asientos')) await regenerarAsientosPorRefs(refs);
}

/** Tablas cuyo total vive en el agregado de arranque mientras duermen. */
const TABLAS_AGREGADO = new Set([
  'ventas',
  'compras',
  'gastos',
  'ajustes',
  'movCaja',
  'capital',
  'retiros',
  'socios',
  'cierres',
]);

/** Tablas fuente del libro diario (mismo conjunto que TablaFuenteLibro). */
const TABLAS_FUENTE_LIBRO = new Set([
  'ventas',
  'compras',
  'gastos',
  'capital',
  'retiros',
  'movCaja',
  'ajustes',
  'lotes',
  'socios',
  'fiados',
  'pasivos',
  'cfg',
]);

/**
 * Recarga selectiva tras aplicar filas remotas (oleada batería/sync).
 * Antes cada vuelta con cambios llamaba a `recargarTodoStores()`:
 * materializaba las 18 tablas y regeneraba el libro entero aunque
 * hubiera llegado una sola venta, deshaciendo el arranque sin
 * historiales en la primera sync del día. Ahora:
 *
 * - Sin tablas tocadas (pull sin cambios) no se recarga nada.
 * - Solo se tocan las tablas que la sync tocó (`r.tablas` /
 *   `resumen.tablas` del motor).
 * - Tabla en memoria: se relee, como antes. Historial dormido: se
 *   invalida sin materializarlo (`cargaPerezosa.invalidar`); la
 *   próxima vista que lo asegure lo lee fresco.
 * - Si una tabla dormida alimenta el agregado de arranque, el
 *   agregado se recalcula en streaming (sin retener filas): los
 *   totales de Inicio/Caja/Resúmenes no quedan con la foto vieja.
 * - `cfg` y `cierres` se releen siempre que llegan: son filas
 *   sueltas y de ellas cuelgan `periodoInicio` y el capital inicial.
 * - El libro diario se regenera solo por los refs tocados; si una
 *   tabla fuente llegó sin refs (no debería: el motor los anota
 *   todos), se cae a la regeneración completa, nunca a dejarlo viejo.
 */
export async function recargarTrasSync(
  tablas: readonly string[],
  refs: readonly { tabla: string; id: string }[] = []
): Promise<void> {
  const tocadas = [...new Set(tablas)].filter((t) => t !== 'asientos' && REGISTRO[t]);
  if (tocadas.length === 0) return;

  // cfg y cierres primero y en serie: cargarCierres avanza
  // periodoInicio si llegó un cierre remoto y necesita la cfg ya
  // leída; el agregado de abajo usa ese periodoInicio avanzado.
  for (const tabla of ['cfg', 'cierres'] as const) {
    if (!tocadas.includes(tabla)) continue;
    const resolver = REGISTRO[tabla];
    if (resolver) await (await resolver()).cargar();
  }

  let agregadoViejo = tocadas.includes('cfg') || tocadas.includes('cierres');
  const dormidas = new Set<string>();
  await Promise.all(
    tocadas
      .filter((t) => t !== 'cfg' && t !== 'cierres')
      .map(async (t) => {
        const resolver = REGISTRO[t];
        if (!resolver) return;
        const entrada = await resolver();
        if (!entrada.carga || entrada.carga.cargado) {
          await entrada.cargar();
        } else {
          // Historial dormido: invalidar sin materializar (o refrescar
          // su foto parcial, la ventana de ventas). Si alimenta el
          // agregado de arranque, este queda viejo y se recalcula.
          dormidas.add(t);
          if (entrada.recargarDormida) await entrada.recargarDormida();
          else await entrada.carga.invalidar();
          if (TABLAS_AGREGADO.has(t)) agregadoViejo = true;
        }
      })
  );

  // Dependencia de caché (revisión P2): la caché de saldos de
  // clientes se refresca en `cargarFiados`; si fiados dormía y solo
  // se invalidó, clientes en memoria seguiría enseñando la deuda
  // vieja. Se invalida clientes también: al entrar a su vista se
  // relee y los saldos se recalculan, sin materializar fiados aquí.
  if (dormidas.has('fiados') && !tocadas.includes('clientes')) {
    const resolver = REGISTRO['clientes'];
    if (resolver) {
      const entrada = await resolver();
      if (entrada.carga?.cargado) await entrada.carga.invalidar();
    }
  }

  const refsLibro = refs.filter((r) => TABLAS_FUENTE_LIBRO.has(r.tabla)) as RefAfectado[];
  const tablasFuenteSinRef = tocadas.filter((t) => TABLAS_FUENTE_LIBRO.has(t) && !refsLibro.some((r) => r.tabla === t));

  const trabajos: Promise<unknown>[] = [];
  // Aunque el agregado aún no exista (sync antes de que acabe el
  // arranque): calcularlo ahora deja los totales dormidos al día en
  // vez de depender de que el arranque lo calcule después.
  if (agregadoViejo) {
    trabajos.push(
      (async () => {
        const [{ useConfigStore }, { useLotesStore }, { useCierresStore }] = await Promise.all([
          import('./useConfigStore'),
          import('./useLotesStore'),
          import('./useCierresStore'),
        ]);
        const lotesStore = useLotesStore();
        const cierresStore = useCierresStore();
        await calcularAgregadosArranque(useConfigStore().periodoInicio, {
          lotes: lotesStore.cargado ? lotesStore.lotes : undefined,
          cierres: cierresStore.cargado ? cierresStore.cierres : undefined,
        });
      })()
    );
  }
  if (tablasFuenteSinRef.length > 0) {
    trabajos.push(regenerarAsientos());
  } else if (refsLibro.length > 0) {
    trabajos.push(regenerarAsientosPorRefs(refsLibro));
  }
  await Promise.all(trabajos);
}

/**
 * Recarga local selectiva (pull sin red ni sesión, revisión P2):
 * relee de IndexedDB lo que ya está en memoria e invalida lo dormido
 * sin materializar historiales (misma vía que tras sync, con todas
 * las tablas). Sin esto el pull decía «datos actualizados» sin haber
 * recargado nada y la vista podía seguir con la foto vieja.
 */
export async function recargarLocalSelectivo(): Promise<void> {
  await recargarTrasSync(Object.keys(REGISTRO));
}

/** Recarga todos los stores de datos. */
export function recargarTodoStores() {
  return recargarStores(
    'ventas',
    'lotes',
    'compras',
    'productos',
    'ajustes',
    'cierres',
    'capital',
    'socios',
    'distribuciones',
    'retiros',
    'gastos',
    'movCaja',
    'arqueos',
    'turnos',
    'fiados',
    'clientes',
    'pasivos',
    'avisos',
    'asientos'
  );
}

/**
 * Asegura que las tablas indicadas estén cargadas, sin recargar las que
 * ya lo están. Es la vía de carga bajo demanda: cada vista asegura sus
 * tablas al entrar (`onMounted`) y el arranque asegura solo su conjunto.
 * A diferencia de `recargarStores`, llamar dos veces seguidas no re-lee
 * la BD: la segunda es un no-op (y las llamadas concurrentes comparten
 * la misma promesa).
 */
export async function asegurarStores(...tables: string[]) {
  await Promise.all(
    tables.map(async (t) => {
      // Ídem recargarStores (C-M8): resolver en local antes de invocar.
      const resolver = REGISTRO[t];
      if (resolver) await (await resolver()).asegurar();
    })
  );
}

/**
 * Tablas del conjunto de inicio (las que el Dashboard necesita para sus
 * totales; ver el comentario del módulo). Una sola fuente de verdad: la
 * usa `cargarInicioStores` y la usa el banner de error de carga para
 * nombrar las tablas que fallaron.
 */
export const TABLAS_INICIO = [
  'cfg',
  'productos',
  'lotes',
  'ventas',
  'compras',
  'ajustes',
  'gastos',
  'movCaja',
  'capital',
  'retiros',
  'socios',
  'cierres',
] as const;

/**
 * H-E2 (lote r3): el estado de error de la carga de inicio vive en
 * `cargaInicio.ts` (módulo propio, sin mocks en tests) y se importa
 * arriba. `cargarInicioStores` lo actualiza en cada intento.
 */

/**
 * Carga inicial de arranque: solo el conjunto que el Dashboard necesita
 * (ver el comentario del módulo). `arqueos` y `distribuciones` quedan
 * fuera a propósito: se cargan al entrar a su vista.
 *
 * H-E2 (lote r3): la carga de inicio distingue «BD vacía» de «carga
 * fallida». Cada `cargarX` propaga su error, así que aquí se recoge con
 * `allSettled` tabla a tabla: devuelve la lista de tablas que fallaron
 * (vacía si todo cargó) y la deja en `errorCargaInicio` para el banner
 * persistente de App.vue y para bloquear arqueo/cobro. Las tablas que
 * sí cargaron quedan marcadas y NO se re-leen en el reintento: solo las
 * fallidas vuelven a intentarlo (su `cargado` sigue en falso).
 */
export async function cargarInicioStores(): Promise<string[]> {
  // Oleada 4 (punto 15): enteras solo cfg/productos/lotes; el historial
  // (ventas, compras, gastos, ajustes, movCaja, capital, retiros,
  // socios, cierres) se agrega en streaming sin materializarlo. Cada
  // vista sigue asegurando su tabla entera al entrar.
  const enteras = ['productos', 'lotes'] as const;
  const resultados = await Promise.allSettled(enteras.map((t) => asegurarStores(t)));
  const fallidas: string[] = enteras.filter((_, i) => resultados[i]?.status === 'rejected');
  // cfg primero y cierres después, en serie: cargarCierres avanza
  // periodoInicio si llegó un cierre remoto (W-E1) y necesita la cfg
  // ya leída; los agregados de abajo usan ese periodoInicio avanzado.
  // Antes lo disparaba el idle de insights asegurando el historial;
  // al quitarlo (2026-12-22) el período dejó de avanzar al arrancar.
  // Cierres es una fila por período: materializarla es barato.
  for (const tabla of ['cfg', 'cierres'] as const) {
    try {
      await asegurarStores(tabla);
    } catch {
      fallidas.push(tabla);
    }
  }
  const { useConfigStore } = await import('./useConfigStore');
  // Lotes y cierres ya están en memoria (stock/FIFO y avance de
  // periodoInicio): el agregado los reutiliza y no los relee en
  // streaming. Solo si cargaron bien; si fallaron, el agregado
  // recorre Dexie y su fallo se nombra igual que antes.
  const [{ useLotesStore }, { useCierresStore }] = await Promise.all([
    import('./useLotesStore'),
    import('./useCierresStore'),
  ]);
  const lotesStore = useLotesStore();
  const cierresStore = useCierresStore();
  const { fallidas: fallidasAgregado } = await calcularAgregadosArranque(useConfigStore().periodoInicio, {
    lotes: lotesStore.cargado ? lotesStore.lotes : undefined,
    cierres: cierresStore.cargado ? cierresStore.cierres : undefined,
  });
  fallidas.push(...fallidasAgregado);
  errorCargaInicio.value = fallidas;
  return fallidas;
}

/**
 * Carga inicial de todos los stores (incluye cfg). Recarga FORZADA de
 * todas las tablas: no es la vía de arranque (ver `cargarInicioStores`),
 * sino la de restaurar/sincronizar, donde los datos en memoria pueden
 * estar obsoletos y hay que re-leerlos sí o sí.
 */
export async function cargarTodoStores() {
  await Promise.all([
    import('./useConfigStore').then((m) => m.useConfigStore().cargarCfg()),
    import('./useLotesStore').then((m) => m.useLotesStore().cargarLotes()),
    import('./useVentasStore').then((m) => m.useVentasStore().cargarVentas()),
    import('./useComprasStore').then((m) => m.useComprasStore().cargarCompras()),
    import('./useAjustesStore').then((m) => m.useAjustesStore().cargarAjustes()),
    import('./useCajaStore').then((m) => m.useCajaStore().cargarTodo()),
    import('./useCapitalStore').then((m) => m.useCapitalStore().cargarTodo()),
    import('./useGastosStore').then((m) => m.useGastosStore().cargarGastos()),
    import('./useCierresStore').then((m) => m.useCierresStore().cargarTodo()),
    import('./useTurnosStore').then((m) => m.useTurnosStore().cargarTodo()),
    import('./useFiadosStore').then((m) => m.useFiadosStore().cargarTodo()),
    import('./useClientesStore').then((m) => m.useClientesStore().cargarTodo()),
    import('./useProductosStore').then((m) => m.useProductosStore().cargarProductos()),
  ]);
}
