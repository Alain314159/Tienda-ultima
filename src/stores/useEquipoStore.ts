/**
 * Store de Equipo (Lote A4): empleados, dispositivos, membresías y las
 * invitaciones del jefe.
 *
 * Solo el jefe escribe aquí (la vista Equipo solo existe para el jefe;
 * el guard del router bloquea `/equipo` en modo empleado). Cada escritura
 * en `empleados`/`miembros` pasa por Dexie y el seguimiento la registra
 * en `cambios` automáticamente: la creación, la revocación y la
 * aprobación viajan por la red como cualquier fila (local y nube).
 *
 * INVITACIONES (registro local del jefe): el código de 6 dígitos, el
 * correo y la clave temporal de cada empleado viven SOLO en este
 * teléfono, en `localStorage` (`tp-equipo-invitaciones`). Nunca se
 * guardan en Dexie, nunca se sincronizan y nunca van en el QR: el QR
 * lleva solo empleado + código (ver `src/services/empleados.ts`). Si el
 * jefe pierde este teléfono, las invitaciones se pierden con él: hay que
 * generar códigos nuevos, que es lo seguro.
 *
 * La llamada al servidor para cortar la membresía (`revocar_miembro` en
 * `miembros_tienda`, Lote A3) NO se hace aquí: este lote pone
 * `activo: false` en la fila local de `miembros` y la revocación viaja
 * por `cambios`; el corte en el servidor al sincronizar es trabajo del
 * Lote A10. Mientras tanto, «revocación pendiente de entrega» se calcula
 * con el último contacto (ver `revocacionPendienteDeEntrega`).
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { DispositivoEquipo, Empleado, Miembro } from '../types/empleado';
import { db } from '../db';
import { genId } from '../utils/id';
import {
  aprobarSolicitud as aprobarSolicitudRegla,
  caminoEmpleado,
  esSolicitudPendiente,
  generarCodigoInvitacion,
  prepararCambioPin,
  prepararEmpleadoNuevo,
  revocarEmpleado as revocarEmpleadoRegla,
  revocacionPendienteDeEntrega,
  textoInvitacion,
  ultimoContactoEmpleado,
  validarClaveTemporal,
  validarCorreoEmpleado,
} from '../services/empleados';
import { crearCargaPerezosa } from './cargaPerezosa';

/** Clave local de las invitaciones (solo este teléfono, ver cabecera). */
const CLAVE_INVITACIONES = 'tp-equipo-invitaciones';

/** Invitación que guarda el jefe: código + credenciales temporales. */
export interface InvitacionEmpleado {
  empleadoId: string;
  codigo: string;
  /** Correo del empleado, si se vincula cuenta (vacío = solo local). */
  correo: string;
  /**
   * Clave temporal, si se vincula cuenta. Solo vive en este teléfono
   * (ver cabecera): nunca se sincroniza ni va en el QR.
   */
  claveTemporal: string;
  /** Fecha ISO en la que se generó el código. */
  creadoEn: string;
}

function leerInvitaciones(): InvitacionEmpleado[] {
  try {
    const crudo = localStorage.getItem(CLAVE_INVITACIONES);
    if (!crudo) return [];
    const lista = JSON.parse(crudo) as InvitacionEmpleado[];
    if (!Array.isArray(lista)) return [];
    return lista.filter((i) => i && typeof i.empleadoId === 'string' && typeof i.codigo === 'string');
  } catch {
    return [];
  }
}

function guardarInvitaciones(lista: InvitacionEmpleado[]): void {
  try {
    localStorage.setItem(CLAVE_INVITACIONES, JSON.stringify(lista));
  } catch {
    // Sin almacenamiento: las invitaciones solo viven en memoria.
  }
}

export interface DatosCrearEmpleado {
  nombre: string;
  /** PIN de 4 dígitos en claro: se hashea y se olvida (nunca se guarda). */
  pin: string;
  /** Correo si se va a vincular cuenta (opcional). */
  correo?: string;
  /** Clave temporal si se va a vincular cuenta (opcional, solo con correo). */
  claveTemporal?: string;
}

