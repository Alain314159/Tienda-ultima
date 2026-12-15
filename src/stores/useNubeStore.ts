/**
 * Estado compartido de la sincronización en la nube.
 *
 * Antes este estado vivía solo dentro de CuentaNube.vue (última sync,
 * vuelta en curso, sesión): el header no podía mostrarlo sin duplicar
 * la lógica. CuentaNube escribe aquí y el indicador del header lee.
 *
 * La fecha de la última sync correcta se persiste en db.config
 * (clave 'ultimaSyncNube') para que sobreviva a recargas y para que el
 * recordatorio de backups sepa cuándo se sincronizó por última vez.
 *
 * La sync de fondo también vive aquí (3.1): App.vue la arranca al iniciar
 * y corre cada 45 s con sesión activa y online, aunque el panel «Nube y
 * cuenta» esté cerrado. El panel sigue mostrando el estado y el botón
 * manual; ambos usan la misma vuelta (`sincronizarAhora`).
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { db, seguimiento } from '../db';
import { P } from '../utils/persistencia';
import { Log } from '../services/logger';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import {
  CLAVE_ENVIADO,
  CLAVE_TIRADO,
  clienteNubeDe,
  conTimeout,
  contarVentasEnCola,
  entrarConCorreo as entrarConCorreoNube,
  haySesionNubeGuardada,
  restaurarSesionNube,
  sincronizarNube,
  supabase,
} from '../sync/nube';
import { hayConectividadReal } from '../sync/conectividad';
import { medirDesfaseReloj, avisoDesfaseReloj } from '../sync/reloj';
import type { TiempoReal, DepsTiempoReal, EstadoTiempoReal } from '../sync/tiempoReal';
import type { ClienteNube, SesionNube } from '../sync/nube';
import type { SupabaseClient } from '@supabase/supabase-js';
import { recargarTodoStores } from './recarga';

export type EstadoSync = 'al-dia' | 'sincronizando' | 'error' | 'sin-sesion' | 'sin-sincronizar' | 'sesion-pendiente';

/**
 * Sin una sync correcta en este tiempo, el indicador marca "sin sincronizar".
 * Antes eran 10 minutos: con internet intermitente el chip pasaba el día en
 * rojo aunque no hubiera ningún problema (3.3). El rojo queda SOLO para un
 * error real de sync; «sin sincronizar» es un estado neutro. Con la sync de
 * fondo cada 45 s, un día sin sync correcta ya es señal de que algo lleva
 * tiempo sin poder subir, sin ser una alarma.
 */
export const UMBRAL_SIN_SYNC_MS = 24 * 60 * 60 * 1000;

/** Ritmo de la sync de fondo: entre 30 y 60 s (3.1). */
export const INTERVALO_FONDO_MS = 45 * 1000;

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
 * Ritmo de la sync de fondo tras una vuelta fallida (P1-B): 5 minutos en
 * vez de 45 s. Con internet intermitente, reintentar cada 45 s solo gasta
 * datos y batería; al recuperar, la primera vuelta correcta vuelve al
 * ritmo de 45 s.
 */
export const INTERVALO_FONDO_FALLO_MS = 5 * 60 * 1000;

/** Clave en db.config de la pausa de sync tras restaurar un respaldo (P1-B). */
export const CLAVE_SYNC_PAUSADA = 'syncPausada';

/**
 * Elección «Crear mi tienda / Unirme a una tienda» (D11, Lote A2): la
 * cuenta no es la tienda. La creación y la unión en sí son de A4/A5; aquí
 * solo vive la elección, persistida en db.config para que sobreviva a
 * recargas. Se borra al cerrar sesión (la siguiente cuenta elige de nuevo).
 *
 * Decisión de Alain 2026-12-07 (ver ADR-0013): «Creo que con Google
 * sirve» — el PRIMER jefe se crea con Google. «Crear mi tienda» solo
 * se ofrece a quien entró con Google; quien entró por correo (un
 * empleado, o una cuenta creada por un jefe) solo puede «Unirme a una
 * tienda». El login por correo sigue existiendo para los empleados
 * (usuario + contraseña, D9) y para cuentas ya creadas. El método de
 * la sesión (`sesionMetodo`) se persiste en db.config para que
 * sobreviva a recargas y a `restaurarSesion`.
 */
