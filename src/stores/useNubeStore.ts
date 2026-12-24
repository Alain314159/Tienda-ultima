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
  CLAVE_CUARENTENA,
  CLAVE_CUENTA_CURSORS,
  CLAVE_ENVIADO,
  CLAVE_ESTADO_COMPLETO,
  CLAVE_REBAJADA_PENDIENTE,
  CLAVE_TIRADO,
  clienteNubeDe,
  conTimeout,
  contarVentasEnCola,
  entrarConCorreo as entrarConCorreoNube,
  correoSesionGuardada,
  haySesionNubeGuardada,
  motivoBloqueoNubeTienda,
  restaurarSesionNube,
  sincronizarNube,
  supabase,
} from '../sync/nube';
import { medirDesfaseReloj, avisoDesfaseReloj } from '../sync/reloj';
import type { EstadoTiempoReal } from '../sync/tiempoReal';
import type { ClienteNube, SesionNube } from '../sync/nube';
import type { SupabaseClient } from '@supabase/supabase-js';
import { recargarTrasSync } from './recarga';
import { crearSyncFondo } from './nube/syncFondo';
import { estaBorrandoTodo } from '../services/borradoTotal';
import {
  leerEstadoPendientesRevision,
  SIN_PENDIENTES_REVISION,
  type EstadoPendientesRevision,
} from '../sync/estadoRevision';

export type { EstadoPendientesRevision } from '../sync/estadoRevision';
export {
  INTERVALO_FONDO_MS,
  INTERVALO_FONDO_ESPACIADO_MS,
  intervaloSiguienteFondo,
  ESPERA_PRIMERA_VUELTA_MS,
  INTERVALO_FONDO_FALLO_MS,
  VENTANA_SIN_DUPLICAR_VUELTA_MS,
  type OpcionesIniciarTiempoReal,
} from './nube/syncFondo';

export type EstadoSync =
  | 'al-dia'
  | 'parcial'
  | 'sincronizando'
  | 'error'
  | 'sin-sesion'
  | 'sin-sincronizar'
  | 'sesion-pendiente'
  | 'en-pausa'
  | 'comprobando-sesion';

/**
 * Sin una sync correcta en este tiempo, el indicador marca "sin sincronizar".
 * Antes eran 10 minutos: con internet intermitente el chip pasaba el día en
 * rojo aunque no hubiera ningún problema (3.3). El rojo queda SOLO para un
 * error real de sync; «sin sincronizar» es un estado neutro. Con la sync de
 * fondo cada 45 s, un día sin sync correcta ya es señal de que algo lleva
 * tiempo sin poder subir, sin ser una alarma.
 */
export const UMBRAL_SIN_SYNC_MS = 24 * 60 * 60 * 1000;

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

