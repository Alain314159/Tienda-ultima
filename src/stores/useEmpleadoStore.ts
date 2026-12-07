/**
 * Store del empleado activo (Lote A5): sesión local + vínculo con la cuenta.
 *
 * El empleado inicia sesión con su USUARIO + CONTRASEÑA (D9 nuevo,
 * 2026-12-07; ver ADR-0013) verificados contra el hash guardado en la
 * tabla `empleados` — sin internet se vende igual (PIN-local-primero).
 * La sesión dura el día y se guarda en localStorage, así que sobrevive
 * a recargar la app; al día siguiente hay que volver a entrar.
 *
 * El VÍNCULO con la cuenta del servidor es aparte: cuando hay internet,
 * la app crea la cuenta de Auth (`signUp` con el correo derivado) o
 * entra en ella (`signIn` si ya existe). Al entrar, se intenta vincular
 * solo si hay internet; si no, el vínculo queda pendiente y se reintenta
 * desde «Nube y cuenta» (el empleado vuelve a escribir su contraseña:
 * la contraseña nunca se guarda, ni en memoria más allá de la llamada).
 *
 * La puerta real es la membresía: vincular la cuenta registra la
 * solicitud de unirse (`registrarSolicitud` en Equipo) y el jefe la
 * aprueba; sin membresía activa la cuenta no ve nada (Lote A3).
 */
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { Empleado } from '../types/empleado';
import { db } from '../db';
import { P } from '../utils/id';
import { Log } from '../services/logger';
import { CLAVE_ENVIADO, CLAVE_ESTADO_COMPLETO } from '../sync/nube';

/**
 * Marca en `db.config` del reseteo de subida tras la aprobación (una
 * sola vez por empleado aprobado): el valor es el id del empleado.
 */
export const CLAVE_RESUBIDA_APROBACION = 'resubidaTrasAprobacion';
import { correoDeUsuarioEmpleado } from '../services/empleados';
import {
  buscarEmpleadoPorUsuario,
  cerrarSesionLocal,
  iniciarSesionLocal,
  mensajeErrorAcceso,
  sesionGuardada,
  sesionVigente,
  vincularCuentaEmpleado,
  vinculoCuentaDe,
} from '../services/sesionEmpleado';
import type { SesionEmpleadoLocal, VinculoCuenta } from '../services/sesionEmpleado';

