/**
 * Reglas del equipo (Lote A4): crear/revocar empleados, cambiar PIN,
 * invitación, aprobación de solicitudes, caducidad y camino.
 *
 * Funciones puras (sin Pinia, sin Dexie, sin router) para poder probarlas
 * sin montar la app: el store (`useEquipoStore`) y la vista (`EquipoView`)
 * usan estas mismas reglas, así no hay dos versiones de la verdad. Las
 * dos únicas funciones asíncronas son las que hashean el PIN (`hashPin`
 * es PBKDF2, ver `src/services/pin.ts`); todo lo demás es síncrono.
 *
 * DECISIÓN ROLES (informe de librerías 2026-12-06, §1.4): NO se instala
 * CASL. Con solo 2 roles (jefe / empleado) y una sola pantalla nueva,
 * un mapa de permisos a mano + el guard del router bastan y pesan cero.
 * El mapa es `PERMISOS_POR_ROL` + `puede(rol, accion)`; cuando llegue
 * el tercer rol (encargado) se migra a `@casl/ability` + `@casl/vue`
 * sin tocar las vistas (la API `puede` se mantiene). La seguridad real
 * de los datos vive en Supabase (RLS + membresía, Lote A3); esto solo
 * decide qué se muestra y qué se permite en la app.
 *
 * DECISIÓN CÓDIGO DE INVITACIÓN: el código de 6 dígitos de aquí NO es
 * el código de enlace de `src/sync/codigo.ts` (ese codifica un SDP de
 * WebRTC en base45 para el emparejamiento). La invitación es solo
 * `TP-INV-<empleadoId>-<6 dígitos>`: el empleado lo escribe o lo
 * escanea (el QR se dibuja con `qrACanvas` de `src/sync/qr.ts`, que
 * sí se reutiliza). La entrega del acceso por WiFi/QR es del Lote A5;
 * aquí solo se genera y se muestra.
 *
 * SOLICITUDES PENDIENTES: no hay tabla nueva. Una solicitud es una fila
 * en `miembros` con `activo: false` y un empleado ACTIVO detrás: el
 * empleado existe (lo creó el jefe) pero su membresía aún no está
 * aprobada. Aprobar = `activo: true` + `fechaAlta`; rechazar = borrar
 * la fila. Se distingue de una revocación porque al revocar también se
 * pone `activo: false` en el EMPLEADO (`esSolicitudPendiente` exige
 * empleado activo).
 *
 * REVOCACIÓN PENDIENTE DE ENTREGA: la revocación viaja como una fila
 * más por `cambios` (local y nube). No hay acuse de recibo en v1, así
 * que «pendiente de entrega» es una heurística honesta: el empleado
 * está revocado y alguno de sus teléfonos vinculados no se ha visto
 * desde la revocación (o sea, aún no pudo recibirla). Cuando el
 * teléfono sincroniza, su `ultimaVezVisto` avanza y la marca se quita
 * sola. El corte en el servidor (`revocar_miembro` en `miembros_tienda`)
 * es inmediato y no espera al teléfono (Lote A3/A10).
 *
 * CREDENCIALES TEMPORALES (correo + clave): el jefe las define al crear
 * al empleado SOLO si se va a vincular cuenta (D9: la llamada `signUp`
 * corre en el teléfono del empleado al enlazar, con internet). NUNCA se
 * guardan en Dexie ni se sincronizan ni van en el QR: viven solo en el
 * teléfono del jefe, en el registro local de invitaciones del store
 * (`localStorage`, nunca sale de ahí). El QR lleva solo empleado + código.
 */
