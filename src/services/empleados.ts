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
 * USUARIO + CONTRASEÑA (D9 NUEVO, 2026-12-07, orden de Alain; ver
 * ADR-0013, sustituye al D9 viejo de correo + clave temporal + QR):
 * el jefe define al crear al empleado un USUARIO y una CONTRASEÑA.
 * La contraseña se guarda SOLO como hash PBKDF2 (`claveHash`, con las
 * mismas funciones `hashPin`/`verificarPin` de `src/services/pin.ts`:
 * son un hash genérico de secreto, el nombre es histórico). El usuario
 * se mapea a un correo interno de Auth Supabase con la regla
 * `correoDeUsuarioEmpleado`: `<usuario>@empleados.tienda` (dominio
 * interno, no real). El usuario es GLOBALMENTE único (lo impone Auth
 * al crear la cuenta): dos tiendas con el mismo usuario chocarían, y
 * el jefe tiene que elegir otro. Por eso el correo se deriva SOLO del
 * usuario: en un teléfono nuevo el empleado solo sabe su usuario y su
 * contraseña, y la app tiene que derivar el correo sin tener el
 * registro del empleado (login directo, rediseño 2026-12-07, ver
 * ADR-0013). La cuenta de Auth la crea EL JEFE al crear al empleado
 * (o después, desde Equipo, «Crear cuenta en la nube»); el empleado
 * NUNCA hace `signUp` desde su teléfono. La puerta real sigue siendo
 * la membresía (`miembros`/`miembros_tienda`): una cuenta sin
 * membresía activa no ve nada.
 *
 * MIGRACIÓN (rediseño 2026-12-07): los empleados creados antes
 * usaban `<usuario>.<cuentaId>@empleados.tienda` (sufijo estable por
 * empleado, `cuentaId`). Esas cuentas viejas quedan sin membresía en
 * el flujo nuevo: el jefe les crea la cuenta nueva con «Crear cuenta
 * en la nube» (que revoca la membresía vieja). El campo `cuentaId`
 * se conserva en el tipo solo por los registros viejos; los empleados
 * nuevos ya no lo reciben.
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

/** Contraseña mínima del empleado: 8 caracteres (por encima del mínimo de Supabase Auth, 6). */
export const CLAVE_EMPLEADO_MIN = 8;
/** Contraseña máxima del empleado (tope de seguridad, no de Supabase). */
export const CLAVE_EMPLEADO_MAX = 128;

/** Usuario mínimo/máximo (3–30 caracteres, ver `validarUsuarioEmpleado`). */
export const USUARIO_EMPLEADO_MIN = 3;
export const USUARIO_EMPLEADO_MAX = 30;

/**
 * Dominio interno del correo derivado del usuario (D9 nuevo): NO es un
 * dominio real ni recibe correo; solo es la forma en que el usuario del
 * empleado se convierte en un correo válido para Supabase Auth. La
 * confirmación por correo está desactivada en el proyecto (A0), así que
 * nunca se envía nada a esta dirección.
 */
export const DOMINIO_EMPLEADOS = 'empleados.tienda';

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
 * Normaliza un usuario: minúsculas, sin espacios de más. El usuario se
 * guarda siempre así, para que «Ana», «ANA» y «ana» sean el mismo.
 */
export function normalizarUsuarioEmpleado(usuario: string): string {
  return String(usuario ?? '')
    .trim()
    .toLowerCase();
}

/**
 * Usuario del empleado: 3–30 caracteres, solo letras, dígitos, punto,
 * guion y guion bajo, sin empezar ni terminar en punto/guion/guion bajo
 * (así el correo derivado nunca tiene un local inválido).
 */
export function validarUsuarioEmpleado(usuario: string): ResultadoValidacion {
  const v = normalizarUsuarioEmpleado(usuario);
  if (!v) return error('Escribe el usuario del empleado');
  if (v.length < USUARIO_EMPLEADO_MIN)
    return error(`El usuario tiene que tener al menos ${USUARIO_EMPLEADO_MIN} caracteres`);
  if (v.length > USUARIO_EMPLEADO_MAX)
    return error(`El usuario no puede tener más de ${USUARIO_EMPLEADO_MAX} caracteres`);
  if (!/^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$/.test(v))
    return error('El usuario solo puede tener letras, números, punto, guion y guion bajo');
  return { ok: true };
}

/**
 * Contraseña del empleado: mínimo 8 caracteres y tope de seguridad
 * (128), con al menos una letra y un número. La contraseña la define
 * el jefe en persona y el empleado la escribe en su propio teléfono,
 * pero una de 6 caracteres sin más (la regla vieja, el mínimo de
 * Supabase Auth) se adivina demasiado fácil: es la credencial de la
 * cuenta de Auth del empleado. El rediseño profundo (no sincronizar
 * el hash a todos los miembros de la tienda) NO se hace: queda
 * documentado como pendiente, no se toca.
 */
