/**
 * Registro de tiendas (multi-tienda, oleada 2026-12-24, zona registro).
 *
 * Contrato común de la oleada (pizarra): el registro vive FUERA de las
 * bases de datos, en localStorage bajo `tiendaPro:registroTiendas`, con
 * forma `{ version: 1, activaId, tiendas: [...] }`. Cada tienda tiene su
 * propia base Dexie con el mismo esquema de siempre:
 * - La primera tienda es `principal` y su base es `TiendaProDB`, la de
 *   siempre: estrenar multi-tienda no copia, mueve ni renombra ni una
 *   fila de los datos que ya existen.
 * - Cada tienda nueva nace con id uuid y base `TiendaProDB-<id>`, vacía.
 * Cambiar de tienda guarda la activa y recarga la app: `src/db.ts`
 * construye el singleton con la identidad congelada al cargar
 * (`tiendaCargada()`), así ningún store queda escribiendo en la base
 * equivocada (sin switch en caliente). La identidad (id + base) se
 * congela UNA vez junto a la base: si otra pestaña cambia de tienda,
 * esta pestaña sigue en la suya —export, importación, restauración,
 * saludo WiFi, bloqueo de nube, tiempo real y claves locales derivan
 * de la cargada, no de la activa que otra pestaña haya dejado en el
 * registro— hasta recargar. Solo el nombre (una etiqueta) se refresca
 * por id, para que un renombrado se vea sin recargar.
 *
 * Costura matriz/sucursales (orden de Alain: independiente hoy, jerarquía
 * mañana sin construirla): cada tienda lleva `rol` y, solo si es
 * sucursal, `matrizId`. Hoy nadie lee esos campos para heredar nada; solo
 * se valida que la combinación sea coherente al crear y que una matriz
 * con sucursales no se pueda borrar dejando huérfanas.
 *
 * Recuperación: un registro corrupto (JSON roto, versión desconocida,
 * activa que no existe, principal ausente, dbNombre manipulado) nunca
 * tumba el arranque ni apunta a una base ajena. Se rescata lo válido y
 * la activa vuelve a `principal`, cuya base es la histórica. Si no se
 * puede rescatar nada, el registro renace con solo la principal; las
 * bases de otras tiendas no se borran, solo dejan de estar listadas.
 */

/** Clave del registro en localStorage (contrato de la oleada). */
export const CLAVE_REGISTRO_TIENDAS = 'tiendaPro:registroTiendas';
/** Id fijo de la tienda de siempre, igual en todos los teléfonos. */
export const ID_TIENDA_PRINCIPAL = 'principal';
/** Base histórica de la principal: no se renombra ni se copia. */
export const NOMBRE_DB_PRINCIPAL = 'TiendaProDB';
/**
 * Alias del mismo nombre: la zona backup lo importaba así desde su
 * stub y la fusión de zonas lo dejó sin exportar (la tienda
 * restaurada caía en una base `undefined-<id>`). Un solo valor.
 */
export const DB_TIENDA_PRINCIPAL = NOMBRE_DB_PRINCIPAL;

/** Rol de la tienda. Hoy siempre `independiente` salvo que se pida otro. */
export type RolTienda = 'independiente' | 'matriz' | 'sucursal';

/** Una tienda del registro. `matrizId` solo existe si `rol` es `sucursal`. */
export interface TiendaRegistro {
  id: string;
  nombre: string;
  dbNombre: string;
  rol: RolTienda;
  matrizId?: string;
  /** ISO 8601 de cuándo entró en el registro. */
  creadaEn: string;
}

/** El registro completo tal como se persiste. */
export interface RegistroTiendas {
  version: 1;
  activaId: string;
  tiendas: TiendaRegistro[];
}

/** Opciones de `crearTienda`: la costura matriz/sucursales, nada más. */
export interface OpcionesCrearTienda {
  rol?: RolTienda;
  matrizId?: string;
}

const NOMBRE_MAX = 120;
/** Nombre semilla de la principal hasta conocer el de su cfg (ver abajo). */
export const NOMBRE_POR_DEFECTO_PRINCIPAL = 'Tienda Pro';
/** Ids sin `:` ni espacios: el sufijo de `claveLocal` debe ser inequívoco. */
const ID_VALIDO = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/** Tope de un id de tienda (uuid = 36; margen sin abrir la puerta a basura). */
const ID_MAX = 128;

