/**
 * Store de UI global (Pinia).
 * Centraliza el estado de modales/paneles, los diálogos de confirmación,
 * el prompt y la verificación de PIN. Un único responsable de la UI global:
 * cualquier vista o main.js puede abrir/cerrar sin depender de App.vue.
 */
import { defineStore } from 'pinia';
import { ref, reactive, computed, watch } from 'vue';
import { useConfigStore } from './useConfigStore';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import type { DatosRecibo } from '../utils/recibo';
import {
  verificarPin,
  estadoBloqueoPin,
  registrarFalloPin,
  registrarAciertoPin,
  PIN_MAX_INTENTOS,
  esPinHasheado,
} from '../services/pin';
import { establecerClaveSesionPin } from '../services/claveRespaldo';
import { seccionPrimerNivel } from '../utils/navegacion';

/** Texto legible de una espera en ms («45 s» / «2 min»). */
function textoEspera(ms: number): string {
  const s = Math.ceil(ms / 1000);
  if (s < 60) return s + ' s';
  const m = Math.ceil(s / 60);
  return m + ' min';
}

export const useUIStore = defineStore('ui', () => {
  // ===== MODALES / PANELES =====
  const ajustesAbierto = ref(false);
  const masAbierto = ref(false);
  const retiroAbierto = ref(false);
  const aporteAbierto = ref(false);
  const shareSheetAbierto = ref(false);
  const busquedaGlobalAbierta = ref(false);
  const backupPanelAbierto = ref(false);
  const statusPanelAbierto = ref(false);
  const umbralesAbierto = ref(false);
  // Sección abierta dentro de Ajustes (menú de 6 secciones + Borrar todos los datos aparte, W5 2026-12-09: la 7.ª 'sección' del rediseño era Borrar, que es una acción, no una sección):
  // null = el menú; si no, la pantalla de esa sección. Vive aquí (y no
  // como ref local de AjustesModal) porque el botón atrás de Android
  // (main.ts) vuelve al menú desde una sección sin cerrar Ajustes.
  const ajustesSeccion = ref<string | null>(null);
  const cobroAbierto = ref(false);
  // Recibo digital por venta (falta 4): el modal se ofrece al terminar
  // una venta cuando el ajuste está activado. Los datos viven aquí (y
  // no en el composable) para que App.vue pueda renderizar el modal y
  // el botón atrás de Android pueda cerrarlo como los demás.
  const reciboAbierto = ref(false);
  const reciboDatos = ref<DatosRecibo | null>(null);
  /** «Deshacer venta» dentro del recibo recién cobrado (oleada 1,
   * ventas 3): solo vive mientras el recibo está abierto; sin
   * recibo el Deshacer va en el toast. Nunca los dos. */
  const deshacerVentaRecibo = ref<(() => void) | null>(null);
  // P1-C: el cobro tiene algo tecleado (recibido o conteo de billetes).
  // Lo pone useCobro; el botón atrás de Android (main.ts) y el botón
  // Cancelar del modal piden confirmación antes de descartarlo.
  const cobroConDatos = ref(false);
  // Frente dinero 2026-12-23: hay un cobro procesándose. Lo pone
  // useCobro; mientras tanto Cancelar, Escape y el botón atrás NO
  // cierran el modal: cerrar dejaba armar la venta siguiente y la
  // finalización del cobro anterior la vaciaba al terminar.
  const cobroProcesando = ref(false);
  // Paneles que vivían como refs locales de App.vue (5.4): el botón atrás
  // de Android vive en main.ts y solo ve este store, así que sin ellos
  // atrás saltaba al dashboard con «Nube y cuenta» o «Compartir por WiFi»
  // abiertos. Al estar aquí también entran en hayModalAbierto.
  const cuentaAbierta = ref(false);
  const syncAbierto = ref(false);

  // ===== DIÁLOGOS LOCALES DE VISTA (oleada 2, punto 9) =====
  // Formulario de producto y hoja Editar/Archivar (Inventario), modal
  // de abono (Fiados/ficha de cliente) y escáner (Ventas) viven como
  // refs locales de su vista: el botón atrás de Android (main.ts) no
  // los veía y saltaba al Dashboard o minimizaba, perdiendo lo
  // tecleado. Cada vista registra aquí su diálogo mientras está
  // abierto (useDialogoLocal) con la función que lo cierra —que pide
  // confirmación si hay algo tecleado, como el cobro— y atrás cierra
  // el de encima de la pila antes de navegar.
  interface DialogoLocal {
    id: string;
    cerrar: () => void;
  }
  const dialogosLocales = ref<DialogoLocal[]>([]);
  const hayDialogoLocal = computed(() => dialogosLocales.value.length > 0);

  /** Registra un diálogo local abierto; devuelve la función para quitarlo. */
  function registrarDialogoLocal(id: string, cerrar: () => void): () => void {
    dialogosLocales.value = [...dialogosLocales.value.filter((d) => d.id !== id), { id, cerrar }];
    return () => desregistrarDialogoLocal(id);
  }

  function desregistrarDialogoLocal(id: string) {
    dialogosLocales.value = dialogosLocales.value.filter((d) => d.id !== id);
  }

  /** Cierra el diálogo local de encima (atrás de Android). true si había uno. */
  function cerrarDialogoLocalSuperior(): boolean {
    const superior = dialogosLocales.value[dialogosLocales.value.length - 1];
    if (!superior) return false;
    superior.cerrar();
    return true;
  }

  // ===== BÚSQUEDA Y FILTROS (C-P6, lote r15) =====
  // Estado de pantalla que vivía en los stores de datos (useVentasStore:
  // busqVenta/focusVenta/ventaExpandida; useProductosStore: busqProd/
  // filtroStock/mostrarArchivados): la skill pinia pide que el estado de
  // pantalla viva en un UI store, no mezclado con los datos. Vive AQUÍ
  // (y no como estado local de cada vista) porque se usa ENTRE vistas:
  // Dashboard activa el filtro de stock y navega a Inventario, y la
  // búsqueda global (App.vue) escribe busqProd desde otra vista.
  const busqVenta = ref('');
  const focusVenta = ref(false);
  const ventaExpandida = ref<string | null>(null);
  const busqProd = ref('');
  // Por defecto «Con existencia» (pedido de Alain 2026-12-23): al entrar
  // a Inventario se ve lo que hay para vender; agotados/bajos/todos a
  // un toque. Buscar ignora el filtro (ver productosFiltrados).
  const filtroStock = ref<'todos' | 'con-existencia' | 'agotados' | 'bajos' | null>('con-existencia');
  /** El filtro lo puso otra vista (alerta de Inicio) para esta entrada. */
  const filtroStockDesdeFuera = ref(false);
  const mostrarArchivados = ref(false);

  /** Actualiza la búsqueda del buscador de Ventas. */
  function setBusqVenta(termino: string) {
    busqVenta.value = termino;
  }

  /** Cierra el buscador de Ventas (lo llama agregarCarrito al añadir). */
  function limpiarBusquedaVenta() {
    busqVenta.value = '';
    focusVenta.value = false;
  }

  /** Toggle para expandir/colapsar una venta del historial. */
  function toggleExpandirVenta(id: string) {
    ventaExpandida.value = ventaExpandida.value === id ? null : id;
  }

  /** Actualiza la búsqueda de productos (Inventario / búsqueda global). */
  function setBusqProd(termino: string) {
    busqProd.value = termino;
  }

  /** Activa el filtro de stock ('todos' | 'con-existencia' | 'agotados' | 'bajos' | null). */
  function setFiltroStock(filtro: string, desdeFuera = false) {
    filtroStock.value = (filtro || null) as 'todos' | 'con-existencia' | 'agotados' | 'bajos' | null;
    filtroStockDesdeFuera.value = desdeFuera;
  }

  /** Limpia el filtro de stock. */
  function limpiarFiltroStock() {
    filtroStock.value = 'con-existencia';
    filtroStockDesdeFuera.value = false;
  }

  /** Toggle para mostrar/ocultar productos archivados. */
  function toggleMostrarArchivados() {
    mostrarArchivados.value = !mostrarArchivados.value;
  }

  // ===== DIÁLOGOS =====
  const confirm = reactive<{
    activo: boolean;
    titulo: string;
    msg: string;
    onOk: (() => void) | null;
    /** Texto del botón principal (por defecto «Confirmar»). */
    textoOk: string;
    /** Tono del botón principal: bad|warn|ok|pri (ver ModalConfirm). */
    tono: string;
    /** Botón extra opcional (p. ej. borrar también las copias, pieza 13). */
    textoExtra: string;
    onExtra: (() => void) | null;
  }>({
    activo: false,
    titulo: '',
    msg: '',
    onOk: null,
    textoOk: 'Confirmar',
    tono: 'pri',
    textoExtra: '',
    onExtra: null,
  });
  const prompt = reactive<{
    activo: boolean;
    titulo: string;
    msg: string;
    placeholder: string;
    type: string;
    value: string;
    /** Opciones sugeridas (chips que rellenan el campo al tocarlas):
     * vacías = prompt libre de siempre. Las pone preguntar(). */
    opciones: string[];
    /** Teclado explícito del prompt (frente 1): pin|clave|texto|nombre|confirmar. */
    modo: string;
    onOk: ((v: string) => void) | null;
  }>({
    activo: false,
    titulo: '',
    msg: '',
    placeholder: '',
    type: 'text',
    value: '',
    opciones: [],
    modo: 'texto',
    onOk: null,
  });

  // ===== SCROLL LOCK =====
  // Todos los paneles/modales que tapan la pantalla (5.4): también
  // cuenta/sync/backup/status/búsqueda/compartir, que antes no bloqueaban
  // el scroll porque no estaban aquí.
  const hayModalAbierto = computed(
    () =>
      ajustesAbierto.value ||
      masAbierto.value ||
      cobroAbierto.value ||
      reciboAbierto.value ||
      confirm.activo ||
      prompt.activo ||
      retiroAbierto.value ||
      aporteAbierto.value ||
      shareSheetAbierto.value ||
      busquedaGlobalAbierta.value ||
      backupPanelAbierto.value ||
      statusPanelAbierto.value ||
      umbralesAbierto.value ||
      cuentaAbierta.value ||
      syncAbierto.value ||
      hayDialogoLocal.value
  );

  // Posición de scroll y ruta guardadas al bloquear, para restaurar la
  // posición al desbloquear. `bloqueoActivo` evita re-guardarlas si se
  // abre un segundo modal encima del primero: con el body fijo,
  // window.scrollY es 0 y re-guardarlo mandaría al usuario arriba al
  // cerrar. La ruta evita restaurar el scroll si se navegó mientras el
  // modal estaba abierto (ahí manda el scrollBehavior del router).
  let scrollGuardado = 0;
  let rutaAlBloquear = '';
  let bloqueoActivo = false;

  // El watcher corre en post-flush (bug 2026-12-06: el scroll quedaba
  // pegado tras cerrar un modal de confirmación). Los diálogos reka-ui
  // (ModalConfirm, ModalPrompt) tienen su propio bloqueo de body y al
  // cerrarse restauran el `overflow` que capturaron al abrir — que ya
  // era 'hidden' por este bloqueo. Con el watcher en pre-flush (por
  // defecto), la limpieza corría ANTES de esa restauración y el body
  // quedaba con `overflow: hidden`. En post-flush la limpieza corre
  // después del desmontaje del diálogo y gana.
  watch(hayModalAbierto, () => actualizarScrollLock(), { flush: 'post' });

  /** Quita del body todos los estilos que pone el bloqueo de scroll. */
  function limpiarEstilosBody() {
    document.body.style.overflow = '';
    document.body.style.position = '';
    document.body.style.width = '';
    document.body.style.top = '';
  }

  /**
   * Aplica o quita el bloqueo de scroll según haya algún modal abierto.
   * Idempotente y seguro de llamar en cualquier momento: es también la
   * red de seguridad que corre tras cada cambio de ruta (router.afterEach)
   * para limpiar un bloqueo residual. Al desbloquear restaura la posición
   * del scroll guardada al bloquear, salvo que se haya navegado mientras
   * el modal estaba abierto (entonces manda el scroll del router).
   */
  function actualizarScrollLock() {
    try {
      if (hayModalAbierto.value) {
        if (bloqueoActivo) return;
        scrollGuardado = window.scrollY || 0;
        rutaAlBloquear = window.location.hash;
        document.body.style.top = -scrollGuardado + 'px';
        document.body.style.overflow = 'hidden';
        document.body.style.position = 'fixed';
        document.body.style.width = '100%';
        bloqueoActivo = true;
      } else if (bloqueoActivo) {
        bloqueoActivo = false;
        limpiarEstilosBody();
        if (window.location.hash === rutaAlBloquear) window.scrollTo(0, scrollGuardado);
      } else {
        // Sin bloqueo activo pero con estilos residuales en el body (p. ej.
        // el `overflow: hidden` que restaura reka-ui al cerrar un diálogo):
        // limpiar sin mover el scroll.
        limpiarEstilosBody();
      }
    } catch {
      // Best-effort (P2-B, 4.6): el bloqueo de scroll es cosmético; si el
      // DOM no deja tocarlo, la app sigue funcionando.
    }
  }

  // ===== PILA DE SECCIONES (frente 25, pieza B) =====
  // Atrás vuelve a la sección anterior, no siempre a Inicio: pila en
  // memoria, máximo 5, sin duplicados seguidos y solo rutas de primer
  // nivel. Arranca en ['dashboard'] (o ['dashboard', inicial] si la app
  // abre en otra sección) para que atrás siempre tenga Inicio debajo y
  // luego minimice. No se persiste: tras un apagón manda «abrir donde
  // estabas» (utils/navegacion), no una pila vieja.
  const pilaSecciones = ref<string[]>(['dashboard']);
  // La navegación que provoca el propio botón atrás no se re-apila
  // (router.afterEach registra cada llegada): se suprime una vez.
  let suprimirRegistro: string | null = null;

  /** Registra la llegada a una sección (router.afterEach). */
  function registrarSeccion(nombre: string | null | undefined) {
    const seccion = seccionPrimerNivel(nombre);
    if (!seccion) return;
    if (suprimirRegistro === seccion) {
      suprimirRegistro = null;
      return;
    }
    suprimirRegistro = null;
    const pila = pilaSecciones.value;
    if (pila[pila.length - 1] === seccion) return;
    // Sin duplicados en la pila: volver a una sección ya visitada la
    // mueve arriba (atrás no debe pasear por el mismo sitio dos veces).
    const sinDuplicado = pila.filter((x) => x !== seccion);
    sinDuplicado.push(seccion);
    // Tope 5 conservando Inicio en el fondo (salida básica de la app).
    pilaSecciones.value =
      sinDuplicado.length > 5
        ? ['dashboard', ...sinDuplicado.filter((x) => x !== 'dashboard').slice(-4)]
        : sinDuplicado;
  }

  /** Fija la pila al arrancar (sección inicial) o al entrar en modo empleado. */
  function inicializarPila(seccionInicial: string | null | undefined) {
    const seccion = seccionPrimerNivel(seccionInicial);
    pilaSecciones.value = !seccion || seccion === 'dashboard' ? ['dashboard'] : ['dashboard', seccion];
    suprimirRegistro = null;
  }

  /** Modo empleado (dormido, ADR-0015): la pila se limpia a Ventas y atrás minimiza ahí. */
  function limpiarPilaModoEmpleado() {
    pilaSecciones.value = ['ventas'];
    suprimirRegistro = null;
  }

  /**
   * Botón atrás de Android (oleada 2, punto 9; frente 25 piezas A+B):
   * cierra lo que haya abierto en orden de prioridad y dice a dónde
   * navegar si no había nada que cerrar. La cadena vivía en main.ts sin
   * tests (el listener de Capacitor no corre en la VM); aquí la lógica
   * sí se prueba y main.ts solo navega/minimiza según el resultado.
   *
   * Prioridad: prompt > confirm > cobro > recibo > ajustes (umbrales >
   * sección > cerrar) > más > retiro > aporte > compartir > búsqueda >
   * backup > status > umbrales > cuenta > sync > diálogo local de
   * vista > sección anterior de la pila > minimizar.
   *
   * Invariante (pieza A): confirm y prompt son siempre la capa visual
   * superior (últimos en el DOM de App.vue, sobre cobro, recibo y
   * Ajustes) y ningún modal se abre encima de un confirm/prompt activo;
   * quien necesite abrir algo tras una pregunta lo hace en el onOk.
   * Por eso van a la cabeza: con «Descartar cobro» abierto, atrás
   * cancela el aviso y el cobro sigue con lo tecleado (antes reabría el
   * aviso en bucle y solo el botón Cancelar visible escapaba). Igual el
   * PIN sobre Ajustes y el «¿descartar lo tecleado?» sobre un diálogo
   * local: atrás cancela la pregunta y lo de debajo sigue abierto.
   *
   * Sin capas: desde la ficha de un cliente (/clientes/:id) atrás
   * vuelve a la lista de clientes sin tocar la pila; en una sección de
   * primer nivel desapila y vuelve a la anterior; en Inicio (o fuera de
   * la pila, ruta profunda) minimiza / vuelve a Inicio como antes.
   * Invariante: atrás nunca minimiza con una capa abierta y nunca deja
   * de minimizar en Inicio sin capas.
   *
   * Devuelve 'cerrado' | 'minimizar' | nombre de la sección destino.
   */
  function manejarBotonAtras(rutaNombre: string | null | undefined): string {
    if (prompt.activo) {
      cancelPrompt();
      return 'cerrado';
    }
    if (confirm.activo) {
      confirm.activo = false;
      return 'cerrado';
    }
    if (cobroAbierto.value) {
      cerrarCobro();
      return 'cerrado';
    }
    if (reciboAbierto.value) {
      reciboAbierto.value = false;
      deshacerVentaRecibo.value = null;
      return 'cerrado';
    }
    if (ajustesAbierto.value) {
      if (umbralesAbierto.value) {
        umbralesAbierto.value = false;
        return 'cerrado';
      }
      if (ajustesSeccion.value) {
        ajustesSeccion.value = null;
        return 'cerrado';
      }
      ajustesAbierto.value = false;
      return 'cerrado';
    }
    if (masAbierto.value) {
      masAbierto.value = false;
      return 'cerrado';
    }
    if (retiroAbierto.value) {
      retiroAbierto.value = false;
      return 'cerrado';
    }
    if (aporteAbierto.value) {
      aporteAbierto.value = false;
      return 'cerrado';
    }
    if (shareSheetAbierto.value) {
      shareSheetAbierto.value = false;
      return 'cerrado';
    }
    if (busquedaGlobalAbierta.value) {
      busquedaGlobalAbierta.value = false;
      return 'cerrado';
    }
    if (backupPanelAbierto.value) {
      backupPanelAbierto.value = false;
      return 'cerrado';
    }
    if (statusPanelAbierto.value) {
      statusPanelAbierto.value = false;
      return 'cerrado';
    }
    if (umbralesAbierto.value) {
      umbralesAbierto.value = false;
      return 'cerrado';
    }
    if (cuentaAbierta.value) {
      cuentaAbierta.value = false;
      return 'cerrado';
    }
    if (syncAbierto.value) {
      syncAbierto.value = false;
      return 'cerrado';
    }
    if (cerrarDialogoLocalSuperior()) return 'cerrado';
    if (rutaNombre === 'clientes-detalle') {
      suprimirRegistro = 'clientes';
      return 'clientes';
    }
    const seccion = seccionPrimerNivel(rutaNombre);
    if (!seccion || seccion === 'dashboard') {
      // En Inicio minimiza; en ruta profunda desconocida, a Inicio.
      if (seccion === 'dashboard') pilaSecciones.value = ['dashboard'];
      return seccion === 'dashboard' ? 'minimizar' : 'dashboard';
    }
    const pila = pilaSecciones.value;
    if (pila[pila.length - 1] === seccion && pila.length > 1) {
      pilaSecciones.value = pila.slice(0, -1);
      const destino = pilaSecciones.value[pilaSecciones.value.length - 1] ?? 'dashboard';
      suprimirRegistro = destino;
      return destino;
    }
    if (pila.length === 1 && pila[0] === seccion) return 'minimizar';
    // Sección fuera de la pila (enlace profundo sin registrar): a Inicio,
    // con la pila limpia para que el siguiente atrás minimice.
    pilaSecciones.value = ['dashboard'];
    suprimirRegistro = 'dashboard';
    return 'dashboard';
  }

  // ===== API DE CONFIRMACIÓN =====
  /**
   * Cierra el modal de cobro (P1-C): si hay algo tecleado (dinero
   * recibido o conteo de billetes) pide confirmación antes de
   * descartarlo; si no, cierra directo como antes.
   */
  function cerrarCobro() {
    if (cobroProcesando.value) return;
    if (cobroConDatos.value) {
      confirmar({
        titulo: 'Descartar cobro',
        tono: 'bad',
        msg: 'Ya escribiste un monto en el cobro. Si sales ahora, se pierde lo tecleado. ¿Descartar el cobro?',
        onOk: () => {
          cobroAbierto.value = false;
        },
      });
      return;
    }
    cobroAbierto.value = false;
  }

  /**
   * Abre el diálogo de confirmación.
   * @param {{ titulo: string, msg: string, onOk: Function }} opts
   */
  function confirmar(opts: {
    titulo?: string;
    msg?: string;
    onOk?: () => void;
    textoOk?: string;
    /** bad = destructivo (rojo), warn = aviso (ámbar), ok = positivo
     *  (verde), pri = primario (azul, por defecto). */
    tono?: 'bad' | 'warn' | 'ok' | 'pri';
    textoExtra?: string;
    onExtra?: () => void;
  }) {
    Object.assign(confirm, {
      activo: true,
      titulo: opts.titulo || '',
      msg: opts.msg || '',
      onOk: opts.onOk || null,
      textoOk: opts.textoOk || 'Confirmar',
      tono: opts.tono || 'pri',
      textoExtra: opts.textoExtra || '',
      onExtra: opts.onExtra || null,
    });
  }

  function okConfirm() {
    const cb = confirm.onOk;
    confirm.activo = false;
    if (cb) cb();
  }

  function extraConfirm() {
    const cb = confirm.onExtra;
    confirm.activo = false;
    if (cb) cb();
  }

  // ===== API DE PROMPT =====
  /**
   * Resolver pendiente del último `preguntar()`. Sin él, cancelar el
   * prompt (o cerrar el diálogo con la X) dejaba la promesa colgada
   * para siempre: quien hacía `await ui.preguntar(...)` no volvía
   * nunca (lo necesita el motivo de anulación, #6 lote N1, y los
   * prompts de respaldo/PIN). Al cancelar se resuelve con null.
   */
  let resolverPregunta: ((v: string | null) => void) | null = null;

  /**
   * Abre un prompt y devuelve una Promise que resuelve con el valor
   * ingresado (o null si se cancela).
   * @param {{ titulo: string, msg?: string, placeholder?: string, type?: string, opciones?: string[], modo?: string }} opts
   *   `opciones`: sugerencias que se muestran como chips y rellenan el
   *   campo al tocarlas (el campo libre sigue existiendo: el usuario
   *   puede escribir otra cosa o editar la sugerida).
   *   `modo`: teclado explícito (pin|clave|texto|nombre|confirmar);
   *   nunca se infiere del título ni de type=password (frente 1).
   * @returns {Promise<string|null>}
   */
  function preguntar(
    opts: {
      titulo?: string;
      msg?: string;
      placeholder?: string;
      type?: string;
      value?: string;
      opciones?: string[];
      modo?: 'pin' | 'clave' | 'texto' | 'nombre' | 'confirmar';
    } = {}
  ): Promise<string | null> {
    return new Promise((resolve) => {
      resolverPregunta = resolve;
      Object.assign(prompt, {
        activo: true,
        titulo: opts.titulo || '',
        msg: opts.msg || '',
        placeholder: opts.placeholder || '',
        type: opts.type || 'text',
        value: opts.value || '',
        opciones: opts.opciones ? [...opts.opciones] : [],
        modo: opts.modo || 'texto',
        onOk: (v: string) => {
          resolverPregunta = null;
          resolve(v ?? null);
        },
      });
    });
  }

  function okPrompt() {
    const cb = prompt.onOk;
    const v = prompt.value;
    prompt.activo = false;
    if (cb) cb(v);
  }

  function cancelPrompt() {
    prompt.activo = false;
    prompt.onOk = null;
    const resolver = resolverPregunta;
    resolverPregunta = null;
    if (resolver) resolver(null);
  }

  // ===== PIN DE SEGURIDAD =====
  /**
   * Ejecuta `cb` tras verificar el PIN (si está activo en configuración).
   * Tras 5 intentos fallidos el PIN se bloquea un tiempo creciente (el
   * contador vive en localStorage: cerrar el modal no lo resetea).
   *
   * `aunqueDesactivado` (zona D): reactivar o cambiar un PIN guardado
   * pero desactivado exige demostrar el anterior igual que si estuviera
   * activo. Sin esto, quien tuviera el teléfono desbloqueado podía
   * revivir un PIN que no conoce (dejando al dueño fuera de las
   * operaciones sensibles) o sustituirlo por uno suyo. Las operaciones
   * sensibles NO lo usan: un PIN desactivado por el dueño no las bloquea.
   * @param {Function} cb
   */
  function pedirPin(cb: () => void, opciones: { aunqueDesactivado?: boolean; msg?: string } = {}) {
    const configStore = useConfigStore();
    // #44: pinActivo sin PIN guardado (estado heredado del interruptor
    // que se encendía antes de teclear) no puede pedir un PIN que no
    // existe: bloquearía exportar/restaurar/borrar para siempre.
    if (!configStore.cfg.pin || (!configStore.cfg.pinActivo && !opciones.aunqueDesactivado)) {
      cb();
      return;
    }
    const bloqueo = estadoBloqueoPin();
    if (bloqueo.bloqueadoHasta > Date.now()) {
      toastMsg(
        'PIN bloqueado por demasiados intentos. Intenta de nuevo en ' +
          textoEspera(bloqueo.bloqueadoHasta - Date.now()),
        TOAST.BAD
      );
      return;
    }
    Object.assign(prompt, {
      activo: true,
      titulo: 'PIN de seguridad',
      msg: opciones.msg || 'Ingresa tu PIN',
      placeholder: '••••',
      type: 'password',
      value: '',
      opciones: [],
      modo: 'pin',
      onOk: async (v: string) => {
        const ok = await verificarPin(v, configStore.cfg.pin);
        if (ok) {
          registrarAciertoPin();
          // Oleada 1, punto 7: si el PIN guardado aún era legacy en
          // claro, migrarlo a hash ahora que se verificó (guardarCfg
          // hashea antes de escribir): no queda en claro en IndexedDB.
          if (configStore.cfg.pin && !esPinHasheado(configStore.cfg.pin)) {
            void configStore.guardarCfg();
          }
          // P2-C (1.11): el PIN acaba de escribirse y es la única vez que
          // está disponible en claro: derivar la clave de sesión del
          // autosave ahora (solo en memoria, nunca se persiste). Sin esto,
          // el autosave cifraría siempre con la clave del dispositivo.
          void establecerClaveSesionPin(v);
          cb();
          return;
        }
        const estado = registrarFalloPin();
        if (estado.bloqueadoHasta > Date.now()) {
          toastMsg(
            'PIN incorrecto. PIN bloqueado ' + textoEspera(estado.bloqueadoHasta - Date.now()) + ' por seguridad.',
            TOAST.BAD
          );
        } else {
          const restantes = PIN_MAX_INTENTOS - estado.fallos;
          toastMsg('PIN incorrecto' + (restantes > 0 ? ' (quedan ' + restantes + ' intentos)' : ''), TOAST.BAD);
        }
      },
    });
  }

  return {
    // estado
    ajustesAbierto,
    masAbierto,
    retiroAbierto,
    aporteAbierto,
    shareSheetAbierto,
    busquedaGlobalAbierta,
    backupPanelAbierto,
    statusPanelAbierto,
    umbralesAbierto,
    ajustesSeccion,
    cobroAbierto,
    cobroConDatos,
    cobroProcesando,
    reciboAbierto,
    reciboDatos,
    deshacerVentaRecibo,
    cuentaAbierta,
    syncAbierto,
    // búsqueda y filtros (C-P6)
    busqVenta,
    focusVenta,
    ventaExpandida,
    busqProd,
    filtroStock,
    filtroStockDesdeFuera,
    mostrarArchivados,
    confirm,
    prompt,
    hayModalAbierto,
    hayDialogoLocal,
    pilaSecciones,
    // acciones
    registrarDialogoLocal,
    desregistrarDialogoLocal,
    cerrarDialogoLocalSuperior,
    manejarBotonAtras,
    registrarSeccion,
    inicializarPila,
    limpiarPilaModoEmpleado,
    cerrarCobro,
    confirmar,
    okConfirm,
    extraConfirm,
    preguntar,
    okPrompt,
    cancelPrompt,
    pedirPin,
    setBusqVenta,
    limpiarBusquedaVenta,
    toggleExpandirVenta,
    setBusqProd,
    setFiltroStock,
    limpiarFiltroStock,
    toggleMostrarArchivados,
    actualizarScrollLock,
  };
});
