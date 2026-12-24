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
 * INVITACIONES (registro local del jefe): el código de 6 dígitos de
 * cada empleado vive SOLO en este teléfono, en `localStorage`
 * (`tp-equipo-invitaciones`). Nunca se guarda en Dexie, nunca se
 * sincroniza y nunca va en el QR: el QR lleva solo empleado + código
 * (ver `src/services/empleados.ts`). Si el jefe pierde este teléfono,
 * las invitaciones se pierden con él: hay que generar códigos nuevos,
 * que es lo seguro.
 *
 * USUARIO + CONTRASEÑA (D9 nuevo, 2026-12-07; ver ADR-0013): el jefe
 * crea al empleado con usuario y contraseña (obligatorios). La
 * contraseña se hashea con PBKDF2 en `prepararEmpleadoNuevo` y NUNCA
 * se guarda en claro ni en Dexie ni en localStorage: el jefe se la
 * dice al empleado en persona. El D9 viejo (correo + clave temporal
 * en la invitación local) quedó ELIMINADO: la invitación ya no lleva
 * correo ni clave.
 *
 * LOGIN DIRECTO (rediseño 2026-12-07, ver ADR-0013): la cuenta de Auth
 * del empleado la crea EL JEFE (`crearCuentaNube`, con cliente
 * secundario + `agregar_miembro`), al crear al empleado o después
 * desde Equipo. El empleado entra directo con usuario + contraseña en
 * su teléfono, sin WiFi previo. El usuario es globalmente único.
 *
 * La llamada al servidor para cortar la membresía (`revocar_miembro` en
 * `miembros_tienda`, Lote A3) la hace `revocarEmpleado` (Lote A10): la
 * cuenta deja de ver la tienda al instante; sin internet el corte queda
 * pendiente (`tp-equipo-cortes-pendientes`) y se reintenta tras cada
 * sincronización correcta (`reintentarCortesMembresiaPendientes`).
 * Mientras tanto, «revocación pendiente de entrega» se calcula con el
 * último contacto (ver `revocacionPendienteDeEntrega`).
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { DispositivoEquipo, Empleado, Miembro } from '../types/empleado';
import { db } from '../db';
import { claveLocal } from '../services/registroTiendas';
import { genId } from '../utils/id';
import {
  aprobarSolicitud as aprobarSolicitudRegla,
  asignarAccesoEmpleado,
  bloquearEmpleado as bloquearEmpleadoRegla,
  cambiarClaveEmpleado,
  cambiarValidezCredencial as cambiarValidezCredencialRegla,
  caminoEmpleado,
  desbloquearEmpleado as desbloquearEmpleadoRegla,
  esSolicitudPendiente,
  generarCodigoInvitacion,
  prepararCambioPin,
  prepararEmpleadoNuevo,
  revocarEmpleado as revocarEmpleadoRegla,
  revocacionPendienteDeEntrega,
  textoInvitacion,
  ultimoContactoEmpleado,
  usuarioEnUso,
  validarClaveEmpleado,
  validarUsuarioEmpleado,
} from '../services/empleados';
import {
  agregarCortePendiente,
  leerCortesPendientes,
  quitarCortePendiente,
  type CorteMembresiaPendiente,
} from '../services/revocacion';
import { crearRegistroCargas } from './cargaPerezosa';
import type { SupabaseClient } from '@supabase/supabase-js';
import { conTimeout, mensajeErrorEntrarCorreo, supabase } from '../sync/nube';
import { TIMEOUT_ENTRAR_NUBE_MS, cambiarClaveEmpleadoNube, crearCuentaEmpleadoNube } from '../services/sesionEmpleado';
import { Log } from '../services/logger';
import { P } from '../utils/persistencia';

/** Clave local de las invitaciones (solo este teléfono, ver cabecera). */
const CLAVE_INVITACIONES = claveLocal('tp-equipo-invitaciones');

/** Invitación que guarda el jefe: solo el código de emparejamiento. */
export interface InvitacionEmpleado {
  empleadoId: string;
  codigo: string;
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
  /**
   * PIN de 4 dígitos en claro: se hashea y se olvida (nunca se guarda).
   * OPCIONAL en el alta (R8, revisión final): el empleado identificado
   * entra con usuario + contraseña y nunca usa el PIN para entrar.
   */
  pin?: string;
  /**
   * Usuario de acceso del empleado (D9 nuevo, obligatorio): único entre
   * los empleados de la tienda.
   */
  usuario: string;
  /**
   * Contraseña en claro (D9 nuevo, obligatoria): se hashea y se olvida
   * (nunca se guarda). El jefe se la dice al empleado en persona.
   */
  clave: string;
  /**
   * Validez de la credencial: `true` = INDEFINIDA (nunca caduca);
   * `false`/ausente = 7 días desde la creación (se renueva sola en
   * cada sync). La elige el jefe al crear al empleado.
   */
  credencialIndefinida?: boolean;
}