import { addDays, formatDistanceToNow, isAfter, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import { hashPin } from './pin';
import { CADUCIDAD_CREDENCIAL_DIAS, caducidadCredencialDesde, credencialCaducada } from '../types/empleado';
import type { DispositivoEquipo, Empleado, Miembro } from '../types/empleado';
import { genId } from '../utils/id';

// ============================================================
// Roles y permisos (mapa a mano, 2 roles; ver cabecera)
// ============================================================

/** Roles que existen hoy. El encargado queda para el futuro (D14). */
export type RolEquipo = 'jefe' | 'empleado';

/** Acciones que el mapa de permisos conoce. */
export type AccionEquipo = 'gestionar-equipo' | 'vender' | 'ver-equipo';

/**
 * Mapa de permisos a mano. El jefe lo puede todo; el empleado solo vende
 * (y ve sus propias ventas, Lote A6). Equipo es solo del jefe.
 */
export const PERMISOS_POR_ROL: Record<RolEquipo, AccionEquipo[]> = {
  jefe: ['gestionar-equipo', 'vender', 'ver-equipo'],
  empleado: ['vender'],
};

/** ¿Puede este rol hacer esta acción? */
export function puede(rol: RolEquipo, accion: AccionEquipo): boolean {
  return (PERMISOS_POR_ROL[rol] ?? []).includes(accion);
}

/** ¿Puede este rol entrar a Equipo? Atajo del mapa (solo jefe). */
export function puedeVerEquipo(rol: RolEquipo): boolean {
  return puede(rol, 'ver-equipo');
}

// ============================================================
// Validación de los datos que escribe el jefe
// ============================================================

/** Longitud máxima del nombre de empleado (evita nombres kilométricos en la lista). */
export const NOMBRE_EMPLEADO_MAX = 60;

/** El PIN del empleado es EXACTAMENTE 4 dígitos (diseño §2.1). */
export const PIN_EMPLEADO_DIGITOS = 4;

/** Clave temporal mínima: la que exige Supabase Auth (6). */
export const CLAVE_TEMPORAL_MIN = 6;

export type ResultadoValidacion = { ok: true } | { ok: false; error: string };

function error(msg: string): ResultadoValidacion {
  return { ok: false, error: msg };
}

/** Nombre: no vacío, sin espacios de más, con tope de longitud. */
export function validarNombreEmpleado(nombre: string): ResultadoValidacion {
  const limpio = String(nombre ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!limpio) return error('Escribe el nombre del empleado');
  if (limpio.length > NOMBRE_EMPLEADO_MAX)
    return error(`El nombre no puede tener más de ${NOMBRE_EMPLEADO_MAX} caracteres`);
  return { ok: true };
}

/** Normaliza el nombre como se guarda (misma regla que los clientes). */
export function normalizarNombreEmpleado(nombre: string): string {
  return String(nombre ?? '')
    .trim()
    .replace(/\s+/g, ' ');
}

/** PIN del empleado: exactamente 4 dígitos, solo números. */
export function validarPinEmpleado(pin: string): ResultadoValidacion {
  const v = String(pin ?? '').trim();
  if (!/^\d+$/.test(v)) return error('El PIN solo puede tener dígitos');
  if (v.length !== PIN_EMPLEADO_DIGITOS)
    return error(`El PIN del empleado tiene que tener ${PIN_EMPLEADO_DIGITOS} dígitos`);
  return { ok: true };
}

/**
 * Correo del empleado (opcional): si se escribe, tiene que parecer un
 * correo. Vacío = empleado sin cuenta (solo local, se vincula luego).
 */
export function validarCorreoEmpleado(correo: string): ResultadoValidacion {
  const v = String(correo ?? '').trim();
  if (!v) return { ok: true };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return error('Ese correo no parece válido');
  return { ok: true };
}

/**
 * Clave temporal (opcional, solo con correo): mínimo de Supabase Auth.
 * La clave temporal la define el jefe y el empleado la cambia al entrar.
 */
export function validarClaveTemporal(clave: string, correo: string): ResultadoValidacion {
  const c = String(clave ?? '');
  const tieneCorreo = String(correo ?? '').trim() !== '';
  if (!tieneCorreo) return { ok: true };
  if (c.length < CLAVE_TEMPORAL_MIN)
    return error(`La clave temporal tiene que tener al menos ${CLAVE_TEMPORAL_MIN} caracteres`);
  return { ok: true };
}

// ============================================================
// Código de invitación (6 dígitos) + texto que viaja en el QR
// ============================================================

/** Prefijo del texto de invitación (distinto del `TP1` de enlace WebRTC). */
export const PREFIJO_INVITACION = 'TP-INV';

/**
 * Genera un código de invitación de 6 dígitos (100000–999999: el primer
 * dígito nunca es 0, para que el código siempre se lea como 6 dígitos).
 * `aleatorio` es inyectable para los tests (por defecto `Math.random`).
 */
export function generarCodigoInvitacion(aleatorio: () => number = Math.random): string {
  return String(100000 + Math.floor(aleatorio() * 900000));
}

/** ¿Tiene pinta de código de invitación (6 dígitos)? */
export function esCodigoInvitacion(codigo: string): boolean {
  return /^\d{6}$/.test(String(codigo ?? '').trim());
}

/**
 * Texto que se muestra y se pone en el QR: empleado + código. No lleva
 * nombres, correos ni claves: solo lo necesario para que el teléfono del
 * empleado sepa a qué invitación responde (la entrega es del Lote A5).
 */
export function textoInvitacion(empleadoId: string, codigo: string): string {
  return `${PREFIJO_INVITACION}-${empleadoId}-${codigo}`;
}

/**
 * Lee un texto de invitación. Devuelve empleado + código, o null si no
 * es una invitación válida (código de enlace WebRTC, texto cualquiera…).
 */
export function parsearTextoInvitacion(texto: string): { empleadoId: string; codigo: string } | null {
  const limpio = String(texto ?? '').trim();
  const partes = limpio.split('-');
  if (partes.length !== 4) return null;
  if (partes[0] !== 'TP' || partes[1] !== 'INV') return null;
  const empleadoId = partes[2] ?? '';
  const codigo = partes[3] ?? '';
  if (!empleadoId || !esCodigoInvitacion(codigo)) return null;
  return { empleadoId, codigo };
}

// ============================================================
// Crear / revocar / cambiar PIN
// ============================================================

export interface DatosEmpleadoNuevo {
  nombre: string;
  /** PIN en claro (4 dígitos): solo vive en memoria, se hashea y se olvida. */
  pin: string;
}

/**
 * Prepara un empleado nuevo listo para guardar: valida nombre + PIN,
 * hashea el PIN con PBKDF2 (nunca se persiste en claro) y pone la
 * caducidad de la credencial a 7 días desde ahora.
 */
export async function prepararEmpleadoNuevo(datos: DatosEmpleadoNuevo, ahora: Date = new Date()): Promise<Empleado> {
  const nombreOk = validarNombreEmpleado(datos.nombre);
  if (!nombreOk.ok) throw new Error(nombreOk.error);
  const pinOk = validarPinEmpleado(datos.pin);
  if (!pinOk.ok) throw new Error(pinOk.error);
  return {
    id: genId('emp'),
    nombre: normalizarNombreEmpleado(datos.nombre),
    pinHash: await hashPin(datos.pin.trim()),
    activo: true,
    fechaRevocacion: null,
    caducidadCredencial: caducidadCredencialDesde(ahora, CADUCIDAD_CREDENCIAL_DIAS),
  };
}

/**
 * Revoca un empleado: `activo: false` + fecha de revocación. La fila
 * viaja por la red como cualquier cambio y el teléfono revocado se
 * bloquea solo al recibirla (diseño §2.1). No se borra nada: el jefe
 * sigue viendo sus ventas y puede anularlas.
 */
export function revocarEmpleado(empleado: Empleado, ahora: Date = new Date()): Empleado {
  if (!empleado.activo) return empleado;
  return { ...empleado, activo: false, fechaRevocacion: ahora.toISOString() };
}

/**
 * Cambiar el PIN de un empleado es revocarlo y volverlo a crear (diseño
 * §2.1): el PIN viejo deja de funcionar en la siguiente sincronización.
 * Devuelve las dos filas para guardarlas en UNA transacción: la vieja
 * revocada y la nueva (mismo nombre, PIN nuevo, credencial nueva de 7 días).
 */
export async function prepararCambioPin(
  empleado: Empleado,
  pinNuevo: string,
  ahora: Date = new Date()
): Promise<{ revocado: Empleado; nuevo: Empleado }> {
  const pinOk = validarPinEmpleado(pinNuevo);
  if (!pinOk.ok) throw new Error(pinOk.error);
  if (!empleado.activo) throw new Error('No se puede cambiar el PIN de un empleado revocado: créalo de nuevo');
  const revocado = revocarEmpleado(empleado, ahora);
  const nuevo = await prepararEmpleadoNuevo({ nombre: empleado.nombre, pin: pinNuevo }, ahora);
  return { revocado, nuevo };
}

/**
 * Renueva la credencial de un empleado: 7 días más desde ahora. Lo llama
 * la sincronización en cada sync (el jefe no lo toca a mano); aquí está
 * la regla pura para probarla.
 */
export function renovarCredencial(empleado: Empleado, ahora: Date = new Date()): Empleado {
  return { ...empleado, caducidadCredencial: caducidadCredencialDesde(ahora, CADUCIDAD_CREDENCIAL_DIAS) };
}

/** ¿Le queda poco a la credencial (≤ 1 día)? Aviso en Equipo antes de que caduque. */
export function credencialPorCaducar(empleado: Empleado, ahoraMs: number = Date.now()): boolean {
  if (!empleado.caducidadCredencial || !empleado.activo) return false;
  const hasta = parseISO(empleado.caducidadCredencial);
  if (!Number.isFinite(hasta.getTime())) return false;
  return !credencialCaducada(empleado, ahoraMs) && hasta.getTime() - ahoraMs <= 24 * 60 * 60 * 1000;
}

// ============================================================
// Solicitudes pendientes (aprobar / rechazar)
// ============================================================

/**
 * ¿Es esta membresía una solicitud pendiente? Fila en `miembros` con
 * `activo: false` y el empleado ACTIVO detrás (si el empleado está
 * revocado, no es una solicitud: es una revocación).
 */
export function esSolicitudPendiente(miembro: Miembro, empleado: Empleado | undefined): boolean {
  return !miembro.activo && Boolean(empleado?.activo);
}

/** Aprobar: la membresía queda activa y `fechaAlta` es el momento de la aprobación. */
export function aprobarSolicitud(miembro: Miembro, ahora: Date = new Date()): Miembro {
  return { ...miembro, activo: true, fechaAlta: ahora.toISOString() };
}

// ============================================================
// Camino y último contacto (lo que ve el jefe en la lista)
// ============================================================

/**
 * Camino actual del empleado (D5: v1 solo en persona, el enlace remoto
 * queda para después de A9):
 * - `nube`: tiene cuenta vinculada (su `Miembro` lleva `authUserId`).
 * - `local`: sin cuenta, solo por la red local (WiFi/QR).
 * - `sin-vincular`: creado pero sin membresía ni teléfono ligado todavía.
 * La presencia en vivo (quién está conectado ahora mismo) es del
 * Lote A7/A9; aquí solo se dice por qué camino puede llegar.
 */
export type CaminoEmpleado = 'nube' | 'local' | 'sin-vincular';

export function caminoEmpleado(empleado: Empleado, miembro: Miembro | undefined | null): CaminoEmpleado {
  if (miembro?.authUserId) return 'nube';
  if (miembro) return 'local';
  return 'sin-vincular';
}

/** Texto corto del camino para la lista de Equipo. */
export function textoCamino(camino: CaminoEmpleado): string {
  return camino === 'nube' ? 'Por nube' : camino === 'local' ? 'Local' : 'Sin vincular';
}

/** Teléfonos vinculados a este empleado. */
export function dispositivosDeEmpleado(empleadoId: string, dispositivos: DispositivoEquipo[]): DispositivoEquipo[] {
  return dispositivos.filter((d) => d.empleadoId === empleadoId);
}

/**
 * Último contacto con el empleado: la `ultimaVezVisto` más reciente de
 * sus teléfonos vinculados, o null si ninguno se ha visto nunca.
 */
export function ultimoContactoEmpleado(empleadoId: string, dispositivos: DispositivoEquipo[]): string | null {
  const vistos = dispositivosDeEmpleado(empleadoId, dispositivos)
    .map((d) => d.ultimaVezVisto)
    .filter(Boolean);
  if (vistos.length === 0) return null;
  return vistos.sort().at(-1) ?? null;
}

/**
 * «Hace 5 min» / «hace 2 días» a partir de una fecha ISO. Sin fecha =
 * «Nunca». Fecha inválida = «Nunca» (no se inventa un contacto).
 */
export function formatearUltimoContacto(ultimaVezVisto: string | null, ahoraMs: number = Date.now()): string {
  if (!ultimaVezVisto) return 'Nunca';
  const fecha = parseISO(ultimaVezVisto);
  if (!Number.isFinite(fecha.getTime())) return 'Nunca';
  // Un latido del futuro (reloj del otro teléfono adelantado) no es
  // «hace -3 min»: se muestra como «Ahora mismo».
  if (isAfter(fecha, new Date(ahoraMs))) return 'Ahora mismo';
  return formatDistanceToNow(fecha, { addSuffix: true, locale: es });
}

/**
 * ¿La revocación sigue pendiente de entrega? El empleado está revocado y
 * alguno de sus teléfonos vinculados no se ha visto desde la revocación:
 * ese teléfono aún no pudo recibirla. Sin teléfonos vinculados no hay
 * nada que entregar (false). Heurística v1 (ver cabecera): sin acuse
 * de recibo, el último contacto es lo único que se puede comprobar.
 */
export function revocacionPendienteDeEntrega(empleado: Empleado, dispositivos: DispositivoEquipo[]): boolean {
  if (empleado.activo || !empleado.fechaRevocacion) return false;
  const vinculados = dispositivosDeEmpleado(empleado.id, dispositivos);
  if (vinculados.length === 0) return false;
  const revocadaEn = parseISO(empleado.fechaRevocacion);
  if (!Number.isFinite(revocadaEn.getTime())) return false;
  return vinculados.some((d) => {
    const visto = parseISO(d.ultimaVezVisto);
    return !Number.isFinite(visto.getTime()) || isAfter(revocadaEn, visto);
  });
}

/**
 * Fecha ISO hasta la que vale la credencial, contando 7 días desde
 * `desde`. Re-exportado para quien lo necesite sin importar los tipos.
 */
export function nuevaCaducidad(desde: Date = new Date()): string {
  return addDays(desde, CADUCIDAD_CREDENCIAL_DIAS).toISOString();
}