/**
 * ¿Es un id de tienda usable (registro, respaldo, bandera de borrado)?
 * El mismo formato que sanea el registro: sin `:` ni espacios ni
 * separadores de ruta, porque el id acaba en nombre de base Dexie, en
 * sufijo de claves locales y en nombre de archivo de copia.
 */
export function esIdTiendaValido(id: unknown): id is string {
  return typeof id === 'string' && id.length <= ID_MAX && ID_VALIDO.test(id);
}
const ROLES: readonly RolTienda[] = ['independiente', 'matriz', 'sucursal'];

function almacenamiento(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function tiendaPrincipal(creadaEn: string = new Date().toISOString()): TiendaRegistro {
  return {
    id: ID_TIENDA_PRINCIPAL,
    // Mismo defecto que cfg.nombre: la UI lo sincroniza con el nombre
    // real de la tienda al cargar la configuración (renombrarTienda).
    nombre: NOMBRE_POR_DEFECTO_PRINCIPAL,
    dbNombre: NOMBRE_DB_PRINCIPAL,
    rol: 'independiente',
    creadaEn,
  };
}

function registroSemilla(): RegistroTiendas {
  return { version: 1, activaId: ID_TIENDA_PRINCIPAL, tiendas: [tiendaPrincipal()] };
}

/** dbNombre que le toca a un id: la principal la histórica, el resto derivada. */
function dbNombreDe(id: string): string {
  return id === ID_TIENDA_PRINCIPAL ? NOMBRE_DB_PRINCIPAL : `${NOMBRE_DB_PRINCIPAL}-${id}`;
}

function creadaEnValida(valor: unknown): string | null {
  if (typeof valor === 'string' && !isNaN(new Date(valor).getTime())) return valor;
  // Registros escritos por otra zona con epoch ms: se normalizan a ISO.
  if (typeof valor === 'number' && Number.isFinite(valor) && valor > 0) return new Date(valor).toISOString();
  return null;
}

/**
 * Sanea una entrada cruda del registro. Devuelve la tienda normalizada o
 * null si no es rescatable. El dbNombre SIEMPRE se deriva del id: un
 * registro manipulado no puede apuntar dos tiendas a la misma base ni
 * una tienda nueva a la base de la principal (mezcla silenciosa).
 */
function sanearTienda(cruda: unknown): TiendaRegistro | null {
  if (!cruda || typeof cruda !== 'object') return null;
  const t = cruda as Record<string, unknown>;
  if (typeof t.id !== 'string' || !ID_VALIDO.test(t.id)) return null;
  const nombre = typeof t.nombre === 'string' ? t.nombre.trim().slice(0, NOMBRE_MAX) : '';
  const rol: RolTienda = ROLES.includes(t.rol as RolTienda) ? (t.rol as RolTienda) : 'independiente';
  const tienda: TiendaRegistro = {
    id: t.id,
    nombre: nombre || (t.id === ID_TIENDA_PRINCIPAL ? NOMBRE_POR_DEFECTO_PRINCIPAL : 'Tienda'),
    dbNombre: dbNombreDe(t.id),
    rol,
    creadaEn: creadaEnValida(t.creadaEn) ?? new Date().toISOString(),
  };
  // matrizId solo tiene sentido en una sucursal; en el resto se descarta.
  if (rol === 'sucursal' && typeof t.matrizId === 'string' && ID_VALIDO.test(t.matrizId)) {
    tienda.matrizId = t.matrizId;
  }
  return tienda;
}

/**
 * Lee el registro, sembrándolo o reparándolo si hace falta.
 *
 * Sin registro (primer arranque multi-tienda) nace solo la principal
 * sobre `TiendaProDB`: ningún dato se mueve. Con registro corrupto se
 * rescatan las tiendas válidas, la principal se repone si falta y la
 * activa vuelve a la principal si la guardada no existe. La reparación
 * se persiste (best-effort: sin localStorage se devuelve la principal
 * en memoria y la app abre en la base de siempre).
 */
export function leerRegistro(): RegistroTiendas {
  const ls = almacenamiento();
  if (!ls) return registroSemilla();
  let crudo: string | null = null;
  try {
    crudo = ls.getItem(CLAVE_REGISTRO_TIENDAS);
  } catch {
    return registroSemilla();
  }
  if (crudo === null) {
    const semilla = registroSemilla();
    guardarRegistro(semilla, true);
    return semilla;
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(crudo);
  } catch {
    parsed = null;
  }
  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  if (!obj || obj.version !== 1 || !Array.isArray(obj.tiendas)) {
    const semilla = registroSemilla();
    guardarRegistro(semilla, true);
    return semilla;
  }
  const tiendas: TiendaRegistro[] = [];
  const vistos = new Set<string>();
  for (const cruda of obj.tiendas) {
    const tienda = sanearTienda(cruda);
    if (!tienda || vistos.has(tienda.id)) continue;
    vistos.add(tienda.id);
    tiendas.push(tienda);
  }
  if (!vistos.has(ID_TIENDA_PRINCIPAL)) tiendas.unshift(tiendaPrincipal());
  const activaId =
    typeof obj.activaId === 'string' && tiendas.some((t) => t.id === obj.activaId) ? obj.activaId : ID_TIENDA_PRINCIPAL;
  const registro: RegistroTiendas = { version: 1, activaId, tiendas };
  // Persistir solo si el saneado cambió algo (reparación), no en cada lectura.
  if (JSON.stringify(registro) !== crudo) guardarRegistro(registro, true);
  return registro;
}

/** Una tienda tal como viene en el registro, sin reparar nada. */
export interface TiendaRegistroCruda {
  id: string;
  /** Nombre guardado, o null si no trae uno usable. */
  nombre: string | null;
}

/** El registro leído sin sembrar, reparar ni persistir (ver abajo). */
export interface RegistroTiendasCrudo {
  /** Activa declarada, o null si no trae una usable. Puede no estar en `tiendas`. */
  activaId: string | null;
  tiendas: TiendaRegistroCruda[];
}

/**
 * Lee el registro SIN repararlo: ni siembra la principal, ni repone
 * la activa, ni persiste nada. Es la lectura que necesita sync
 * (`sync/tiendaSync.ts`): si la activa declarada no está en la lista,
 * sync no debe leerla como principal y mezclar sus filas en la nube
 * bajo el uid de siempre, aunque la app sí abra en la principal
 * (`leerRegistro` repara para que el arranque nunca se quede sin
 * tienda). Sin registro, corrupto o de otra versión: null.
 * `almacen` es inyectable solo para tests.
 */
export function leerRegistroCrudo(
  almacen?: { getItem(clave: string): string | null } | null
): RegistroTiendasCrudo | null {
  let crudo: string | null = null;
  try {
    const ls = almacen ?? almacenamiento();
    crudo = ls?.getItem(CLAVE_REGISTRO_TIENDAS) ?? null;
  } catch {
    return null;
  }
  if (!crudo) return null;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(crudo);
  } catch {
    return null;
  }
  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  if (!obj || obj.version !== 1 || !Array.isArray(obj.tiendas)) return null;
  const tiendas: TiendaRegistroCruda[] = [];
  const vistos = new Set<string>();
  for (const entrada of obj.tiendas) {
    if (!entrada || typeof entrada !== 'object') continue;
    const t = entrada as Record<string, unknown>;
    if (typeof t.id !== 'string' || !ID_VALIDO.test(t.id) || vistos.has(t.id)) continue;
    vistos.add(t.id);
    const nombre = typeof t.nombre === 'string' ? t.nombre.trim() : '';
    tiendas.push({ id: t.id, nombre: nombre && nombre.length <= 300 ? nombre : null });
  }
  const activa = typeof obj.activaId === 'string' ? obj.activaId.trim() : '';
  return { activaId: activa && activa.length <= 256 ? activa : null, tiendas };
}

