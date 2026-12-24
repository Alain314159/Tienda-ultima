/**
 * «Borrar todo de este teléfono» (oleada 1, pieza 13; frente 26;
 * alcance multi-tienda en la revisión 2026-12-24, P1-3).
 *
 * Antes «Borrar todos los datos» solo vaciaba Dexie: la sesión de nube
 * (`tp-nube-sesion`) quedaba viva, los cursores caían con el resto y la
 * siguiente vuelta de sync REPOBLABA la tienda entera desde la nube;
 * las copias de la carpeta quedaban restaurables sin decirlo. El texto
 * prometía «permanente» y no borraba.
 *
 * Alcance (multi-tienda): el diálogo elige borrar SOLO la tienda
 * cargada o TODAS las tiendas del teléfono, y el borrado hace
 * exactamente eso. Con alcance de una tienda no caen las bases, claves
 * locales, copias automáticas ni la clave del dispositivo de las
 * demás (la clave abre también sus copias). Con alcance de todas
 * caen todas las bases y claves por tienda, el registro vuelve a
 * solo la principal y, si se eligió borrar las copias, también la
 * clave del dispositivo y la sal del PIN. Con una sola tienda, ambos
 * alcances son el mismo borrado de siempre.
 *
 * Orden pensado para apagón y sin red (frente 26):
 *  1. Bandera reanudable `tp-borrado-en-curso` ANTES de tocar nada,
 *     con alcance y `tiendaId`: si se va la luz a mitad, el arranque
 *     la detecta y termina el borrado DE ESA tienda (o de todas)
 *     antes de que la sync arranque, aunque otra pestaña haya dejado
 *     otra tienda activa y esta carga abra en otra base. Todo es
 *     idempotente.
 *  2. Sesión local cerrada SIN red: se borran las claves de sesión de
 *     localStorage de las tiendas del alcance. El `signOut` remoto se
 *     intenta en segundo plano con tiempo límite y su fallo no
 *     bloquea ni revierte el borrado (sin conexión también se puede
 *     borrar); solo si la tienda cargada está en el alcance, porque
 *     el cliente de Supabase guarda la sesión de la cargada. La
 *     tienda EN LA NUBE no se borra: si se vuelve a entrar con la
 *     cuenta, vuelve a bajar; el diálogo lo dice.
 *  3. Todas las tablas Dexie de cada base del alcance en una
 *     transacción, sin registrar cambios (no nacen lápidas de un
 *     borrado local).
 *  4. Purga de claves locales propias (lista blanca en un solo sitio),
 *     por tienda del alcance; las globales del teléfono solo caen si
 *     caen todas las tiendas (la identidad del dispositivo la siguen
 *     usando las demás) o son diagnóstico/marcador sin dueño.
 *  5. Copias automáticas solo si se eligió borrarlas, y solo las del
 *     alcance: por defecto se conservan (pueden ser la única copia) y
 *     con ellas la clave del dispositivo y la sal del PIN, sin las
 *     que no se podrían abrir. En web la «carpeta» vive en el
 *     `config` de cada base (`backupsWeb`): conservar es rescatar esa
 *     entrada (y el snapshot `backupAuto`) del vaciado de cada una.
 *
 * Quien llama (useBackupStore) para antes la sync de fondo, el tiempo
 * real, la red local y el intervalo de respaldo, y espera a que una
 * vuelta en curso termine; aun así la bandera se mantiene hasta el
 * reinicio en ese flujo, así cualquier escritura tardía se vuelve a
 * borrar al arrancar, antes de sincronizar.
 */
import { db, seguimiento, TiendaProDB, type RegistroConfig } from '../db';
import { BackupFolder, KEY_LISTA_WEB, tiendaDeBackup } from './backupFolder';
import { Storage } from './storage';
import { esNativo } from './platform';
import { olvidarClaveDispositivo, olvidarClaveSesionPin } from './claveRespaldo';
import { Log } from './logger';
import {
  CLAVES_LOCALES_POR_TIENDA,
  ID_TIENDA_PRINCIPAL,
  NOMBRE_DB_PRINCIPAL,
  PREFIJOS_LOCALES_POR_TIENDA,
  claveLocal,
  esClavePrefijoDeTienda,
  esIdTiendaValido,
  guardarRegistro,
  leerRegistro,
  tiendaCargada,
  type TiendaRegistro,
} from './registroTiendas';

