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
 * El VÍNCULO con la cuenta del servidor es aparte: cuando hay internet,
 * la app crea la cuenta de Auth (`signUp` con el correo derivado del
 * usuario) o entra en ella (`signIn` si ya existe), reutilizando el
 * cliente PKCE de A2 (`entrarConCorreo` en `src/sync/nube.ts`). La
 * puerta real es la membresía (`miembros_tienda`): una cuenta sin
 * membresía activa no ve nada, aunque la sesión local funcione.
 *
 * La contraseña NUNCA se guarda: vive solo en la llamada que verifica
 * o vincula, y se olvida al terminar.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { PIN_MAX_INTENTOS, verificarPin } from './pin';
import { correoDeUsuarioEmpleado, normalizarUsuarioEmpleado } from './empleados';
import { credencialCaducada } from '../types/empleado';
import type { Empleado, Miembro } from '../types/empleado';
import { entrarConCorreo, mensajeErrorEntrarCorreo, supabase } from '../sync/nube';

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

/** Busca al empleado por su usuario (normalizado, sin distinguir mayúsculas). */
export function buscarEmpleadoPorUsuario(empleados: Empleado[], usuario: string): Empleado | undefined {
  const v = normalizarUsuarioEmpleado(usuario);
  if (!v) return undefined;
  return empleados.find((e) => normalizarUsuarioEmpleado(e.usuario ?? '') === v);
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
  const sesion: SesionEmpleadoLocal = {
    empleadoId: empleado.id,
    usuario,
    nombre: empleado.nombre,
    inicioMs: ahoraMs,
    expiraMs: finDelDiaMs(ahoraMs),
  };
  guardarSesionLocal(sesion);
  return { ok: true, sesion };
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

/** El `cliente` de `vincularCuentaEmpleado` es el cliente Supabase entero: en los tests se pasa uno falso (solo `auth`) y en la app el real. */

function esUsuarioYaRegistrado(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  const o = (e ?? {}) as Record<string, unknown>;
  const codigo = typeof o.code === 'string' ? o.code : '';
  return /already registered/i.test(msg) || codigo === 'user_already_exists';
}

/**
 * Vincula (o crea) la cuenta del servidor del empleado, con internet.
 * Primera vez: `signUp` con el correo derivado del usuario; si la
 * cuenta ya existe, `signIn` con ese correo y la contraseña (reutiliza
 * `entrarConCorreo` de A2, mismo cliente PKCE y misma sesión persistida
 * que el jefe). Devuelve el correo derivado y el id de la cuenta
 * (`authUserId`, para la membresía local). La confirmación por correo
 * está desactivada en el proyecto (A0), así que el `signUp` deja la
 * sesión iniciada sin más pasos.
 *
 * El `cliente` opcional es solo para las pruebas: sin él se usa el
 * cliente real de `supabase()`. La contraseña solo vive en esta llamada.
 */
export async function vincularCuentaEmpleado(
  empleado: Pick<Empleado, 'id' | 'usuario' | 'cuentaId'>,
  clave: string,
  cliente?: SupabaseClient
): Promise<{ correo: string; authUserId: string }> {
  const usuario = normalizarUsuarioEmpleado(empleado.usuario ?? '');
  if (!usuario) throw new Error('Este empleado no tiene usuario: pídele al jefe que le añada el acceso.');
  if (!clave) throw new Error('Escribe la contraseña.');
  const correo = correoDeUsuarioEmpleado(usuario, empleado);
  const s = cliente ?? (await supabase());
  let yaExiste = false;
  try {
    const { data, error } = await s.auth.signUp({ email: correo, password: clave });
    if (error) {
      if (esUsuarioYaRegistrado(error)) {
        yaExiste = true;
      } else {
        throw error;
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
    } else {
      throw new Error(mensajeErrorEntrarCorreo(e));
    }
  }
  if (yaExiste) {
    // La cuenta ya existe: entrar con ella (mismo camino que el jefe).
    await entrarConCorreo(correo, clave, s);
  }
  const { data: usuarioAuth, error: errorUsuario } = await s.auth.getUser();
  if (errorUsuario || !usuarioAuth?.user?.id) {
    throw new Error('No se pudo leer la cuenta vinculada. Inténtalo de nuevo.');
  }
  return { correo, authUserId: usuarioAuth.user.id };
}