/**
 * Persiste el registro. Con `bestEffort` un fallo de localStorage no
 * lanza (lecturas/arranque); sin él lanza, porque crear/cambiar/borrar
 * no deben fingir que quedaron guardados si no lo están.
 */
export function guardarRegistro(registro: RegistroTiendas, bestEffort = false): void {
  const ls = almacenamiento();
  if (!ls) {
    if (bestEffort) return;
    throw new Error('Sin almacenamiento local: no se pudo guardar el registro de tiendas');
  }
  try {
    ls.setItem(CLAVE_REGISTRO_TIENDAS, JSON.stringify(registro));
  } catch (e) {
    if (!bestEffort) throw e;
  }
}

/**
 * La tienda activa según el registro AHORA (la principal si algo no
 * cuadra). Es la que abriría una recarga; NO es necesariamente la de
 * esta pestaña si otra cambió de tienda después de cargar: para todo
 * lo que toca datos de la base abierta manda `tiendaCargada()`.
 */
export function tiendaActiva(): TiendaRegistro {
  const registro = leerRegistro();
  return registro.tiendas.find((t) => t.id === registro.activaId) ?? registro.tiendas[0] ?? tiendaPrincipal();
}

/** Nombre de la base Dexie de la tienda activa en el registro. */
export function nombreDbActiva(): string {
  return tiendaActiva().dbNombre;
}