export type EleccionTienda = 'crear' | 'unirme';
export const CLAVE_ELECCION_TIENDA = 'eleccionTienda';
/** Cómo se entró: 'google' (puede crear tienda) o 'correo' (solo unirse). */
export type MetodoSesionNube = 'google' | 'correo';
export const CLAVE_METODO_SESION = 'metodoSesionNube';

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
let moduloTiempoReal: Promise<typeof import('../sync/tiempoReal')> | null = null;
function cargarModuloTiempoReal(): Promise<typeof import('../sync/tiempoReal')> {
  moduloTiempoReal ??= import('../sync/tiempoReal');
  return moduloTiempoReal;
}

export const useNubeStore = defineStore('nube', () => {
  const sesionCorreo = ref<string | null>(null);
  /** La sesión no se pudo comprobar (sin red): no es «sin sesión», se reintenta. */
  const sesionPendiente = ref(false);
  /** Cómo se entró a esta sesión: 'google' o 'correo' (null = sin sesión). */
  const sesionMetodo = ref<MetodoSesionNube | null>(null);
  /** ¿Puede esta sesión crear una tienda? Solo quien entró con Google. */
  const puedeCrearTienda = computed(() => sesionMetodo.value === 'google');
  /** Elección «Crear mi tienda / Unirme a una tienda» (D11) con la sesión actual. */
  const eleccionTienda = ref<EleccionTienda | null>(null);
  const sincronizando = ref(false);
  const ultimaSync = ref<string | null>(null);
  /**
   * Ventas de este teléfono que aún no subieron a la nube (Lote A5,
   * requisito de Alain 2026-12-07: «N ventas en cola, se pasarán solas»).
   * La lee el indicador del header y «Nube y cuenta». Se refresca al
   * arrancar, al abrir el panel, tras cada vuelta de sync y al cobrar
   * una venta (ver `useCobro`): sin internet la vuelta de fondo no corre
   * y el contador se quedaría viejo justo cuando más importa.
   */
  const ventasEnCola = ref(0);
  const ultimoError = ref<string | null>(null);
  const ultimoResumen = ref('');
  /**
   * Tiempo real (A9b): estado de la suscripción Realtime y hora ISO del
   * último evento recibido. Lo lee «La tienda ahora mismo» (y el
   * Dashboard para el distintivo «En vivo»). 'apagado' = nunca se
   * habilitó o se cerró sesión; 'sin-sesion' = hay sesión pero sin
   * tienda resuelta.
   */
  const estadoTiempoReal = ref<EstadoTiempoReal>('apagado');
  const ultimoEventoTiempoReal = ref<string | null>(null);
  /** ¿Ya se avisó del fallo de fondo actual? Se rearma con el próximo éxito. */
  let avisoFondoMostrado = false;
  /**
   * Sync de fondo en pausa tras restaurar un respaldo (P1-B): lo
   * restaurado gana todos los conflictos y lo que el respaldo no trae se
   * borraría también en la nube y en el otro teléfono, así que nada se
   * sube ni se baja hasta que el usuario la reanude desde «Nube y cuenta».
   */
  const syncPausada = ref(false);
  /**
   * Desfase del reloj local contra el servidor en ms (W-P3): positivo = el
   * reloj local va atrasado. null = aún no medido (sin sesión o sin red).
   * Se mide como mucho una vez cada 30 min para no gastar un RPC por vuelta.
   */
  const desfaseRelojMs = ref<number | null>(null);
  /** Aviso para «Nube y cuenta» cuando el reloj difiere demasiado del servidor. */
  const avisoReloj = computed(() => (desfaseRelojMs.value === null ? null : avisoDesfaseReloj(desfaseRelojMs.value)));
  /** Cuándo se midió el desfase por última vez (tope de 30 min entre medidas). */
  let ultimaMedidaRelojMs = 0;
  /** Solo tests: reinicia el tope de medida del reloj. */
  const MEDIDA_RELOJ_CADA_MS = 30 * 60 * 1000;

  /**
   * ¿La cuenta de la nube es miembro activo de OTRA tienda? (R2 M4,
   * cierre de decisiones reservadas, ADR-0014, 2026-12-09). El servidor
   * es «un usuario, una tienda» (D1, `tienda_de`): si la cuenta es
   * miembro de otra tienda, `mi_tienda()` devuelve esa tienda y la
   * nube opera sobre ella, no sobre la de este teléfono. Se avisa en
   * «Nube y cuenta»; no se bloquea nada (el jefe decide qué hacer:
   * salir de esa tienda o entrar con otra cuenta). Best-effort: sin
   * red, sin sesión o con cualquier fallo, queda en false (sin aviso)
   * y se vuelve a comprobar en la próxima sesión. La vista NO lo
   * muestra con sesión de empleado activa (en ese teléfono ser
   * miembro es lo normal: es el empleado, no el jefe).
   */
  const miembroOtraTienda = ref(false);

  /**
   * Comprueba si la sesión actual es miembro de otra tienda: la tienda
   * del servidor (`mi_tienda()`) difiere del propio uid de la cuenta.
   * Devuelve el resultado y lo deja en `miembroOtraTienda`.
   */
  async function comprobarMiembroOtraTienda(clienteSupabase?: SupabaseClient): Promise<boolean> {
    try {
      const s = clienteSupabase ?? (await supabase());
      const { data: usuario } = await s.auth.getUser();
      const uid = usuario?.user?.id;
      if (!uid) {
        miembroOtraTienda.value = false;
        return false;
      }
      const { data, error } = await conTimeout(s.rpc('mi_tienda'), 15_000, 'nube: mi_tienda');
      if (error) {
        miembroOtraTienda.value = false;
        return false;
      }
      const esOtra = typeof data === 'string' && data.length > 0 && data !== uid;
      miembroOtraTienda.value = esOtra;
      return esOtra;
    } catch (e) {
      Log.warn('nube: no se pudo comprobar si la cuenta es miembro de otra tienda', e);
      miembroOtraTienda.value = false;
      return false;
    }
  }

  const estado = computed<EstadoSync>(() => {
    if (sincronizando.value) return 'sincronizando';
    if (ultimoError.value) return 'error';
    if (sesionPendiente.value) return 'sesion-pendiente';
    if (!sesionCorreo.value) return 'sin-sesion';
    if (!ultimaSync.value) return 'sin-sincronizar';
    return Date.now() - new Date(ultimaSync.value).getTime() > UMBRAL_SIN_SYNC_MS ? 'sin-sincronizar' : 'al-dia';
  });

  /** Lee la última sync persistida (al arrancar, antes de la primera vuelta). */
  async function cargarUltimaSync() {
    try {
      const rec = await db.config.get('ultimaSyncNube');
      if (rec && typeof rec.value === 'string') ultimaSync.value = rec.value;
      const pausa = await db.config.get(CLAVE_SYNC_PAUSADA);
      syncPausada.value = pausa?.value === true;
      const eleccion = await db.config.get(CLAVE_ELECCION_TIENDA);
      eleccionTienda.value = eleccion?.value === 'crear' || eleccion?.value === 'unirme' ? eleccion.value : null;
      const metodo = await db.config.get(CLAVE_METODO_SESION);
      // Solo se carga el método persistido si aún no hay uno en memoria:
      // un login en curso (Google/correo) ya fijó el método y su
      // persistencia va por detrás; pisarlo con la lectura vieja
      // devolvería la sesión a «sin método» y escondería «Crear mi tienda».
      if (sesionMetodo.value === null) {
        sesionMetodo.value = metodo?.value === 'google' || metodo?.value === 'correo' ? metodo.value : null;
      }
      // Una elección «crear» guardada con método correo (de antes de la
      // restricción, o manipulada) no vale: se invalida.
      if (eleccionTienda.value === 'crear' && sesionMetodo.value !== 'google') {
        eleccionTienda.value = null;
        await db.config.delete(CLAVE_ELECCION_TIENDA).catch(() => undefined);
      }
    } catch (e) {
      Log.warn('nube: no se pudo leer la última sync guardada', e);
    }
    await actualizarVentasEnCola();
  }

  /** Recuenta las ventas en cola (best-effort: si falla, se queda el valor viejo). */
  async function actualizarVentasEnCola(): Promise<void> {
    try {
      ventasEnCola.value = await contarVentasEnCola({ db, seg: seguimiento });
    } catch (e) {
      Log.warn('nube: no se pudo contar las ventas en cola', e);
    }
  }

  /**
   * Tras una vuelta correcta: si la membresía del empleado llegó por
   * esa vuelta, el vínculo pasa a 'vinculada' y hay que re-subir lo de
   * antes de la aprobación (ver `refrescarVinculo`). Sin empleado
   * activo no hace nada. Importación perezosa: este store no puede
   * importar al del empleado estáticamente (ciclo).
   */
  async function comprobarVinculacionEmpleado(): Promise<void> {
    try {
      const { useEmpleadoStore } = await import('./useEmpleadoStore');
      await useEmpleadoStore().comprobarVinculacion();
    } catch (e) {
      Log.warn('nube: no se pudo comprobar la vinculación del empleado', e);
    }
  }

  /**
   * Comprueba si la fila del empleado cambió en esta vuelta (Lote A10):
   * un bloqueo o una revocación que llegó por la nube se aplica aquí
   * (el terminal deja de vender o se borran los datos del negocio).
   * Sin empleado activo no hace nada.
   */
  async function comprobarEstadoEmpleadoTrasSync(): Promise<void> {
    try {
      const { useEmpleadoStore } = await import('./useEmpleadoStore');
      await useEmpleadoStore().comprobarEstadoTrasSync();
    } catch (e) {
      Log.warn('nube: no se pudo comprobar el estado del empleado tras la sync', e);
    }
  }

  /**
   * Reintenta los cortes de membresía en el servidor que quedaron
   * pendientes (Lote A10): el jefe revocó sin internet y el RPC
   * `revocar_miembro` aún no entró. Sin pendientes no hace nada.
   */
  async function reintentarCortesMembresia(): Promise<void> {
    try {
      const { useEquipoStore } = await import('./useEquipoStore');
      await useEquipoStore().reintentarCortesMembresiaPendientes();
    } catch (e) {
      Log.warn('nube: no se pudieron reintentar los cortes de membresía pendientes', e);
    }
  }

  /**
   * Guarda la elección «Crear mi tienda / Unirme a una tienda» (D11).
   * «Crear» solo vale para quien entró con Google (decisión de Alain
   * 2026-12-07): por correo solo se puede unir. El guarda vive aquí,
   * no solo en la vista, para que ningún camino pueda crear por correo.
   */
  async function elegirTienda(opcion: EleccionTienda | null): Promise<void> {
    if (opcion === 'crear' && sesionMetodo.value !== 'google') {
      throw new Error(
        'Solo quien entró con Google puede crear una tienda. Si entraste con correo, únete a una tienda.'
      );
    }
    eleccionTienda.value = opcion;
    try {
      if (opcion) await P(db.config, { key: CLAVE_ELECCION_TIENDA, value: opcion });
      else await db.config.delete(CLAVE_ELECCION_TIENDA);
    } catch (e) {
      Log.warn('nube: no se pudo guardar la elección de tienda', e);
    }
  }

  /** Pausa la sync de fondo hasta que el usuario la reanude (P1-B). */
  async function pausarSyncFondo(): Promise<void> {
    syncPausada.value = true;
    try {
      await P(db.config, { key: CLAVE_SYNC_PAUSADA, value: true });
    } catch (e) {
      Log.warn('nube: no se pudo persistir la pausa de sync', e);
    }
  }

  /** Reanuda la sync de fondo tras una pausa y sincroniza ahora. */
  async function reanudarSyncFondo(): Promise<void> {
    syncPausada.value = false;
    try {
      await P(db.config, { key: CLAVE_SYNC_PAUSADA, value: false });
    } catch (e) {
      Log.warn('nube: no se pudo persistir la reanudación de sync', e);
    }
    void vueltaFondo({ forzar: true });
  }

  /**
   * Fija la sesión de nube. El `metodo` (cómo se entró) solo se cambia
   * cuando se pasa explícito: `restaurarSesion` no lo pasa y conserva
   * el persistido en `cargarUltimaSync`. Al cerrar sesión se borran
   * método y elección (pertenecen a la cuenta, no al teléfono).
   *
   * Si la cuenta CAMBIA (había otra sesión y entra una distinta), los
   * cursores de sync se resetean: `CLAVE_TIRADO` (bajada) y
   * `CLAVE_ENVIADO` (subida) son de la tienda anterior y con ellos la
   * tienda nueva perdería filas (la bajada retomaría donde quedó la
   * anterior y la subida creería enviado lo que no se envió). La
   * próxima vuelta baja todo desde cero bajo la tienda nueva. Sin
   * sesión anterior no se resetea nada: al restaurar la sesión al
   * arrancar, los cursores son de esa misma cuenta y valen.
   */
  function setSesion(correo: string | null, metodo?: MetodoSesionNube) {
    const anterior = sesionCorreo.value;
    sesionCorreo.value = correo;
    if (correo && anterior && correo !== anterior) {
      // Cambio de cuenta sin cerrar sesión: cursores obsoletos.
      void Promise.all([db.syncMeta.delete(CLAVE_TIRADO), db.syncMeta.delete(CLAVE_ENVIADO)]).catch(() => undefined);
    }
    if (correo) {
      sesionPendiente.value = false;
      if (metodo) {
        sesionMetodo.value = metodo;
        void P(db.config, { key: CLAVE_METODO_SESION, value: metodo }).catch(() => undefined);
      }
      // R2 M4 (ADR-0014): comprobar en fondo si esta cuenta es miembro
      // de otra tienda (best-effort: si falla no se avisa, se reintenta
      // en la próxima sesión; la vista lo muestra solo sin sesión de
      // empleado activa).
      void comprobarMiembroOtraTienda();
    } else {
      // Sin sesión no hay elección de tienda: la siguiente cuenta elige
      // de nuevo (la elección pertenece a la cuenta, no al teléfono).
      eleccionTienda.value = null;
      sesionMetodo.value = null;
      miembroOtraTienda.value = false;
      void db.config.delete(CLAVE_ELECCION_TIENDA).catch(() => undefined);
      void db.config.delete(CLAVE_METODO_SESION).catch(() => undefined);
      // Sin sesión no hay suscripción en vivo (A9b).
      detenerTiempoReal();
    }
    // Con sesión, la suscripción en vivo arranca sola si el tiempo real
    // está habilitado (App.vue al arrancar); sin habilitar, no hace nada
    // (así los tests que llaman a setSesion no abren suscripciones).
    if (correo) void asegurarTiempoReal();
  }

  /**
   * Entra con correo y contraseña (Lote A2): la misma `sesionCorreo` que
   * usa Google — una sola sesión, no dos. El error ya viene en español
   * desde `entrarConCorreo` y lo muestra quien llama. El método queda
   * en 'correo': esta sesión NO puede crear tienda, solo unirse.
   */
  async function entrarConCorreo(correo: string, clave: string, clienteSupabase?: SupabaseClient): Promise<SesionNube> {
    const sesion = await entrarConCorreoNube(correo, clave, clienteSupabase);
    setSesion(sesion.correo, 'correo');
    return sesion;
  }

  function marcarInicio() {
    sincronizando.value = true;
  }

  async function marcarExito() {
    const ahora = new Date().toISOString();
    ultimaSync.value = ahora;
    ultimoError.value = null;
    sincronizando.value = false;
    // Una vuelta correcta rearma el aviso de fondo (P1-B): el próximo
    // fallo vuelve a avisar una vez.
    avisoFondoMostrado = false;
    try {
      await P(db.config, { key: 'ultimaSyncNube', value: ahora });
    } catch (e) {
      Log.warn('nube: no se pudo persistir la última sync', e);
    }
  }

  function marcarError(msg: string) {
    ultimoError.value = msg;
    sincronizando.value = false;
  }

  /**
   * Restaura la sesión guardada al arrancar (o al reintentar en fondo).
   * Devuelve qué pasó: 'ok' (hay sesión), 'sin-sesion' (nunca se entró),
   * 'transitorio' (no se pudo comprobar: se reintenta, NO se cierra sesión)
   * o 'invalida' (Supabase dice que el refresh token no vale: hay que
   * volver a entrar con Google). Solo 'invalida' avisa al usuario.
   */
  async function restaurarSesion(
    clienteSupabase?: SupabaseClient
  ): Promise<'ok' | 'sin-sesion' | 'transitorio' | 'invalida'> {
    let resultado: Awaited<ReturnType<typeof restaurarSesionNube>>;
    try {
      resultado = await restaurarSesionNube(clienteSupabase, { intentos: 2, esperaBaseMs: 1000 });
    } catch (e) {
      Log.error('nube: restaurarSesion falló de forma inesperada', e);
      sesionPendiente.value = true;
      return 'transitorio';
    }
    if ('sesion' in resultado) {
      setSesion(resultado.sesion.correo);
      return 'ok';
    }
    if (resultado.error === 'invalida') {
      setSesion(null);
      sesionPendiente.value = false;
      toastMsg('Tu sesión caducó. Vuelve a entrar desde «Nube y cuenta».', TOAST.WARN);
      return 'invalida';
    }
    if (resultado.error === 'transitorio') {
      sesionPendiente.value = true;
      return 'transitorio';
    }
    setSesion(null);
    return 'sin-sesion';
  }

  /**
   * Una vuelta de sincronización. La usan el botón manual del panel, el
   * temporizador de fondo y el regreso a primer plano: la misma vuelta,
   * el mismo estado. Devuelve true si la vuelta terminó bien.
   */
  async function sincronizarAhora(
    opciones: { origen?: 'fondo' | 'manual'; cliente?: ClienteNube } = {}
  ): Promise<boolean> {
    const origen = opciones.origen ?? 'manual';
    if (sincronizando.value || !sesionCorreo.value) return false;
    marcarInicio();
    try {
      const cliente = opciones.cliente ?? clienteNubeDe(await supabase());
      const r = await sincronizarNube({ db, seg: seguimiento }, cliente);
      if (r.tablas.length) await recargarTodoStores();
      await marcarExito();
      // La membresía del empleado pudo llegar en esta vuelta: si el
      // vínculo pasó a 'vinculada', hay que re-subir lo de antes de la
      // aprobación (la subida cambia de tienda; ver `refrescarVinculo`).
      await comprobarVinculacionEmpleado();
      // La fila del empleado pudo cambiar en esta vuelta: un bloqueo o
      // una revocación se aplica aquí (Lote A10). Y si el jefe revocó
      // sin internet, el corte en el servidor se reintenta ahora que
      // hay conexión.
      await comprobarEstadoEmpleadoTrasSync();
      await reintentarCortesMembresia();
      await actualizarVentasEnCola();
      // W-P3: con la vuelta ya hecha y conexión confirmada, medir el reloj.
      void medirRelojSiToca();
      ultimoResumen.value = `${r.enviado} enviados · ${r.aplicados} recibidos${r.rechazados ? ` · ${r.rechazados} rechazados por el servidor (en cuarentena: ${r.enCuarentena})` : ''}${r.descartes ? ` · ${r.descartes} guardados en versiones que perdieron` : ''}${r.avisos.length ? ` · ${r.avisos.length} ${r.avisos.length === 1 ? 'aviso' : 'avisos'} de sincronización` : ''}`;
      // W-E2/W-E3: los avisos del motor no pueden quedarse solo en el
      // resumen del panel (que está cerrado): toast visible con el
      // primero, como el aviso de fallo de fondo de arriba.
      if (r.avisos.length) {
        toastMsg(r.avisos[0] + (r.avisos.length > 1 ? ` (y ${r.avisos.length - 1} más)` : ''), TOAST.WARN);
      }
      return true;
    } catch (e) {
      const msg = 'No se pudo sincronizar con la nube. Revisa la conexión a internet.';
      marcarError(msg);
      Log.error('nube: vuelta de sync fallida', e);
      await actualizarVentasEnCola();
      // 3.2: si la vuelta de fondo falla, el aviso no puede quedarse solo
      // dentro del panel (que está cerrado): toast visible con reintento.
      // P1-B: UNA sola vez hasta que vuelva a haber éxito. Antes avisaba
      // en cada vuelta fallida (cada 45 s) y el usuario recibía el mismo
      // toast una y otra vez; el indicador rojo ya dice que hay un error.
      if (origen === 'fondo' && !avisoFondoMostrado) {
        avisoFondoMostrado = true;
        toastMsg(
          'No se pudo sincronizar con la nube. Se reintentará automáticamente.',
          TOAST.WARN,
          'Sincronizar ahora',
          () => {
            void sincronizarAhora({ origen: 'manual' });
          }
        );
      }
      return false;
    }
  }

  /**
   * Selector de camino (Lote A7): la red local manda, la nube es el
   * respaldo. Con equipo y canal persistente abierto, el empuje local ya
   * deja los cambios en el otro teléfono; sin canal, la vuelta de nube
   * de siempre. Sin equipo no hay selector: la nube sigue como antes.
   * Devuelve por dónde se sincronizó: 'local' | 'nube' | 'sin-conexion'.
   */
  async function sincronizarPorCamino(): Promise<'local' | 'nube' | 'sin-conexion'> {
    try {
      const { useRedTiendaStore } = await import('./useRedTiendaStore');
      const red = useRedTiendaStore();
      if (red.hayEquipo) {
        const por = await red.sincronizarAhora();
        if (por !== 'sin-conexion') return por;
      }
    } catch (e) {
      Log.warn('nube: el selector de camino falló, se usa la nube', e);
    }
    if (!sesionCorreo.value) return 'sin-conexion';
    await sincronizarAhora({ origen: 'manual' });
    return 'nube';
  }

  /**
   * Mide el desfase del reloj contra el servidor (W-P3), como mucho una
   * vez cada 30 min y solo con conexión real confirmada (el que llama ya
   * pasó el latido). El aviso por toast sale solo al pasar de «reloj bien»
   * a «reloj mal»: si el reloj sigue mal, el aviso vive en el panel
   * (`avisoReloj`) sin spamear cada media hora.
   */
  async function medirRelojSiToca(clienteSupabase?: SupabaseClient): Promise<void> {
    if (Date.now() - ultimaMedidaRelojMs < MEDIDA_RELOJ_CADA_MS) return;
    ultimaMedidaRelojMs = Date.now();
    try {
      const medida = await medirDesfaseReloj(clienteSupabase);
      if (!medida) return;
      const antes = desfaseRelojMs.value;
      desfaseRelojMs.value = medida.desfaseMs;
      const aviso = avisoDesfaseReloj(medida.desfaseMs);
      if (aviso && (antes === null || !avisoDesfaseReloj(antes))) toastMsg(aviso, TOAST.WARN);
    } catch (e) {
      Log.warn('nube: no se pudo medir el desfase del reloj', e);
    }
  }

  // ===== SYNC DE FONDO (3.1) =====
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  let fondoActivo = false;
  /** Generación del temporizador: detenerlo invalida las vueltas programadas. */
  let generacion = 0;
  let intervaloBaseMs = INTERVALO_FONDO_MS;
  let intervaloFalloMs = INTERVALO_FONDO_FALLO_MS;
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
    if (syncPausada.value) return 'sin-nada';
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
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'sin-nada';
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

  /** Programa la siguiente vuelta tras `ms` (cadena de timeouts, no intervalo fijo). */
  function programarSiguiente(ms: number, gen: number): void {
    temporizador = setTimeout(() => {
      temporizador = undefined;
      if (gen !== generacion) return;
      void vueltaFondo({ forzar: true }).then((r) => {
        if (gen !== generacion) return;
        programarSiguiente(r === 'fallo' ? intervaloFalloMs : intervaloBaseMs, gen);
      });
    }, ms);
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
    const gen = ++generacion;
    programarSiguiente(opciones.esperaPrimeraVueltaMs ?? ESPERA_PRIMERA_VUELTA_MS, gen);
  }

  function detenerSyncFondo(): void {
    fondoActivo = false;
    generacion++;
    if (temporizador) clearTimeout(temporizador);
    temporizador = undefined;
    clienteFondo = undefined;
    clienteSupabaseFondo = undefined;
    verificarConectividadFondo = undefined;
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
    const deps: DepsTiempoReal = {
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
    if (opciones.clienteSupabase) deps.obtenerCliente = async () => opciones.clienteSupabase!;
    if (opciones.tiempoSuscripcionMs !== undefined) deps.tiempoSuscripcionMs = opciones.tiempoSuscripcionMs;
    if (opciones.intervaloAceleradorMs !== undefined) deps.intervaloAceleradorMs = opciones.intervaloAceleradorMs;
    if (opciones.retardoReintento) deps.retardoReintento = opciones.retardoReintento;
    const crearFabrica = opciones.crear ?? (await cargarModuloTiempoReal()).crearTiempoReal;
    // La sesión pudo cerrarse mientras se importaba el módulo.
    if (!tiempoRealHabilitado || instanciaTiempoReal || !sesionCorreo.value) return;
    instanciaTiempoReal = crearFabrica(deps);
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
    if (!sesionCorreo.value || syncPausada.value || sincronizando.value) return;
    await sincronizarAhora({ origen: 'fondo', cliente: clienteTiempoReal });
  }

  return {
    sesionCorreo,
    sesionPendiente,
    sesionMetodo,
    puedeCrearTienda,
    eleccionTienda,
    elegirTienda,
    entrarConCorreo,
    sincronizando,
    ultimaSync,
    ventasEnCola,
    actualizarVentasEnCola,
    ultimoError,
    ultimoResumen,
    syncPausada,
    desfaseRelojMs,
    avisoReloj,
    medirRelojSiToca,
    miembroOtraTienda,
    comprobarMiembroOtraTienda,
    estado,
    cargarUltimaSync,
    setSesion,
    marcarInicio,
    marcarExito,
    marcarError,
    restaurarSesion,
    sincronizarAhora,
    sincronizarPorCamino,
    pausarSyncFondo,
    reanudarSyncFondo,
    iniciarSyncFondo,
    detenerSyncFondo,
    vueltaFondo,
    estadoTiempoReal,
    ultimoEventoTiempoReal,
    iniciarTiempoReal,
    detenerTiempoReal,
    reintentarTiempoReal,
    asegurarTiempoReal,
  };
});
