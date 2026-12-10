/**
 * Tipos del sistema de cuentas / equipo (Lote A1a, Dexie v15).
 *
 * Tablas nuevas sincronizables: `empleados`, `dispositivos`, `miembros`,
 * `avisos` (D7: los avisos viajan por `cambios` como cualquier fila).
 *
 * Decisiones que fijan estos tipos (ver PLAN-LOTES.md §5 y
 * diseno-micro-internet-tienda.md §5.1):
 * - El jefe crea las cuentas/empleados: no hay auto-registro. El empleado
 *   vende offline con su PIN local y su cuenta de Supabase se crea/vincula
 *   después, cuando hay internet (Corrección 1 y 2).
 * - El PIN del empleado se guarda SOLO como hash PBKDF2 (igual que el PIN
 *   del jefe, ver `src/services/pin.ts`): `pinHash` tiene el formato
 *   `pbkdf2$<iteraciones>$<salt_b64>$<hash_b64>`; el PIN en claro no se
 *   persiste nunca ni viaja por la red.
 * - D9 NUEVO (2026-12-07, orden de Alain; ver ADR-0013): el jefe crea al
 *   empleado con USUARIO y CONTRASEÑA. La contraseña se guarda SOLO como
 *   hash PBKDF2 (`claveHash`, mismo formato y mismas funciones que el
 *   PIN: `hashPin`/`verificarPin` de `src/services/pin.ts` son un hash
 *   genérico de secreto, el nombre es histórico). El usuario se mapea a
 *   un correo interno de Auth Supabase con la regla de
 *   `correoDeUsuarioEmpleado` (`<usuario>@empleados.tienda`, dominio
 *   interno, no real): el usuario es globalmente único y el correo se
 *   deriva solo de él, para que el empleado entre directo en un teléfono
 *   nuevo sin tener su registro (rediseño login directo 2026-12-07).
 *   La cuenta la crea EL JEFE (`crearCuentaNube`); el empleado nunca
 *   hace `signUp` desde su teléfono. Los campos nuevos NO son índices
 *   de Dexie, así que no hace falta subir la versión del esquema (v17
 *   sigue valiendo): Dexie guarda el objeto entero y los campos sin
 *   índice no necesitan migración.
 * - El PIN del jefe NO viaja nunca (la `config` no se sincroniza).
 * - El id de dispositivo es la marca que YA usan `cambios` y `FilaRemota`:
 *   `seguimiento.idDispositivo` (`src/sync/seguimiento.ts`), guardado en
 *   localStorage bajo `tp_dispositivo` y generado una sola vez con
 *   `genId('dev')`. `DispositivoEquipo.id` ES esa misma marca; no se
 *   inventa ningún esquema nuevo de id de dispositivo.
 * - Ventas viejas sin vendedor quedan como «jefe» (D10): no hay migración
 *   de datos; los campos `vendedor`/`dispositivo` de Venta/Fiado se añaden
 *   en el lote A1b, tras integrar r2.
 * - Revocar = `activo: false` + `fechaRevocacion`. Cambiar el PIN de un
 *   empleado es revocarlo y volverlo a crear (diseño §2.1).
 * - La credencial del empleado caduca a los 7 días y se renueva sola en
 *   cada sincronización; un teléfono que no vuelve a sincronizar deja de
 *   poder vender al caducar (diseño §2.1). El jefe puede elegir
 *   credencial INDEFINIDA al crear al empleado (o después, desde su
 *   fila): `caducidadCredencial: null` = nunca caduca. Con indefinida,
 *   un empleado revocado/bloqueado puede seguir entrando sin internet
 *   hasta que su teléfono sincronice; con 7 días el teléfono deja de
 *   funcionar offline a los 7 días como máximo aunque no sincronice.
 *   Las fechas nuevas de este lote usan `date-fns` (veredicto de
 *   caducidad se calcula con `addDays` (`caducidadCredencialDesde`) y
 *   se comprueba con `parseISO`/`isAfter`. Nunca Moment.js.
 */

import { addDays, isAfter, parseISO } from 'date-fns';

/** Rol de un teléfono dentro de la tienda. Un solo jefe (D12). */
export type RolDispositivo = 'jefe' | 'empleado';

/** Rol de un miembro de la tienda. Solo existe el rol empleado (D1). */
export type RolMiembro = 'empleado';