// ============================================================
// Identidad congelada al cargar (revisión multi-tienda, P1-1)
// ============================================================
//
// La base Dexie singleton nace una vez con la tienda activa de ese
// instante y no cambia hasta recargar. Todo lo que deriva de «en qué
// tienda estoy» tiene que derivar de ESA tienda, no de releer el
// registro en cada uso: con dos pestañas, la que cambia de tienda
// deja `activaId` apuntando a otra y la primera exportaría su base
// con la identidad de la segunda, importaría «en la activa» creyendo
// que es otra, saludaría por WiFi como la otra con filas de la suya,
// desbloquearía la nube de la principal estando en una sucursal (o al
// revés) y el tiempo real seguiría el bloqueo equivocado.

let identidadCongelada: TiendaRegistro | null = null;

/**
 * Congela la identidad de esta carga: la activa del registro en este
 * instante. Idempotente —la primera llamada manda— y la hace
 * `src/db.ts` al construir la base, para que identidad y base nazcan
 * juntas de la misma lectura. Devuelve la tienda cargada.
 */
export function congelarIdentidadTiendaCargada(): TiendaRegistro {
  if (!identidadCongelada) identidadCongelada = { ...tiendaActiva() };
  return tiendaCargada();
}

/**
 * La tienda de ESTA carga (la de la base abierta): id, base, rol y
 * matriz congelados al cargar; el nombre se refresca desde el
 * registro por id (renombrar no cambia de tienda y la etiqueta debe
 * verse al día en export, saludo y avisos). Si nadie congeló aún
 * (módulo cargado antes que `db.ts`), congela ahora: sigue siendo
 * tiempo de carga, no un uso tardío.
 */
export function tiendaCargada(): TiendaRegistro {
  if (!identidadCongelada) identidadCongelada = { ...tiendaActiva() };
  const congelada = identidadCongelada;
  const actual = leerRegistro().tiendas.find((t) => t.id === congelada.id);
  return actual && actual.nombre !== congelada.nombre ? { ...congelada, nombre: actual.nombre } : { ...congelada };
}

/**
 * Siembra el nombre de la principal desde su cfg al cargar la
 * configuración: el registro nace síncrono de localStorage antes de
 * abrir Dexie y no puede leer la cfg, así que la principal nace con
 * el nombre por defecto aunque la tienda se llame «Mi tienda» desde
 * siempre. Sin esto, export y saludo WiFi la identificaban como
 * «Tienda Pro». Solo siembra sobre el nombre por defecto (un nombre
 * puesto en la lista manda) y si el de la cfg no lo usa otra tienda.
 * Devuelve true si sembró.
 */
export function sembrarNombrePrincipalDesdeCfg(nombreCfg: unknown): boolean {
  const nombre = typeof nombreCfg === 'string' ? nombreCfg.trim().slice(0, NOMBRE_MAX) : '';
  if (!nombre || nombre === NOMBRE_POR_DEFECTO_PRINCIPAL) return false;
  const registro = leerRegistro();
  const principal = registro.tiendas.find((t) => t.id === ID_TIENDA_PRINCIPAL);
  if (!principal || principal.nombre !== NOMBRE_POR_DEFECTO_PRINCIPAL) return false;
  if (registro.tiendas.some((t) => t.id !== ID_TIENDA_PRINCIPAL && t.nombre.toLowerCase() === nombre.toLowerCase())) {
    return false;
  }
  principal.nombre = nombre;
  guardarRegistro(registro, true);
  return true;
}

