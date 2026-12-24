/**
 * «Borrar todo de este teléfono» (oleada 1, pieza 13; frente 26).
 *
 * Antes «Borrar todos los datos» solo vaciaba Dexie: la sesión de nube
 * (`tp-nube-sesion`) quedaba viva, los cursores caían con el resto y la
 * siguiente vuelta de sync REPOBLABA la tienda entera desde la nube;
 * las copias de la carpeta quedaban restaurables sin decirlo. El texto
 * prometía «permanente» y no borraba.
 *
 * Orden pensado para apagón y sin red (frente 26):
 *  1. Bandera reanudable `tp-borrado-en-curso` ANTES de tocar nada: si
 *     se va la luz a mitad, el arranque la detecta y termina el borrado
 *     antes de que la sync arranque. Todo es idempotente.
 *  2. Sesión local cerrada SIN red: se borran las claves de sesión de
 *     localStorage. El `signOut` remoto se intenta en segundo plano con
 *     tiempo límite y su fallo no bloquea ni revierte el borrado (sin
 *     conexión también se puede borrar). La tienda EN LA NUBE no se
 *     borra: si se vuelve a entrar con la cuenta, vuelve a bajar; el
 *     diálogo lo dice.
 *  3. Todas las tablas Dexie en una transacción, sin registrar cambios
 *     (no nacen lápidas de un borrado local).
 *  4. Purga de claves locales propias (lista blanca en un solo sitio).
 *  5. Copias automáticas solo si se eligió borrarlas: por defecto se
 *     conservan (pueden ser la única copia) y con ellas la clave del
 *     dispositivo y la sal del PIN, sin las que no se podrían abrir.
 *     En web la «carpeta» vive en `db.config` (`backupsWeb`): conservar
 *     es rescatar esa entrada (y el snapshot `backupAuto`) del vaciado.
 *
 * Quien llama (useBackupStore) para antes la sync de fondo, el tiempo
 * real, la red local y el intervalo de respaldo, y espera a que una
 * vuelta en curso termine; aun así la bandera se mantiene hasta el
 * reinicio en ese flujo, así cualquier escritura tardía se vuelve a
 * borrar al arrancar, antes de sincronizar.
 */
import { db, seguimiento, type RegistroConfig } from '../db';
import { BackupFolder, KEY_LISTA_WEB } from './backupFolder';
import { Storage } from './storage';
import { olvidarClaveDispositivo, olvidarClaveSesionPin } from './claveRespaldo';
import { Log } from './logger';
import {
  CLAVES_LOCALES_POR_TIENDA,
  PREFIJOS_LOCALES_POR_TIENDA,
  claveLocal,
  esClavePrefijoDeTienda,
  tiendaActiva,
} from './registroTiendas';

/** Bandera reanudable: existe = hay un borrado total sin terminar. */
export const CLAVE_BORRADO_EN_CURSO = 'tp-borrado-en-curso';

let borrandoEnMemoria = false;

/** ¿Hay un borrado total en curso o pendiente de terminar al arrancar? */
export function estaBorrandoTodo(): boolean {
  if (borrandoEnMemoria) return true;
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(CLAVE_BORRADO_EN_CURSO) !== null;
  } catch {
    return false;
  }
}

/** Opciones guardadas en la bandera, o null si no hay borrado pendiente. */
export function borradoPendiente(): { borrarRespaldos: boolean } | null {
  try {
    const crudo = typeof localStorage !== 'undefined' ? localStorage.getItem(CLAVE_BORRADO_EN_CURSO) : null;
    if (!crudo) return null;
    const parsed = JSON.parse(crudo) as { borrarRespaldos?: unknown };
    return { borrarRespaldos: parsed.borrarRespaldos === true };
  } catch {
    // Bandera ilegible: sigue siendo un borrado pendiente; por defecto
    // se conservan las copias (nunca borrar la única copia por un parseo).
    return { borrarRespaldos: false };
  }
}

/**
 * Claves locales propias que caen con el borrado total. Lista blanca en
 * un solo sitio (frente 26): sesión de nube y de empleado, cuarentena,
 * pausa/elección/método de sync, bloqueos, emparejamientos WiFi,
 * carrito y venta en curso, logs y marcas de autosave. NO caen las
 * claves OTA (`ota-*`: estado de la app, no de la tienda) ni, si se
 * conservan las copias, la clave del dispositivo y la sal del PIN.
 */
