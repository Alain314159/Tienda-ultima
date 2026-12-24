/**
 * Store de Ventas y Carrito
 * Gestiona ventas, carrito y cálculos de ganancia
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Venta, ItemCarrito, MasVendido, ReporteAnulaciones } from '../types';
import { itemsVenta, precioConDescuento, diferenciaCobroDeVenta } from '../types';
import { ventasEfectivo } from '../services/saldoCaja';
import { n, m, q } from '../utils/numero';
import { EPSILON_DINERO } from '../utils/dinero';
import { fmt } from '../utils/formato';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { crearEnPeriodo, fechaLocal, ordenarPorFecha } from '../utils/fecha';
import { assertFechaEnPeriodoActual } from '../utils/periodo';
import { buscarEnIndice, idsRecientes } from '../utils/buscarProductos';
import { cuentaEnPeriodoActual } from '../services/conflictos';
import { nuevoFiado } from './useFiadosStore';
import { programarRegeneracionAsientos } from '../services/libroDiario';
import { aplicarLotesEnBD, gananciasCarrito } from '../services/fifo';
import {
  ventasDeEmpleado as filtrarVentasPorVendedor,
  ventasDelDiaDe as filtrarVentasDelDia,
} from '../services/modoEmpleado';
import { recargarStores } from './recarga';
import { useLotesStore } from './useLotesStore';
import { useProductosStore } from './useProductosStore';
import { useConfigStore } from './useConfigStore';
import { useUIStore } from './useUIStore';
import { crearRegistroCargas } from './cargaPerezosa';
import { crearAccionesCarrito } from './ventas/carrito';
import { agregadoVigente, agregadosArranque } from './agregadosArranque';
import { crearPredicadoHistorialVentas, normalizarConsultaHistorial } from '../services/buscarHistorialVentas';

/**
 * Motivos sugeridos al anular una venta (chips del prompt, VentasView):
 * tocar uno rellena el campo; el campo libre sigue existiendo y el
 * motivo que se guarde es el que alimenta el reporte de anulaciones
 * de Resúmenes. La lista sale de los motivos que ya se usaban
 * («Cliente se arrepintió» es el del placeholder y el más usado en
 * tests; «Error de precio» y «Producto dañado» también aparecen en
 * tests; «Error de registro» es la opción de MermaAjuste y la
 * decisión M4) más «Devolución del cliente»: desde que la sección
 * Devoluciones se eliminó (2026-12-07, orden de Alain), devolver ES
 * anular con ese motivo, y así el informe distingue las devoluciones
 * de los errores.
 */
export const MOTIVOS_ANULACION = [
  'Devolución del cliente',
  'Cliente se arrepintió',
  'Error de registro',
  'Error de precio',
  'Producto dañado',
] as const;