export const useEmpleadoStore = defineStore('empleado', () => {
  /** Empleado con sesión local abierta (null = nadie vendiendo como empleado). */
  const empleadoActivo = ref<Empleado | null>(null);
  /** Sesión local del día (null = sin sesión). */
  const sesion = ref<SesionEmpleadoLocal | null>(null);
  /** Estado del vínculo con la cuenta de Auth (ver `VinculoCuenta`). */
  const vinculo = ref<VinculoCuenta>('sin-cuenta');
  /** Una operación de sesión/vínculo está en curso. */
  const ocupado = ref(false);
  /** Último error en español (lo muestra quien llama). */
  const error = ref('');

  /** ¿Hay un empleado con sesión vigente? */
  const haySesionEmpleado = computed(() => sesionVigente(sesion.value) && empleadoActivo.value !== null);

  /**
   * Correo derivado de la cuenta del empleado (para mostrar el vínculo
   * en «Nube y cuenta»); null si el empleado no tiene usuario.
   */
  const correoVinculo = computed(() => {
    const e = empleadoActivo.value;
    if (!e?.usuario) return null;
    return correoDeUsuarioEmpleado(e.usuario, e);
  });

  /**
   * Recalcula el vínculo desde la membresía local (`miembros`).
   *
   * OJO: 'vinculada' aquí es solo «cuenta creada y registrada» (el
   * `Miembro` lleva `authUserId`); la APROBACIÓN del jefe es otra cosa
   * (`miembro.activo`, ver `esSolicitudPendiente`). La aprobación es lo
   * que cambia la tienda en el servidor: antes de aprobar, la cuenta
   * del empleado subía a SU propia tienda vacía (`tienda_de` = su uid,
   * migración 0003) y el cursor de subida avanzó; si no se resetea al
   * aprobar, las ventas de antes de la aprobación quedan varadas bajo
   * su uid y el jefe no las ve nunca por nube (solo por WiFi).
   *
   * Por eso, la primera vez que se ve la membresía ACTIVA se resetea
   * el cursor de subida (`CLAVE_ENVIADO` + el punto de reanudación):
   * la próxima vuelta re-sube el estado completo bajo la tienda del
   * jefe. La subida es idempotente (upsert con regla (ts, dispositivo)),
   * así que reenviar no duplica nada. El reseteo queda marcado por
   * empleado en `db.config` (una sola vez por aprobación): sin la marca
   * persistida, cada arranque re-subiría el estado entero. Si la
   * membresía se revoca (`activo: false` o sin fila), la marca se borra
   * para que una futura re-aprobación vuelva a re-subir.
   */
  async function refrescarVinculo(): Promise<void> {
    const e = empleadoActivo.value;
    if (!e) {
      vinculo.value = 'sin-cuenta';
      return;
    }
    const miembro = await db.miembros
      .where('empleadoId')
      .equals(e.id)
      .first()
      .catch(() => undefined);
    vinculo.value = vinculoCuentaDe(e, miembro ?? null);
    try {
      const marca = await db.config.get(CLAVE_RESUBIDA_APROBACION);
      if (miembro?.activo === true) {
        if (marca?.value !== e.id) {
          await db.syncMeta.delete(CLAVE_ENVIADO);
          await db.syncMeta.delete(CLAVE_ESTADO_COMPLETO);
          await P(db.config, { key: CLAVE_RESUBIDA_APROBACION, value: e.id });
        }
      } else if (marca) {
        await db.config.delete(CLAVE_RESUBIDA_APROBACION);
      }
    } catch (err) {
      Log.warn('empleado: no se pudo resetear el cursor de subida al aprobarse', err);
    }
  }

  /**
   * Comprueba si la membresía llegó (la vuelta de fondo la baja sin
   * abrir el panel): la llama `useNubeStore` tras cada sync correcta.
   * Sin empleado activo no hace nada.
   */
  async function comprobarVinculacion(): Promise<void> {
    if (!empleadoActivo.value) return;
    await refrescarVinculo();
  }

  /**
   * Restaura la sesión guardada al arrancar (o al abrir «Nube y
   * cuenta»): la sesión tiene que seguir vigente Y el empleado tiene
   * que seguir activo con credencial vigente; si no, se cierra sola
   * (un revocado no sigue vendiendo por tener la sesión guardada).
   */
  async function cargarSesion(): Promise<void> {
    const guardada = sesionGuardada();
    if (!guardada || !sesionVigente(guardada)) {
      if (guardada) cerrarSesionLocal();
      empleadoActivo.value = null;
      sesion.value = null;
      vinculo.value = 'sin-cuenta';
      return;
    }
    const empleado = await db.empleados.get(guardada.empleadoId).catch(() => undefined);
    if (!empleado || !empleado.activo) {
      cerrarSesionLocal();
      empleadoActivo.value = null;
      sesion.value = null;
      vinculo.value = 'sin-cuenta';
      return;
    }
    empleadoActivo.value = empleado;
    sesion.value = guardada;
    await refrescarVinculo();
  }

  /**
   * Intenta vincular la cuenta en segundo plano (al entrar, con
   * internet): si falla (sin internet, cuenta aún sin aprobar…), el
   * vínculo queda pendiente y se reintenta a mano. Nunca tira la
   * sesión local: el empleado vende igual sin vínculo.
   */
  function intentarVincularEnFondo(clave: string): void {
    const e = empleadoActivo.value;
    if (!e?.usuario) return;
    void vincularCuenta(clave).catch(() => {
      // El error ya quedó en `error` y el vínculo en pendiente.
    });
  }

  /**
   * Entra como empleado con usuario + contraseña. Verifica contra el
   * hash guardado (sin internet funciona). Con acierto abre la sesión
   * del día; si hay internet, intenta vincular la cuenta en segundo
   * plano. La contraseña solo vive en esta llamada.
   */
  async function iniciarSesion(
    usuario: string,
    clave: string,
    opciones: { autoVincular?: boolean } = {}
  ): Promise<SesionEmpleadoLocal> {
    ocupado.value = true;
    error.value = '';
    try {
      const empleados = await db.empleados.toArray();
      const empleado = buscarEmpleadoPorUsuario(empleados, usuario);
      if (!empleado) {
        error.value = 'Usuario o contraseña incorrectos.';
        throw new Error(error.value);
      }
      const resultado = await iniciarSesionLocal(empleado, clave);
      if (!resultado.ok) {
        error.value = mensajeErrorAcceso(resultado);
        throw new Error(error.value);
      }
      empleadoActivo.value = empleado;
      sesion.value = resultado.sesion;
      await refrescarVinculo();
      // Con internet, la cuenta se vincula sola al entrar; sin
      // internet queda pendiente (el empleado vende igual).
      const autoVincular = opciones.autoVincular ?? true;
      if (
        autoVincular &&
        vinculo.value === 'pendiente' &&
        typeof navigator !== 'undefined' &&
        navigator.onLine !== false
      ) {
        intentarVincularEnFondo(clave);
      }
      return resultado.sesion;
    } finally {
      ocupado.value = false;
    }
  }

  /** Cierra la sesión local del empleado (su sesión de nube no se toca). */
  function cerrarSesion(): void {
    cerrarSesionLocal();
    empleadoActivo.value = null;
    sesion.value = null;
    vinculo.value = 'sin-cuenta';
    error.value = '';
  }

  /**
   * Vincula (o crea) la cuenta del servidor del empleado activo, con
   * internet. La contraseña se pide de nuevo aquí: nunca se guarda.
   * Al vincular, registra la solicitud de unirse para que el jefe la
   * apruebe en Equipo y deja la sesión de nube en esa cuenta. El
   * `clienteSupabase` opcional es solo para las pruebas.
   */
  async function vincularCuenta(
    clave: string,
    clienteSupabase?: Parameters<typeof vincularCuentaEmpleado>[2]
  ): Promise<{ correo: string; authUserId: string }> {
    const e = empleadoActivo.value;
    if (!e) throw new Error('No hay ningún empleado con sesión: entra primero con tu usuario y contraseña.');
    if (!e.usuario) throw new Error('Este empleado no tiene usuario: pídele al jefe que le añada el acceso.');
    ocupado.value = true;
    error.value = '';
    try {
      const resultado = await vincularCuentaEmpleado(e, clave, clienteSupabase);
      // La solicitud de unirse: el jefe la aprueba en Equipo (Lote A4).
      const { useEquipoStore } = await import('./useEquipoStore');
      await useEquipoStore().registrarSolicitud(e.id, resultado.authUserId);
      // La sesión de nube pasa a ser la del empleado (misma que el jefe).
      // La vuelta de fondo (45 s) trae lo de la tienda en cuanto el
      // jefe apruebe; no se fuerza una sync aquí: sin internet fallaría
      // igual y no debe ensuciar el resultado del vínculo.
      const { useNubeStore } = await import('./useNubeStore');
      // Método 'correo': una cuenta de empleado NO puede crear tienda,
      // solo unirse (decisión de Alain 2026-12-07: el primer jefe es Google).
      useNubeStore().setSesion(resultado.correo, 'correo');
      await refrescarVinculo();
      return resultado;
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'No se pudo vincular la cuenta. Inténtalo de nuevo.';
      throw err instanceof Error ? err : new Error(error.value);
    } finally {
      ocupado.value = false;
    }
  }

  return {
    empleadoActivo,
    sesion,
    vinculo,
    ocupado,
    error,
    haySesionEmpleado,
    correoVinculo,
    cargarSesion,
    refrescarVinculo,
    comprobarVinculacion,
    iniciarSesion,
    cerrarSesion,
    vincularCuenta,
  };
});