export const CLAVES_LOCALES_BORRADO = [
  'carritoPro',
  'esperaPro',
  'esperaProAvisoCierre',
  'ventaEnCursoPro',
  'autosave_pendiente',
  'autosave_ultimoHash',
  'autosave_ultimaFecha',
  'tp-nube-sesion',
  'tp-nube-alta-empleado',
  'tp_nube_estado_auth',
  'tp-sesion-empleado',
  'tp-canal-persistente',
  'nube_cuarentena',
  'syncPausada',
  'eleccionTienda',
  'metodoSesionNube',
  'tp_pin_bloqueo',
  'tp_clave_respaldo_bloqueo',
  'tp_fallos_auth_v1',
  'tp-equipo-invitaciones',
  'tp-equipo-cortes-pendientes',
  'tp-revocacion-registro',
  'resubidaTrasAprobacion',
  'equipo_resubida_pendiente',
  'avisoEspacioFecha',
  'tp_dispositivo',
  // P2-5 (revisión oleada 1): el marcador «hubo datos» también cae,
  // o al recargar tras el borrado intencional salta el aviso de
  // «tus datos parecen haberse perdido». En la purga cubre también
  // el camino reanudado tras apagón (terminarBorradoPendiente).
  'tiendaProHuboDatos',
] as const;

/** Prefijos de claves propias con sufijo variable (logs, bloqueos por usuario). */
export const PREFIJOS_LOCALES_BORRADO = [
  'log_',
  'tp-empleado-bloqueo:',
  // Diario de intención (tanda 4): intenciones de la tienda borrada
  // no deben reconciliarse contra la tienda nueva.
  'intencionPro:',
] as const;

/** Claves que abren las copias conservadas: solo caen si las copias caen. */
const CLAVES_DE_COPIAS = ['autosave_clave_dispositivo', 'autosave_salt_pin'] as const;

/**
 * Tienda de esta carga: el borrado vacía la base abierta, así que
 * purga las claves locales de ESA tienda (con sufijo fuera de la
 * principal) y las globales del teléfono. Las claves de las demás
 * tiendas no caen: sus bases tampoco se tocan aquí.
 */
const ID_TIENDA_BORRADO = tiendaActiva().id;

function purgarClavesLocales(conservarCopias: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    for (const k of CLAVES_LOCALES_BORRADO) {
      const porTienda = (CLAVES_LOCALES_POR_TIENDA as readonly string[]).includes(k);
      localStorage.removeItem(porTienda ? claveLocal(k, ID_TIENDA_BORRADO) : k);
    }
    if (!conservarCopias) for (const k of CLAVES_DE_COPIAS) localStorage.removeItem(k);
    const aBorrar: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      // Logs: del teléfono, caen todos. Diario/bloqueos con prefijo:
      // solo los de la tienda que se está borrando.
      if (k.startsWith('log_') || esClavePrefijoDeTienda(k, PREFIJOS_LOCALES_POR_TIENDA, ID_TIENDA_BORRADO)) {
        aBorrar.push(k);
      }
    }
    for (const k of aBorrar) localStorage.removeItem(k);
  } catch (e) {
    Log.warn('borradoTotal: no se pudieron purgar todas las claves locales', e);
  }
}

/**
 * Vacía TODAS las tablas Dexie del esquema vigente en una transacción,
 * sin registrar cambios. `conservar` rescata entradas de `db.config`
 * (las copias web/snapshot cuando se elige conservarlas).
 *
 * P1-2 (revisión oleada 1): el rescate (leer, vaciar y re-insertar)
 * va DENTRO de la misma transacción. Antes se re-insertaba fuera:
 * un apagón entre el `clear()` y el re-`put` perdía las copias que
 * se había elegido conservar, sin dejar rastro. Dentro, la
 * transacción de IndexedDB es atómica: o queda todo vaciado con las
 * copias de vuelta, o no se toca nada y la bandera reanudable
 * repite el borrado al arrancar.
 */
export async function limpiarTodasLasTablas(conservar: string[] = []): Promise<void> {
  const tables = db.tables.map((t) => t.name);
  await seguimiento.sinRegistrar(() =>
    db.transaction('rw', tables, async () => {
      const rescatadas: RegistroConfig[] = [];
      for (const key of conservar) {
        const rec = await db.config.get(key);
        if (rec) rescatadas.push(rec);
      }
      for (const t of tables) await db.table(t).clear();
      if (rescatadas.length) await db.config.bulkPut(rescatadas);
    })
  );
}

export interface OpcionesBorradoTotal {
  /** Borrar también las copias automáticas. Por defecto NO: se conservan. */
  borrarRespaldos?: boolean;
  /**
   * Mantener la bandera hasta el reinicio (flujo de Ajustes, que recarga
   * al terminar): el arranque repite el borrado idempotente y la quita,
   * así una escritura tardía de una vuelta en curso no repuebla nada.
   */
  mantenerBanderaHastaReinicio?: boolean;
  /** Solo tests: sustituye el intento de signOut remoto. */
  signOutRemoto?: () => Promise<void>;
  /** Solo tests: no intentar el signOut remoto real. */
  sinSignOutRemoto?: boolean;
}

