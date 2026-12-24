/**
 * Sync de fondo y tiempo real del store de nube (oleada 4: partidos
 * de useNubeStore, sin cambio de comportamiento). La fábrica recibe
 * del store solo lo que usa: pausa, sesión y las tres acciones.
 */
import type { Ref } from 'vue';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Log } from '../../services/logger';
import { haySesionNubeGuardada, type ClienteNube } from '../../sync/nube';
import { hayConectividadReal } from '../../sync/conectividad';
import { estaBorrandoTodo } from '../../services/borradoTotal';
import type { TiempoReal, DepsTiempoReal, EstadoTiempoReal } from '../../sync/tiempoReal';

/** Ritmo de la sync de fondo: entre 30 y 60 s (3.1). */
export const INTERVALO_FONDO_MS = 45 * 1000;

/**
 * Ritmo espaciado (oleada batería/sync): con la app visible, el
 * tiempo real sano (`en-vivo`) y sin ventas en cola, la vuelta de
 * fondo es solo una red de seguridad — lo nuevo llega por Realtime
 * y dispara su tirón corto — así que se espacia a 5 minutos en vez
 * de despertar la radio cada 45 s. Con cola nunca se espacia: lo
 * cobrado sube al ritmo de siempre. Oculta, la cadena se pausa del
 * todo y la vuelta corre al volver a primer plano o al recuperar
 * la red (`online`).
 */
export const INTERVALO_FONDO_ESPACIADO_MS = 5 * 60 * 1000;

/**
 * Espera de la PRIMERA vuelta de fondo tras arrancar (REN-P2, lote r9):
 * ~30 s. La primera vuelta importa el cliente de Supabase (226 KB) y
 * hace el latido + la restauración de sesión: si corre al arrancar,
 * compite con la carga de datos y el primer pintado. A los 30 s la app
 * ya está interactiva y el coste cae fuera del arranque. El regreso a
 * primer plano y el botón manual no esperan: son acciones del usuario,
 * no el arranque. Solo tests: `esperaPrimeraVueltaMs` en
 * `iniciarSyncFondo` sustituye este valor.
 */
export const ESPERA_PRIMERA_VUELTA_MS = 30 * 1000;

/**
 * Con sesión guardada, la primera vuelta espera solo ~3 s (bug de
 * Alain 2026-12-23): la sesión se restaura sola nada más abrir, sin
 * tocar el indicador, y el coste de importar Supabase cae tras el
 * primer pintado igual. Sin sesión guardada no hay nada que restaurar
 * y se mantiene la espera larga de REN-P2.
 */
export const ESPERA_PRIMERA_VUELTA_CON_SESION_MS = 3 * 1000;

/**
 * Ritmo de la sync de fondo tras una vuelta fallida (P1-B): 5 minutos en
 * vez de 45 s. Con internet intermitente, reintentar cada 45 s solo gasta
 * datos y batería; al recuperar, la primera vuelta correcta vuelve al
 * ritmo de 45 s.
 */
export const INTERVALO_FONDO_FALLO_MS = 5 * 60 * 1000;

/**
 * Cuánto espera la siguiente vuelta de fondo, o `null` si la cadena
 * queda pausada (app oculta: la reanuda el regreso a primer plano o
 * el evento `online`). Función pura para poder probarla sin reloj.
 */
export function intervaloSiguienteFondo(o: {
  resultado: 'ok' | 'fallo' | 'sin-nada';
  visible: boolean;
  tiempoRealSano: boolean;
  hayCola: boolean;
  baseMs?: number;
  falloMs?: number;
  espaciadoMs?: number;
}): number | null {
  if (!o.visible) return null;
  if (o.resultado === 'fallo') return o.falloMs ?? INTERVALO_FONDO_FALLO_MS;
  if (o.tiempoRealSano && !o.hayCola) return o.espaciadoMs ?? INTERVALO_FONDO_ESPACIADO_MS;
  return o.baseMs ?? INTERVALO_FONDO_MS;
}

/**
 * Ventana anti-duplicado de vueltas de fondo (P1-B): una vuelta que acaba
 * de correr (por temporizador, por regreso a primer plano o por reanudar)
 * no se repite hasta pasados estos 10 s.
 */