/**
 * Empleado creado por el jefe (tabla `empleados`, sincronizable).
 * Solo el jefe la escribe.
 */
export interface Empleado {
  id: string;
  nombre: string;
  /**
   * Hash PBKDF2 del PIN de 4 dígitos del empleado (ver `src/services/pin.ts`:
   * `hashPin` / `verificarPin`). Nunca el PIN en claro. Vacío («») =
   * empleado sin PIN (el PIN es opcional en el alta desde la revisión
   * final: el empleado identificado entra con usuario + contraseña).
   */
  pinHash: string;
  /**
   * Usuario de acceso del empleado (D9 nuevo, 2026-12-07): lo define el
   * jefe al crear al empleado, único entre los empleados de la tienda,
   * en minúsculas. Ausente/null = empleado creado antes de A5 (sin
   * acceso por usuario+contraseña; el jefe se lo añade con
   * `asignarAccesoEmpleado`). El usuario por sí solo no es la cuenta:
   * el correo de Auth se deriva con `correoDeUsuarioEmpleado`.
   */
  usuario?: string | null;
  /**
   * Hash PBKDF2 de la contraseña del empleado (D9 nuevo): mismo formato
   * que `pinHash` (`pbkdf2$…`, ver `src/services/pin.ts`). Nunca la
   * contraseña en claro. Ausente/null = sin contraseña definida.
   */
  claveHash?: string | null;
  /**
   * LEGADO (rediseño login directo 2026-12-07): sufijo estable de la
   * cuenta del empleado (8 caracteres base36) que formaba parte del
   * correo derivado viejo (`<usuario>.<cuentaId>@empleados.tienda`).
   * Los empleados nuevos ya no lo reciben (el correo es solo
   `<usuario>@empleados.tienda`); se conserva en el tipo por los
   * registros viejos que aún lo traen.
   */
  cuentaId?: string | null;
  /**
   * `false` = revocado (o dado de baja). Revocar es poner `activo: false`
   * y `fechaRevocacion`; la fila viaja por la red como cualquier cambio y
   * el teléfono revocado se bloquea solo al recibirla.
   */
  activo: boolean;
  /** Fecha ISO de la revocación; ausente/null si nunca se revocó. */
  fechaRevocacion?: string | null;
  /**
   * Fecha ISO hasta la que vale la credencial del empleado (7 días desde
   * la última sincronización; se renueva en cada sync). Ausente/null =
   * credencial INDEFINIDA: nunca caduca (elección del jefe al crear al
   * empleado o después, desde su fila). Los empleados creados antes de
   * este campo también la traen en null y ya se trataban igual (nunca
   * caducan, ver `credencialCaducada`).
   */
  caducidadCredencial?: string | null;
  /**
   * Bloqueo temporal remoto (Lote A10, diseño §7.3): el jefe lo pone
   * desde Equipo y el terminal deja de vender hasta que el jefe lo
   * quita. No borra nada ni revoca: solo bloquea la venta. La fila
   * viaja por la red como cualquier cambio y el teléfono obedece al
   * recibirla. Ausente/false = no bloqueado.
   */
  bloqueado?: boolean;
  /** Fecha ISO en la que el jefe bloqueó el terminal; null si nunca. */
  bloqueadoEn?: string | null;
}

/**
 * Teléfono de la tienda (tabla `dispositivos`, sincronizable).
 * Lo registra el jefe (nombre y rol) y cada teléfono actualiza su latido.
 */
export interface DispositivoEquipo {
  /**
   * Id del dispositivo: la marca `dispositivo` de `src/sync/seguimiento.ts`
   * (`seguimiento.idDispositivo`, localStorage `tp_dispositivo`, con forma
   * `dev_...`). Es el mismo valor que viaja en `cambios.dispositivo` y en
   * `FilaRemota.dispositivo`, y el que llevarán `Venta.dispositivo` y los
   * abonos (A1b).
   */
  id: string;
  /** Nombre que le puso el jefe («Teléfono de Ana»). */
  nombre: string;
  rol: RolDispositivo;
  /** Empleado ligado a este teléfono (rol empleado); null en el teléfono del jefe. */
  empleadoId?: string | null;
  /** Última vez visto (fecha ISO): latido del teléfono. */
  ultimaVezVisto: string;
  /** Versión de la app instalada en ese teléfono. */
  versionApp?: string;
}