/** Bandera reanudable: existe = hay un borrado total sin terminar. */
export const CLAVE_BORRADO_EN_CURSO = 'tp-borrado-en-curso';

/** Alcance elegido en el diálogo: solo la tienda cargada o todas. */
export type AlcanceBorrado = 'tienda' | 'todas';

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
export interface BorradoPendiente {
  borrarRespaldos: boolean;
  alcance: AlcanceBorrado;
  /**
   * Tienda del borrado: la elegida con alcance `tienda`; con `todas`,
   * la cargada cuando se pidió. Una bandera vieja sin tiendaId (de
   * antes de multi-tienda, o de la 7.9.0) era de la tienda cargada
   * entonces, que al reanudar es esta misma carga en el caso normal.
   */
  tiendaId: string;
}

export function borradoPendiente(): BorradoPendiente | null {
  try {
    const crudo = typeof localStorage !== 'undefined' ? localStorage.getItem(CLAVE_BORRADO_EN_CURSO) : null;
    if (!crudo) return null;
    const parsed = JSON.parse(crudo) as { borrarRespaldos?: unknown; alcance?: unknown; tiendaId?: unknown };
    return {
      borrarRespaldos: parsed.borrarRespaldos === true,
      alcance: parsed.alcance === 'todas' ? 'todas' : 'tienda',
      tiendaId: esIdTiendaValido(parsed.tiendaId) ? parsed.tiendaId : tiendaCargada().id,
    };
  } catch {
    // Bandera ilegible: sigue siendo un borrado pendiente; por defecto
    // se conservan las copias (nunca borrar la única copia por un parseo)
    // y el alcance es la tienda cargada, como el borrado de siempre.
    return { borrarRespaldos: false, alcance: 'tienda', tiendaId: tiendaCargada().id };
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
 * Globales sin dueño de tienda que caen con cualquier alcance:
 * diagnóstico del teléfono y marcador de «hubo datos» (la tienda
 * borrada vacía no debe avisar «datos perdidos»; una tienda con datos
 * lo vuelve a registrar al cargar).
 */
const GLOBALES_SIEMPRE = ['avisoEspacioFecha', 'tiendaProHuboDatos'] as const;

/**
 * Claves exactas de la época de una sola tienda: hoy esos estados
 * viven en el `config` de cada base y la clave local exacta es resto
 * de la principal. Solo caen si la principal está en el alcance;
 * borrar una sucursal no toca los restos de la principal.
 */
const GLOBALES_PRINCIPAL = [
  'nube_cuarentena',
  'syncPausada',
  'eleccionTienda',
  'metodoSesionNube',
  'resubidaTrasAprobacion',
  'equipo_resubida_pendiente',
] as const;

/** Tiendas del alcance y si caen todas las del teléfono. */
function tiendasDelAlcance(
  alcance: AlcanceBorrado,
  tiendaId: string
): { tiendas: TiendaRegistro[]; caenTodas: boolean } {
  const registro = leerRegistro();
  const cargada = tiendaCargada();
  if (alcance === 'todas') {
    const tiendas = registro.tiendas.some((t) => t.id === cargada.id)
      ? registro.tiendas
      : [...registro.tiendas, cargada];
    return { tiendas, caenTodas: true };
  }
  const tienda =
    registro.tiendas.find((t) => t.id === tiendaId) ??
    (tiendaId === cargada.id
      ? cargada
      : {
          // La bandera apunta a una tienda que ya no está en el
          // registro (otra pestaña la eliminó): su base derivada se
          // vacía igual, sin tocar ninguna otra.
          id: tiendaId,
          nombre: tiendaId,
          dbNombre: tiendaId === ID_TIENDA_PRINCIPAL ? NOMBRE_DB_PRINCIPAL : `${NOMBRE_DB_PRINCIPAL}-${tiendaId}`,
          rol: 'independiente' as const,
          creadaEn: new Date().toISOString(),
        });
  return { tiendas: [tienda], caenTodas: registro.tiendas.length <= 1 };
}

function purgarClavesLocales(tiendas: TiendaRegistro[], caenTodas: boolean, borrarClaveCopias: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const ids = new Set(tiendas.map((t) => t.id));
    for (const k of CLAVES_LOCALES_BORRADO) {
      if ((CLAVES_LOCALES_POR_TIENDA as readonly string[]).includes(k)) {
        for (const id of ids) localStorage.removeItem(claveLocal(k, id));
      } else if ((GLOBALES_SIEMPRE as readonly string[]).includes(k)) {
        localStorage.removeItem(k);
      } else if ((GLOBALES_PRINCIPAL as readonly string[]).includes(k)) {
        if (ids.has(ID_TIENDA_PRINCIPAL)) localStorage.removeItem(k);
      } else if (k === 'tp_dispositivo') {
        // Identidad del teléfono: las tiendas que quedan la siguen
        // usando en sus cambios y cursores; solo cae si caen todas.
        if (caenTodas) localStorage.removeItem(k);
      }
    }
    if (borrarClaveCopias) for (const k of CLAVES_DE_COPIAS) localStorage.removeItem(k);
    const aBorrar: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      // Logs: del teléfono, caen todos. Diario/bloqueos con prefijo:
      // solo los de las tiendas del alcance.
      if (k.startsWith('log_') || tiendas.some((t) => esClavePrefijoDeTienda(k, PREFIJOS_LOCALES_POR_TIENDA, t.id))) {
        aBorrar.push(k);
      }
    }
    for (const k of aBorrar) localStorage.removeItem(k);
  } catch (e) {
    Log.warn('borradoTotal: no se pudieron purgar todas las claves locales', e);
  }
}

