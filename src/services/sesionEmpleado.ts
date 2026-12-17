/**
 * Sesión local del empleado (Lote A5, D9 nuevo 2026-12-07; ver ADR-0013).
 *
 * PIN-local-primero (Corrección 2): el empleado vende offline desde el
 * minuto uno. Su teléfono recibe el registro del empleado por
 * emparejamiento local (SyncWifi) y el empleado inicia sesión con su
 * USUARIO + CONTRASEÑA, verificados contra el hash PBKDF2 guardado en
 * la tabla `empleados` (`claveHash`, mismo formato que el PIN, ver
 * `src/services/pin.ts`). Sin internet se vende igual: la sesión local
 * no toca la red.
 *
 * La sesión dura EL DÍA (hasta la medianoche local): al día siguiente
 * hay que volver a entrar. El bloqueo por intentos fallidos es el mismo
 * que el del PIN del jefe (5 fallos → bloqueo con espera creciente
 * 1, 2, 4… min, tope 15 min), pero POR USUARIO: cada empleado tiene su
 * propio contador en localStorage, para que los fallos de uno no
 * bloqueen a otro.
 *
 * LOGIN DIRECTO (rediseño 2026-12-07, ver ADR-0013): el empleado entra
 * DIRECTO con usuario + contraseña en «Nube y cuenta → Entrar como
 * empleado», sin WiFi previo. Con internet, la app entra en la cuenta
 * de Auth con el correo derivado SOLO del usuario (`entrarEmpleadoNube`):
 * el usuario es globalmente único, así que el correo se deriva sin
 * tener el registro del empleado. La cuenta de Auth la crea EL JEFE
 * al crear al empleado (o después, desde Equipo, «Crear cuenta en la
 * nube», `crearCuentaEmpleadoNube`): el empleado NUNCA hace `signUp`
 * desde su teléfono. Sin internet (o si la cuenta aún no existe en la
 * nube), el login verifica contra el hash local (`iniciarSesionLocal`)
 * y el vínculo queda pendiente.
 *
 * La puerta real es la membresía (`miembros_tienda`): una cuenta sin
 * membresía activa no ve nada, aunque la sesión local funcione. Por
 * eso el login directo comprueba `mi_rol()` tras entrar: sin membresía
 * activa, no se abre la sesión local (`mi_tienda()` no sirve: nunca es
 * null, devuelve el uid propio sin membresía).
 *
 * La contraseña NUNCA se guarda: vive solo en la llamada que verifica
 * o entra, y se olvida al terminar.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { PIN_MAX_INTENTOS, verificarPin } from './pin';
import { correoDeUsuarioEmpleado, normalizarUsuarioEmpleado } from './empleados';
import { credencialCaducada } from '../types/empleado';
import type { Empleado, Miembro } from '../types/empleado';
import {
  conTimeout,
  esCredencialesInvalidas,
  esErrorTransitorio,
  haySesionNubeGuardada,
  mensajeErrorEntrarCorreo,
  supabase,
  supabaseAltaEmpleado,
} from '../sync/nube';

// ============================================================
// Sesión del día (localStorage, sobrevive a recargar la app)
// ============================================================

/** Clave de la sesión del empleado en localStorage (solo este teléfono). */
export const CLAVE_SESION_EMPLEADO = 'tp-sesion-empleado';

/** Sesión local de un empleado: quién es y hasta cuándo vale. */
export interface SesionEmpleadoLocal {
  empleadoId: string;
  usuario: string;
  nombre: string;
  /** Epoch ms en que se inició la sesión. */
  inicioMs: number;
  /** Epoch ms hasta el que vale (medianoche local del día en que se entró). */
  expiraMs: number;
}