export const useEquipoStore = defineStore('equipo', () => {
  const empleados = ref<Empleado[]>([]);
  const dispositivos = ref<DispositivoEquipo[]>([]);
  const miembros = ref<Miembro[]>([]);
  /** Invitaciones locales del jefe (código + credenciales temporales). */
  const invitaciones = ref<InvitacionEmpleado[]>(leerInvitaciones());
  /**
   * Cortes de membresía en el servidor que quedaron pendientes (Lote
   * A10): el jefe revocó sin internet y el RPC `revocar_miembro` aún
   * no entró. Se reintentan tras cada sync correcta.
   */
  const cortesPendientes = ref<CorteMembresiaPendiente[]>(leerCortesPendientes());
  const cargas = crearRegistroCargas({ equipo: cargarTodo });

  // `cargarTodo` es declaración de función (hoisted): puede ir después
  // de `cargaEquipo` sin problema; lo que no puede es usarse antes de
  // definirse la const (no-use-before-define).

  async function cargarTodo() {
    try {
      const [e, d, m] = await Promise.all([db.empleados.toArray(), db.dispositivos.toArray(), db.miembros.toArray()]);
      empleados.value = e;
      dispositivos.value = d;
      miembros.value = m;
      cargas.equipo.marcarCargado();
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

  /** ¿El corte en el servidor de este empleado sigue pendiente? */
  function cortePendienteDe(empleadoId: string): boolean {
    return cortesPendientes.value.some((c) => c.empleadoId === empleadoId);
  }

  /** Texto que va en el QR de invitación (empleado + código). */
  function textoInvitacionDe(empleadoId: string): string | null {
    const invitacion = invitacionDeEmpleado(empleadoId);
    if (!invitacion) return null;
    return textoInvitacion(empleadoId, invitacion.codigo);
  }

  // ===== Acciones (solo jefe) =====

  /**
   * Crea un empleado (nombre + usuario y contraseña, con la contraseña
   * hasheada; el PIN es opcional en el alta) y genera su código de
   * invitación de 6 dígitos. El usuario tiene que ser único entre los
   * empleados. El empleado queda activo y su credencial caduca a los
   * 7 días, o es indefinida si se eligió así.
   */
  async function crearEmpleado(datos: DatosCrearEmpleado): Promise<Empleado> {
    const usuarioOk = validarUsuarioEmpleado(datos.usuario ?? '');
    if (!usuarioOk.ok) throw new Error(usuarioOk.error);
    if (usuarioEnUso(datos.usuario, empleados.value)) {
      throw new Error('Ese usuario ya lo usa otro empleado: elige otro');
    }
    const claveOk = validarClaveEmpleado(datos.clave ?? '');
    if (!claveOk.ok) throw new Error(claveOk.error);
    const empleado = await prepararEmpleadoNuevo({
      nombre: datos.nombre,
      pin: datos.pin,
      usuario: datos.usuario,
      clave: datos.clave,
      credencialIndefinida: datos.credencialIndefinida,
    });
    await P(db.empleados, empleado);
    const invitacion: InvitacionEmpleado = {
      empleadoId: empleado.id,
      codigo: generarCodigoInvitacion(),
      creadoEn: new Date().toISOString(),
    };
    invitaciones.value = [...invitaciones.value.filter((i) => i.empleadoId !== empleado.id), invitacion];
    guardarInvitaciones(invitaciones.value);
    await cargarTodo();
    return empleado;
  }

  /**
   * Crea la cuenta de Auth de un empleado en la nube (LOGIN DIRECTO,
   * rediseño 2026-12-07, ver ADR-0013): el jefe crea la cuenta con el
   * usuario y la contraseña del empleado y la une a SU tienda
   * (`agregar_miembro`, activa desde el primer momento: sin solicitud
   * ni aprobación). La vista lo llama al crear al empleado (si el jefe
   * tiene sesión de nube) y el botón «Crear cuenta en la nube» de la
   * fila lo llama después (empleado creado sin internet, o migrado del
   * esquema viejo). Devuelve el correo y el id de la cuenta.
   *
   * Migración (esquema viejo `<usuario>.<cuentaId>@empleados.tienda`):
   * si la membresía local trae OTRA cuenta, se revoca en el servidor
   * para que la cuenta vieja no siga entrando. Si la revocación falla,
   * no se toca la fila local: el jefe reintenta y la creación se
   * recupera sola (la cuenta nueva ya existe y su membresía ya está
   * activa). Sin red, el error lleva código `sin-conexion`: quien
   * llama crea el empleado solo en local y queda pendiente.
   * Los `clientes` opcionales son solo para las pruebas.
   */
  async function crearCuentaNube(
    empleadoId: string,
    clave: string,
    clientes?: { clienteAlta?: SupabaseClient; clientePrincipal?: SupabaseClient }
  ): Promise<{ correo: string; authUserId: string }> {
    const empleado = empleadoPorId(empleadoId);
    if (!empleado) throw new Error('Ese empleado no existe');
    if (!empleado.activo) throw new Error('No se puede crear la cuenta de un empleado revocado: créalo de nuevo');
    if (!empleado.usuario) throw new Error('Este empleado no tiene usuario: añade el acceso primero');
    const claveOk = validarClaveEmpleado(clave ?? '');
    if (!claveOk.ok) throw new Error(claveOk.error);
    const resultado = await crearCuentaEmpleadoNube(
      empleado.usuario,
      clave,
      clientes?.clienteAlta,
      clientes?.clientePrincipal
    );
    const miembroViejo = miembroDeEmpleado(empleadoId);
    if (miembroViejo?.authUserId && miembroViejo.authUserId !== resultado.authUserId) {
      const principal = clientes?.clientePrincipal ?? (await supabase());
      let rRevocar: Awaited<ReturnType<SupabaseClient['rpc']>>;
      try {
        rRevocar = await conTimeout(
          principal.rpc('revocar_miembro', { miembro: miembroViejo.authUserId }),
          TIMEOUT_ENTRAR_NUBE_MS,
          'equipo: revocar cuenta vieja del empleado'
        );
      } catch (e) {
        // El RPC solo tira por red: reintentar vale (la cuenta nueva ya
        // existe y su membresía ya está activa).
        Log.warn('equipo: no se pudo revocar la cuenta vieja del empleado', e);
        throw new Error('Se creó la cuenta nueva pero no se pudo revocar la anterior: inténtalo de nuevo.');
      }
      if (rRevocar.error) {
        Log.warn('equipo: no se pudo revocar la cuenta vieja del empleado', rRevocar.error.message);
        throw new Error('Se creó la cuenta nueva pero no se pudo revocar la anterior: inténtalo de nuevo.');
      }
    }
    const miembro: Miembro = {
      id: miembroViejo?.id ?? genId('mie'),
      empleadoId,
      authUserId: resultado.authUserId,
      rol: 'empleado',
      activo: true,
      fechaAlta: new Date().toISOString(),
    };
    await P(db.miembros, miembro);
    await cargarTodo();
    return resultado;
  }

  /**
   * Corta la membresía de una cuenta en el servidor (`revocar_miembro`,
   * Lote A3): la cuenta deja de ver la tienda al instante. Los
   * `clientes` opcionales son solo para las pruebas. Lanza si el RPC
   * falla (red o error del servidor): quien llama decide si el corte
   * queda pendiente.
   */
  async function cortarMembresiaServidor(authUserId: string, clientePrincipal?: SupabaseClient): Promise<void> {
    const principal = clientePrincipal ?? (await supabase());
    const r = await conTimeout(
      principal.rpc('revocar_miembro', { miembro: authUserId }),
      TIMEOUT_ENTRAR_NUBE_MS,
      'equipo: cortar membresía del empleado revocado'
    );
    if (r.error) throw new Error(r.error.message);
  }

  /**
   * Revoca un empleado: `activo: false` + fecha de revocación, y su
   * membresía local también queda inactiva (espejo de `revocar_miembro`
   * en el servidor). La revocación viaja por `cambios` como cualquier
   * fila (local al instante, nube cuando hay internet). Su invitación
   * local se borra: ese código ya no vale.
   *
   * Corte en el servidor (Lote A10): si el empleado tiene cuenta, se
   * corta su membresía en `miembros_tienda` con `revocar_miembro` para
   * que la cuenta deje de ver la tienda al instante. Sin internet (o
   * si el RPC falla) el corte queda pendiente y se reintenta tras cada
   * sincronización correcta: la revocación local NO falla por eso.
   * Los `clientes` opcionales son solo para las pruebas.
   */
  async function revocarEmpleado(
    id: string,
    clientes?: { clientePrincipal?: SupabaseClient }
  ): Promise<Empleado | null> {
    const empleado = empleadoPorId(id);
    if (!empleado) return null;
    const revocado = revocarEmpleadoRegla(empleado);
    const miembro = miembroDeEmpleado(id);
    // La transacción incluye `cambios`: la entrada de seguimiento de
    // ambas filas es atómica con las filas (ver `P`).
    await db.transaction('rw', db.empleados, db.miembros, db.cambios, async () => {
      await P(db.empleados, revocado);
      if (miembro && miembro.activo) await P(db.miembros, { ...miembro, activo: false });
    });
    invitaciones.value = invitaciones.value.filter((i) => i.empleadoId !== id);
    guardarInvitaciones(invitaciones.value);
    if (miembro?.authUserId) {
      try {
        await cortarMembresiaServidor(miembro.authUserId, clientes?.clientePrincipal);
        cortesPendientes.value = quitarCortePendiente(id);
      } catch (e) {
        Log.warn('equipo: no se pudo cortar la membresía en el servidor, queda pendiente', e);
        cortesPendientes.value = agregarCortePendiente({
          empleadoId: id,
          authUserId: miembro.authUserId,
          fecha: revocado.fechaRevocacion ?? new Date().toISOString(),
        });
      }
    }
    await cargarTodo();
    return revocado;
  }

  /**
   * Reintenta los cortes de membresía que quedaron pendientes (Lote
   * A10): la llama `useNubeStore` tras cada sincronización correcta.
   * Devuelve cuántos cortes entraron en esta pasada. Los que siguen
   * fallando quedan pendientes para la próxima.
   */
  async function reintentarCortesMembresiaPendientes(clientes?: {
    clientePrincipal?: SupabaseClient;
  }): Promise<number> {
    let cortados = 0;
    for (const corte of leerCortesPendientes()) {
      try {
        await cortarMembresiaServidor(corte.authUserId, clientes?.clientePrincipal);
        cortesPendientes.value = quitarCortePendiente(corte.empleadoId);
        cortados++;
      } catch (e) {
        Log.warn('equipo: el corte de membresía pendiente sigue sin entrar', e);
      }
    }
    cortesPendientes.value = leerCortesPendientes();
    return cortados;
  }

  /**
   * Bloqueo temporal remoto (Lote A10, diseño §7.3): el terminal del
   * empleado deja de vender hasta que el jefe lo desbloquee. No borra
   * nada ni revoca: solo bloquea. La fila viaja por la red como
   * cualquier cambio y el teléfono obedece al recibirla.
   */
  async function bloquearEmpleado(id: string): Promise<Empleado | null> {
    const empleado = empleadoPorId(id);
    if (!empleado) return null;
    const bloqueado = bloquearEmpleadoRegla(empleado);
    if (bloqueado === empleado) return empleado;
    await P(db.empleados, bloqueado);
    await cargarTodo();
    return bloqueado;
  }

  /**
   * Quita el bloqueo temporal remoto (Lote A10): el terminal vuelve a
   * vender. No toca nada más.
   */
  async function desbloquearEmpleado(id: string): Promise<Empleado | null> {
    const empleado = empleadoPorId(id);
    if (!empleado) return null;
    const desbloqueado = desbloquearEmpleadoRegla(empleado);
    if (desbloqueado === empleado) return empleado;
    await P(db.empleados, desbloqueado);
    await cargarTodo();
    return desbloqueado;
  }

  /**
   * Cambiar el PIN es revocar y volver a crear (diseño §2.1): el empleado
   * viejo queda revocado y se crea uno nuevo con el mismo nombre y el PIN
   * nuevo, con su propio código de invitación. Devuelve el empleado nuevo.
   *
   * Corte en el servidor: igual que al revocar, la membresía de la cuenta
   * vieja se corta con `revocar_miembro` (si no, la cuenta vieja seguiría
   * entrando por nube con el usuario y la contraseña de siempre). Sin
   * internet (o si el RPC falla) el corte queda pendiente y se reintenta
   * tras cada sincronización correcta. La cuenta de Auth en sí no se
   * borra: al crear la cuenta en la nube del empleado nuevo se reutiliza
   * (mismo usuario y misma contraseña) y la membresía se vuelve a crear.
   * Los `clientes` opcionales son solo para las pruebas.
   */
  async function cambiarPin(
    id: string,
    pinNuevo: string,
    clientes?: { clientePrincipal?: SupabaseClient }
  ): Promise<Empleado> {
    const empleado = empleadoPorId(id);
    if (!empleado) throw new Error('Ese empleado no existe');
    const { revocado, nuevo } = await prepararCambioPin(empleado, pinNuevo);
    const miembro = miembroDeEmpleado(id);
    // La transacción incluye `cambios`: la entrada de seguimiento de
    // las tres filas es atómica con las filas (ver `P`).
    await db.transaction('rw', db.empleados, db.miembros, db.cambios, async () => {
      await P(db.empleados, revocado);
      await P(db.empleados, nuevo);
      if (miembro && miembro.activo) await P(db.miembros, { ...miembro, activo: false });
    });
    invitaciones.value = [
      ...invitaciones.value.filter((i) => i.empleadoId !== id),
      {
        empleadoId: nuevo.id,
        codigo: generarCodigoInvitacion(),
        creadoEn: new Date().toISOString(),
      },
    ];
    guardarInvitaciones(invitaciones.value);
    if (miembro?.authUserId) {
      try {
        await cortarMembresiaServidor(miembro.authUserId, clientes?.clientePrincipal);
        cortesPendientes.value = quitarCortePendiente(id);
      } catch (e) {
        Log.warn('equipo: no se pudo cortar la membresía en el servidor al cambiar el PIN, queda pendiente', e);
        cortesPendientes.value = agregarCortePendiente({
          empleadoId: id,
          authUserId: miembro.authUserId,
          fecha: revocado.fechaRevocacion ?? new Date().toISOString(),
        });
      }
    }
    await cargarTodo();
    return nuevo;
  }

  /**
   * Cambia la contraseña de un empleado (D9 nuevo): misma fila, solo
   * cambia el hash. El usuario y el correo derivado no cambian, así
   * que la cuenta de Auth sigue siendo la misma. Rediseño login
   * directo 2026-12-07: si el empleado YA tiene cuenta en la nube,
   * la contraseña de la nube se cambia PRIMERO (con la actual: para
   * cambiar la contraseña de otra cuenta hay que entrar en ella); si
   * la nube falla, el hash local no se toca (las dos quedan como
   * estaban). Sin cuenta en la nube, solo cambia el hash local y la
   * cuenta se creará después con la contraseña nueva. Devuelve el
   * empleado actualizado. Los `clientes` opcionales son solo para las
   * pruebas.
   */
  async function cambiarClave(
    id: string,
    claveNueva: string,
    claveActual?: string,
    clientes?: { clienteAlta?: SupabaseClient }
  ): Promise<Empleado> {
    const empleado = empleadoPorId(id);
    if (!empleado) throw new Error('Ese empleado no existe');
    if (!empleado.usuario) throw new Error('Este empleado no tiene usuario: añade el acceso primero');
    const claveOk = validarClaveEmpleado(claveNueva ?? '');
    if (!claveOk.ok) throw new Error(claveOk.error);
    const miembro = miembroDeEmpleado(id);
    if (miembro?.authUserId) {
      // Con cuenta en la nube, la actual es obligatoria.
      await cambiarClaveEmpleadoNube(empleado.usuario, claveActual ?? '', claveNueva, clientes?.clienteAlta);
    }
    const actualizado = await cambiarClaveEmpleado(empleado, claveNueva);
    await P(db.empleados, actualizado);
    await cargarTodo();
    return actualizado;
  }

  /**
   * Cambia la validez de la credencial de un empleado (la elige el jefe
   * desde su fila en Equipo): indefinida (nunca caduca) o 7 días desde
   * ahora. Misma fila, no revoca ni recrea: solo cambia la caducidad y
   * la fila viaja por sync como cualquier cambio. Con indefinida, un
   * empleado revocado/bloqueado puede seguir entrando sin internet
   * hasta que su teléfono sincronice.
   */
  async function cambiarValidezCredencial(empleadoId: string, indefinida: boolean): Promise<Empleado> {
    const empleado = empleadoPorId(empleadoId);
    if (!empleado) throw new Error('Ese empleado no existe');
    if (!empleado.activo) throw new Error('No se puede cambiar la validez de un empleado revocado: créalo de nuevo');
    const actualizado = cambiarValidezCredencialRegla(empleado, indefinida);
    await P(db.empleados, actualizado);
    await cargarTodo();
    return actualizado;
  }

  /**
   * Añade el acceso por usuario+contraseña a un empleado creado antes
   * de A5 (solo con PIN local). El usuario tiene que ser único entre
   * los empleados. Devuelve el empleado actualizado.
   */
  async function asignarAcceso(id: string, usuario: string, clave: string): Promise<Empleado> {
    const empleado = empleadoPorId(id);
    if (!empleado) throw new Error('Ese empleado no existe');
    const usuarioOk = validarUsuarioEmpleado(usuario);
    if (!usuarioOk.ok) throw new Error(usuarioOk.error);
    if (usuarioEnUso(usuario, empleados.value, id)) {
      throw new Error('Ese usuario ya lo usa otro empleado: elige otro');
    }
    const actualizado = await asignarAccesoEmpleado(empleado, usuario, clave);
    await P(db.empleados, actualizado);
    await cargarTodo();
    return actualizado;
  }

  /**
   * Genera un código de invitación nuevo para un empleado activo. El
   * código viejo deja de valer. Solo local: el código no se sincroniza.
   */
  function regenerarCodigoInvitacion(empleadoId: string): string {
    const empleado = empleadoPorId(empleadoId);
    if (!empleado || !empleado.activo) throw new Error('Solo se puede invitar a un empleado activo');
    const nueva: InvitacionEmpleado = {
      empleadoId,
      codigo: generarCodigoInvitacion(),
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
   *
   * La aprobación crea la membresía EN EL SERVIDOR (`agregar_miembro`,
   * con la cuenta del jefe): la fila local sola no basta, porque es el
   * servidor quien decide qué ve la cuenta (`mi_tienda`/`mi_rol`). Si
   * la membresía ya está activa en el servidor (`miembro-ya-activo`),
   * se toma como éxito (reintento idempotente). Si el RPC falla, la
   * fila local no se toca: el jefe reintenta. Sin cuenta de Auth
   * (`authUserId`) no hay nada que añadir: el jefe tiene que crearla
   * primero con «Crear cuenta en la nube». Los `clientes` opcionales
   * son solo para las pruebas.
   *
   * NOTA: en el flujo actual nada crea solicitudes pendientes (el jefe
   * crea la membresía activa con `crearCuentaNube` al crear al
   * empleado); la sección «Solicitudes pendientes» de Equipo se quitó
   * de la vista y el flujo de unión queda como decisión de producto
   * pendiente. Esta función queda lista para cuando llegue.
   */
  async function aprobarSolicitud(
    miembroId: string,
    clientes?: { clientePrincipal?: SupabaseClient }
  ): Promise<Miembro | null> {
    const miembro = miembros.value.find((m) => m.id === miembroId);
    if (!miembro) return null;
    const empleado = empleadoPorId(miembro.empleadoId);
    if (!esSolicitudPendiente(miembro, empleado)) throw new Error('Esa solicitud ya no está pendiente');
    if (!miembro.authUserId)
      throw new Error('Este empleado no tiene cuenta en la nube: créala primero con «Crear cuenta en la nube»');
    const principal = clientes?.clientePrincipal ?? (await supabase());
    const r = await conTimeout(
      principal.rpc('agregar_miembro', { miembro: miembro.authUserId }),
      TIMEOUT_ENTRAR_NUBE_MS,
      'equipo: aprobar solicitud'
    );
    if (r.error) {
      if (/miembro-ya-activo/.test(r.error.message ?? '')) {
        // Reintento: la membresía ya estaba activa, no hay nada que hacer.
      } else {
        throw new Error(mensajeErrorEntrarCorreo(r.error));
      }
    }
    const aprobado = aprobarSolicitudRegla(miembro);
    await P(db.miembros, aprobado);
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

  return {
    empleados,
    dispositivos,
    miembros,
    invitaciones,
    cortesPendientes,
    empleadosActivos,
    empleadosRevocados,
    solicitudesPendientes,
    cargarTodo,
    cargaEquipo: cargas.equipo,
    empleadoPorId,
    miembroDeEmpleado,
    invitacionDeEmpleado,
    caminoDe,
    ultimoContactoDe,
    revocacionPendienteDe,
    cortePendienteDe,
    textoInvitacionDe,
    crearEmpleado,
    crearCuentaNube,
    revocarEmpleado,
    reintentarCortesMembresiaPendientes,
    bloquearEmpleado,
    desbloquearEmpleado,
    cambiarPin,
    cambiarClave,
    cambiarValidezCredencial,
    asignarAcceso,
    regenerarCodigoInvitacion,
    aprobarSolicitud,
    rechazarSolicitud,
    cargas,
  };
});