/**
 * Membresía local de un empleado en la tienda (tabla `miembros`,
 * sincronizable). Solo el jefe la escribe, al aprobar la invitación.
 * Es el espejo local de `miembros_tienda` en el servidor (migración 0003,
 * Lote A3): la puerta real es la membresía activa.
 */
export interface Miembro {
  id: string;
  /** Empleado al que pertenece esta membresía. */
  empleadoId: string;
  /**
   * Id de la cuenta de Supabase del empleado (uid de Auth); `null` si el
   * empleado no tiene cuenta (modo sin cuenta, solo local).
   */
  authUserId: string | null;
  rol: RolMiembro;
  /** `false` = membresía revocada: sin membresía activa no hay acceso. */
  activo: boolean;
  /** Fecha ISO del alta (aprobación del jefe). */
  fechaAlta: string;
}

/**
 * Aviso de una vía del jefe a un empleado (tabla `avisos`, sincronizable,
 * D7). No es un chat: aparece como tarjeta en la pantalla de ventas del
 * empleado hasta que lo descarta, con acuse de lectura.
 */
export interface Aviso {
  id: string;
  texto: string;
  /** Empleado destinatario. */
  destinatarioEmpleadoId: string;
  /** `true` cuando el empleado lo marcó como leído (acuse para el jefe). */
  leido: boolean;
  /** Fecha ISO de la lectura; null mientras no se ha leído. */
  leidoEn?: string | null;
  /** Fecha ISO de envío. */
  fecha: string;
}

/**
 * Días de vigencia de la credencial de un empleado (diseño §2.1): se
 * renueva sola en cada sincronización; un teléfono que no vuelve a
 * sincronizar deja de poder vender cuando caduca.
 */
export const CADUCIDAD_CREDENCIAL_DIAS = 7;

/**
 * Fecha ISO de caducidad de la credencial contando `dias` desde `desde`
 * (por defecto, ahora). Es lo que guarda el jefe al crear al empleado y
 * lo que renueva cada sincronización.
 */
export function caducidadCredencialDesde(
  desde: Date | string | number = new Date(),
  dias: number = CADUCIDAD_CREDENCIAL_DIAS
): string {
  const base = desde instanceof Date ? desde : new Date(desde);
  return addDays(base, dias).toISOString();
}

/**
 * ¿La credencial del empleado está caducada? Sin `caducidadCredencial`
 * no hay caducidad que comprobar (empleado viejo o credencial
 * indefinida): no caduca.
 */
export function credencialCaducada(empleado: Empleado, ahoraMs: number = Date.now()): boolean {
  if (!empleado.caducidadCredencial) return false;
  const hasta = parseISO(empleado.caducidadCredencial);
  return Number.isFinite(hasta.getTime()) && isAfter(new Date(ahoraMs), hasta);
}

/** ¿La credencial del empleado es indefinida (nunca caduca)? `null` = indefinida. */
export function credencialIndefinida(empleado: Empleado): boolean {
  return !empleado.caducidadCredencial;
}

/**
 * ¿El empleado puede vender ahora? Activo y con credencial vigente.
 * Un empleado revocado (`activo: false`) no vende aunque su credencial
 * no haya caducado; uno con la credencial caducada tampoco, aunque
 * siga activo (el seguro del teléfono que no vuelve a sincronizar).
 */
export function esEmpleadoActivo(empleado: Empleado, ahoraMs: number = Date.now()): boolean {
  return empleado.activo && !credencialCaducada(empleado, ahoraMs);
}

/**
 * ¿El terminal de este empleado está bloqueado por el jefe? (Lote A10,
 * diseño §7.3). Distinto de revocado: el bloqueo es temporal, no borra
 * nada y el jefe lo quita desde Equipo. Un empleado bloqueado sigue con
 * sesión, solo no puede vender ni cobrar abonos.
 */
export function empleadoBloqueado(empleado: Empleado | null | undefined): boolean {
  return empleado?.bloqueado === true;
}

/** ¿Es el teléfono del jefe? */
export function esDispositivoJefe(dispositivo: DispositivoEquipo): boolean {
  return dispositivo.rol === 'jefe';
}

/** ¿El aviso sigue sin leer? */
export function avisoSinLeer(aviso: Aviso): boolean {
  return !aviso.leido;
}