export const VENTANA_SIN_DUPLICAR_VUELTA_MS = 10_000;

/**
 * Opciones de `iniciarTiempoReal` (Lote A9b). En la app solo se llama
 * sin opciones (App.vue al arrancar); el resto es solo para tests.
 */
export interface OpcionesIniciarTiempoReal {
  /** Solo tests: cliente de Supabase falso. */
  clienteSupabase?: SupabaseClient;
  /** Solo tests: cliente de nube falso para el tirón corto tras cada evento. */
  cliente?: ClienteNube;
  /** Solo tests: fábrica del servicio de tiempo real. */
  crear?: (deps: DepsTiempoReal) => TiempoReal;
  /** Solo tests: espera máxima a SUBSCRIBED. */
  tiempoSuscripcionMs?: number;
  /** Solo tests: ventana del acelerador de eventos. */
  intervaloAceleradorMs?: number;
  /** Solo tests: retardo entre reintentos. */
  retardoReintento?: (intento: number) => number;
}

/**
 * Carga perezosa de `tiempoReal.ts` (A9b, rendimiento): el módulo no va
 * en el bundle inicial — se importa solo cuando llega la primera sesión
 * (la suscripción no hace falta durante el primer pintado). La promesa
 * se cachea para que dos llamadas simultáneas no importen dos veces.
 */
let moduloTiempoReal: Promise<typeof import('../../sync/tiempoReal')> | null = null;
function cargarModuloTiempoReal(): Promise<typeof import('../../sync/tiempoReal')> {
  moduloTiempoReal ??= import('../../sync/tiempoReal');
  return moduloTiempoReal;
}

export interface DepsSyncFondo {
  syncPausada: Ref<boolean>;
  sesionCorreo: Ref<string | null>;
  medirRelojSiToca: (clienteSupabase?: SupabaseClient) => Promise<void>;
  restaurarSesion: (clienteSupabase?: SupabaseClient) => Promise<string>;
  /** Sin red/latido con sesión guardada: resolver «comprobando» a pendiente. */
  marcarSesionPendiente?: () => void;
  sincronizarAhora: (opciones: { origen: 'fondo' | 'manual'; cliente?: ClienteNube | undefined }) => Promise<boolean>;
  /** ¿Hay ventas en cola sin subir? Con cola la cadena nunca se espacia. */
  hayCola?: () => boolean;
  estadoTiempoReal: Ref<EstadoTiempoReal>;
  ultimoEventoTiempoReal: Ref<string | null>;
  sincronizando: Ref<boolean>;
}