/**
 * Vacía TODAS las tablas de una base en una transacción, sin registrar
 * cambios. `conservar` rescata entradas de su `config` (las copias
 * web/snapshot cuando se elige conservarlas).
 *
 * P1-2 (revisión oleada 1): el rescate (leer, vaciar y re-insertar)
 * va DENTRO de la misma transacción. Antes se re-insertaba fuera:
 * un apagón entre el `clear()` y el re-`put` perdía las copias que
 * se había elegido conservar, sin dejar rastro. Dentro, la
 * transacción de IndexedDB es atómica: o queda todo vaciado con las
 * copias de vuelta, o no se toca nada y la bandera reanudable
 * repite el borrado al arrancar.
 */
async function limpiarTablasEnBase(base: TiendaProDB, conservar: string[]): Promise<void> {
  const tables = base.tables.map((t) => t.name);
  const vaciar = () =>
    base.transaction('rw', tables, async () => {
      const rescatadas: RegistroConfig[] = [];
      for (const key of conservar) {
        const rec = await base.config.get(key);
        if (rec) rescatadas.push(rec);
      }
      for (const t of tables) await base.table(t).clear();
      if (rescatadas.length) await base.config.bulkPut(rescatadas);
    });
  // La base cargada tiene el seguimiento instalado: sin registrar, o
  // nacerían lápidas de un borrado local. Una base abierta solo para
  // borrar no lleva seguimiento en esta instancia y no registra nada.
  if (base === db) await seguimiento.sinRegistrar(vaciar);
  else await vaciar();
}

/** Vacía la base cargada (ver `limpiarTablasEnBase`). */
export async function limpiarTodasLasTablas(conservar: string[] = []): Promise<void> {
  await limpiarTablasEnBase(db, conservar);
}

export interface OpcionesBorradoTotal {
  /** Borrar también las copias automáticas del alcance. Por defecto NO. */
  borrarRespaldos?: boolean;
  /** Solo la tienda elegida o todas. Por defecto, solo la cargada. */
  alcance?: AlcanceBorrado;
  /** Tienda del alcance `tienda`. Por defecto, la cargada. */
  tiendaId?: string;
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
  /** Había sesión de nube guardada en el alcance (se cerró en este teléfono). */
  habiaSesion: boolean;
  /** Copias automáticas borradas del alcance (0 si se conservaron). */
  copiasBorradas: number;
  alcance: AlcanceBorrado;
  /** Tiendas vaciadas. */
  tiendasBorradas: string[];
}

/**
 * Copias automáticas del alcance, para que el diálogo diga el número
 * real: carpeta nativa compartida filtrada por tienda; en web, la
 * lista de la base cargada más las listas `backupsWeb` de las demás
 * bases del alcance (cada tienda guarda la suya en su base).
 */