/** ¿Es la principal? Sin argumento, la cargada en esta pestaña. */
export function esPrincipal(id: string = tiendaCargada().id): boolean {
  return id === ID_TIENDA_PRINCIPAL;
}

function nombreLimpio(nombre: string): string {
  const limpio = (nombre ?? '').trim().slice(0, NOMBRE_MAX);
  if (!limpio) throw new Error('Escribe un nombre para la tienda.');
  return limpio;
}

/**
 * Nombre libre para crear/renombrar: dos tiendas con el mismo nombre
 * (sin contar mayúsculas) no se distinguen en la lista ni en el
 * saludo WiFi, así que se rechaza. `excluirId` es la propia tienda al
 * renombrar (quedarse con su nombre no es repetirse).
 */
function nombreLibre(registro: RegistroTiendas, nombre: string, excluirId?: string): string {
  const limpio = nombreLimpio(nombre);
  const repetido = registro.tiendas.some(
    (t) => t.id !== excluirId && t.nombre.trim().toLowerCase() === limpio.toLowerCase()
  );
  if (repetido) throw new Error('Ya hay una tienda con ese nombre.');
  return limpio;
}

/** Uuid v4: crypto.randomUUID si está; si no, se compone a mano. */
function nuevoId(): string {
  const c = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Crea una tienda nueva en el registro y la devuelve. Nace vacía: su
 * base `TiendaProDB-<id>` se crea sola al abrirla por primera vez (al
 * cambiar a ella), sin copiar nada de ninguna otra. No cambia la
 * activa: entrar es `cambiarTienda(tienda.id)`.
 *
 * Costura: `rol: 'sucursal'` exige `matrizId` de una tienda existente
 * con rol `matriz`; los demás roles no llevan `matrizId`.
 */
export function crearTienda(nombre: string, opciones: OpcionesCrearTienda = {}): TiendaRegistro {
  const registro = leerRegistro();
  const rol: RolTienda = opciones.rol ?? 'independiente';
  if (!ROLES.includes(rol)) throw new Error(`Rol de tienda no válido: ${String(rol)}`);
  let matrizId: string | undefined;
  if (rol === 'sucursal') {
    const matriz = registro.tiendas.find((t) => t.id === opciones.matrizId);
    if (!matriz) throw new Error('Una sucursal necesita la tienda matriz a la que pertenece');
    if (matriz.rol !== 'matriz') throw new Error(`«${matriz.nombre}» no es una tienda matriz`);
    matrizId = matriz.id;
  } else if (opciones.matrizId) {
    throw new Error('Solo una sucursal lleva matrizId');
  }
  let id = nuevoId();
  while (registro.tiendas.some((t) => t.id === id)) id = nuevoId();
  const tienda: TiendaRegistro = {
    id,
    nombre: nombreLibre(registro, nombre),
    dbNombre: dbNombreDe(id),
    rol,
    ...(matrizId ? { matrizId } : {}),
    creadaEn: new Date().toISOString(),
  };
  registro.tiendas.push(tienda);
  guardarRegistro(registro);
  return tienda;
}

/**
 * Cambia a otra tienda: guarda la activa y recarga la app, que arranca
 * sobre la base de la tienda destino. Cambiar a la cargada en esta
 * pestaña no recarga (ya estamos en ella; si otra pestaña dejó otra
 * activa en el registro, se restaura la cargada como activa para que
 * la próxima recarga abra aquí). Cambiar a la que el registro ya
 * marca activa pero esta pestaña no tiene cargada SÍ recarga: es el
 * caso de dos pestañas y sin recarga esta seguiría en la suya.
 * `recargar` es inyectable solo para tests.
 */
export function cambiarTienda(id: string, recargar: () => void = () => location.reload()): void {
  const registro = leerRegistro();
  if (!registro.tiendas.some((t) => t.id === id)) throw new Error('Esa tienda no está en este teléfono');
  if (tiendaCargada().id === id) {
    if (registro.activaId !== id) {
      registro.activaId = id;
      guardarRegistro(registro);
    }
    return;
  }
  registro.activaId = id;
  guardarRegistro(registro);
  recargar();
}

/** Renombra una tienda en el registro y la devuelve actualizada. */
export function renombrarTienda(id: string, nombre: string): TiendaRegistro {
  const registro = leerRegistro();
  const tienda = registro.tiendas.find((t) => t.id === id);
  if (!tienda) throw new Error('Esa tienda no está en este teléfono');
  tienda.nombre = nombreLibre(registro, nombre, id);
  guardarRegistro(registro);
  return tienda;
}

// ============================================================
// Claves locales por tienda (auditoría zona registro, 2026-12-24)
// ============================================================
//
// Fuera de Dexie hay estado en localStorage (y en Capacitor Preferences
// vía services/storage.ts, mismas claves). Lo que es DATO de una tienda
// debe llevar sufijo con su id para que el carrito/caja/sesión de una
// no se cobre, se pierda o se mezcle en la otra; la principal conserva
// la clave histórica tal cual, así estrenar multi-tienda no pierde
// carrito ni sesión. Las demás zonas (UI/sync/backup) aplican
// `claveLocal()` en sus sitios; esta lista es el inventario cerrado.
//
// Ya aislado sin tocar nada, porque vive DENTRO de cada base:
// - Todas las tablas Dexie y las claves de `config`/`syncMeta`
//   (syncPausada, eleccionTienda, metodoSesionNube, nube_cuarentena,
//   nube_enviado_hasta, conteo-borrador-v1, deshacerPendiente,
//   backupsWeb, backupAuto, preImportBackup, …).
// - `tp_reloj_sync:<dbNombre>` (sync/seguimiento.ts): ya lleva el
//   nombre de la base, que ya es por tienda.
//
// Globales del teléfono, a propósito SIN sufijo (no son dato de una
// tienda): `tp_dispositivo` (identidad del teléfono), `ota-*` (estado
// de la app), `tienda:ultima-seccion:v1` y `tiendaProGuiaCambioTelefono`
// (UI), `avisoEspacioFecha` (aviso de espacio del teléfono),
// `tiendaProHuboDatos` (marcador «hubo datos en este teléfono»),
// `tp-borrado-en-curso` (bandera de una operación del teléfono),
// `autosave_clave_dispositivo`/`autosave_salt_pin` (clave del
// dispositivo que abre las copias; las copias sí son por tienda) y
// `log_<fecha>` (diagnóstico del teléfono).

/**
 * Claves locales exactas que son dato de una tienda y deben sufijarse
 * con `claveLocal()` fuera de la principal. Dueño de cada sitio:
 * carrito/esperas/venta en curso (UI), autosave y bloqueo de clave de
 * respaldo (backup), sesión/bloqueos/equipo (sync).
 */
export const CLAVES_LOCALES_POR_TIENDA = [
  'carritoPro',
  'esperaPro',
  'esperaProAvisoCierre',
  'ventaEnCursoPro',
  'autosave_pendiente',
  'autosave_ultimoHash',
  'autosave_ultimaFecha',
  'tp_pin_bloqueo',
  'tp_clave_respaldo_bloqueo',
  'tp-nube-sesion',
  'tp-nube-alta-empleado',
  'tp_nube_estado_auth',
  'tp_fallos_auth_v1',
  'tp-sesion-empleado',
  'tp-canal-persistente',
  'tp-equipo-invitaciones',
  'tp-equipo-cortes-pendientes',
  'tp-revocacion-registro',
] as const;

/**
 * Prefijos de claves locales por tienda con sufijo variable propio
 * (diario de intención `intencionPro:<tipo>[:<id>]`, bloqueo de empleado
 * `tp-empleado-bloqueo:<usuario>`). Se les aplica `claveLocal()` a la
 * clave completa, así el sufijo de tienda va al final, y quien escanee
 * por prefijo debe quedarse solo con las de su tienda (las de la
 * principal son las que NO terminan en `:<id de otra tienda>`).
 */
export const PREFIJOS_LOCALES_POR_TIENDA = ['intencionPro:', 'tp-empleado-bloqueo:'] as const;

/**
 * Clave local de un dato de tienda: la histórica si es la principal,
 * `<nombre>:<tiendaId>` en las demás. Sin `tiendaId`, la cargada en
 * esta pestaña (no la activa del registro: ver identidad congelada).
 *
 * Se resuelve UNA vez al cargar el módulo que la usa (constante de
 * módulo), igual que la base Dexie se construye al arrancar: si otra
 * pestaña cambia de tienda, esta pestaña sigue en la suya — su base
 * y sus claves locales son de la misma tienda — hasta recargar.
 * Resolverla en cada uso movería el carrito/sesión de esta pestaña a
 * la tienda de la otra sin mover su base: mezcla silenciosa.
 */
export function claveLocal(nombre: string, tiendaId: string = tiendaCargada().id): string {
  if (!nombre) throw new Error('claveLocal necesita el nombre de la clave');
  return tiendaId === ID_TIENDA_PRINCIPAL ? nombre : `${nombre}:${tiendaId}`;
}

/**
 * ¿Es `clave` una clave con prefijo variable (diario de intención,
 * bloqueo de empleado) de la tienda `tiendaId`? En una tienda no
 * principal manda el sufijo `:<tiendaId>` al final. En la principal
 * sus claves no llevan sufijo, así que son suyas las que NO terminan
 * en `:<id de otra tienda registrada>`: escanear el diario o purgar
 * bloqueos desde la principal nunca toca los de otra tienda, ni
 * siquiera una creada después de cargar esta pestaña.
 */
export function esClavePrefijoDeTienda(
  clave: string,
  prefijos: readonly string[],
  tiendaId: string = tiendaCargada().id
): boolean {
  if (!prefijos.some((p) => clave.startsWith(p))) return false;
  if (tiendaId !== ID_TIENDA_PRINCIPAL) return clave.endsWith(`:${tiendaId}`);
  return !leerRegistro().tiendas.some((t) => t.id !== ID_TIENDA_PRINCIPAL && clave.endsWith(`:${t.id}`));
}

/** Borra las claves locales con sufijo de una tienda eliminada. */
export function purgarClavesLocalesDeTienda(id: string, dbNombre: string): void {
  const ls = almacenamiento();
  if (!ls) return;
  try {
    for (const clave of CLAVES_LOCALES_POR_TIENDA) ls.removeItem(claveLocal(clave, id));
    // El reloj de sync ya va por nombre de base; cae con su tienda.
    ls.removeItem(`tp_reloj_sync:${dbNombre}`);
    const aBorrar: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const clave = ls.key(i);
      if (clave && esClavePrefijoDeTienda(clave, PREFIJOS_LOCALES_POR_TIENDA, id)) aBorrar.push(clave);
    }
    for (const clave of aBorrar) ls.removeItem(clave);
  } catch {
    // Best-effort: la base ya se borró; una clave huérfana con el id de
    // una tienda que ya no existe no se lee desde ninguna tienda viva.
  }
}