export function validarClaveEmpleado(clave: string): ResultadoValidacion {
  const c = String(clave ?? '');
  if (c.length < CLAVE_EMPLEADO_MIN)
    return error(`La contraseña tiene que tener al menos ${CLAVE_EMPLEADO_MIN} caracteres`);
  if (c.length > CLAVE_EMPLEADO_MAX)
    return error(`La contraseña no puede tener más de ${CLAVE_EMPLEADO_MAX} caracteres`);
  if (!/[a-zA-Z]/.test(c) || !/[0-9]/.test(c))
    return error('La contraseña tiene que tener al menos una letra y un número');
  return { ok: true };
}

/**
 * ¿Ya usa otro empleado activo este usuario? La comparación es sobre el
 * usuario normalizado; `excluirId` es el empleado que se está editando
 * (al reasignar su propio usuario no choca consigo mismo). La unicidad
 * es GLOBAL (el usuario es la cuenta de Auth, ver `correoDeUsuarioEmpleado`):
 * este chequeo local solo caza los duplicados de ESTA tienda; si el
 * usuario ya lo usa otra tienda, lo dice la nube al crear la cuenta
 * («Crear cuenta en la nube» / crear empleado) y el jefe elige otro.
 */
export function usuarioEnUso(usuario: string, empleados: Empleado[], excluirId?: string): boolean {
  const v = normalizarUsuarioEmpleado(usuario);
  if (!v) return false;
  return empleados.some((e) => e.id !== excluirId && e.activo && normalizarUsuarioEmpleado(e.usuario ?? '') === v);
}

/**
 * Correo de Auth Supabase derivado del usuario (D9 nuevo, rediseño
 * 2026-12-07, ver ADR-0013): la regla es `<usuario>@empleados.tienda`.
 * Solo depende del usuario: en un teléfono nuevo el empleado solo sabe
 * su usuario y su contraseña, y la app deriva el correo sin tener el
 * registro del empleado (login directo). El usuario es globalmente
 * único: si ya existe una cuenta con ese usuario, Auth rechaza el
 * `signUp` y el jefe tiene que elegir otro.
 *
 * Antes (hasta 2026-12-07) la regla era `<usuario>.<cuentaId>@empleados.tienda`
 * con un sufijo estable por empleado; esas cuentas viejas se migran con
 * «Crear cuenta en la nube» (ver ADR-0013).
 */
export function correoDeUsuarioEmpleado(usuario: string): string {
  const u = normalizarUsuarioEmpleado(usuario);
  return `${u}@${DOMINIO_EMPLEADOS}`;
}

/**
 * Lee un correo derivado: devuelve usuario + sufijo, o null si no es
 * un correo de empleado (otro dominio, o formato distinto). Es la
 * inversa de `correoDeUsuarioEmpleado`, para mostrar de qué empleado
 * es una sesión de nube. El formato nuevo no lleva sufijo (`sufijo: ''`);
 * el formato viejo (`<usuario>.<cuentaId>@empleados.tienda`) se sigue
 * leyendo por los registros y sesiones viejos. OJO: un usuario con
 * puntos en formato viejo es ambiguo (se parte por el último punto);
 * en el formato nuevo el usuario es todo lo que va antes de `@`.
 */
export function usuarioDeCorreoEmpleado(correo: string): { usuario: string; sufijo: string } | null {
  const v = String(correo ?? '')
    .trim()
    .toLowerCase();
  const arroba = `@${DOMINIO_EMPLEADOS}`;
  if (!v.endsWith(arroba)) return null;
  const local = v.slice(0, -arroba.length);
  if (!local) return null;
  const punto = local.lastIndexOf('.');
  if (punto === -1) {
    // Formato nuevo: sin punto, el usuario es todo el local y no hay sufijo.
    return { usuario: local, sufijo: '' };
  }
  // Punto al principio o al final: no es un usuario válido.
  if (punto === 0 || punto === local.length - 1) return null;
  // Formato viejo: `<usuario>.<cuentaId>`, se parte por el último punto.
  const usuario = local.slice(0, punto);
  const sufijo = local.slice(punto + 1);
  if (!usuario || !sufijo) return null;
  return { usuario, sufijo };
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
  /**
   * PIN en claro (4 dígitos): solo vive en memoria, se hashea y se
   * olvida. OPCIONAL en el alta (R8, revisión final): el empleado
   * identificado entra con usuario + contraseña y nunca usa el PIN
   * para entrar. Sin PIN, `pinHash` queda vacío («sin PIN»); el jefe
   * puede ponerle uno después con «Cambiar PIN». El PIN sigue
   * existiendo como dato (cambio de PIN, PIN de anulación).
   */
  pin?: string | undefined;
  /**
   * Usuario de acceso (D9 nuevo): si se da, la contraseña es
   * obligatoria; si no se da, el empleado queda solo con PIN local
   * (empleado viejo o sin cuenta todavía; el jefe le añade el acceso
   * luego con `asignarAccesoEmpleado`).
   */
  usuario?: string;
  /** Contraseña en claro: solo vive en memoria, se hashea y se olvida. */
  clave?: string;
  /**
   * Validez de la credencial: `true` = INDEFINIDA (nunca caduca,
   * `caducidadCredencial: null`); `false`/ausente = 7 días desde ahora
   * (se renueva sola en cada sync). La elige el jefe al crear al
   * empleado.
   */
  credencialIndefinida?: boolean | undefined;
}