export async function contarCopiasBorrado(
  alcance: AlcanceBorrado,
  tiendaId: string = tiendaCargada().id
): Promise<{ cantidad: number; ultimaFecha: string | null }> {
  const { tiendas } = tiendasDelAlcance(alcance, tiendaId);
  const ids = new Set(tiendas.map((t) => t.id));
  let cantidad = 0;
  let ultimaFecha: string | null = null;
  try {
    const lista = await BackupFolder.listar();
    const delAlcance = lista.filter((a) => ids.has(tiendaDeBackup(a.name)));
    cantidad += delAlcance.length;
    const fechas = delAlcance
      .map((a) => a.fecha)
      .filter((f): f is string => !!f)
      .sort();
    ultimaFecha = fechas.at(-1) ?? null;
  } catch (e) {
    Log.warn('borradoTotal: no se pudo listar la carpeta de copias', e);
  }
  if (!esNativo()) {
    for (const tienda of tiendas) {
      if (tienda.dbNombre === db.name) continue; // su lista ya salió en listar()
      const base = new TiendaProDB(tienda.dbNombre);
      try {
        const rec = await base.config.get(KEY_LISTA_WEB);
        if (Array.isArray(rec?.value)) cantidad += rec.value.length;
      } catch {
        // Sin lectura no se inventa un conteo.
      } finally {
        base.close();
      }
    }
  }
  return { cantidad, ultimaFecha };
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
 * Borra el alcance elegido de este teléfono. Idempotente: repetirlo
 * (p. ej. al reanudar tras un apagón) no rompe nada. Si algo lanza, la
 * bandera queda puesta y el arranque lo reintenta antes de sincronizar.
 */
export async function borrarTodoDelTelefono(opciones: OpcionesBorradoTotal = {}): Promise<ResultadoBorradoTotal> {
  const borrarRespaldos = opciones.borrarRespaldos === true;
  const alcance: AlcanceBorrado = opciones.alcance === 'todas' ? 'todas' : 'tienda';
  const tiendaId = esIdTiendaValido(opciones.tiendaId) ? opciones.tiendaId : tiendaCargada().id;
  const { tiendas, caenTodas } = tiendasDelAlcance(alcance, tiendaId);
  const ids = new Set(tiendas.map((t) => t.id));
  const cargadaEnAlcance = ids.has(tiendaCargada().id);
  // La clave que abre las copias solo cae si caen las copias de TODAS
  // las tiendas: con alcance de una, las demás la siguen necesitando.
  const borrarClaveCopias = borrarRespaldos && caenTodas;
  borrandoEnMemoria = true;
  let habiaSesion = false;
  try {
    habiaSesion =
      typeof localStorage !== 'undefined' &&
      tiendas.some((t) => localStorage.getItem(claveLocal('tp-nube-sesion', t.id)) !== null);
    const sesionCargada =
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(claveLocal('tp-nube-sesion', tiendaCargada().id)) !== null;
    // 1) Bandera reanudable antes de tocar nada, con alcance y tienda.
    try {
      localStorage.setItem(CLAVE_BORRADO_EN_CURSO, JSON.stringify({ borrarRespaldos, alcance, tiendaId }));
    } catch {
      /* sin localStorage: la bandera en memoria sigue protegiendo la sesión */
    }
    // 2) Sesión local cerrada sin red; signOut remoto solo en segundo
    // plano y solo de la cargada (es la sesión que guarda el cliente).
    if (cargadaEnAlcance && sesionCargada) intentarSignOutRemoto(opciones);
    // Notificaciones programadas fuera (7.12): los IDs son del teléfono
    // y el plan era de la tienda cargada; sin esto los avisos de la
    // tienda borrada sonaban días después. Solo si la cargada cae: un
    // borrado reanudado de otra tienda no apaga el plan de esta, que
    // reprograma el suyo al abrirse. Best-effort: no bloquea el borrado.
    if (cargadaEnAlcance) {
      await import('./notificacionesProgramadas')
        .then(({ cancelarRecordatorios }) => cancelarRecordatorios())
        .catch((e) => Log.warn('borradoTotal: no se pudieron cancelar las notificaciones', e));
    }
    purgarClavesLocales(tiendas, caenTodas, borrarClaveCopias);
    if (cargadaEnAlcance) olvidarClaveSesionPin();
    // Copias del alcance contadas antes de vaciar: en web viven en el
    // config de cada base y el conteo saldría 0 después.
    const copiasAntes = borrarRespaldos ? (await contarCopiasBorrado(alcance, tiendaId)).cantidad : 0;
    // 3) Bases del alcance vacías; copias web/snapshot rescatadas solo
    // si se conservan, en la base de cada tienda.
    const conservar = borrarRespaldos ? [] : [KEY_LISTA_WEB, 'backupAuto', 'preImportBackup'];
    for (const tienda of tiendas) {
      if (tienda.dbNombre === db.name) {
        await limpiarTablasEnBase(db, conservar);
      } else {
        const base = new TiendaProDB(tienda.dbNombre);
        try {
          await limpiarTablasEnBase(base, conservar);
        } finally {
          base.close();
        }
      }
    }
    // 4) Copias automáticas del alcance y, solo si caen todas, las
    // claves que las abren. En web la lista de la cargada ya cayó con
    // su base (o se rescató); borrarDeTienda limpia la entrada vacía
    // que deja la lista web y, en nativo, los archivos de la carpeta
    // compartida de cada tienda del alcance, sin tocar las demás.
    let copiasBorradas = 0;
    if (borrarRespaldos) {
      let enCarpeta = 0;
      for (const tienda of tiendas) {
        // En web la lista vive en la base cargada: las copias web de
        // otra tienda ya cayeron al vaciar su base y no se toca la
        // lista de la cargada si no está en el alcance.
        if (!esNativo() && tienda.dbNombre !== db.name) continue;
        enCarpeta += await BackupFolder.borrarDeTienda(tienda.id).catch(() => 0);
      }
      copiasBorradas = Math.max(copiasAntes, enCarpeta);
      if (cargadaEnAlcance) {
        await db.config.delete(KEY_LISTA_WEB).catch(() => undefined);
      }
      if (borrarClaveCopias) {
        await olvidarClaveDispositivo().catch(() => undefined);
        await Storage.remove('autosave_salt_pin').catch(() => undefined);
      }
    }
    for (const tienda of tiendas) {
      await Storage.remove(claveLocal('autosave_ultimoHash', tienda.id)).catch(() => undefined);
      await Storage.remove(claveLocal('autosave_ultimaFecha', tienda.id)).catch(() => undefined);
    }
    // 5) Alcance todas: el registro vuelve a solo la principal (con su
    // nombre), activa la principal. Releído aquí para no pisar un
    // renombrado de otra pestaña; las tiendas creadas durante el
    // borrado por otra pestaña no estaban en el alcance y quedan.
    if (alcance === 'todas') {
      const vigente = leerRegistro();
      const principal = vigente.tiendas.find((t) => t.id === ID_TIENDA_PRINCIPAL) ?? tiendas[0];
      const creadasDurante = vigente.tiendas.filter((t) => !ids.has(t.id));
      // leerRegistro() garantiza la principal; si aun así no hubiera
      // ninguna tienda que conservar, no se persiste un registro con
      // un hueco: queda el vigente tal cual.
      if (principal) {
        guardarRegistro({
          version: 1,
          activaId: ID_TIENDA_PRINCIPAL,
          tiendas: [principal, ...creadasDurante.filter((t) => t.id !== ID_TIENDA_PRINCIPAL)],
        });
      }
    }
    // 6) Bandera fuera (salvo flujo con recarga: la quita el arranque).
    if (!opciones.mantenerBanderaHastaReinicio) {
      try {
        localStorage.removeItem(CLAVE_BORRADO_EN_CURSO);
      } catch {
        /* sin localStorage */
      }
      borrandoEnMemoria = false;
    }
    return { habiaSesion, copiasBorradas, alcance, tiendasBorradas: tiendas.map((t) => t.id) };
  } catch (e) {
    // La bandera queda: el arranque termina el borrado antes de sync.
    Log.error('borradoTotal: borrado incompleto, queda pendiente para el arranque', e);
    throw e;
  }
}

/**
 * Al arrancar: si quedó un borrado a medias (apagón), terminarlo ANTES
 * de cargar datos o sincronizar, con el alcance y la tienda de la
 * bandera aunque esta carga abra en otra tienda. Devuelve true si
 * había uno pendiente. Lanza si no se pudo terminar (quien llama no
 * debe arrancar la sync).
 */
export async function terminarBorradoPendiente(
  opciones: Pick<OpcionesBorradoTotal, 'signOutRemoto' | 'sinSignOutRemoto'> = {}
): Promise<boolean> {
  const pendiente = borradoPendiente();
  if (!pendiente) return false;
  await borrarTodoDelTelefono({
    borrarRespaldos: pendiente.borrarRespaldos,
    alcance: pendiente.alcance,
    tiendaId: pendiente.tiendaId,
    ...opciones,
  });
  return true;
}