export const useEquipoStore = defineStore('equipo', () => {
  const empleados = ref<Empleado[]>([]);
  const dispositivos = ref<DispositivoEquipo[]>([]);
  const miembros = ref<Miembro[]>([]);
  /** Invitaciones locales del jefe (código + credenciales temporales). */
  const invitaciones = ref<InvitacionEmpleado[]>(leerInvitaciones());

  // `cargarTodo` es declaración de función (hoisted): puede ir después
  // de `cargaEquipo` sin problema; lo que no puede es usarse antes de
  // definirse la const (no-use-before-define).
  const cargaEquipo = crearCargaPerezosa(cargarTodo);

  async function cargarTodo() {
    try {
      const [e, d, m] = await Promise.all([db.empleados.toArray(), db.dispositivos.toArray(), db.miembros.toArray()]);
      empleados.value = e;
      dispositivos.value = d;
      miembros.value = m;
      cargaEquipo.marcarCargado();
    } catch (err) {
      console.error('Error cargando equipo:', err);
    }
  }

  // ===== Consultas =====

  const empleadosActivos = computed(() => empleados.value.filter((e) => e.activo));
  const empleadosRevocados = computed(() => empleados.value.filter((e) => !e.activo));

  /** Solicitudes pendientes: membresía sin aprobar con empleado activo. */
  const solicitudesPendientes = computed(() =>
    miembros.value.filter((m) =>
      esSolicitudPendiente(
        m,
        empleados.value.find((e) => e.id === m.empleadoId)
      )
    )
  );

  function empleadoPorId(id: string): Empleado | undefined {
    return empleados.value.find((e) => e.id === id);
  }

  function miembroDeEmpleado(empleadoId: string): Miembro | undefined {
    return miembros.value.find((m) => m.empleadoId === empleadoId);
  }

  function invitacionDeEmpleado(empleadoId: string): InvitacionEmpleado | undefined {
    return invitaciones.value.find((i) => i.empleadoId === empleadoId);
  }

  /** Camino actual del empleado (nube / local / sin-vincular). */
  function caminoDe(empleadoId: string) {
    return caminoEmpleado(empleadoPorId(empleadoId) as Empleado, miembroDeEmpleado(empleadoId));
  }

  /** Último contacto (ISO) con el empleado, o null si nunca se vio. */
  function ultimoContactoDe(empleadoId: string): string | null {
    return ultimoContactoEmpleado(empleadoId, dispositivos.value);
  }

  /** ¿La revocación de este empleado sigue sin llegar a su teléfono? */
  function revocacionPendienteDe(empleadoId: string): boolean {
    const empleado = empleadoPorId(empleadoId);
    if (!empleado) return false;
    return revocacionPendienteDeEntrega(empleado, dispositivos.value);
  }

  /** Texto que va en el QR de invitación (empleado + código). */
  function textoInvitacionDe(empleadoId: string): string | null {
    const invitacion = invitacionDeEmpleado(empleadoId);
    if (!invitacion) return null;
    return textoInvitacion(empleadoId, invitacion.codigo);
  }

  // ===== Acciones (solo jefe) =====

  /**
   * Crea un empleado (nombre + PIN de 4 dígitos, hasheado) y genera su
   * código de invitación de 6 dígitos. Si se pasa correo, también se
   * guarda la clave temporal en la invitación local (ver cabecera).
   * El empleado queda activo y su credencial caduca a los 7 días.
   */
  async function crearEmpleado(datos: DatosCrearEmpleado): Promise<Empleado> {
    const correo = (datos.correo ?? '').trim();
    const claveTemporal = datos.claveTemporal ?? '';
    const correoOk = validarCorreoEmpleado(correo);
    if (!correoOk.ok) throw new Error(correoOk.error);
    const claveOk = validarClaveTemporal(claveTemporal, correo);
    if (!claveOk.ok) throw new Error(claveOk.error);
    const empleado = await prepararEmpleadoNuevo({ nombre: datos.nombre, pin: datos.pin });
    await db.empleados.put(empleado);
    const invitacion: InvitacionEmpleado = {
      empleadoId: empleado.id,
      codigo: generarCodigoInvitacion(),
      correo,
      claveTemporal: correo ? claveTemporal : '',
      creadoEn: new Date().toISOString(),
    };
    invitaciones.value = [...invitaciones.value.filter((i) => i.empleadoId !== empleado.id), invitacion];
    guardarInvitaciones(invitaciones.value);
    await cargarTodo();
    return empleado;
  }

  /**
   * Revoca un empleado: `activo: false` + fecha de revocación, y su
   * membresía local también queda inactiva (espejo de `revocar_miembro`
   * en el servidor; el corte en el servidor al sincronizar es del
   * Lote A10). La revocación viaja por `cambios` como cualquier fila.
   * Su invitación local se borra: ese código ya no vale.
   */
  async function revocarEmpleado(id: string): Promise<Empleado | null> {
    const empleado = empleadoPorId(id);
    if (!empleado) return null;
    const revocado = revocarEmpleadoRegla(empleado);
    await db.transaction('rw', db.empleados, db.miembros, async () => {
      await db.empleados.put(revocado);
      const miembro = miembroDeEmpleado(id);
      if (miembro && miembro.activo) await db.miembros.put({ ...miembro, activo: false });
    });
    invitaciones.value = invitaciones.value.filter((i) => i.empleadoId !== id);
    guardarInvitaciones(invitaciones.value);
    await cargarTodo();
    return revocado;
  }

  /**
   * Cambiar el PIN es revocar y volver a crear (diseño §2.1): el empleado
   * viejo queda revocado y se crea uno nuevo con el mismo nombre y el PIN
   * nuevo, con su propio código de invitación. Devuelve el empleado nuevo.
   */
  async function cambiarPin(id: string, pinNuevo: string): Promise<Empleado> {
    const empleado = empleadoPorId(id);
    if (!empleado) throw new Error('Ese empleado no existe');
    const { revocado, nuevo } = await prepararCambioPin(empleado, pinNuevo);
    await db.transaction('rw', db.empleados, db.miembros, async () => {
      await db.empleados.put(revocado);
      await db.empleados.put(nuevo);
      const miembro = miembroDeEmpleado(id);
      if (miembro && miembro.activo) await db.miembros.put({ ...miembro, activo: false });
    });
    invitaciones.value = [
      ...invitaciones.value.filter((i) => i.empleadoId !== id),
      {
        empleadoId: nuevo.id,
        codigo: generarCodigoInvitacion(),
        correo: invitacionDeEmpleado(id)?.correo ?? '',
        claveTemporal: '',
        creadoEn: new Date().toISOString(),
      },
    ];
    guardarInvitaciones(invitaciones.value);
    await cargarTodo();
    return nuevo;
  }

  /**
   * Genera un código de invitación nuevo para un empleado activo. El
   * código viejo deja de valer. Solo local: el código no se sincroniza.
   */
  function regenerarCodigoInvitacion(empleadoId: string): string {
    const empleado = empleadoPorId(empleadoId);
    if (!empleado || !empleado.activo) throw new Error('Solo se puede invitar a un empleado activo');
    const invitacion = invitacionDeEmpleado(empleadoId);
    const nueva: InvitacionEmpleado = {
      empleadoId,
      codigo: generarCodigoInvitacion(),
      correo: invitacion?.correo ?? '',
      claveTemporal: invitacion?.claveTemporal ?? '',
      creadoEn: new Date().toISOString(),
    };
    invitaciones.value = [...invitaciones.value.filter((i) => i.empleadoId !== empleadoId), nueva];
    guardarInvitaciones(invitaciones.value);
    return nueva.codigo;
  }

  /**
   * Aprueba una solicitud pendiente: la membresía queda activa y su
   * `fechaAlta` es ahora. Es el mismo acto que crear la membresía: sin
   * fila activa en `miembros` no hay acceso (Lote A3).
   */
  async function aprobarSolicitud(miembroId: string): Promise<Miembro | null> {
    const miembro = miembros.value.find((m) => m.id === miembroId);
    if (!miembro) return null;
    const empleado = empleadoPorId(miembro.empleadoId);
    if (!esSolicitudPendiente(miembro, empleado)) throw new Error('Esa solicitud ya no está pendiente');
    const aprobado = aprobarSolicitudRegla(miembro);
    await db.miembros.put(aprobado);
    await cargarTodo();
    return aprobado;
  }

  /**
   * Rechaza una solicitud pendiente: se borra la fila de `miembros`.
   * El empleado sigue existiendo (el jefe puede volver a invitarlo o
   * revocarlo); solo se descarta su solicitud de unirse.
   */
  async function rechazarSolicitud(miembroId: string): Promise<void> {
    const miembro = miembros.value.find((m) => m.id === miembroId);
    if (!miembro) return;
    const empleado = empleadoPorId(miembro.empleadoId);
    if (!esSolicitudPendiente(miembro, empleado)) throw new Error('Esa solicitud ya no está pendiente');
    await db.miembros.delete(miembroId);
    await cargarTodo();
  }

  /**
   * Registra una solicitud de unirse (la recibe el Lote A5 al enlazar,
   * por nube o por red local; aquí solo se guarda): crea la fila en
   * `miembros` con `activo: false` y la cuenta del empleado, si la trae.
   * Si ya hay una membresía para ese empleado, no se duplica.
   */
  async function registrarSolicitud(empleadoId: string, authUserId: string | null): Promise<Miembro> {
    const existente = miembroDeEmpleado(empleadoId);
    if (existente) return existente;
    const miembro: Miembro = {
      id: genId('mie'),
      empleadoId,
      authUserId,
      rol: 'empleado',
      activo: false,
      fechaAlta: new Date().toISOString(),
    };
    await db.miembros.put(miembro);
    await cargarTodo();
    return miembro;
  }

  return {
    empleados,
    dispositivos,
    miembros,
    invitaciones,
    empleadosActivos,
    empleadosRevocados,
    solicitudesPendientes,
    cargarTodo,
    cargaEquipo,
    empleadoPorId,
    miembroDeEmpleado,
    invitacionDeEmpleado,
    caminoDe,
    ultimoContactoDe,
    revocacionPendienteDe,
    textoInvitacionDe,
    crearEmpleado,
    revocarEmpleado,
    cambiarPin,
    regenerarCodigoInvitacion,
    aprobarSolicitud,
    rechazarSolicitud,
    registrarSolicitud,
  };
});