export const useNubeStore = defineStore('nube', () => {
  const sesionCorreo = ref<string | null>(null);
  /**
   * ¿Ya se comprobó si hay sesión guardada? Arranca en true solo si NO
   * hay sesión guardada en el teléfono (lectura local, sin red): sin
   * nada guardado, «Sin sesión» es verdad desde el primer pintado. Con
   * sesión guardada arranca en false y el estado es
   * 'comprobando-sesion' hasta que `restaurarSesion`/`setSesion` la
   * resuelven: nunca «Sin sesión» falso mientras se restaura (bug de
   * Alain 2026-12-23: el indicador decía «Sin sesión» hasta tocarlo,
   * porque la restauración esperaba a la primera vuelta de fondo).
   */
  const sesionComprobada = ref(!haySesionNubeGuardada());
  /**
   * Correo de la sesión guardada en el teléfono, leído en local al
   * crear el store (sin red): con él y la última sincronización
   * guardada, el indicador resuelve al instante («Al día · hoy
   * HH:MM») sin esperar a restaurar la sesión contra Supabase. No
   * habilita sincronizar: eso sigue exigiendo `sesionCorreo`
   * validado por `restaurarSesion`.
   */
  const sesionGuardadaCorreo = ref<string | null>(correoSesionGuardada());
  /** La sesión no se pudo comprobar (sin red): no es «sin sesión», se reintenta. */
  const sesionPendiente = ref(false);
  /** Cómo se entró a esta sesión: 'google' o 'correo' (null = sin sesión). */
  const sesionMetodo = ref<MetodoSesionNube | null>(null);
  /** ¿Puede esta sesión crear una tienda? Solo quien entró con Google. */
  const puedeCrearTienda = computed(() => sesionMetodo.value === 'google');
  /** Elección «Crear mi tienda / Unirme a una tienda» (D11) con la sesión actual. */
  const eleccionTienda = ref<EleccionTienda | null>(null);
  const sincronizando = ref(false);
  /** Última vuelta COMPLETA (sin rechazados ni cuarentena): es la marca de copia fuera. */
  const ultimaSync = ref<string | null>(null);
  /**
   * Última vuelta PARCIAL: terminó, pero con filas rechazadas o en
   * cuarentena que no subieron. No cuenta como copia fuera completa
   * ni actualiza `ultimaSyncNube`; se guarda aparte para poder decir
   * «sincronizó a medias» sin mentir en Ajustes ni en el recordatorio.
   */
  const ultimaSyncParcial = ref<string | null>(null);
  /**
   * Ventas de este teléfono que aún no subieron a la nube (Lote A5,
   * requisito de Alain 2026-12-07: «N ventas en cola, se pasarán solas»).
   * La lee el indicador del header y «Nube y cuenta». Se refresca al
   * arrancar, al abrir el panel, tras cada vuelta de sync y al cobrar
   * una venta (ver `useCobro`): sin internet la vuelta de fondo no corre
   * y el contador se quedaría viejo justo cuando más importa.
   */
  const ventasEnCola = ref(0);
  /**
   * Pendientes de revisión de sync (cuarentena + descartes sin revisar):
   * el conteo para el badge persistente. Antes solo se veía abriendo el
   * panel; ahora el estado vive aquí y la UI lo pinta donde toque
   * (badge solo si `totalParaBadge > 0`). Se refresca al arrancar
   * (`cargarUltimaSync`), tras cada vuelta de sync y bajo demanda con
   * `actualizarPendientesRevision()` (p. ej. tras restaurar un descarte).
   */
  const pendientesRevision = ref<EstadoPendientesRevision>({ ...SIN_PENDIENTES_REVISION });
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

  const {
    vueltaFondo,
    despertarSiCola,
    iniciarSyncFondo,
    detenerSyncFondo,
    iniciarTiempoReal,
    asegurarTiempoReal,
    detenerTiempoReal,
    reintentarTiempoReal,
  } = crearSyncFondo({
    syncPausada,
    sesionCorreo,
    medirRelojSiToca,
    restaurarSesion,
    marcarSesionPendiente,
    sincronizarAhora,
    // Con ventas en cola la cadena de fondo nunca se espacia,
    // aunque el tiempo real esté sano (oleada batería/sync).
    hayCola: () => ventasEnCola.value > 0,
    estadoTiempoReal,
    ultimoEventoTiempoReal,
    sincronizando,
  });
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
   * Caché de la comprobación de membresía (z16 frente 32): cada vuelta
   * de sync pagaba `auth.getUser()` + rpc `mi_tienda` (2 peticiones
   * cada 45 s en reposo, además del latido y la vuelta misma). Solo se
   * cachea el «no es otra tienda» definitivo de la sesión actual
   * durante 15 min, y el «sí es otra» nunca se cachea, para que salir
   * de esa tienda desbloquee en la siguiente vuelta. Cambiar de cuenta
   * invalida por la clave (correo). Sin sesión no hay caché.
   *
   * Revisión P1 (7.10.0): la caché NO puede debilitar el fail-closed
   * de mezcla de tiendas. Si hay cambios locales en cola de subida
   * (o aún no hay cursor: la primera subida manda todo), la caché no
   * se usa y se comprueba contra el servidor antes de subir nada: si
   * la membresía cambió fuera en esos 15 min, la vuelta se bloquea
   * en vez de subir los datos de esta tienda a la otra. Sin cola, la
   * vuelta es de bajada/reposo y la caché ahorra las 2 peticiones.
   * Si no se puede saber si hay cola, tampoco se usa (fail-closed).
   */
  const MEMBRESIA_CACHE_MS = 15 * 60 * 1000;
  let membresiaCache: { correo: string; hastaMs: number } | null = null;
  let comprobacionMembresiaEnCurso: { correo: string | null; promesa: Promise<boolean> } | null = null;

  /** ¿Hay cambios locales sin subir? Sin cursor, todo está en cola. */
  async function hayCambiosEnCola(): Promise<boolean> {
    try {
      const guardado = (await db.syncMeta.get(CLAVE_ENVIADO))?.value;
      if (typeof guardado !== 'number') return true;
      const n = await db.cambios
        .where('id')
        .above(guardado)
        .filter((c) => c.origen !== 'nube')
        .count();
      return n > 0;
    } catch (e) {
      Log.warn('nube: no se pudo saber si hay cambios en cola; se comprueba la membresía sin caché', e);
      return true;
    }
  }

  /**
   * Una comprobación contra el servidor para `correo`. Si la cuenta
   * cambió mientras esperaba la red, el resultado es de la cuenta
   * vieja: se devuelve a quien lo pidió pero NO se aplica al estado
   * ni a la caché de la cuenta nueva (carrera P1: antes el dedupe
   * compartía la promesa entre cuentas y el resultado viejo pisaba
   * el aviso —y el fail-closed— de la nueva).
   */
  async function ejecutarComprobacionMembresia(
    correo: string | null,
    clienteSupabase?: SupabaseClient
  ): Promise<boolean> {
    const sigueVigente = () => sesionCorreo.value === correo;
    try {
      const s = clienteSupabase ?? (await supabase());
      const { data: usuario } = await s.auth.getUser();
      const uid = usuario?.user?.id;
      if (!uid) {
        if (sigueVigente()) miembroOtraTienda.value = false;
        return false;
      }
      const { data, error } = await conTimeout(s.rpc('mi_tienda'), 15_000, 'nube: mi_tienda');
      if (error) {
        if (sigueVigente()) miembroOtraTienda.value = false;
        return false;
      }
      const esOtra = typeof data === 'string' && data.length > 0 && data !== uid;
      if (sigueVigente()) {
        miembroOtraTienda.value = esOtra;
        if (!esOtra && correo) membresiaCache = { correo, hastaMs: Date.now() + MEMBRESIA_CACHE_MS };
        else membresiaCache = null;
      }
      return esOtra;
    } catch (e) {
      Log.warn('nube: no se pudo comprobar si la cuenta es miembro de otra tienda', e);
      if (sigueVigente()) miembroOtraTienda.value = false;
      return false;
    }
  }

  /**
   * Comprueba si la sesión actual es miembro de otra tienda: la tienda
   * del servidor (`mi_tienda()`) difiere del propio uid de la cuenta.
   * Devuelve el resultado y lo deja en `miembroOtraTienda`.
   */
  async function comprobarMiembroOtraTienda(clienteSupabase?: SupabaseClient): Promise<boolean> {
    for (;;) {
      const correo = sesionCorreo.value;
      if (correo && membresiaCache?.correo === correo && Date.now() < membresiaCache.hastaMs) {
        if (!(await hayCambiosEnCola())) {
          if (sesionCorreo.value !== correo) {
            if (clienteSupabase) return false;
            continue;
          }
          miembroOtraTienda.value = false;
          return false;
        }
        if (sesionCorreo.value !== correo) {
          if (clienteSupabase) return false;
          continue;
        }
        // Hay cola: no se usa la caché, se comprueba de verdad abajo.
      }
      // setSesion y la vuelta de sync pueden pedirla a la vez: una sola
      // comprobación en vuelo, pero SOLO para la misma cuenta. Si la
      // que vuela es de otra cuenta se espera a que acabe (sin aplicar
      // su resultado) y se comprueba la actual.
      const enCurso = comprobacionMembresiaEnCurso;
      if (enCurso) {
        const resultado = await enCurso.promesa;
        if (sesionCorreo.value !== correo) {
          if (clienteSupabase) return resultado;
          continue;
        }
        if (enCurso.correo === correo) return resultado;
        continue;
      }
      const enCursoNuevo: { correo: string | null; promesa: Promise<boolean> } = {
        correo,
        promesa: ejecutarComprobacionMembresia(correo, clienteSupabase).finally(() => {
          if (comprobacionMembresiaEnCurso === enCursoNuevo) comprobacionMembresiaEnCurso = null;
        }),
      };
      const promesa = enCursoNuevo.promesa;
      comprobacionMembresiaEnCurso = enCursoNuevo;
      const resultado = await promesa;
      if (sesionCorreo.value !== correo && !clienteSupabase) continue;
      return resultado;
    }
  }

  // Reloj reactivo por minuto (pieza 11, frente 29): «hoy» tiene que
  // volverse «ayer» y «Al día» tiene que caducar con la app abierta,
  // sin esperar a la próxima vuelta. Un solo temporizador del store,
  // arrancado al cargar la última sync (arranque). En fondo no
  // despierta (z16 frente 35: en Capacitor el WebView puede seguir
  // corriendo temporizadores oculto); al volver a primer plano se
  // actualiza al momento, sin esperar al siguiente minuto.
  const ahoraMs = ref(Date.now());
  let temporizadorReloj: ReturnType<typeof setInterval> | null = null;
  function asegurarRelojReactivo() {
    ahoraMs.value = Date.now();
    if (temporizadorReloj) return;
    temporizadorReloj = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      ahoraMs.value = Date.now();
    }, 60_000);
    try {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'hidden') ahoraMs.value = Date.now();
      });
    } catch {
      // Sin documento (pruebas): el intervalo basta.
    }
  }

  /**
   * ¿Este teléfono diverge de la nube de forma conocida? Filas en
   * cuarentena (no subieron), filas bajadas inválidas sin aplicar o la
   * última vuelta parcial más reciente que la última completa. Con
   * divergencia el indicador NUNCA dice «Al día»: antes una vuelta
   * parcial no actualizaba `ultimaSync`, pero si la completa anterior
   * era reciente el estado seguía «al-dia» con datos sin subir.
   * Los descartes restaurables (versión que perdió y ganadora aplicada)
   * no cuentan: eso ya convergió, solo queda revisarlo (badge).
   */
  const diverge = computed(
    () =>
      pendientesRevision.value.cuarentena > 0 ||
      pendientesRevision.value.descartesInvalidos > 0 ||
      (!!ultimaSyncParcial.value && (!ultimaSync.value || ultimaSyncParcial.value > ultimaSync.value))
  );

  const estado = computed<EstadoSync>(() => {
    // Frente 29: la pausa tras restaurar manda sobre todo lo demás —
    // decir «Al día» o «Error» con la sync pausada es mentir sobre si
    // lo restaurado está fuera de este teléfono.
    if (syncPausada.value) return 'en-pausa';
    if (sincronizando.value) return 'sincronizando';
    if (ultimoError.value) return 'error';
    if (sesionPendiente.value) return 'sesion-pendiente';
    if (!sesionCorreo.value && !sesionGuardadaCorreo.value)
      return sesionComprobada.value ? 'sin-sesion' : 'comprobando-sesion';
    if (diverge.value) return 'parcial';
    if (!ultimaSync.value) return 'sin-sincronizar';
    return ahoraMs.value - new Date(ultimaSync.value).getTime() > UMBRAL_SIN_SYNC_MS ? 'sin-sincronizar' : 'al-dia';
  });

  /** Lee la última sync persistida (al arrancar, antes de la primera vuelta). */
  async function cargarUltimaSync() {
    asegurarRelojReactivo();
    try {
      const rec = await db.config.get('ultimaSyncNube');
      if (rec && typeof rec.value === 'string') ultimaSync.value = rec.value;
      const recParcial = await db.config.get('ultimaSyncParcialNube');
      if (recParcial && typeof recParcial.value === 'string') ultimaSyncParcial.value = recParcial.value;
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
    await actualizarPendientesRevision();
  }

  /** Recuenta las ventas en cola (best-effort: si falla, se queda el valor viejo). */
  async function actualizarVentasEnCola(): Promise<void> {
    try {
      ventasEnCola.value = await contarVentasEnCola({ db, seg: seguimiento });
      // Si apareció cola con la cadena espaciada (Realtime sano), se
      // acorta al ritmo de siempre: lo cobrado no espera 5 minutos.
      if (ventasEnCola.value > 0) despertarSiCola();
    } catch (e) {
      Log.warn('nube: no se pudo contar las ventas en cola', e);
    }
  }

  /** Relee cuarentena + descartes sin revisar (best-effort, como ventasEnCola). */
  async function actualizarPendientesRevision(): Promise<void> {
    try {
      pendientesRevision.value = await leerEstadoPendientesRevision();
    } catch (e) {
      Log.warn('nube: no se pudieron contar los pendientes de revisión', e);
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

  /**
   * Pausa la sync hasta que el usuario la reanude (P1-B): nube Y
   * canal persistente WiFi. Detener la red local aquí es la guarda
   * que vale también para el empuje automático del canal ya abierto
   * (no solo para iniciar/empujar a mano): con la pausa activa, lo
   * restaurado no pasa al otro teléfono por ningún camino.
   */
  async function pausarSyncFondo(): Promise<void> {
    syncPausada.value = true;
    try {
      const { useRedTiendaStore } = await import('./useRedTiendaStore');
      useRedTiendaStore().detener();
    } catch {
      // Sin red local cargada no hay canal que detener; las guardas
      // de iniciar/empujar consultan syncPausada al abrirlo.
    }
    try {
      await P(db.config, { key: CLAVE_SYNC_PAUSADA, value: true });
    } catch (e) {
      Log.warn('nube: no se pudo persistir la pausa de sync', e);
    }
  }

  /** Reanuda la sync tras una pausa: nube y canal WiFi vuelven. */
  async function reanudarSyncFondo(): Promise<void> {
    syncPausada.value = false;
    try {
      await P(db.config, { key: CLAVE_SYNC_PAUSADA, value: false });
    } catch (e) {
      Log.warn('nube: no se pudo persistir la reanudación de sync', e);
    }
    void vueltaFondo({ forzar: true });
    try {
      const { useRedTiendaStore } = await import('./useRedTiendaStore');
      void useRedTiendaStore().iniciar();
    } catch {
      // La red local se reabre al arrancar o desde SyncWifi.
    }
  }

  /** Correo de la sesión guardada al crear el store (arranque): ver `asegurarCursoresDeCuenta`. */
  const cuentaGuardadaAlArrancar = sesionGuardadaCorreo.value;
  /** Reset de cursores en curso por cambio de cuenta: la vuelta lo espera antes de correr. */
  let resetCursoresPendiente: Promise<void> | null = null;

  /**
   * Borra TODOS los cursores de nube (bajada, subida, reanudación del
   * estado completo y cuarentena), marca `correo` como dueña de los
   * próximos y olvida las marcas de última sync: son de la cuenta
   * anterior y decir «Al día» de la nueva antes de su primera vuelta
   * sería mentir. Re-subir/re-bajar desde cero es idempotente.
   */
  async function resetearCursoresNube(correo: string): Promise<void> {
    await db.syncMeta.bulkDelete([
      CLAVE_TIRADO,
      CLAVE_ENVIADO,
      CLAVE_ESTADO_COMPLETO,
      CLAVE_CUARENTENA,
      CLAVE_REBAJADA_PENDIENTE,
    ]);
    await db.syncMeta.put({ clave: CLAVE_CUENTA_CURSORS, value: correo });
    ultimaSync.value = null;
    ultimaSyncParcial.value = null;
    await Promise.all([
      db.config.delete('ultimaSyncNube').catch(() => undefined),
      db.config.delete('ultimaSyncParcialNube').catch(() => undefined),
    ]);
    await actualizarVentasEnCola();
    await actualizarPendientesRevision();
  }

  /**
   * Antes de cada vuelta: los cursores guardados tienen que ser de
   * ESTA cuenta. La marca `CLAVE_CUENTA_CURSORS` lo dice; si es de otra
   * cuenta (se entró con otra tras cerrar sesión, caducar la sesión o
   * reiniciar la app, caminos donde `setSesion` no veía la cuenta
   * anterior en memoria), se resetean antes de sincronizar. Sin marca
   * (instalación anterior a la marca) solo se adoptan si la cuenta es
   * la de la sesión guardada al arrancar — esos cursores nacieron con
   * ella —; en cualquier otro caso no se puede probar de quién son y
   * se resetean: heredarlos perdería filas en silencio, resetear solo
   * cuesta una vuelta completa idempotente.
   */
  async function asegurarCursoresDeCuenta(correo: string): Promise<void> {
    if (resetCursoresPendiente) await resetCursoresPendiente;
    const duena = (await db.syncMeta.get(CLAVE_CUENTA_CURSORS))?.value;
    if (duena === correo) return;
    if (!duena && correo === cuentaGuardadaAlArrancar) {
      await db.syncMeta.put({ clave: CLAVE_CUENTA_CURSORS, value: correo });
      return;
    }
    await resetearCursoresNube(correo);
  }

  /**
   * Fija la sesión de nube. El `metodo` (cómo se entró) solo se cambia
   * cuando se pasa explícito: `restaurarSesion` no lo pasa y conserva
   * el persistido en `cargarUltimaSync`. Al cerrar sesión se borran
   * método y elección (pertenecen a la cuenta, no al teléfono).
   *
   * Si la cuenta CAMBIA (había otra sesión —en memoria o guardada en el
   * teléfono— y entra una distinta), los cursores de sync se resetean:
   * son de la tienda anterior y con ellos la tienda nueva perdería
   * filas (la bajada retomaría donde quedó la anterior y la subida
   * creería enviado lo que no se envió). El reset ya no es
   * fire-and-forget suelto: queda en `resetCursoresPendiente` y la
   * próxima vuelta lo espera (antes una vuelta inmediata podía correr
   * con los cursores viejos si el borrado aún no había aterrizado).
   * Y si el cambio no se ve aquí (sesión caducada, app reiniciada),
   * `asegurarCursoresDeCuenta` lo caza antes de sincronizar por la
   * marca de cuenta dueña de los cursores.
   */
  function setSesion(correo: string | null, metodo?: MetodoSesionNube) {
    sesionComprobada.value = true;
    const anterior = sesionCorreo.value ?? sesionGuardadaCorreo.value;
    // Cerrar sesión o cambiar de cuenta invalida la caché de membresía:
    // al volver a entrar se comprueba de nuevo contra el servidor.
    if (correo !== anterior) {
      membresiaCache = null;
      miembroOtraTienda.value = false;
    }
    sesionCorreo.value = correo;
    sesionGuardadaCorreo.value = correo;
    if (correo && anterior && correo !== anterior) {
      // Cambio de cuenta: cursores obsoletos (todos, no solo dos).
      resetCursoresPendiente = resetearCursoresNube(correo)
        .catch((e) => Log.warn('nube: no se pudieron resetear los cursores al cambiar de cuenta', e))
        .finally(() => {
          resetCursoresPendiente = null;
        });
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

  /**
   * Cierra una vuelta que terminó sin lanzar. Con `parcial` (hubo
   * rechazados o filas en cuarentena) NO se actualiza la marca de
   * copia fuera (`ultimaSync`/`ultimaSyncNube`): parte de los datos
   * no subió y decir «copia fuera reciente» sería falso. Se deja la
   * marca parcial aparte y el badge de pendientes sigue contando la
   * cuarentena. La vuelta en sí no es un error: no se marca error.
   */
  async function marcarExito(opciones: { parcial?: boolean } = {}) {
    const ahora = new Date().toISOString();
    ultimoError.value = null;
    sincronizando.value = false;
    // Una vuelta que termina rearma el aviso de fondo (P1-B): el
    // próximo fallo vuelve a avisar una vez.
    avisoFondoMostrado = false;
    try {
      if (opciones.parcial) {
        ultimaSyncParcial.value = ahora;
        await P(db.config, { key: 'ultimaSyncParcialNube', value: ahora });
      } else {
        ultimaSync.value = ahora;
        await P(db.config, { key: 'ultimaSyncNube', value: ahora });
      }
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
  /**
   * Sin red o sin latido con sesión guardada (ronda 2): el estado deja
   * de ser «Comprobando sesión…» y pasa a sesión pendiente
   * («Reconectando…»). La sesión guardada no se toca ni se cierra; la
   * próxima vuelta con conexión la restaura y limpia el pendiente
   * (`setSesion`). En el panel, pendiente ya muestra «Entrar» como
   * salida, así que nada queda oculto para siempre.
   */
  function marcarSesionPendiente() {
    if (!sesionCorreo.value && haySesionNubeGuardada()) sesionPendiente.value = true;
  }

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
    opciones: { origen?: 'fondo' | 'manual'; cliente?: ClienteNube | undefined } = {}
  ): Promise<boolean> {
    const origen = opciones.origen ?? 'manual';
    // Frente 29 (crítica): guarda de pausa DENTRO de la única puerta.
    // Antes solo la sync de fondo la comprobaba y abrir el panel (vuelta
    // al montar, volver a primer plano, botón manual, login) saltaba la
    // pausa tras restaurar: la nube espejo se mezclaba con lo restaurado
    // o borraba fuera lo que la copia no traía. Con la pausa activa no
    // corre ninguna vuelta de ningún origen; reanudar es la única salida.
    // No es un error: no se marca ultimoError ni se avisa de conexión.
    if (syncPausada.value) return false;
    // Multi-tienda: una tienda que no es la principal no tiene nube
    // hasta que el servidor distinga tiendas (migración 0010 aplicada
    // y verificada). No es un fallo de conexión ni se reintenta como
    // tal: el panel y el indicador dicen el motivo llano y ninguna
    // vuelta (manual, fondo o tiempo real) toca la red. La principal
    // no pasa por aquí. `sincronizarNube` repite el cerrojo por si
    // algún camino lo llama directo.
    const bloqueoTienda = motivoBloqueoNubeTienda();
    if (bloqueoTienda) {
      marcarError(bloqueoTienda);
      return false;
    }
    // Pieza 13: borrando todo (o borrado pendiente tras apagón) no corre
    // ninguna vuelta: repoblaría lo que se está borrando.
    if (estaBorrandoTodo()) return false;
    if (sincronizando.value || !sesionCorreo.value) return false;
    // El indicador dice «Sincronizando…» desde el primer momento: la
    // comprobación de membresía de abajo también es red y puede tardar.
    marcarInicio();
    const correoInicio = sesionCorreo.value;
    // Fail-closed (#27): si esta cuenta es miembro de OTRA tienda y no
    // hay sesión de empleado legítima en este teléfono, sincronizar
    // subiría los datos de esta tienda bajo el uid ajeno. Antes solo
    // se avisaba; ahora la vuelta no corre hasta salir de esa tienda
    // o entrar con otra cuenta. Con sesión de empleado activa, ser
    // miembro es lo normal y la sync sigue.
    if (!opciones.cliente) await comprobarMiembroOtraTienda();
    // La cuenta cambió mientras se comprobaba: esta vuelta era de la
    // cuenta vieja y no debe correr con la nueva sin su propia
    // comprobación (la nueva sesión dispara su vuelta al entrar).
    if (sesionCorreo.value !== correoInicio) {
      sincronizando.value = false;
      return false;
    }
    if (miembroOtraTienda.value) {
      let hayEmpleado = false;
      try {
        const { useEmpleadoStore } = await import('./useEmpleadoStore');
        hayEmpleado = useEmpleadoStore().haySesionEmpleado;
      } catch {
        hayEmpleado = false;
      }
      if (!hayEmpleado) {
        marcarError(
          'Esta cuenta pertenece a otra tienda: la sincronización está bloqueada para no mezclar datos. Sal de esa tienda o entra con otra cuenta desde «Nube y cuenta».'
        );
        return false;
      }
    }
    try {
      // Cursores heredados de otra cuenta: se resetean ANTES de la
      // vuelta, sea cual sea el camino por el que se entró (ver
      // `asegurarCursoresDeCuenta`). Sin esto la vuelta corría con
      // cursores ajenos y divergía creyendo estar al día.
      await asegurarCursoresDeCuenta(sesionCorreo.value);
      if (sesionCorreo.value !== correoInicio) {
        sincronizando.value = false;
        return false;
      }
      const cliente = opciones.cliente ?? clienteNubeDe(await supabase());
      const r = await sincronizarNube({ db, seg: seguimiento }, cliente);
      // Recarga selectiva (oleada batería/sync): solo las tablas que
      // la bajada tocó; pull sin cambios no recarga nada y el
      // historial dormido se invalida sin materializarlo.
      if (r.tablas.length) await recargarTrasSync(r.tablas, r.refs);
      // Vuelta parcial: rechazados/cuarentena = datos que no subieron;
      // inválidos bajados = datos de la nube que no se aplicaron. En
      // ambos casos este teléfono diverge: no cuenta como copia fuera
      // completa (ver marcarExito) ni el indicador dice «Al día».
      const parcial = r.rechazados > 0 || r.enCuarentena > 0 || r.invalidos > 0;
      await marcarExito({ parcial });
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
      await actualizarPendientesRevision();
      // W-P3: con la vuelta ya hecha y conexión confirmada, medir el reloj.
      void medirRelojSiToca();
      ultimoResumen.value = `${r.enviado} enviados · ${r.aplicados} recibidos${r.rechazados ? ` · ${r.rechazados} sin subir a la nube` : ''}${r.perdidas ? ` · ${r.perdidas} ${r.perdidas === 1 ? 'versión perdió' : 'versiones perdieron'} contra la nube y se bajó la ganadora` : ''}${r.invalidos ? ` · ${r.invalidos} ${r.invalidos === 1 ? 'fila inválida sin aplicar' : 'filas inválidas sin aplicar'}` : ''}${r.descartes ? ` · ${r.descartes} guardados en versiones que perdieron` : ''}${r.avisos.length ? ` · ${r.avisos.length} ${r.avisos.length === 1 ? 'aviso' : 'avisos'} de sincronización` : ''}${parcial ? ' · copia en la nube incompleta: no cuenta como copia fuera completa hasta que suba todo' : ''}`;
      // W-E2/W-E3: los avisos del motor no pueden quedarse solo en el
      // resumen del panel (que está cerrado): toast visible con el
      // primero, como el aviso de fallo de fondo de arriba.
      if (r.avisos.length) {
        toastMsg(r.avisos[0] + (r.avisos.length > 1 ? ` (y ${r.avisos.length - 1} más)` : ''), TOAST.WARN);
      }
      // OTA sin servicio permanente: cada sincronización con la app
      // abierta es una ocasión de comprobar actualizaciones (con
      // freno de 15 min dentro; en web no hace nada).
      void import('../sync/ota')
        .then((ota) => ota.comprobarEnSegundoPlano({ disparador: 'sincronizacion' }))
        .catch(() => undefined);
      return true;
    } catch (e) {
      const msg = 'No se pudo sincronizar con la nube. Revisa la conexión a internet.';
      marcarError(msg);
      Log.error('nube: vuelta de sync fallida', e);
      await actualizarVentasEnCola();
      await actualizarPendientesRevision();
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
  async function sincronizarPorCamino(): Promise<'local' | 'nube' | 'sin-conexion' | 'error'> {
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
    return (await sincronizarAhora({ origen: 'manual' })) ? 'nube' : 'error';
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

  return {
    sesionCorreo,
    sesionGuardadaCorreo,
    sesionComprobada,
    sesionPendiente,
    sesionMetodo,
    puedeCrearTienda,
    eleccionTienda,
    elegirTienda,
    entrarConCorreo,
    sincronizando,
    ahoraMs,
    ultimaSync,
    ultimaSyncParcial,
    ventasEnCola,
    actualizarVentasEnCola,
    pendientesRevision,
    actualizarPendientesRevision,
    ultimoError,
    ultimoResumen,
    syncPausada,
    desfaseRelojMs,
    avisoReloj,
    medirRelojSiToca,
    miembroOtraTienda,
    comprobarMiembroOtraTienda,
    diverge,
    estado,
    cargarUltimaSync,
    setSesion,
    marcarInicio,
    marcarExito,
    marcarError,
    restaurarSesion,
    marcarSesionPendiente,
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