/** Medianoche local siguiente a `ahoraMs`: ahí caduca la sesión del día. */
export function finDelDiaMs(ahoraMs: number = Date.now()): number {
  const d = new Date(ahoraMs);
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

/**
 * Texto único sobre cuánto dura qué (W5, 2026-12-09, §11: «Nube y
 * cuenta» decía «el día» y Equipo «7 días» y parecían contradecirse).
 * Son DOS cosas distintas y las dos son verdad:
 * - LA SESIÓN dura EL DÍA: hasta la medianoche local; al día siguiente
 *   hay que volver a entrar.
 * - LA CREDENCIAL (el permiso para entrar sin internet) vale 7 DÍAS
 *   y se renueva sola al entrar y tras cada sincronización; con
 *   credencial INDEFINIDA no caduca nunca (`indefinida: true`).
 * Lo usan «Nube y cuenta» y Equipo con el mismo texto, para no volver
 * a divergir.
 */
export function textoDuracionSesionEmpleado(indefinida = false): string {
  return (
    'La sesión del empleado dura el día (hasta medianoche: al día siguiente hay que volver a entrar). ' +
    (indefinida
      ? 'La credencial para entrar sin internet no caduca.'
      : 'La credencial para entrar sin internet vale 7 días y se renueva sola al entrar y tras cada sincronización.')
  );
}

/** ¿Sigue vigente esta sesión? Sin sesión o caducada = no vigente. */
export function sesionVigente(sesion: SesionEmpleadoLocal | null, ahoraMs: number = Date.now()): boolean {
  if (!sesion) return false;
  return sesion.expiraMs > ahoraMs && sesion.inicioMs <= ahoraMs;
}

function leerSesionLocal(): SesionEmpleadoLocal | null {
  try {
    const crudo = localStorage.getItem(CLAVE_SESION_EMPLEADO);
    if (!crudo) return null;
    const s = JSON.parse(crudo) as Partial<SesionEmpleadoLocal>;
    if (typeof s.empleadoId !== 'string' || typeof s.usuario !== 'string') return null;
    if (typeof s.inicioMs !== 'number' || typeof s.expiraMs !== 'number') return null;
    return {
      empleadoId: s.empleadoId,
      usuario: s.usuario,
      nombre: typeof s.nombre === 'string' ? s.nombre : '',
      inicioMs: s.inicioMs,
      expiraMs: s.expiraMs,
    };
  } catch {
    return null;
  }
}

function guardarSesionLocal(sesion: SesionEmpleadoLocal): void {
  try {
    localStorage.setItem(CLAVE_SESION_EMPLEADO, JSON.stringify(sesion));
  } catch {
    // Sin almacenamiento: la sesión solo vive en memoria de esta carga.
  }
}

/** Sesión guardada (si la hay), sin comprobar vigencia: la vigencia la decide quien llama. */
export function sesionGuardada(): SesionEmpleadoLocal | null {
  return leerSesionLocal();
}

/** Cierra la sesión local del empleado (borra la guardada). */
export function cerrarSesionLocal(): void {
  try {
    localStorage.removeItem(CLAVE_SESION_EMPLEADO);
  } catch {
    // Sin almacenamiento: nada que borrar.
  }
}

// ============================================================
// Bloqueo por intentos fallidos, por usuario (misma política que el PIN)
// ============================================================

const BLOQUEO_BASE_MS = 60_000;
const BLOQUEO_TOPE_MS = 15 * 60_000;

export interface EstadoBloqueoEmpleado {
  fallos: number;
  bloqueadoHasta: number;
}

function claveBloqueo(usuario: string): string {
  return `tp-empleado-bloqueo:${normalizarUsuarioEmpleado(usuario)}`;
}

function leerBloqueo(usuario: string): EstadoBloqueoEmpleado {
  try {
    const crudo = localStorage.getItem(claveBloqueo(usuario));
    if (!crudo) return { fallos: 0, bloqueadoHasta: 0 };
    const parsed = JSON.parse(crudo) as Partial<EstadoBloqueoEmpleado>;
    return {
      fallos: typeof parsed.fallos === 'number' && parsed.fallos > 0 ? Math.floor(parsed.fallos) : 0,
      bloqueadoHasta:
        typeof parsed.bloqueadoHasta === 'number' && parsed.bloqueadoHasta > 0 ? parsed.bloqueadoHasta : 0,
    };
  } catch {
    return { fallos: 0, bloqueadoHasta: 0 };
  }
}

function guardarBloqueo(usuario: string, estado: EstadoBloqueoEmpleado): void {
  try {
    localStorage.setItem(claveBloqueo(usuario), JSON.stringify(estado));
  } catch {
    // Sin almacenamiento: el bloqueo solo vive en memoria de esta sesión.
  }
}

/** Estado actual del bloqueo de este usuario (fallos y hasta cuándo). */
export function estadoBloqueoEmpleado(usuario: string): EstadoBloqueoEmpleado {
  return leerBloqueo(usuario);
}

/** ¿Está este usuario bloqueado ahora mismo? */
export function empleadoBloqueado(usuario: string, ahoraMs: number = Date.now()): boolean {
  return leerBloqueo(usuario).bloqueadoHasta > ahoraMs;
}

/** Milisegundos que quedan de bloqueo para este usuario (0 si no hay). */
export function msRestantesBloqueoEmpleado(usuario: string, ahoraMs: number = Date.now()): number {
  return Math.max(0, leerBloqueo(usuario).bloqueadoHasta - ahoraMs);
}

/** Intentos que quedan antes del bloqueo (0 si ya está bloqueado). */
export function intentosEmpleadoRestantes(usuario: string, ahoraMs: number = Date.now()): number {
  const estado = leerBloqueo(usuario);
  if (estado.bloqueadoHasta > ahoraMs) return 0;
  return Math.max(0, PIN_MAX_INTENTOS - estado.fallos);
}

function registrarFalloEmpleado(usuario: string, ahoraMs: number = Date.now()): EstadoBloqueoEmpleado {
  const estado = leerBloqueo(usuario);
  estado.fallos += 1;
  if (estado.fallos >= PIN_MAX_INTENTOS) {
    const pasos = estado.fallos - PIN_MAX_INTENTOS;
    const duracion = Math.min(BLOQUEO_BASE_MS * 2 ** pasos, BLOQUEO_TOPE_MS);
    estado.bloqueadoHasta = ahoraMs + duracion;
  }
  guardarBloqueo(usuario, estado);
  return estado;
}

function registrarAciertoEmpleado(usuario: string): void {
  try {
    localStorage.removeItem(claveBloqueo(usuario));
  } catch {
    // Sin almacenamiento: nada que limpiar.
  }
}

// ============================================================
// Verificación local: usuario + contraseña contra el hash guardado
// ============================================================

/**
 * Busca al empleado por su usuario (normalizado, sin distinguir mayúsculas).
 *
 * Si hay varias filas con el mismo usuario, prefiere la ACTIVA: cambiar
 * el PIN revoca al viejo y crea uno nuevo con el mismo usuario (mismo
 * hash de clave, misma cuenta de Auth), y `genId` es ordenable por
 * tiempo, así que la fila vieja revocada sale antes en el orden de PK.
 * Sin esta preferencia, el login (nube y local) encontraba la revocada
 * y el empleado recién cambiado de PIN no podía entrar. Si no hay ninguna
 * activa, se devuelve la primera (revocada): el login falla entonces con
 * «revocado», que es el error correcto.
 */
export function buscarEmpleadoPorUsuario(empleados: Empleado[], usuario: string): Empleado | undefined {
  const v = normalizarUsuarioEmpleado(usuario);
  if (!v) return undefined;
  const coinciden = empleados.filter((e) => normalizarUsuarioEmpleado(e.usuario ?? '') === v);
  return coinciden.find((e) => e.activo) ?? coinciden[0];
}

export type ErrorAccesoEmpleado = 'revocado' | 'credencial-caducada' | 'sin-clave' | 'bloqueado' | 'clave-incorrecta';

export type ResultadoAccesoEmpleado =
  | { ok: true; sesion: SesionEmpleadoLocal }
  | { ok: false; error: ErrorAccesoEmpleado; intentosRestantes: number; bloqueadoHastaMs: number };

/** Texto en español del error de acceso (lo muestra quien llama). */
export function mensajeErrorAcceso(resultado: Extract<ResultadoAccesoEmpleado, { ok: false }>): string {
  switch (resultado.error) {
    case 'revocado':
      return 'Este empleado fue revocado. Pídele al jefe que lo cree de nuevo.';
    case 'credencial-caducada':
      return 'La credencial caducó: el teléfono lleva más de 7 días sin sincronizar. Pídele al jefe que lo vuelva a emparejar.';
    case 'sin-clave':
      return 'Este empleado no tiene usuario ni contraseña: pídele al jefe que le añada el acceso.';
    case 'bloqueado': {
      const minutos = Math.max(1, Math.ceil((resultado.bloqueadoHastaMs - Date.now()) / 60000));
      return `Demasiados intentos. Espera ${minutos} min e inténtalo de nuevo.`;
    }
    case 'clave-incorrecta':
      return resultado.intentosRestantes > 0
        ? `Usuario o contraseña incorrectos. Te quedan ${resultado.intentosRestantes} intentos.`
        : 'Usuario o contraseña incorrectos.';
  }
}

/**
 * Verifica usuario + contraseña contra el hash guardado en el registro
 * del empleado. NO toca la red: funciona sin internet. Con acierto,
 * abre la sesión del día y la guarda; con fallo, cuenta el intento
 * (con bloqueo por usuario, como el PIN del jefe).
 */
export async function iniciarSesionLocal(
  empleado: Empleado,
  clave: string,
  ahoraMs: number = Date.now()
): Promise<ResultadoAccesoEmpleado> {
  const usuario = normalizarUsuarioEmpleado(empleado.usuario ?? '');
  if (!empleado.activo) {
    return { ok: false, error: 'revocado', intentosRestantes: 0, bloqueadoHastaMs: 0 };
  }
  if (credencialCaducada(empleado, ahoraMs)) {
    return { ok: false, error: 'credencial-caducada', intentosRestantes: 0, bloqueadoHastaMs: 0 };
  }
  if (!empleado.claveHash) {
    return { ok: false, error: 'sin-clave', intentosRestantes: 0, bloqueadoHastaMs: 0 };
  }
  const bloqueo = leerBloqueo(usuario);
  if (bloqueo.bloqueadoHasta > ahoraMs) {
    return { ok: false, error: 'bloqueado', intentosRestantes: 0, bloqueadoHastaMs: bloqueo.bloqueadoHasta };
  }
  const vale = await verificarPin(clave, empleado.claveHash);
  if (!vale) {
    const estado = registrarFalloEmpleado(usuario, ahoraMs);
    return {
      ok: false,
      error: 'clave-incorrecta',
      intentosRestantes: Math.max(0, PIN_MAX_INTENTOS - estado.fallos),
      bloqueadoHastaMs: estado.bloqueadoHasta,
    };
  }
  registrarAciertoEmpleado(usuario);
  return { ok: true, sesion: abrirSesionLocal(empleado, ahoraMs) };
}

/**
 * Abre la sesión del día SIN verificar la contraseña: la verificación
 * ya la hizo quien llama (login directo por nube, rediseño 2026-12-07:
 * la nube verificó la contraseña y la membresía). Misma sesión que
 * `iniciarSesionLocal` (mismo formato, misma caducidad a medianoche).
 */
export function abrirSesionLocal(empleado: Empleado, ahoraMs: number = Date.now()): SesionEmpleadoLocal {
  const sesion: SesionEmpleadoLocal = {
    empleadoId: empleado.id,
    usuario: normalizarUsuarioEmpleado(empleado.usuario ?? ''),
    nombre: empleado.nombre,
    inicioMs: ahoraMs,
    expiraMs: finDelDiaMs(ahoraMs),
  };
  guardarSesionLocal(sesion);
  return sesion;
}

// ============================================================
// Vínculo con la cuenta del servidor
// ============================================================

/** Estado del vínculo entre el empleado y su cuenta de Auth. */
export type VinculoCuenta = 'vinculada' | 'pendiente' | 'sin-cuenta';

/**
 * ¿Cómo está el vínculo? `vinculada` = la membresía local ya trae el
 * id de la cuenta de Auth; `pendiente` = el empleado tiene usuario y
 * contraseña pero su cuenta aún no se creó o no se vinculó (se vincula
 * al entrar con internet); `sin-cuenta` = empleado viejo sin usuario.
 */
export function vinculoCuentaDe(empleado: Empleado | null, miembro: Miembro | undefined | null): VinculoCuenta {
  if (miembro?.authUserId) return 'vinculada';
  if (empleado?.usuario) return 'pendiente';
  return 'sin-cuenta';
}

/** Texto corto del vínculo para «Nube y cuenta». */
export function textoVinculo(vinculo: VinculoCuenta): string {
  return vinculo === 'vinculada'
    ? 'Cuenta vinculada'
    : vinculo === 'pendiente'
      ? 'Cuenta pendiente de vincular'
      : 'Sin cuenta';
}

/** El `cliente` de las funciones de nube de este archivo es el cliente Supabase entero: en los tests se pasa uno falso (solo `auth`/`rpc`) y en la app el real. */

/**
 * Tope de cada llamada a la nube al entrar o crear una cuenta (H-E5:
 * sin tope, una conexión colgada dejaba el login muerto; el login local
 * sigue después). Más corto que el de la sync (30 s): aquí el usuario
 * está esperando delante del formulario y puede reintentar.
 */
export const TIMEOUT_ENTRAR_NUBE_MS = 15_000;

/** Error con código estable, para que quien llama distinga el caso sin mirar el texto. */
export type ErrorNubeEmpleado = Error & { codigo?: string };

export function errorConCodigo(mensaje: string, codigo: string): ErrorNubeEmpleado {
  const e = new Error(mensaje) as ErrorNubeEmpleado;
  e.codigo = codigo;
  return e;
}

/** ¿Es este error «sin membresía» (la cuenta existe pero no está en ninguna tienda)? */
export function esErrorSinMembresia(e: unknown): boolean {
  return (e as ErrorNubeEmpleado | null)?.codigo === 'sin-membresia';
}

/**
 * ¿Es este error una decisión DEFINITIVA del login por nube? Son los
 * casos en los que NO se cae al login local: sin membresía, sin registro
 * bajado, o empleado revocado. Si cayeran al local, el error que vería
 * el empleado sería otro («contraseña incorrecta») y escondería el real.
 */
export function esErrorDefinitivoNube(e: unknown): boolean {
  const codigo = (e as ErrorNubeEmpleado | null)?.codigo;
  return codigo === 'sin-membresia' || codigo === 'sin-registro' || codigo === 'revocado';
}

/** ¿Es este error «usuario ya en uso en la nube» (otra tienda lo tiene)? */
export function esErrorUsuarioEnUso(e: unknown): boolean {
  return (e as ErrorNubeEmpleado | null)?.codigo === 'usuario-en-uso';
}

/** ¿Es este error de red (sin conexión / timeout)? */
export function esErrorSinConexion(e: unknown): boolean {
  return (e as ErrorNubeEmpleado | null)?.codigo === 'sin-conexion';
}

function esUsuarioYaRegistrado(e: unknown): boolean {
  const o = (e ?? {}) as Record<string, unknown>;
  const msg =
    typeof o.message === 'string' ? o.message : e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  const codigo = typeof o.code === 'string' ? o.code : '';
  return /already registered/i.test(msg) || codigo === 'user_already_exists';
}

/**
 * Entra en la cuenta de Auth del empleado (LOGIN DIRECTO, rediseño
 * 2026-12-07): `signIn` con el correo derivado SOLO del usuario
 * (`<usuario>@empleados.tienda`) y comprueba que la cuenta tenga
 * membresía activa en una tienda (`mi_rol()`). Devuelve el correo y
 * la tienda.
 *
 * OJO: `mi_tienda()` NO sirve para comprobar la membresía: devuelve
 * el uid propio cuando no hay membresía activa (coalesce en
 * `tienda_de`, migración 0003), así que nunca es null y el chequeo
 * viejo («sin tienda si `mi_tienda()` es null») estaba muerto: una
 * cuenta revocada entraba igual y abría la sesión local con la fila
 * vieja activa. `mi_rol()` sí distingue: 'empleado' solo con
 * membresía activa, 'jefe' en cualquier otro caso (sin membresía o
 * revocada). Con membresía activa, `mi_tienda()` ya es la tienda del
 * jefe y se devuelve su id.
 *
 * Errores (todos en español, con código estable):
 * - credenciales incorrectas o cuenta inexistente: «Usuario o
 *   contraseña incorrectos…» (Supabase no distingue los dos casos).
 * - sin red: código `sin-conexion` (quien llama cae al login local).
 * - cuenta sin tienda (revocada, o creada sin membresía): código
 *   `sin-membresia` (quien llama NO cae al login local: la nube ya
 *   dijo que esta cuenta no está en ninguna tienda).
 *
 * El `cliente` opcional es solo para las pruebas: sin él se usa el
 * cliente real de `supabase()` (la sesión de nube del teléfono).
 * La contraseña solo vive en esta llamada.
 */
export async function entrarEmpleadoNube(
  usuario: string,
  clave: string,
  cliente?: SupabaseClient
): Promise<{ correo: string; tiendaId: string }> {
  const u = normalizarUsuarioEmpleado(usuario);
  if (!u) throw new Error('Escribe el usuario.');
  if (!clave) throw new Error('Escribe la contraseña.');
  const correo = correoDeUsuarioEmpleado(u);
  const s = cliente ?? (await supabase());
  let resultado: Awaited<ReturnType<SupabaseClient['auth']['signInWithPassword']>>;
  try {
    resultado = await conTimeout(
      s.auth.signInWithPassword({ email: correo, password: clave }),
      TIMEOUT_ENTRAR_NUBE_MS,
      'empleado: entrar en la nube'
    );
  } catch (e) {
    if (esErrorTransitorio(e))
      throw errorConCodigo('Sin conexión con la nube. Revisa la conexión e inténtalo de nuevo.', 'sin-conexion');
    throw new Error(mensajeErrorEntrarCorreo(e));
  }
  const { data, error } = resultado;
  if (error || !data?.user) {
    if (error && esCredencialesInvalidas(error)) {
      throw new Error(
        'Usuario o contraseña incorrectos. Revisa el usuario y la contraseña, o pídele al jefe que cree tu cuenta en la nube.'
      );
    }
    throw new Error(mensajeErrorEntrarCorreo(error ?? new Error('sin-usuario')));
  }
  // La cuenta existe: ¿tiene membresía activa en alguna tienda? Sin
  // membresía activa no ve nada. Se pregunta con `mi_rol()`, no con
  // `mi_tienda()` (ver cabecera: `mi_tienda()` nunca es null).
  let rol: Awaited<ReturnType<SupabaseClient['rpc']>>;
  try {
    rol = await conTimeout(s.rpc('mi_rol'), TIMEOUT_ENTRAR_NUBE_MS, 'empleado: comprobar membresía');
  } catch (e) {
    if (esErrorTransitorio(e))
      throw errorConCodigo('Sin conexión con la nube. Revisa la conexión e inténtalo de nuevo.', 'sin-conexion');
    throw new Error(mensajeErrorEntrarCorreo(e));
  }
  if (rol.error) throw new Error(mensajeErrorEntrarCorreo(rol.error));
  if (rol.data !== 'empleado') {
    throw errorConCodigo(
      'Tu cuenta no está unida a ninguna tienda: pídele al jefe que cree tu cuenta en Equipo.',
      'sin-membresia'
    );
  }
  // Con membresía activa, `mi_tienda()` es la tienda del jefe.
  let tienda: Awaited<ReturnType<SupabaseClient['rpc']>>;
  try {
    tienda = await conTimeout(s.rpc('mi_tienda'), TIMEOUT_ENTRAR_NUBE_MS, 'empleado: comprobar tienda');
  } catch (e) {
    if (esErrorTransitorio(e))
      throw errorConCodigo('Sin conexión con la nube. Revisa la conexión e inténtalo de nuevo.', 'sin-conexion');
    throw new Error(mensajeErrorEntrarCorreo(e));
  }
  if (tienda.error) throw new Error(mensajeErrorEntrarCorreo(tienda.error));
  const tiendaId = tienda.data as string | null;
  if (!tiendaId) {
    throw errorConCodigo(
      'Tu cuenta no está unida a ninguna tienda: pídele al jefe que cree tu cuenta en Equipo.',
      'sin-membresia'
    );
  }
  return { correo, tiendaId };
}

/**
 * ¿Sigue activa la membresía de la cuenta de nube actual en el
 * servidor? Es el chequeo que usa `comprobarEstadoTrasSync` tras cada
 * sync: tras el corte en el servidor la cuenta deja de ver la tienda
 * y `sync_tirar` ya no trae la fila `empleados` con `activo: false`,
 * así que la fila local sola no basta para enterarse de la revocación.
 *
 * Devuelve `true` con membresía activa, `false` sin ella (revocado) y
 * `null` cuando no se pudo saber (sin sesión de nube, sin red, error
 * del servidor, o el cliente falso no trae `rpc`): en ese caso quien
 * llama NO revoca, solo sigue con la fila local. Nunca lanza.
 */
export async function membresiaActivaEnServidor(cliente?: SupabaseClient): Promise<boolean | null> {
  try {
    let s = cliente;
    if (!s) {
      // Sin cliente inyectado: solo se pregunta si hay sesión de nube
      // guardada; sin sesión no hay cuenta que comprobar.
      if (!haySesionNubeGuardada()) return null;
      s = await supabase();
    }
    if (typeof s.rpc !== 'function') return null;
    const r = await conTimeout(s.rpc('mi_rol'), TIMEOUT_ENTRAR_NUBE_MS, 'empleado: comprobar membresía tras sync');
    if (r.error) return null;
    return r.data === 'empleado';
  } catch {
    return null;
  }
}

/**
 * Crea la cuenta de Auth de un empleado (LA CREA EL JEFE, rediseño
 * 2026-12-07, ver ADR-0013). `signUp` con el correo derivado SOLO del
 * usuario y, con la sesión del jefe, la membresía en SU tienda
 * (`agregar_miembro`, que usa `auth.uid()` como tienda). Devuelve el
 * correo y el id de la cuenta (`authUserId`, para la membresía local).
 * La confirmación por correo está desactivada en el proyecto (A0), así
 * que el `signUp` deja la sesión iniciada sin más pasos.
 *
 * Dos clientes a propósito:
 * - `clienteAlta` (SECUNDARIO, otra `storageKey`): el `signUp` inicia
 *   sesión en ESE cliente; si se usara el principal, la sesión del jefe
 *   se pisaría con la del empleado. Al terminar se cierra su sesión
 *   siempre (aunque falle algo).
 * - `clientePrincipal` (el del jefe): con él se crea la membresía;
 *   solo el jefe puede crearla (la función usa su `auth.uid()`).
 *
 * Reintento idempotente: si la cuenta ya existe (el jefe la creó antes
 * y falló la membresía), se entra en ella con la misma contraseña y se
 * sigue; si la contraseña no coincide, el usuario es de otra tienda
 * (código `usuario-en-uso`). Si la membresía ya está activa
 * (`miembro-ya-activo`), se toma como éxito. Sin red: código
 * `sin-conexion` (quien llama crea el empleado solo en local y queda
 * pendiente).
 *
 * Los `cliente*` opcionales son solo para las pruebas: sin ellos se usan
 * los reales (`supabaseAltaEmpleado()` y `supabase()`). La contraseña
 * solo vive en esta llamada.
 */
export async function crearCuentaEmpleadoNube(
  usuario: string,
  clave: string,
  clienteAlta?: SupabaseClient,
  clientePrincipal?: SupabaseClient
): Promise<{ correo: string; authUserId: string }> {
  const u = normalizarUsuarioEmpleado(usuario);
  if (!u) throw new Error('Este empleado no tiene usuario: pídele al jefe que le añada el acceso.');
  if (!clave) throw new Error('Escribe la contraseña.');
  const correo = correoDeUsuarioEmpleado(u);
  const alta = clienteAlta ?? (await supabaseAltaEmpleado());
  const principal = clientePrincipal ?? (await supabase());
  try {
    let yaExiste = false;
    try {
      const { data, error } = await conTimeout(
        alta.auth.signUp({ email: correo, password: clave }),
        TIMEOUT_ENTRAR_NUBE_MS,
        'empleado: crear cuenta en la nube'
      );
      if (error) {
        if (esUsuarioYaRegistrado(error)) {
          yaExiste = true;
        } else {
          throw new Error(mensajeErrorEntrarCorreo(error));
        }
      } else if (!data?.user) {
        // Sin usuario y sin error: la cuenta no se creó (p. ej. el
        // proyecto exige confirmación y no la desactivaron). Se intenta
        // entrar por si la cuenta existe de antes.
        yaExiste = true;
      }
    } catch (e) {
      if (esUsuarioYaRegistrado(e)) {
        yaExiste = true;
      } else if (esErrorTransitorio(e)) {
        throw errorConCodigo('Sin conexión con la nube. Revisa la conexión e inténtalo de nuevo.', 'sin-conexion');
      } else {
        throw new Error(mensajeErrorEntrarCorreo(e));
      }
    }
    if (yaExiste) {
      // La cuenta ya existe: entrar en ella (reintento idempotente).
      let rSignIn: Awaited<ReturnType<SupabaseClient['auth']['signInWithPassword']>>;
      try {
        rSignIn = await conTimeout(
          alta.auth.signInWithPassword({ email: correo, password: clave }),
          TIMEOUT_ENTRAR_NUBE_MS,
          'empleado: entrar en la cuenta existente'
        );
      } catch (e) {
        if (esErrorTransitorio(e))
          throw errorConCodigo('Sin conexión con la nube. Revisa la conexión e inténtalo de nuevo.', 'sin-conexion');
        throw new Error(mensajeErrorEntrarCorreo(e));
      }
      if (rSignIn.error) {
        if (esCredencialesInvalidas(rSignIn.error)) {
          throw errorConCodigo(
            'Ese usuario ya está en uso en la nube: elige otro usuario para este empleado.',
            'usuario-en-uso'
          );
        }
        throw new Error(mensajeErrorEntrarCorreo(rSignIn.error));
      }
    }
    const { data: usuarioAuth, error: errorUsuario } = await alta.auth.getUser();
    if (errorUsuario || !usuarioAuth?.user?.id) {
      throw new Error('No se pudo leer la cuenta creada. Inténtalo de nuevo.');
    }
    const authUserId = usuarioAuth.user.id;
    // Consentimiento (#27, migración 0008): la propia cuenta del
    // empleado, con SU sesión (cliente secundario), consiente ser
    // agregada a la tienda del jefe. Sin esto, agregar_miembro rechaza
    // con 'requiere-consentimiento': conocer el uuid ya no basta para
    // secuestrar una cuenta vacía.
    const { data: usuarioPrincipal, error: errorPrincipal } = await principal.auth.getUser();
    if (errorPrincipal || !usuarioPrincipal?.user?.id) {
      throw new Error('No se pudo leer la cuenta del jefe. Inténtalo de nuevo.');
    }
    const rConsentir = await conTimeout(
      alta.rpc('consentir_membresia', { tienda: usuarioPrincipal.user.id }),
      TIMEOUT_ENTRAR_NUBE_MS,
      'empleado: consentir membresía'
    );
    if (rConsentir.error) {
      if (esErrorTransitorio(rConsentir.error))
        throw errorConCodigo('Sin conexión con la nube. Revisa la conexión e inténtalo de nuevo.', 'sin-conexion');
      throw new Error(mensajeErrorEntrarCorreo(rConsentir.error));
    }
    // La membresía: el jefe añade la cuenta a SU tienda.
    let rMiembro: Awaited<ReturnType<SupabaseClient['rpc']>>;
    try {
      rMiembro = await conTimeout(
        principal.rpc('agregar_miembro', { miembro: authUserId }),
        TIMEOUT_ENTRAR_NUBE_MS,
        'empleado: unir cuenta a la tienda'
      );
    } catch (e) {
      if (esErrorTransitorio(e))
        throw errorConCodigo('Sin conexión con la nube. Revisa la conexión e inténtalo de nuevo.', 'sin-conexion');
      throw new Error(mensajeErrorEntrarCorreo(e));
    }
    if (rMiembro.error) {
      const msg = rMiembro.error.message ?? '';
      if (/miembro-ya-activo/.test(msg)) {
        // Reintento: la membresía ya estaba activa, no hay nada que hacer.
      } else if (/miembro-en-otra-tienda/.test(msg)) {
        throw errorConCodigo(
          'Esa cuenta ya pertenece a otra tienda: elige otro usuario para este empleado.',
          'usuario-en-uso'
        );
      } else {
        throw new Error(mensajeErrorEntrarCorreo(rMiembro.error));
      }
    }
    return { correo, authUserId };
  } finally {
    // La sesión del cliente secundario es solo para crear la cuenta: se cierra siempre.
    await alta.auth.signOut().catch(() => undefined);
  }
}

/**
 * Cambia la contraseña de la cuenta de Auth de un empleado (LA CAMBIA
 * EL JEFE, rediseño 2026-12-07). Para cambiar la contraseña de OTRA
 * cuenta hay que entrar en ella: se entra con la contraseña ACTUAL en
 * el cliente secundario y se cambia con `updateUser`. Por eso el jefe
 * tiene que saber la contraseña actual; si no la sabe, no se puede
 * cambiar la de la nube (el empleado puede cambiarla él mismo desde su
 * teléfono, con su sesión). Se llama ANTES de cambiar el hash local:
 * si la nube falla, el hash local no se toca (las dos quedan como estaban).
 * Al terminar se cierra la sesión del cliente secundario siempre.
 */
export async function cambiarClaveEmpleadoNube(
  usuario: string,
  claveActual: string,
  claveNueva: string,
  clienteAlta?: SupabaseClient
): Promise<{ correo: string }> {
  const u = normalizarUsuarioEmpleado(usuario);
  if (!u) throw new Error('Este empleado no tiene usuario: pídele al jefe que le añada el acceso.');
  if (!claveActual) throw new Error('Escribe la contraseña actual: sin ella no se puede cambiar la de la nube.');
  if (!claveNueva) throw new Error('Escribe la contraseña nueva.');
  const correo = correoDeUsuarioEmpleado(u);
  const alta = clienteAlta ?? (await supabaseAltaEmpleado());
  try {
    let rSignIn: Awaited<ReturnType<SupabaseClient['auth']['signInWithPassword']>>;
    try {
      rSignIn = await conTimeout(
        alta.auth.signInWithPassword({ email: correo, password: claveActual }),
        TIMEOUT_ENTRAR_NUBE_MS,
        'empleado: entrar para cambiar la clave'
      );
    } catch (e) {
      if (esErrorTransitorio(e))
        throw errorConCodigo('Sin conexión con la nube. Revisa la conexión e inténtalo de nuevo.', 'sin-conexion');
      throw new Error(mensajeErrorEntrarCorreo(e));
    }
    if (rSignIn.error) {
      if (esCredencialesInvalidas(rSignIn.error)) {
        throw new Error('La contraseña actual no es correcta.');
      }
      throw new Error(mensajeErrorEntrarCorreo(rSignIn.error));
    }
    let rCambio: Awaited<ReturnType<SupabaseClient['auth']['updateUser']>>;
    try {
      rCambio = await conTimeout(
        alta.auth.updateUser({ password: claveNueva }),
        TIMEOUT_ENTRAR_NUBE_MS,
        'empleado: cambiar la clave'
      );
    } catch (e) {
      if (esErrorTransitorio(e))
        throw errorConCodigo('Sin conexión con la nube. Revisa la conexión e inténtalo de nuevo.', 'sin-conexion');
      throw new Error(mensajeErrorEntrarCorreo(e));
    }
    if (rCambio.error) throw new Error(mensajeErrorEntrarCorreo(rCambio.error));
    return { correo };
  } finally {
    await alta.auth.signOut().catch(() => undefined);
  }
}