export interface ResultadoBorradoTotal {
  /** Había sesión de nube guardada (se cerró en este teléfono). */
  habiaSesion: boolean;
  /** Copias automáticas borradas de la carpeta (0 si se conservaron). */
  copiasBorradas: number;
}

/** Intento de signOut remoto en segundo plano: nunca bloquea ni lanza. */
function intentarSignOutRemoto(opciones: OpcionesBorradoTotal): void {
  if (opciones.sinSignOutRemoto) return;
  const intento = opciones.signOutRemoto
    ? opciones.signOutRemoto()
    : import('../sync/nube').then(async ({ supabase }) => {
        const s = await supabase();
        await s.auth.signOut();
      });
  // Tiempo límite: sin red el intento se abandona; la sesión del
  // servidor caduca sola y la tienda en la nube no se toca.
  void Promise.race([intento, new Promise((r) => setTimeout(r, 3000))]).catch((e) => {
    Log.warn('borradoTotal: signOut remoto no completó (se sigue borrando en local)', e);
  });
}

/**
 * Borra todo lo de la tienda en este teléfono. Idempotente: repetirlo
 * (p. ej. al reanudar tras un apagón) no rompe nada. Si algo lanza, la
 * bandera queda puesta y el arranque lo reintenta antes de sincronizar.
 */
export async function borrarTodoDelTelefono(opciones: OpcionesBorradoTotal = {}): Promise<ResultadoBorradoTotal> {
  const borrarRespaldos = opciones.borrarRespaldos === true;
  borrandoEnMemoria = true;
  let habiaSesion = false;
  try {
    habiaSesion =
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(claveLocal('tp-nube-sesion', ID_TIENDA_BORRADO)) !== null;
    // 1) Bandera reanudable antes de tocar nada.
    try {
      localStorage.setItem(CLAVE_BORRADO_EN_CURSO, JSON.stringify({ borrarRespaldos }));
    } catch {
      /* sin localStorage: la bandera en memoria sigue protegiendo la sesión */
    }
    // 2) Sesión local cerrada sin red; signOut remoto solo en segundo plano.
    if (habiaSesion) intentarSignOutRemoto(opciones);
    purgarClavesLocales(!borrarRespaldos);
    olvidarClaveSesionPin();
    // En web la lista de copias vive en db.config: contarlas antes de
    // vaciar la base o el conteo de borradas saldría 0.
    const copiasAntes = borrarRespaldos
      ? await BackupFolder.listar()
          .then((l) => l.length)
          .catch(() => 0)
      : 0;
    // 3) Base vacía; copias web/snapshot rescatadas solo si se conservan.
    await limpiarTodasLasTablas(
      borrarRespaldos ? [] : [KEY_LISTA_WEB ?? 'backupsWeb', 'backupAuto', 'preImportBackup']
    );
    // 4) Carpeta de copias y claves que las abren, solo si se eligió.
    let copiasBorradas = 0;
    if (borrarRespaldos) {
      copiasBorradas = Math.max(copiasAntes, await BackupFolder.borrarTodo());
      // En web borrar la carpeta deja la entrada vacía en db.config.
      await db.config.delete(KEY_LISTA_WEB ?? 'backupsWeb').catch(() => undefined);
      await olvidarClaveDispositivo().catch(() => undefined);
      await Storage.remove('autosave_salt_pin').catch(() => undefined);
    }
    await Storage.remove(claveLocal('autosave_ultimoHash', ID_TIENDA_BORRADO)).catch(() => undefined);
    await Storage.remove(claveLocal('autosave_ultimaFecha', ID_TIENDA_BORRADO)).catch(() => undefined);
    // 5) Bandera fuera (salvo flujo con recarga: la quita el arranque).
    if (!opciones.mantenerBanderaHastaReinicio) {
      try {
        localStorage.removeItem(CLAVE_BORRADO_EN_CURSO);
      } catch {
        /* sin localStorage */
      }
      borrandoEnMemoria = false;
    }
    return { habiaSesion, copiasBorradas };
  } catch (e) {
    // La bandera queda: el arranque termina el borrado antes de sync.
    Log.error('borradoTotal: borrado incompleto, queda pendiente para el arranque', e);
    throw e;
  }
}

/**
 * Al arrancar: si quedó un borrado a medias (apagón), terminarlo ANTES
 * de cargar datos o sincronizar. Devuelve true si había uno pendiente.
 * Lanza si no se pudo terminar (quien llama no debe arrancar la sync).
 */
export async function terminarBorradoPendiente(
  opciones: Pick<OpcionesBorradoTotal, 'signOutRemoto' | 'sinSignOutRemoto'> = {}
): Promise<boolean> {
  const pendiente = borradoPendiente();
  if (!pendiente) return false;
  await borrarTodoDelTelefono({ borrarRespaldos: pendiente.borrarRespaldos, ...opciones });
  return true;
}