/**
 * Prepara un empleado nuevo listo para guardar: valida nombre (+ PIN si
 * se da), hashea el PIN con PBKDF2 (nunca se persiste en claro) y pone la
 * caducidad de la credencial a 7 días desde ahora, o INDEFINIDA
 * (`caducidadCredencial: null`, nunca caduca) si se eligió así. Si trae
 * usuario, la contraseña es obligatoria: se valida y se hashea igual
 * (nunca en claro). El usuario es globalmente único (ver
 * `correoDeUsuarioEmpleado`): la cuenta de Auth la crea el jefe después
 * (o al crear, desde Equipo).
 */
export async function prepararEmpleadoNuevo(datos: DatosEmpleadoNuevo, ahora: Date = new Date()): Promise<Empleado> {
  const nombreOk = validarNombreEmpleado(datos.nombre);
  if (!nombreOk.ok) throw new Error(nombreOk.error);
  // R8 (revisión final): el PIN es opcional en el alta; si se da, debe
  // ser válido (4 dígitos) y se hashea; si no, el empleado queda sin PIN.
  const pin = String(datos.pin ?? '').trim();
  let pinHash = '';
  if (pin) {
    const pinOk = validarPinEmpleado(pin);
    if (!pinOk.ok) throw new Error(pinOk.error);
    pinHash = await hashPin(pin);
  }
  const usuario = normalizarUsuarioEmpleado(datos.usuario ?? '');
  const clave = String(datos.clave ?? '');
  if (usuario || clave) {
    const usuarioOk = validarUsuarioEmpleado(usuario);
    if (!usuarioOk.ok) throw new Error(usuarioOk.error);
    const claveOk = validarClaveEmpleado(clave);
    if (!claveOk.ok) throw new Error(claveOk.error);
  }
  const empleado: Empleado = {
    id: genId('emp'),
    nombre: normalizarNombreEmpleado(datos.nombre),
    pinHash,
    activo: true,
    fechaRevocacion: null,
    caducidadCredencial: datos.credencialIndefinida ? null : caducidadCredencialDesde(ahora, CADUCIDAD_CREDENCIAL_DIAS),
  };
  if (usuario) {
    empleado.usuario = usuario;
    empleado.claveHash = await hashPin(clave);
  }
  return empleado;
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
 * Bloqueo temporal remoto (Lote A10, diseño §7.3): el jefe bloquea el
 * terminal de un empleado activo. El teléfono deja de vender hasta que
 * el jefe lo desbloquee; no se borra nada ni se revoca la cuenta. La
 * fila viaja por la red como cualquier cambio. Un empleado revocado no
 * se bloquea (ya no vende): se devuelve tal cual.
 */
export function bloquearEmpleado(empleado: Empleado, ahora: Date = new Date()): Empleado {
  if (!empleado.activo || empleado.bloqueado) return empleado;
  return { ...empleado, bloqueado: true, bloqueadoEn: ahora.toISOString() };
}

/**
 * Quita el bloqueo temporal remoto (Lote A10): el terminal vuelve a
 * vender. No toca nada más; la fecha de bloqueo queda a null.
 */
export function desbloquearEmpleado(empleado: Empleado): Empleado {
  if (!empleado.bloqueado) return empleado;
  return { ...empleado, bloqueado: false, bloqueadoEn: null };
}

/**
 * Cambiar el PIN de un empleado es revocarlo y volverlo a crear (diseño
 * §2.1): el PIN viejo deja de funcionar en la siguiente sincronización.
 * Devuelve las dos filas para guardarlas en UNA transacción: la vieja
 * revocada y la nueva (mismo nombre, PIN nuevo, credencial nueva de 7 días
 * o indefinida si la tenía así). El acceso por usuario+contraseña SE
 * CONSERVA en la fila nueva (mismo usuario, mismo hash de clave):
 * cambiar el PIN no cambia la cuenta de Auth ni el correo derivado (el
 * correo solo depende del usuario). El `cuentaId` viejo, si lo trae, se
 * conserva tal cual (registro viejo).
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
  // La validez de la credencial se conserva: indefinida sigue
  // indefinida (null), con fecha sigue con 7 días desde ahora.
  const nuevo = await prepararEmpleadoNuevo(
    { nombre: empleado.nombre, pin: pinNuevo, credencialIndefinida: !empleado.caducidadCredencial },
    ahora
  );
  if (empleado.usuario) {
    nuevo.usuario = empleado.usuario;
    nuevo.claveHash = empleado.claveHash ?? null;
    nuevo.cuentaId = empleado.cuentaId ?? null;
  }
  return { revocado, nuevo };
}

/**
 * Cambia la contraseña de un empleado (D9 nuevo): misma fila, solo
 * cambia `claveHash` (hasheado con PBKDF2, nunca en claro). No revoca
 * ni crea fila nueva: la contraseña no es la sesión local (esa es el
 * PIN), así que no hace falta el baile de revocar+crear; el hash nuevo
 * viaja por sync como cualquier cambio y la contraseña vieja deja de
 * funcionar en cuanto llega. El usuario no cambia: el correo derivado
 * sigue siendo el mismo. OJO: esto solo cambia el hash LOCAL; la
 * contraseña de la cuenta de Auth la cambia `useEquipoStore.cambiarClave`
 * ANTES, en la nube (con la contraseña actual), para que las dos no
 * se desfasen.
 */
export async function cambiarClaveEmpleado(empleado: Empleado, claveNueva: string): Promise<Empleado> {
  if (!empleado.activo) throw new Error('No se puede cambiar la contraseña de un empleado revocado: créalo de nuevo');
  if (!empleado.usuario) throw new Error('Este empleado no tiene usuario: añade el acceso primero');
  const claveOk = validarClaveEmpleado(claveNueva);
  if (!claveOk.ok) throw new Error(claveOk.error);
  return { ...empleado, claveHash: await hashPin(claveNueva) };
}

/**
 * Añade el acceso por usuario+contraseña a un empleado que no lo tiene
 * (creado antes de A5, solo con PIN local). Misma fila, con usuario y
 * hash de clave. Si ya tiene usuario, no se pisa: para cambiar la
 * contraseña está `cambiarClaveEmpleado`.
 */
export async function asignarAccesoEmpleado(empleado: Empleado, usuario: string, clave: string): Promise<Empleado> {
  if (!empleado.activo) throw new Error('No se puede dar acceso a un empleado revocado: créalo de nuevo');
  if (empleado.usuario) throw new Error('Este empleado ya tiene usuario: usa el cambio de contraseña');
  const usuarioOk = validarUsuarioEmpleado(usuario);
  if (!usuarioOk.ok) throw new Error(usuarioOk.error);
  const claveOk = validarClaveEmpleado(clave);
  if (!claveOk.ok) throw new Error(claveOk.error);
  return {
    ...empleado,
    usuario: normalizarUsuarioEmpleado(usuario),
    claveHash: await hashPin(clave),
  };
}

/**
 * Renueva la credencial de un empleado: 7 días más desde ahora. Lo llama
 * la sincronización en cada sync (el jefe no lo toca a mano); aquí está
 * la regla pura para probarla. Una credencial INDEFINIDA (`null`) no se
 * toca nunca: no se le pone fecha ni caduca.
 */
export function renovarCredencial(empleado: Empleado, ahora: Date = new Date()): Empleado {
  if (!empleado.caducidadCredencial) return empleado;
  return { ...empleado, caducidadCredencial: caducidadCredencialDesde(ahora, CADUCIDAD_CREDENCIAL_DIAS) };
}

/**
 * Cambia la validez de la credencial de un empleado (la elige el jefe
 * desde su fila en Equipo): `indefinida: true` la deja sin caducidad
 * (`null`, nunca caduca); `false` le pone 7 días desde ahora. Misma
 * fila, no revoca ni recrea: solo cambia la caducidad.
 */
export function cambiarValidezCredencial(empleado: Empleado, indefinida: boolean, ahora: Date = new Date()): Empleado {
  return {
    ...empleado,
    caducidadCredencial: indefinida ? null : caducidadCredencialDesde(ahora, CADUCIDAD_CREDENCIAL_DIAS),
  };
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