export function crearSyncFondo(deps: DepsSyncFondo) {
  const {
    syncPausada,
    sesionCorreo,
    medirRelojSiToca,
    restaurarSesion,
    marcarSesionPendiente,
    sincronizarAhora,
    hayCola,
    estadoTiempoReal,
    ultimoEventoTiempoReal,
    sincronizando,
  } = deps;

  // ===== SYNC DE FONDO (3.1) =====
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  let fondoActivo = false;
  /** Generación del temporizador: detenerlo invalida las vueltas programadas. */
  let generacion = 0;
  let intervaloBaseMs = INTERVALO_FONDO_MS;
  let intervaloFalloMs = INTERVALO_FONDO_FALLO_MS;
  let intervaloEspaciadoMs = INTERVALO_FONDO_ESPACIADO_MS;
  /** Visibilidad inyectada (tests); si no hay, `document.visibilityState`. */
  let esVisibleFondo: (() => boolean) | undefined;
  /** Cuándo toca la próxima vuelta programada (0 = cadena pausada). */
  let proximaVueltaEnMs = 0;
  /** Resultado de la última vuelta: tras un fallo no se acorta la espera. */
  let ultimoResultado: 'ok' | 'fallo' | 'sin-nada' = 'sin-nada';
  /** Secuencia de programación: solo vale la última cadena programada. */
  let secuenciaProgramacion = 0;

  function esVisible(): boolean {
    if (esVisibleFondo) return esVisibleFondo();
    return typeof document === 'undefined' || document.visibilityState !== 'hidden';
  }

  /** Intervalo tras una vuelta, según visibilidad/Realtime/cola. */
  function intervaloTras(resultado: 'ok' | 'fallo' | 'sin-nada'): number | null {
    ultimoResultado = resultado;
    return intervaloSiguienteFondo({
      resultado,
      visible: esVisible(),
      tiempoRealSano: estadoTiempoReal.value === 'en-vivo',
      hayCola: hayCola?.() ?? false,
      baseMs: intervaloBaseMs,
      falloMs: intervaloFalloMs,
      espaciadoMs: intervaloEspaciadoMs,
    });
  }
  let clienteFondo: ClienteNube | undefined;
  let clienteSupabaseFondo: SupabaseClient | undefined;
  /** Verificador de conectividad inyectado (tests); si no hay, latido real. */
  let verificarConectividadFondo: (() => Promise<boolean>) | undefined;
  /** Cuándo empezó la última vuelta de fondo (anti-duplicado, P1-B). */
  let ultimaVueltaFondoMs = 0;

  // ===== TIEMPO REAL (A9b) =====
  /**
   * ¿Se habilitó el tiempo real? Lo pone `iniciarTiempoReal` (App.vue al
   * arrancar). La suscripción en sí solo arranca cuando hay sesión
   * (`asegurarTiempoReal`, llamada desde `setSesion`): así ningún test
   * que llame a `setSesion` abre una suscripción sin querer, y el
   * arranque no descarga el cliente de Supabase antes de tiempo.
   */
  let tiempoRealHabilitado = false;
  let opcionesTiempoReal: OpcionesIniciarTiempoReal | undefined;
  let instanciaTiempoReal: TiempoReal | null = null;
  /** Cliente de nube (falso, solo tests) para el tirón corto tras cada evento. */
  let clienteTiempoReal: ClienteNube | undefined;

  /**
   * Una pasada de fondo: restaura la sesión si hace falta y sincroniza.
   * Devuelve qué pasó: 'ok' (vuelta correcta), 'fallo' (la vuelta falló:
   * la siguiente se espacia a INTERVALO_FONDO_FALLO_MS) o 'sin-nada' (no
   * había nada que hacer: sin conexión, sin sesión, en pausa o vuelta
   * reciente: la siguiente sigue al ritmo normal).
   * Con `forzar` la vuelta corre aunque otra acabe de correr: solo lo usa
   * la propia cadena del temporizador (y la reanudación); el regreso a
   * primer plano no fuerza, para no duplicar la vuelta.
   */
  async function vueltaFondo(
    opciones: { forzar?: boolean; verificarConectividad?: () => Promise<boolean> } = {}
  ): Promise<'ok' | 'fallo' | 'sin-nada'> {
    // Pausa tras restaurar un respaldo (P1-B): nada se sube ni se baja
    // hasta que el usuario reanude.
    if (syncPausada.value || estaBorrandoTodo()) return 'sin-nada';
    // Anti-duplicado (P1-B): el temporizador, el regreso a primer plano y
    // la reanudación llaman a la misma vuelta; si acaba de correr, no se
    // repite.
    if (!opciones.forzar && Date.now() - ultimaVueltaFondoMs < VENTANA_SIN_DUPLICAR_VUELTA_MS) return 'sin-nada';
    ultimaVueltaFondoMs = Date.now();
    try {
      // W-M3: sin sesión (ni en memoria ni guardada) no hay nada que
      // sincronizar: ni latido ni intento de restaurar. Sin este guarda,
      // cada arranque en frío disparaba un `sync_latido` inútil — y en
      // un entorno sin acceso a Supabase eso es una petición fallida
      // visible (el smoke la cuenta como error).
      if (!sesionCorreo.value && !haySesionNubeGuardada()) return 'sin-nada';
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        // Ronda 2: sin red no se deja «Comprobando sesión…» infinito:
        // con sesión guardada el estado pasa a pendiente
        // («Reconectando…», con salida en el panel) hasta que una
        // vuelta con red la restaure de verdad.
        if (!sesionCorreo.value) marcarSesionPendiente?.();
        return 'sin-nada';
      }
      // W-M3: confirmar conectividad REAL (red del sistema + latido
      // `sync_latido` a Supabase) antes de la vuelta. Un portal cautivo
      // o una ruta sin salida reportan `online=true` y antes la vuelta
      // fallaba y reintentaba 3 veces con backoff gastando datos. Sin
      // latido la vuelta es 'sin-nada' (sin conexión), no 'fallo': sin
      // toast, sin estado de error y con el ritmo normal, no el de 5 min.
      const verificar =
        opciones.verificarConectividad ??
        verificarConectividadFondo ??
        (() => hayConectividadReal({ clienteSupabase: clienteSupabaseFondo }));
      if (!(await verificar())) {
        Log.warn('nube: sin conexión real (latido): la vuelta de fondo espera al próximo tick');
        // Igual que sin red: el latido fallido resuelve el
        // «Comprobando sesión…» a pendiente, no lo deja colgado.
        if (!sesionCorreo.value) marcarSesionPendiente?.();
        return 'sin-nada';
      }
      // W-P3: hay conexión real: medir el desfase del reloj (tope 30 min).
      void medirRelojSiToca(clienteSupabaseFondo);
      if (!sesionCorreo.value) {
        const estadoSesion = await restaurarSesion(clienteSupabaseFondo);
        if (estadoSesion !== 'ok') return 'sin-nada';
      }
      return (await sincronizarAhora({ origen: 'fondo', cliente: clienteFondo })) ? 'ok' : 'fallo';
    } catch (e) {
      // La vuelta de fondo nunca debe tumbar la app: se deja constancia y
      // el próximo tick lo reintenta.
      Log.warn('nube: vuelta de fondo falló', e);
      return 'fallo';
    }
  }

  /**
   * Programa la siguiente vuelta tras `ms` (cadena de timeouts, no
   * intervalo fijo). Con la app oculta la cadena queda pausada: no se
   * programa nada y la reanudan el regreso a primer plano o el
   * evento `online` (oleada batería/sync).
   */
  function programarSiguiente(ms: number | null, gen: number): void {
    if (temporizador) clearTimeout(temporizador);
    temporizador = undefined;
    proximaVueltaEnMs = 0;
    const secuencia = ++secuenciaProgramacion;
    if (ms === null || gen !== generacion || !esVisible()) return;
    proximaVueltaEnMs = Date.now() + ms;
    temporizador = setTimeout(() => {
      temporizador = undefined;
      proximaVueltaEnMs = 0;
      if (gen !== generacion || secuencia !== secuenciaProgramacion) return;
      void vueltaFondo({ forzar: true }).then((r) => {
        if (gen !== generacion || secuencia !== secuenciaProgramacion) return;
        programarSiguiente(intervaloTras(r), gen);
      });
    }, ms);
  }

  /**
   * Vuelta inmediata + reprogramación de la cadena: al volver a
   * primer plano y al recuperar la red. La vuelta no fuerza (la
   * ventana anti-duplicado evita repetir la que App.vue ya disparó
   * al volver) y la cadena se reprograma según el resultado: si la
   * app sigue oculta (llegó `online` en fondo), la vuelta corre —
   * la cola sube — pero la cadena no se reanuda hasta volver.
   */
  function vueltaYReprogramar(): void {
    if (!fondoActivo) return;
    const gen = generacion;
    if (temporizador) clearTimeout(temporizador);
    temporizador = undefined;
    proximaVueltaEnMs = 0;
    secuenciaProgramacion++;
    void vueltaFondo().then((r) => {
      if (gen !== generacion || !fondoActivo) return;
      programarSiguiente(intervaloTras(r), gen);
    });
  }

  function alCambiarVisibilidadFondo(): void {
    if (!fondoActivo) return;
    if (esVisible()) {
      vueltaYReprogramar();
    } else {
      // Oculta: pausa de la cadena. Lo que haya en cola espera al
      // regreso o a un `online`; despertar la radio en fondo cada
      // 45 s es justo el gasto que esta oleada quita.
      if (temporizador) clearTimeout(temporizador);
      temporizador = undefined;
      proximaVueltaEnMs = 0;
      secuenciaProgramacion++;
    }
  }

  function alOnlineFondo(): void {
    vueltaYReprogramar();
  }

  /**
   * Apareció cola (se cobró una venta): si la cadena estaba
   * espaciada por Realtime sano, se acorta al ritmo de siempre —
   * la cola nunca espera el espaciado. Tras un fallo no se acorta
   * (la espera de 5 min es por red mala, no por batería) y oculta
   * la cadena sigue pausada hasta volver.
   */
  function despertarSiCola(): void {
    if (!fondoActivo || !esVisible() || ultimoResultado === 'fallo') return;
    if (!temporizador || proximaVueltaEnMs - Date.now() <= intervaloBaseMs) return;
    programarSiguiente(intervaloBaseMs, generacion);
  }

  /**
   * Arranca el temporizador de sync de fondo (solo con sesión activa y
   * online; cada pasada lo comprueba). Lo llama App.vue al arrancar.
   * `cliente` / `clienteSupabase` solo se usan en tests para no tocar
   * Supabase real; `intervaloMs` también (los relojes falsos congelan
   * IndexedDB, así que los tests usan relojes reales con intervalo corto)
   * e `intervaloFalloMs` es el ritmo tras un fallo (5 min por defecto).
   * La cadena se reprograma tras cada vuelta: tras un fallo espera
   * `intervaloFalloMs` y al recuperar vuelve a `intervaloMs` (P1-B).
   * REN-P2: la PRIMERA vuelta no corre al arrancar: espera
   * `ESPERA_PRIMERA_VUELTA_MS` (~30 s, o `esperaPrimeraVueltaMs` en
   * tests) para no descargar el cliente de Supabase durante el arranque;
   * la cadena de `programarSiguiente` es la misma, solo empieza más
   * tarde. `detenerSyncFondo` invalida la primera vuelta pendiente
   * (generación), igual que las siguientes.
   */
  function iniciarSyncFondo(
    opciones: {
      cliente?: ClienteNube;
      clienteSupabase?: SupabaseClient;
      intervaloMs?: number;
      intervaloFalloMs?: number;
      /** Solo tests: ritmo espaciado con Realtime sano y sin cola. */
      intervaloEspaciadoMs?: number;
      /** Solo tests: visibilidad falsa (por defecto, la del documento). */
      esVisible?: () => boolean;
      /** Solo tests: sustituye el latido real por un verificador falso. */
      verificarConectividad?: () => Promise<boolean>;
      /** Solo tests: espera de la primera vuelta (por defecto ESPERA_PRIMERA_VUELTA_MS). */
      esperaPrimeraVueltaMs?: number;
    } = {}
  ): void {
    if (fondoActivo) return;
    fondoActivo = true;
    clienteFondo = opciones.cliente;
    clienteSupabaseFondo = opciones.clienteSupabase;
    verificarConectividadFondo = opciones.verificarConectividad;
    intervaloBaseMs = opciones.intervaloMs ?? INTERVALO_FONDO_MS;
    intervaloFalloMs = opciones.intervaloFalloMs ?? INTERVALO_FONDO_FALLO_MS;
    intervaloEspaciadoMs = opciones.intervaloEspaciadoMs ?? INTERVALO_FONDO_ESPACIADO_MS;
    esVisibleFondo = opciones.esVisible;
    const gen = ++generacion;
    try {
      document.addEventListener('visibilitychange', alCambiarVisibilidadFondo);
      window.addEventListener('online', alOnlineFondo);
    } catch {
      // Sin ventana/documento (pruebas): la cadena sigue por temporizador.
    }
    programarSiguiente(
      opciones.esperaPrimeraVueltaMs ??
        (haySesionNubeGuardada() ? ESPERA_PRIMERA_VUELTA_CON_SESION_MS : ESPERA_PRIMERA_VUELTA_MS),
      gen
    );
  }

  function detenerSyncFondo(): void {
    fondoActivo = false;
    generacion++;
    secuenciaProgramacion++;
    if (temporizador) clearTimeout(temporizador);
    temporizador = undefined;
    proximaVueltaEnMs = 0;
    clienteFondo = undefined;
    clienteSupabaseFondo = undefined;
    verificarConectividadFondo = undefined;
    esVisibleFondo = undefined;
    try {
      document.removeEventListener('visibilitychange', alCambiarVisibilidadFondo);
      window.removeEventListener('online', alOnlineFondo);
    } catch {
      // Best-effort.
    }
  }

  // ===== TIEMPO REAL (A9b) =====

  /**
   * Habilita el tiempo real (lo llama App.vue al arrancar, junto a
   * `iniciarSyncFondo`). La suscripción arranca sola si ya hay sesión;
   * si no, arranca al entrar (`setSesion` → `asegurarTiempoReal`).
   * Idempotente: llamarlo dos veces no abre dos suscripciones.
   */
  function iniciarTiempoReal(opciones: OpcionesIniciarTiempoReal = {}): void {
    tiempoRealHabilitado = true;
    opcionesTiempoReal = opciones;
    clienteTiempoReal = opciones.cliente;
    void asegurarTiempoReal();
  }

  /**
   * Arranca la suscripción si está habilitada, no está ya arrancada y
   * hay sesión. La llama `setSesion` (toda sesión —correo, Google,
   * empleado directo o restaurada— pasa por ahí) y `iniciarTiempoReal`.
   * Sin fábrica inyectada (producción), el módulo se importa aquí —
   * fuera del arranque, con sesión ya presente — no al arrancar la app.
   */
  async function asegurarTiempoReal(): Promise<void> {
    if (!tiempoRealHabilitado || instanciaTiempoReal || !sesionCorreo.value) return;
    const opciones = opcionesTiempoReal ?? {};
    const depsTiempoReal: DepsTiempoReal = {
      alCambio: () => {
        void vueltaCortaTiempoReal();
      },
      alEstado: (e) => {
        estadoTiempoReal.value = e;
      },
      alEvento: () => {
        ultimoEventoTiempoReal.value = new Date().toISOString();
      },
    };
    if (opciones.clienteSupabase) depsTiempoReal.obtenerCliente = async () => opciones.clienteSupabase!;
    if (opciones.tiempoSuscripcionMs !== undefined) depsTiempoReal.tiempoSuscripcionMs = opciones.tiempoSuscripcionMs;
    if (opciones.intervaloAceleradorMs !== undefined)
      depsTiempoReal.intervaloAceleradorMs = opciones.intervaloAceleradorMs;
    if (opciones.retardoReintento) depsTiempoReal.retardoReintento = opciones.retardoReintento;
    const crearFabrica = opciones.crear ?? (await cargarModuloTiempoReal()).crearTiempoReal;
    // La sesión pudo cerrarse mientras se importaba el módulo.
    if (!tiempoRealHabilitado || instanciaTiempoReal || !sesionCorreo.value) return;
    instanciaTiempoReal = crearFabrica(depsTiempoReal);
    void instanciaTiempoReal.iniciar();
  }

  /** Corta la suscripción (al cerrar sesión). No-op si no estaba arrancada. */
  function detenerTiempoReal(): void {
    if (instanciaTiempoReal) {
      void instanciaTiempoReal.detener();
      instanciaTiempoReal = null;
    }
    estadoTiempoReal.value = 'apagado';
  }

  /** Reintento manual (botón «Reintentar» de «La tienda ahora mismo»). */
  function reintentarTiempoReal(): void {
    if (instanciaTiempoReal) void instanciaTiempoReal.reintentar();
    else void asegurarTiempoReal();
  }

  /**
   * Tirón corto tras un evento Realtime: baja lo nuevo con el motor
   * probado y recarga las vistas (igual que una vuelta de fondo, pero
   * sin tocar el ritmo de 45 s). Respeta la pausa tras restaurar un
   * respaldo y no se pisa con una vuelta en curso.
   */
  async function vueltaCortaTiempoReal(): Promise<void> {
    if (!sesionCorreo.value || syncPausada.value || sincronizando.value || estaBorrandoTodo()) return;
    await sincronizarAhora({ origen: 'fondo', cliente: clienteTiempoReal });
  }

  return {
    vueltaFondo,
    programarSiguiente,
    despertarSiCola,
    iniciarSyncFondo,
    detenerSyncFondo,
    iniciarTiempoReal,
    asegurarTiempoReal,
    detenerTiempoReal,
    reintentarTiempoReal,
    vueltaCortaTiempoReal,
  };
}