export const useVentasStore = defineStore('ventas', () => {
  // ===== ESTORES DEPENDIENTES =====
  // C-P2 (lote r14): NINGÚN store se instancia en el setup. Cada getter
  // y cada acción llama a useXStore() dentro, donde lo usa (patrón lazy
  // de la skill pinia y de useTurnosStore).

  // ===== VENTA POR PESO (#3, lote N1) =====
  /**
   * Paso de los botones +/− para un producto por peso: media libra.
   * El campo de cantidad admite CUALQUIER decimal > 0 (0.25 kg, 1.5 lb):
   * el paso solo es la comodidad de los botones. Sin porPeso el paso es 1.
   */
  const PASO_PESO = 0.5;

  /** ¿El producto se vende por peso? (marca `porPeso` del catálogo). */
  function esPorPeso(productoId: string): boolean {
    return useProductosStore().productos.find((p) => p.id === productoId)?.porPeso === true;
  }

  /** Paso de cantidad de un ítem del carrito (0.5 si es por peso, 1 si no). */
  function pasoCant(productoId: string): number {
    return esPorPeso(productoId) ? PASO_PESO : 1;
  }

  // ===== ESTADO =====
  const ventas = ref<Venta[]>([]);
  /**
   * Ventas sin `items` en la BD (H-E4, lote r2): filas viejas o corruptas
   * (importadas/sincronizadas antes de que la validación exigiera el
   * array) que `cargarVentas` saneó en memoria con `items: []`. Siguen
   * contando en totales y ganancia, pero sin desglose por producto; se
   * muestran con aviso visible en VentasView. La fila en la BD NO se
   * reescribe (cuarentena, no reparación silenciosa).
   */
  const ventasEnCuarentena = ref<Venta[]>([]);
  // #17 auditoría: ventana del historial. Abrir Ventas ya no materializa
  // toda la tabla: se retienen solo las N más recientes (consulta por
  // índice fecha) y el resto se agrega en streaming sin retener filas
  // (masVendidos, cuarentena, precio anterior). `ventas` completo solo
  // se carga cuando una vista lo asegura (Caja, Resúmenes, insights).
  const LIMITE_VENTANA = 200;
  const ventasVentana = ref<Venta[]>([]);
  const limiteVentana = ref(LIMITE_VENTANA);
  const totalVentasBD = ref(0);
  const aggMasVendidos = ref<Map<string, { cantidad: number; veces: number; nombre: string }> | null>(null);
  const ventasPrecioAnteriorAgg = ref(0);
  /**
   * Búsqueda del historial completo: la ventana de 200 solo manda sin
   * texto. Con texto se recorre toda la tabla en streaming y solo se
   * retienen las coincidencias; `completa` distingue «sin coincidencias
   * en todo el historial» de «todavía buscando», para no afirmar un
   * vacío falso mientras el recorrido no ha terminado.
   */
  const busquedaHistorial = ref<{
    consulta: string;
    resultados: Venta[];
    buscando: boolean;
    completa: boolean;
    error: string;
  }>({ consulta: '', resultados: [], buscando: false, completa: false, error: '' });
  let secuenciaBusquedaHistorial = 0;
  const carrito = ref<ItemCarrito[]>([]);
  // C-P6 (lote r15): busqVenta/focusVenta/ventaExpandida ya NO viven
  // aquí (son estado de pantalla: useUIStore). Los getters los leen
  // perezosos con useUIStore() dentro, como ya hacen con lotes/config
  // (C-P2): el store nunca instancia otro store en el setup.

  const cargas = crearRegistroCargas({ ventas: cargarVentas });
  const hayMasVentasVentana = computed(
    () => !cargas.ventas.cargado.value && ventasVentana.value.length < totalVentasBD.value
  );

  // ===== GETTERS =====

  /**
   * Recientes para el buscador sin escribir (frente 14): productos de
   * las ventas más recientes primero, derivados del historial que ya
   * existe (ventana de 200 o tabla completa si está cargada). No se
   * guarda ningún historial de búsquedas.
   */
  const recientesVenta = computed(() => {
    const fuente = ventas.value.length ? ventas.value : ventasVentana.value;
    const ordenadas = ordenarPorFecha(
      fuente.filter((v) => !v.anulada),
      (v) => v.fecha
    );
    return idsRecientes(
      ordenadas.map((v) =>
        itemsVenta(v)
          .filter((it) => !it.anulado && !it.ventaRapida)
          .map((it) => it.productoId)
      )
    ).slice(0, 50);
  });

  /**
   * Búsqueda de Ventas con la regla única (frente 14): vendibles
   * ordenados por exactitud (sin texto: recientes primero), agotados
   * que coinciden aparte con nombre, total real y ganador de Enter.
   * Qué se puede vender no cambia: vendible sigue siendo stock > 0.
   */
  const busquedaVenta = computed(() => {
    const stockMap = useLotesStore().stockMap;
    return buscarEnIndice(useProductosStore().indiceBusqueda, useUIStore().busqVenta, {
      limite: 20,
      limiteAgotados: 5,
      stockDe: (p) => stockMap[p.id] || 0,
      recientesIds: recientesVenta.value,
    });
  });

  /** Lista de productos para venta (con stock), tope 20. */
  const listaVenta = computed(() => busquedaVenta.value.resultados);

  /**
   * Total del carrito (P12): lo que paga el cliente — precio con
   * descuento por unidad, no el catálogo. Sin descuento es el total de
   * siempre; es el total que ve el modal de cobro y contra el que se
   * calculan falta/sobra.
   */
  const totalCarrito = computed(() => {
    return m(carrito.value.reduce((s, it) => s + precioConDescuento(it.precio, it.descuento) * n(it.cant), 0));
  });

  /**
   * Ganancia por item del carrito.
   * M5 (lote C2): el store DELEGA en el servicio FIFO (una sola fuente de
   * verdad). Antes había dos definiciones idénticas —esta y la de
   * services/fifo.ts— que podían divergir en silencio.
   */
  function gananciaItem(it: ItemCarrito, indice?: number) {
    // FIFO secuencial entre líneas (oleada 1, ventas 5): la ganancia
    // de una línea depende de lo que consumieron las anteriores del
    // mismo producto; sin índice se busca la línea en el carrito.
    const i = indice ?? carrito.value.indexOf(it);
    if (i < 0) return gananciasCarrito([it], useLotesStore().lotes)[0] ?? 0;
    return gananciasCarrito(carrito.value, useLotesStore().lotes)[i] ?? 0;
  }

  /**
   * Ganancia total del carrito
   */
  const gananciaCarrito = computed(() => {
    return m(gananciasCarrito(carrito.value, useLotesStore().lotes).reduce((s, g) => s + g, 0));
  });

  /**
   * Subtotal de un item del carrito (P12: precio con descuento).
   */
  function subTotalItem(it: ItemCarrito) {
    return m(precioConDescuento(it.precio, it.descuento) * n(it.cant));
  }

  /**
   * Ventas no anuladas del período actual (lista única).
   * ventasPeriodo y gananciaBrutaPeriodo derivan de aquí: antes cada uno
   * filtraba y parseaba las fechas por su cuenta (mismo total 2 veces).
   * Lote A8: una venta tardía ('fuera-periodo' o ya resuelta por el jefe)
   * cuenta en el período actual aunque su fecha sea anterior: su dinero
   * aún no se contó en ningún período.
   */
  const ventasPeriodoLista = computed(() => {
    const inicio = useConfigStore().periodoInicio;
    return ventas.value.filter((v) => cuentaEnPeriodoActual(v, inicio));
  });

  /**
   * Ventas en conflicto (lote A8, diseño §4): solo las ve el jefe, en
   * «Ventas en conflicto». Una venta anulada nunca está en conflicto.
   * Ordenadas por fecha (la más vieja primero: es la que más urge).
   */
  const ventasEnConflicto = computed(() => {
    // Oleada 4: sin el historial en memoria, el badge lee las ventas en
    // conflicto que el agregado de arranque retuvo (pocas filas).
    if (!cargas.ventas.cargado.value && ventas.value.length === 0) {
      const a = agregadoVigente();
      if (a) return a.ventas.enConflicto;
    }
    return ventas.value
      .filter((v) => !v.anulada && !!v.estadoConflicto)
      .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.id < b.id ? -1 : 1));
  });

  /**
   * Ventas del período actual
   */
  const ventasPeriodo = computed(() => {
    if (!cargas.ventas.cargado.value && ventas.value.length === 0) {
      const a = agregadoVigente(useConfigStore().periodoInicio);
      if (a) return a.ventas.periodo;
      if (agregadosArranque.value) return 0;
    }
    return m(ventasPeriodoLista.value.reduce((s, v) => s + n(v.total), 0));
  });

  /**
   * Ventas históricas totales (no anuladas).
   * Es el total de INGRESOS por ventas (todos los métodos de pago):
   * la ganancia y los reportes de ventas lo usan tal cual.
   * NO es la base del saldo de caja: para eso está ventasEfectivoTotal.
   */
  const ventasTotal = computed(() => {
    if (!cargas.ventas.cargado.value && ventas.value.length === 0) {
      const a = agregadoVigente();
      if (a) return a.ventas.total;
    }
    return m(ventas.value.filter((v) => !v.anulada).reduce((s, v) => s + n(v.total), 0));
  });

  /**
   * Ventas históricas en EFECTIVO (no anuladas). Base del saldo de caja:
   * solo el efectivo entra al cajón; transferencia/tarjeta/fiado no
   * suman a caja. Las ventas viejas sin `metodoPago` cuentan como
   * efectivo (ver metodoPagoDeVenta).
   */
  const ventasEfectivoTotal = computed(() => {
    if (!cargas.ventas.cargado.value && ventas.value.length === 0) {
      const a = agregadoVigente();
      if (a) return a.ventas.efectivoTotal;
    }
    return ventasEfectivo(ventas.value);
  });

  /**
   * Ganancia bruta del período
   */
  const gananciaBrutaPeriodo = computed(() => {
    if (!cargas.ventas.cargado.value && ventas.value.length === 0) {
      const a = agregadoVigente(useConfigStore().periodoInicio);
      if (a) return a.ventas.gananciaBrutaPeriodo;
      if (agregadosArranque.value) return 0;
    }
    return m(ventasPeriodoLista.value.reduce((s, v) => s + n(v.ganancia), 0));
  });

  /**
   * Diferencias de cobro del período (falta confirmada: se recibió
   * menos que el total). Es pérdida del período —el libro la asienta
   * en Ajustes de caja contra Ingresos— y la ganancia neta la resta:
   * sin esto, la ganancia disponible prometía como retirable/
   * capitalizable un dinero que nunca entró (integración cobro×capital).
   */
  const diferenciasCobroPeriodo = computed(() => {
    if (!cargas.ventas.cargado.value && ventas.value.length === 0) {
      const a = agregadoVigente(useConfigStore().periodoInicio);
      if (a) return a.ventas.diferenciasCobroPeriodo ?? 0;
      if (agregadosArranque.value) return 0;
    }
    return m(ventasPeriodoLista.value.reduce((s, v) => s + diferenciaCobroDeVenta(v), 0));
  });

  /**
   * Ventas ordenadas por fecha (más reciente primero). REN-P5: el orden
   * vive aquí UNA sola vez (`ordenarPorFecha`: cada fecha se parsea una
   * vez con fechaMs, sin `new Date()` por comparación): `ventasFiltradas`
   * y VentasView reutilizan esta lista en vez de re-ordenar cada una por
   * su cuenta en cada evaluación.
   */
  const ventasOrdenadas = computed(() => {
    return ordenarPorFecha(ventas.value, (a) => a.fecha);
  });

  /**
   * Ventas filtradas por búsqueda
   */
  const ventasFiltradas = computed(() => {
    let list = ventasOrdenadas.value;
    const busq = useUIStore().busqVenta.toLowerCase().trim();
    if (busq) list = list.filter((v) => itemsVenta(v).some((i) => (i.nombre || '').toLowerCase().includes(busq)));
    return list;
  });

  /**
   * Más vendidos (#7, lote N1): top de productos por cantidad vendida,
   * calculado del historial que ya hay (ventas no anuladas, ítems no
   * anulados; la venta rápida no tiene producto y no entra). Solo
   * productos activos CON stock: un top sin existencias no se puede
   * vender con un toque. Una sola pasada por las ventas (O(V·I)).
   */
  const masVendidos = computed<MasVendido[]>(() => {
    // Con ventana (sin tabla completa) el agregado en streaming de
    // cargarVentanaVentas da el mismo top sin retener el historial.
    if (!cargas.ventas.cargado.value && aggMasVendidos.value) {
      const stockMap0 = useLotesStore().stockMap;
      const lista0: MasVendido[] = [];
      for (const [productoId, acc] of aggMasVendidos.value) {
        const producto = useProductosStore().prodsActivos.find((p) => p.id === productoId);
        if (!producto || (stockMap0[productoId] || 0) <= 0) continue;
        lista0.push({ producto, cantidadVendida: acc.cantidad, numVentas: acc.veces });
      }
      lista0.sort((a, b) => b.cantidadVendida - a.cantidadVendida || b.numVentas - a.numVentas);
      return lista0.slice(0, 8);
    }
    const porProd = new Map<string, { cantidad: number; veces: number; nombre: string }>();
    for (const v of ventas.value) {
      if (v.anulada) continue;
      for (const it of v.items) {
        if (it.anulado || it.ventaRapida) continue;
        const acc = porProd.get(it.productoId) || { cantidad: 0, veces: 0, nombre: it.nombre };
        acc.cantidad = q(acc.cantidad + n(it.cantidad));
        acc.veces += 1;
        acc.nombre = it.nombre;
        porProd.set(it.productoId, acc);
      }
    }
    const stockMap = useLotesStore().stockMap;
    const lista: MasVendido[] = [];
    for (const [productoId, acc] of porProd) {
      const producto = useProductosStore().prodsActivos.find((p) => p.id === productoId);
      if (!producto) continue;
      if ((stockMap[productoId] || 0) <= 0) continue;
      lista.push({ producto, cantidadVendida: acc.cantidad, numVentas: acc.veces });
    }
    lista.sort((a, b) => b.cantidadVendida - a.cantidadVendida || b.numVentas - a.numVentas);
    return lista.slice(0, 8);
  });

  /**
   * Ventas de un empleado (Lote A6): las suyas, sin anuladas. Las
   * ventas viejas sin `vendedor` cuentan como del jefe (D10). Es lo que
   * alimenta «mis ventas del día» y los informes por empleado (A9).
   */
  function ventasDeEmpleado(empleadoId: string): Venta[] {
    return filtrarVentasPorVendedor(ventas.value, empleadoId);
  }

  /**
   * «Mis ventas del día» de un empleado (Lote A6): las suyas con fecha
   * local = hoy (o el día que se pase). Sin ventas de otros ni totales
   * de la tienda: es lo único que el empleado ve de su día.
   */
  function ventasDelDiaDeEmpleado(empleadoId: string, hoy?: string): Venta[] {
    return filtrarVentasDelDia(ventas.value, empleadoId, hoy);
  }

  /**
   * Reporte simple de anulaciones por período (#6, lote N1): cuántas
   * ventas se anularon entre `desde` y `hasta` (YYYY-MM-DD, ambos
   * incluidos), cuánto dinero se revirtió y el desglose por motivo.
   * La fecha que manda es la de anulación (la de la venta si es una
   * anulada vieja sin fechaAnulacion). Las anuladas sin motivo
   * (anteriores a esta oleada) se agrupan como «Sin motivo».
   * Por empleado: desde el Lote A6 la venta SÍ guarda quién vendió
   * (`vendedor`, id del empleado; ausencia = jefe, D10): el desglose
   * por empleado se hace con `ventasDeEmpleado` (los turnos siguen
   * desactivados; el vendedor es de permisos, no de turno).
   */
  function reporteAnulaciones(desde: string, hasta: string): ReporteAnulaciones {
    const anuladas = ventas.value.filter((v) => {
      if (!v.anulada) return false;
      const f = fechaLocal(v.fechaAnulacion || v.fecha);
      return (!desde || f >= desde) && (!hasta || f <= hasta);
    });
    const porMotivo = new Map<string, { cantidad: number; total: number }>();
    let total = 0;
    for (const v of anuladas) {
      total = m(total + n(v.total));
      const motivo = (v.motivoAnulacion || '').trim() || 'Sin motivo';
      const acc = porMotivo.get(motivo) || { cantidad: 0, total: 0 };
      acc.cantidad += 1;
      acc.total = m(acc.total + n(v.total));
      porMotivo.set(motivo, acc);
    }
    // FIX-A (R1 P-NUEVO): las anulaciones PARCIALES (ítem anulado en una
    // venta viva) también se reportan, con su motivo y el valor del
    // ítem (precio × cantidad). El ítem no guarda fecha de anulación,
    // así que el rango se filtra por la fecha de la venta.
    const porMotivoParcial = new Map<string, { cantidad: number; total: number }>();
    let totalParcial = 0;
    let cantidadParcial = 0;
    for (const v of ventas.value) {
      if (v.anulada) continue;
      const f = fechaLocal(v.fecha);
      if ((desde && f < desde) || (hasta && f > hasta)) continue;
      for (const it of itemsVenta(v)) {
        if (!it.anulado) continue;
        const valor = m(n(it.precio) * n(it.cantidad));
        totalParcial = m(totalParcial + valor);
        cantidadParcial += 1;
        const motivo = (it.motivoAnulacion || '').trim() || 'Sin motivo';
        const acc = porMotivoParcial.get(motivo) || { cantidad: 0, total: 0 };
        acc.cantidad += 1;
        acc.total = m(acc.total + valor);
        porMotivoParcial.set(motivo, acc);
      }
    }
    const ordenar = (map: Map<string, { cantidad: number; total: number }>) =>
      [...map.entries()]
        .map(([motivo, acc]) => ({ motivo, cantidad: acc.cantidad, total: acc.total }))
        .sort((a, b) => b.cantidad - a.cantidad || b.total - a.total);
    return {
      cantidad: anuladas.length,
      total: m(total),
      porMotivo: ordenar(porMotivo),
      parciales: {
        cantidad: cantidadParcial,
        total: m(totalParcial),
        porMotivo: ordenar(porMotivoParcial),
      },
    };
  }

  const {
    agregarVentaRapida,
    agregarCarrito,
    cambiarCant,
    actualizarCantidadInput,
    validarCant,
    validarPrecio,
    volverAPrecioNormal,
    cantidadMaximaLinea,
    sumaEnCarrito,
    limpiarCarrito,
  } = crearAccionesCarrito({ carrito, esPorPeso, pasoCant, PASO_PESO });

  // ===== ACCIONES DE VENTAS =====

  // Carga perezosa (4.8): la vista asegura la tabla al entrar; el arranque
  // solo la carga si forma parte del conjunto de inicio (ver recarga.ts).

  /**
   * Carga las ventas desde IndexedDB.
   * H-E4 (lote r2): saneado one-shot en memoria — una venta sin `items`
   * array (fila vieja/corrupta) tumbaba VentasView, el cuadre, los
   * insights y el Libro en cada arranque. Se le pone `items: []` y se
   * apunta en `ventasEnCuarentena` con aviso visible; su total y su
   * ganancia siguen contando.
   * H-E2 (lote r3): si la lectura falla, el error se propaga (no se
   * traga): quien llama decide — el arranque lo convierte en el banner
   * de error de carga con reintento, nunca en un dashboard en ceros.
   */
  async function cargarVentas() {
    try {
      const filas = await db.ventas.toArray();
      const malas: Venta[] = [];
      for (const v of filas) {
        if (!Array.isArray(v.items)) {
          v.items = [];
          malas.push(v);
        }
      }
      if (malas.length > 0) {
        console.warn(
          'ventas sin items en cuarentena (total y ganancia intactos, sin desglose):',
          malas.map((v) => v.id)
        );
      }
      ventasEnCuarentena.value = malas;
      ventas.value = filas;
      totalVentasBD.value = filas.length;
      ventasVentana.value = ordenarPorFecha(filas, (a) => a.fecha).slice(0, limiteVentana.value);
      aggMasVendidos.value = null;
      cargas.ventas.marcarCargado();
      await refrescarBusquedaHistorial();
    } catch (e) {
      console.error('Error cargando ventas:', e);
      throw e;
    }
  }

  /** Sanea items en memoria (H-E4) y devuelve si estaba en cuarentena. */
  function sanearVenta(v: Venta): boolean {
    if (Array.isArray(v.items)) return false;
    v.items = [];
    return true;
  }

  /**
   * Ventana del historial (#17): retiene solo las `limite` ventas más
   * recientes por índice de fecha. El resto de la tabla se recorre en
   * streaming (`each`, una fila cada vez) solo para agregados que la
   * vista necesita sin retener filas: masVendidos, cuarentena y
   * precio-anterior del período. No marca la tabla como cargada: los
   * totales siguen saliendo de los agregados de arranque y quien
   * necesite el historial completo asegura la tabla como antes.
   */
  async function cargarVentanaVentas(limite = limiteVentana.value) {
    limiteVentana.value = limite;
    if (cargas.ventas.cargado.value) {
      ventasVentana.value = ventasOrdenadas.value.slice(0, limite);
      totalVentasBD.value = ventas.value.length;
      await refrescarBusquedaHistorial();
      return;
    }
    const filas = await db.ventas.orderBy('fecha').reverse().limit(limite).toArray();
    for (const v of filas) sanearVenta(v);
    const malas: Venta[] = [];
    const porProd = new Map<string, { cantidad: number; veces: number; nombre: string }>();
    const periodoInicio = useConfigStore().periodoInicio;
    let total = 0;
    let precioAnterior = 0;
    await db.ventas.each((v) => {
      total += 1;
      if (!Array.isArray(v.items)) malas.push({ ...v, items: [] });
      if (v.anulada) return;
      if (v.precioAnterior && crearEnPeriodo(periodoInicio ?? 0)(v.fecha)) precioAnterior += 1;
      for (const it of v.items || []) {
        if (it.anulado || it.ventaRapida) continue;
        const acc = porProd.get(it.productoId) || { cantidad: 0, veces: 0, nombre: it.nombre };
        acc.cantidad = q(acc.cantidad + n(it.cantidad));
        acc.veces += 1;
        acc.nombre = it.nombre;
        porProd.set(it.productoId, acc);
      }
    });
    // Invariante de la ventana: sin tabla cargada, `ventas` (completo)
    // va vacío — los getters solo usan los agregados si está vacío y el
    // resync tras un fallo no debe dejar filas sucias en memoria.
    ventas.value = [];
    ventasVentana.value = filas;
    totalVentasBD.value = total;
    ventasEnCuarentena.value = malas;
    aggMasVendidos.value = porProd;
    ventasPrecioAnteriorAgg.value = precioAnterior;
    await refrescarBusquedaHistorial();
  }

  /** Amplía la ventana del historial en un bloque más. */
  async function cargarMasVentasVentana() {
    await cargarVentanaVentas(limiteVentana.value + LIMITE_VENTANA);
  }

  /**
   * Busca en TODO el historial de ventas, no solo en la ventana de 200.
   * Sin la tabla cargada recorre IndexedDB en streaming por el índice
   * de fecha (una fila cada vez, reteniendo solo las coincidencias);
   * si alguna fila no tiene fecha indexable, el conteo del índice no
   * cuadra con el de la tabla y se recorre la tabla primaria, para que
   * ni esa fila quede fuera. Una consulta nueva cancela el recorrido
   * anterior (`until`) y su resultado tardío nunca pisa el vigente.
   * Devuelve las coincidencias, o `null` si esta consulta quedó
   * superada o la búsqueda no pudo completarse (el estado lo dice).
   */
  async function buscarHistorialVentas(consultaRaw: string): Promise<Venta[] | null> {
    const consulta = normalizarConsultaHistorial(consultaRaw);
    const secuencia = ++secuenciaBusquedaHistorial;
    if (!consulta) {
      busquedaHistorial.value = { consulta: '', resultados: [], buscando: false, completa: false, error: '' };
      return [];
    }
    busquedaHistorial.value = { consulta, resultados: [], buscando: true, completa: false, error: '' };
    try {
      const coincide = crearPredicadoHistorialVentas(consulta);
      let resultados: Venta[];
      if (cargas.ventas.cargado.value) {
        // La tabla ya está en memoria: filtrarla es el recorrido completo.
        resultados = ventasOrdenadas.value.filter(coincide);
      } else {
        const [total, indexadas] = await Promise.all([db.ventas.count(), db.ventas.orderBy('fecha').count()]);
        if (secuencia !== secuenciaBusquedaHistorial) return null;
        const encontradas: Venta[] = [];
        const coleccion = indexadas === total ? db.ventas.orderBy('fecha').reverse() : db.ventas.toCollection();
        await coleccion
          .until(() => secuencia !== secuenciaBusquedaHistorial)
          .each((v) => {
            if (!coincide(v)) return;
            sanearVenta(v);
            encontradas.push(v);
          });
        if (secuencia !== secuenciaBusquedaHistorial) return null;
        // El índice ordena la fecha como texto; el orden que se muestra
        // es el cronológico de siempre, sobre las coincidencias solas.
        resultados = ordenarPorFecha(encontradas, (v) => v.fecha);
      }
      if (secuencia !== secuenciaBusquedaHistorial) return null;
      busquedaHistorial.value = { consulta, resultados, buscando: false, completa: true, error: '' };
      return resultados;
    } catch (e) {
      if (secuencia !== secuenciaBusquedaHistorial) return null;
      console.error('Error buscando en el historial de ventas:', e);
      busquedaHistorial.value = {
        consulta,
        resultados: [],
        buscando: false,
        completa: false,
        error: 'No se pudo completar la búsqueda en el historial.',
      };
      return null;
    }
  }

  /** Limpia la búsqueda del historial y cancela cualquier recorrido en curso. */
  function limpiarBusquedaHistorial() {
    secuenciaBusquedaHistorial++;
    busquedaHistorial.value = { consulta: '', resultados: [], buscando: false, completa: false, error: '' };
  }

  /** Tras recargar ventas, la búsqueda vigente se repite sobre datos frescos. */
  async function refrescarBusquedaHistorial() {
    const consulta = busquedaHistorial.value.consulta;
    if (consulta) await buscarHistorialVentas(consulta);
  }

  /** Busca en tabla completa, ventana o resultados de la búsqueda (anular desde el historial). */
  function buscarVenta(id: string): Venta | undefined {
    return (
      ventas.value.find((x) => x.id === id) ||
      ventasVentana.value.find((x) => x.id === id) ||
      busquedaHistorial.value.resultados.find((x) => x.id === id)
    );
  }

  /** Tras mutar: recarga completa solo si ya estaba cargada; si no, ventana. */
  async function recargarVentasTrasCambio() {
    if (cargas.ventas.cargado.value) await cargarVentas();
    else await cargarVentanaVentas();
  }

  /**
   * Anula una venta completa. El motivo es OBLIGATORIO (#6, lote N1):
   * queda guardado en la venta (motivoAnulacion) y alimenta el reporte
   * de anulaciones de Resúmenes. Sin motivo no se anula nada.
   *
   * Lote A8: `permitirPeriodoCerrado` solo vale para una venta marcada
   * 'fuera-periodo' que se anula desde «Ventas en conflicto»: esa venta
   * nunca contó en el período cerrado, así que anularla no reescribe
   * historia (su dinero se devuelve y no se cuenta en ningún período).
   */
  async function anularVenta(id: string, motivo?: string, opciones?: { permitirPeriodoCerrado?: boolean }) {
    const configStore = useConfigStore();
    const lotesStore = useLotesStore();
    const v = buscarVenta(id);
    if (!v || v.anulada) return;
    const motivoLimpio = (motivo || '').trim();
    if (!motivoLimpio) throw new Error('Escribe el motivo de la anulación');
    if (motivoLimpio.length > 200) throw new Error('El motivo es demasiado largo (máx. 200 caracteres)');
    // E3 (lote C2): una venta de un período cerrado no se puede anular:
    // el guard va ANTES del flag optimista para no dejar la UI marcada.
    // Excepción A8: la venta tardía que se anula desde el conflicto.
    const esAnulacionFueraPeriodo = opciones?.permitirPeriodoCerrado === true && v.estadoConflicto === 'fuera-periodo';
    if (!esAnulacionFueraPeriodo) assertFechaEnPeriodoActual(v.fecha, configStore.periodoInicio);

    // Guard anti doble-tap: se marca ANTES de la transacción para que una
    // segunda llamada (dedo rápido en Android lento, antes de que cargueVentas
    // refresque la UI) salga por el check de arriba. Si la transacción falla,
    // el catch recarga desde la BD y el flag optimista se revierte.
    v.anulada = true;
    v.motivoAnulacion = motivoLimpio;

    try {
      await db.transaction('rw', db.ventas, db.lotes, db.fiados, db.cambios, async () => {
        // Lectura FRESCA de la BD: la venta pudo cambiar en otra pestaña
        // (ítem anulado, anulación total) y escribir el objeto obsoleto
        // pisaba esos cambios (last-writer-wins)
        const vDB = await db.ventas.get(id);
        if (!vDB || vDB.anulada) throw new Error('La venta ya está anulada');
        // E3 (lote C2): re-chequeo con el registro FRESCO — el período
        // pudo avanzar (otro cierre) entre el guard de arriba y la
        // transacción; el check reactivo no basta. Excepción A8: la
        // venta tardía que se anula desde el conflicto (ver arriba).
        if (!(opciones?.permitirPeriodoCerrado === true && vDB.estadoConflicto === 'fuera-periodo')) {
          assertFechaEnPeriodoActual(vDB.fecha, configStore.periodoInicio);
        }
        // Venta fiada: su fiado muere con ella — si no, el cliente
        // seguiría debiendo una venta que ya no existe. Con abonos ya
        // cobrados (dinero en caja) no se puede anular: habría que
        // devolver el dinero primero, y eso no es una anulación.
        const fiado = await db.fiados.where('ventaId').equals(id).first();
        if (fiado) {
          if (n(fiado.abonado) > 0) {
            throw new Error(
              'No se puede anular todavía: ya se cobraron ' +
                fmt(n(fiado.abonado)) +
                ' en abonos de esta venta. Primero corrige o anula ese abono en Fiados (el dinero vuelve a deber) y después anula la venta.'
            );
          }
          await db.fiados.delete(fiado.id);
        }
        // Solo restauran los ítems ACTIVOS: los anulados por ítem ya tienen
        // su stock restituido en su momento — restaurarlos otra vez inflaba
        // el inventario en silencio (doble restauración)
        const usos = itemsVenta(vDB).flatMap((it) => (it.anulado || !it.lotesUsados ? [] : it.lotesUsados));
        await P(db.ventas, {
          ...vDB,
          anulada: true,
          fechaAnulacion: new Date().toISOString(),
          motivoAnulacion: motivoLimpio,
        });
        await aplicarLotesEnBD(usos, -1);
      });

      await recargarVentasTrasCambio();
      await lotesStore.cargarLotes();
      // Si la venta era fiada sin abonos, su fiado se borró en la
      // transacción: dejar el store de fiados al día.
      await recargarStores('fiados').catch((e) => console.warn('recargar fiados', e));
      // El libro diario excluye ventas anuladas: regenerar solo sus asientos (P2-B, 4.4)
      programarRegeneracionAsientos(250, [{ tabla: 'ventas', id }]).catch((e) => console.warn('regenerar asientos', e));
    } catch (e) {
      // La transacción revirtió la BD, pero el flag optimista del guard
      // anti doble-tap quedó puesto: resincronizar desde la BD
      await Promise.allSettled([recargarVentasTrasCambio(), lotesStore.cargarLotes()]);
      console.error('Error anulando venta:', e);
      throw e;
    }
  }

  /**
   * Resuelve un conflicto (lote A8, diseño §4.1): solo el jefe, desde
   * «Ventas en conflicto».
   * - 'encargo': el cliente lo recoge/paga luego; la venta deja de
   *   consumir stock en el re-juego y sale de la lista.
   * - 'fiado': igual, pero además nace el fiado del cliente (si la venta
   *   ya tiene uno — p. ej. el cobro ya la hizo fiada — no se duplica).
   * La marca se limpia y la resolución queda registrada; el resolutor
   * nunca vuelve a marcar una venta resuelta.
   */
  async function resolverConflicto(id: string, resolucion: 'fiado' | 'encargo', cliente?: string) {
    const v = buscarVenta(id);
    if (!v || v.anulada) return;
    if (!v.estadoConflicto) return;
    let clienteLimpio = '';
    if (resolucion === 'fiado') {
      clienteLimpio = (cliente || '').trim();
      if (!clienteLimpio) throw new Error('Escribe el nombre del cliente para el fiado');
    }
    const ahora = new Date().toISOString();
    // El fiado nace en la MISMA transacción que la resolución: si una
    // falla, la otra tampoco queda.
    await db.transaction('rw', db.ventas, db.fiados, db.cambios, async () => {
      const vDB = await db.ventas.get(id);
      if (!vDB || vDB.anulada) throw new Error('La venta ya está anulada');
      if (!vDB.estadoConflicto) throw new Error('La venta ya no está en conflicto');
      let fiado = null;
      if (resolucion === 'fiado') {
        const existente = await db.fiados.where('ventaId').equals(id).first();
        if (!existente) fiado = nuevoFiado(vDB, clienteLimpio);
      }
      await P(db.ventas, {
        ...vDB,
        // Auditoría 19: si la venta era en efectivo, su total ya sumó
        // a caja; al pasar a fiado debe salir de ventasEfectivo o el
        // abono duplicaría el ingreso.
        ...(resolucion === 'fiado' ? { metodoPago: 'fiado' as const } : {}),
        estadoConflicto: null,
        resolucionConflicto: resolucion,
        fechaResolucionConflicto: ahora,
      });
      if (fiado) await db.fiados.put(fiado);
    });
    // Dejar los stores al día: la venta sale de la lista de conflictos y
    // el fiado aparece en Fiados sin recargar la vista.
    await recargarVentasTrasCambio();
    if (resolucion === 'fiado') {
      await recargarStores('fiados').catch((e) => console.warn('recargar fiados', e));
    }
    // La venta resuelta cuenta en el período actual: sus asientos ya
    // existen (la venta nunca se borró), no hay que regenerar nada.
  }

  /**
   * Anula un producto individual en una venta. El motivo es OBLIGATORIO
   * (FIX-A, R1 P-NUEVO), igual que en anularVenta: queda guardado en el
   * ítem (motivoAnulacion) y la anulación parcial entra al reporte de
   * anulaciones (reporteAnulaciones, bloque «parciales»). Sin motivo
   * no se anula nada.
   */
  async function anularProductoEnVenta(ventaId: string, itemIndex: number, motivo?: string) {
    const configStore = useConfigStore();
    const lotesStore = useLotesStore();
    const v = buscarVenta(ventaId);
    if (!v || v.anulada) return;
    const motivoLimpio = (motivo || '').trim();
    if (!motivoLimpio) throw new Error('Escribe el motivo de la anulación');
    if (motivoLimpio.length > 200) throw new Error('El motivo es demasiado largo (máx. 200 caracteres)');
    const item = itemsVenta(v)[itemIndex];
    if (!item) return;
    // E3 (lote C2): ídem anularVenta — el guard va antes del flag optimista.
    assertFechaEnPeriodoActual(v.fecha, configStore.periodoInicio);
    // Guard anti doble-tap (ídem anularVenta): sin esto, dos toques seguidos
    // restaban cantidadVendida DOS veces → stock fantasma
    if (item.anulado) return;
    item.anulado = true;
    item.motivoAnulacion = motivoLimpio;

    try {
      await db.transaction('rw', db.ventas, db.lotes, db.fiados, db.cambios, async () => {
        // Lectura FRESCA: el objeto reactivo pudo quedar obsoleto (otra
        // pestaña anuló el ítem o la venta completa) y escribirlo tal cual
        // reviviría ítems ya anulados → stock restaurado dos veces
        const vDB = await db.ventas.get(ventaId);
        if (!vDB || vDB.anulada) throw new Error('La venta está anulada');
        // E3 (lote C2): ídem anularVenta, con el registro fresco.
        assertFechaEnPeriodoActual(vDB.fecha, configStore.periodoInicio);
        const itemDB = itemsVenta(vDB)[itemIndex];
        if (!itemDB) throw new Error('El ítem ya no existe en la venta');
        if (itemDB.anulado) throw new Error('El ítem ya está anulado');

        const itemsActualizados = itemsVenta(vDB).map((it, idx) =>
          idx === itemIndex ? { ...it, anulado: true, motivoAnulacion: motivoLimpio } : it
        );

        const nuevoTotal = itemsActualizados.reduce((s, it) => s + (it.anulado ? 0 : n(it.precio) * n(it.cantidad)), 0);
        const nuevaGanancia = itemsActualizados.reduce((s, it) => s + (it.anulado ? 0 : n(it.ganancia)), 0);

        await P(db.ventas, {
          ...vDB,
          items: itemsActualizados,
          total: m(nuevoTotal),
          ganancia: m(nuevaGanancia),
        });

        // Venta fiada: el fiado debe seguir al total nuevo — si no, el
        // cliente debería más de lo que la venta ya vale. Con abonos que
        // superan el total nuevo no se puede anular el ítem: habría que
        // devolver dinero, y eso no es una anulación.
        const fiado = await db.fiados.where('ventaId').equals(ventaId).first();
        if (fiado) {
          if (n(fiado.abonado) > m(nuevoTotal) + EPSILON_DINERO) {
            throw new Error('No se puede anular el producto: lo abonado supera el total que quedaría');
          }
          // P8 (lote C2b): si el saldo llega a 0 el fiado queda PAGADO —
          // antes seguía 'pendiente' y aparecía en "por cobrar" con saldo
          // 0. Misma regla de saldado que registrarAbono (resto ≤ 0,01
          // se salda: evita saldos fantasma de $0,001 por redondeo).
          const resto = m(nuevoTotal - n(fiado.abonado));
          const saldado = resto <= EPSILON_DINERO;
          await db.fiados.put({
            ...fiado,
            total: m(nuevoTotal),
            abonado: saldado ? m(nuevoTotal) : m(n(fiado.abonado)),
            saldoPendiente: saldado ? 0 : resto,
            estado: saldado ? 'pagado' : 'pendiente',
            actualizadoEn: Date.now(),
          });
        }

        if (itemDB.lotesUsados) {
          await aplicarLotesEnBD(itemDB.lotesUsados, -1);
        }
      });

      await recargarVentasTrasCambio();
      await lotesStore.cargarLotes();
      await recargarStores('fiados').catch((e) => console.warn('recargar fiados', e));
      // La anulación parcial cambia totales y COGS: regenerar solo sus asientos (P2-B, 4.4)
      programarRegeneracionAsientos(250, [{ tabla: 'ventas', id: ventaId }]).catch((e) =>
        console.warn('regenerar asientos', e)
      );
    } catch (e) {
      // Ídem anularVenta: resync si la transacción revirtió
      await Promise.allSettled([recargarVentasTrasCambio(), lotesStore.cargarLotes()]);
      console.error('Error anulando producto:', e);
      throw e;
    }
  }

  // ===== EXPORTS =====
  return {
    ventas,
    ventasEnCuarentena,
    carrito,
    listaVenta,
    busquedaVenta,
    ventasOrdenadas,
    ventasFiltradas,
    ventasDeEmpleado,
    ventasDelDiaDeEmpleado,
    masVendidos,
    reporteAnulaciones,
    esPorPeso,
    pasoCant,
    PASO_PESO,
    totalCarrito,
    gananciaCarrito,
    gananciaItem,
    subTotalItem,
    ventasPeriodo,
    ventasPeriodoLista,
    ventasEnConflicto,
    ventasTotal,
    ventasEfectivoTotal,
    gananciaBrutaPeriodo,
    diferenciasCobroPeriodo,
    agregarCarrito,
    agregarVentaRapida,
    cambiarCant,
    actualizarCantidadInput,
    validarCant,
    validarPrecio,
    volverAPrecioNormal,
    cantidadMaximaLinea,
    sumaEnCarrito,
    limpiarCarrito,
    cargarVentas,
    ventasVentana,
    hayMasVentasVentana,
    totalVentasBD,
    ventasPrecioAnteriorAgg,
    cargarVentanaVentas,
    cargarMasVentasVentana,
    busquedaHistorial,
    buscarHistorialVentas,
    limpiarBusquedaHistorial,
    cargado: cargas.ventas.cargado,
    asegurarVentas: cargas.ventas.asegurar,
    anularVenta,
    resolverConflicto,
    anularProductoEnVenta,
    cargas,
  };
});

export default useVentasStore;