/**
 * Purga el carrito, las esperas y el diario de intención de UNA
 * tienda (restaurar su copia: son de los datos anteriores y contra
 * los restaurados se cobrarían o reconciliarían mal). Devuelve lo
 * purgado (clave → valor) para poder reponerlo si la restauración
 * completa se revierte. En la principal son las claves históricas;
 * las de otra tienda (con sufijo) no se tocan, y al revés.
 */
export function purgarCarritoEsperaDiarioDeTienda(id: string): Map<string, string> {
  const purgado = new Map<string, string>();
  const ls = almacenamiento();
  if (!ls) return purgado;
  try {
    const claves = [
      claveLocal('carritoPro', id),
      claveLocal('esperaPro', id),
      claveLocal('esperaProAvisoCierre', id),
      claveLocal('ventaEnCursoPro', id),
    ];
    for (let i = 0; i < ls.length; i++) {
      const clave = ls.key(i);
      if (clave && esClavePrefijoDeTienda(clave, ['intencionPro:'], id)) claves.push(clave);
    }
    for (const clave of claves) {
      const valor = ls.getItem(clave);
      if (valor !== null) purgado.set(clave, valor);
      ls.removeItem(clave);
    }
  } catch {
    // Best-effort, como el resto de la purga local.
  }
  return purgado;
}

/** Repone lo purgado por `purgarCarritoEsperaDiarioDeTienda` (rollback). */
export function reponerClavesLocalesPurgadas(purgado: Map<string, string>): void {
  const ls = almacenamiento();
  if (!ls) return;
  try {
    for (const [clave, valor] of purgado) ls.setItem(clave, valor);
  } catch {
    // Best-effort: el carrito/diario repuesto es una red, no el dato.
  }
}
