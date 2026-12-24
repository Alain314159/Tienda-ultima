/**
 * Store del empleado activo (Lote A5): sesión local + vínculo con la cuenta.
 *
 * El empleado inicia sesión con su USUARIO + CONTRASEÑA (D9 nuevo,
 * 2026-12-07; ver ADR-0013). LOGIN DIRECTO (rediseño 2026-12-07): con
 * internet, la app entra PRIMERO en la cuenta de Auth con el correo
 * derivado solo del usuario y comprueba que esté en una tienda
 * (`entrarEmpleadoNube`); si el teléfono no tiene el registro del
 * empleado, lo baja con una vuelta de sync. Sin internet (o si la
 * cuenta aún no existe en la nube), verifica contra el hash guardado
 * en la tabla `empleados` — sin internet se vende igual. La sesión
 * dura el día y se guarda en localStorage, así que sobrevive a
 * recargar la app; al día siguiente hay que volver a entrar.
 *
 * El VÍNCULO con la cuenta del servidor es aparte: la cuenta la crea
 * EL JEFE (al crear al empleado o desde Equipo, «Crear cuenta en la
 * nube»); el empleado nunca hace `signUp` desde su teléfono. La
 * puerta real es la membresía: sin membresía activa la cuenta no ve
 * nada (Lote A3), y el login directo no abre la sesión local si la
 * cuenta no está en ninguna tienda.
 */
import { defineStore } from 'pinia';
import { textoError } from '../utils/errorClaro';
import { computed, ref } from 'vue';
import type { Empleado } from '../types/empleado';
import { credencialCaducada, empleadoBloqueado } from '../types/empleado';
import { db, seguimiento } from '../db';
import { P } from '../utils/id';
import { Log } from '../services/logger';
import { CLAVE_CUARENTENA, CLAVE_ENVIADO, CLAVE_ESTADO_COMPLETO, CLAVE_TIRADO } from '../sync/nube';
import { CLAVE_EMPAREJAMIENTOS } from '../sync/canalPersistente';
import { guardarRegistroRevocacion, ventasPropiasParaAuditoria } from '../services/revocacion';

/**
 * Marca en `db.config` del reseteo de subida tras la aprobación (una
 * sola vez por empleado aprobado): el valor es el id del empleado.
 */
export const CLAVE_RESUBIDA_APROBACION = 'resubidaTrasAprobacion';
import {
  correoDeUsuarioEmpleado,
  credencialPorCaducar,
  normalizarUsuarioEmpleado,
  renovarCredencial,
} from '../services/empleados';
import {
  abrirSesionLocal,
  buscarEmpleadoPorUsuario,
  cerrarSesionLocal,
  entrarEmpleadoNube,
  errorConCodigo,
  esErrorDefinitivoNube,
  iniciarSesionLocal,
  membresiaActivaEnServidor,
  mensajeErrorAcceso,
  sesionGuardada,
  sesionVigente,
  vinculoCuentaDe,
} from '../services/sesionEmpleado';
import type { SesionEmpleadoLocal, VinculoCuenta } from '../services/sesionEmpleado';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';

export const useEmpleadoStore = defineStore('empleado', () => {
  /** Empleado con sesión local abierta (null = nadie vendiendo como empleado). */
  const empleadoActivo = ref<Empleado | null>(null);
  /** Sesión local del día (null = sin sesión). */
  const sesion = ref<SesionEmpleadoLocal | null>(null);
  /** Estado del vínculo con la cuenta de Auth (ver `VinculoCuenta`). */
  const vinculo = ref<VinculoCuenta>('sin-cuenta');
  /**
   * ¿La última entrada (`iniciarSesion`) fue por la nube? Lo lee
   * «Nube y cuenta» para no decir «cuenta lista» cuando el login por
   * nube falló y cayó al local (la cuenta seguiría pendiente).
   */
  const entradaPorNube = ref(false);
  /** Una operación de sesión/vínculo está en curso. */
  const ocupado = ref(false);
  /** Último error en español (lo muestra quien llama). */
  const error = ref('');
  /**
   * ¿El terminal está bloqueado por el jefe? (Lote A10, diseño §7.3).
   * Temporal: no borra nada ni revoca; el empleado sigue con sesión,
   * solo no puede vender ni cobrar abonos hasta que el jefe lo quite.
   */
  const bloqueado = ref(false);
  /**
   * ¿El acceso de este empleado fue revocado? (Lote A10, diseño §2.1).
   * Se pone al recibir la revocación (y al arrancar con una sesión
   * guardada de un empleado ya revocado): la vista de Ventas muestra
   * «Tu acceso fue revocado» y los datos del negocio ya están borrados.
   */
  const revocado = ref(false);

  /**
   * ¿Hay un empleado con sesión vigente? Con las cuentas desactivadas
   * (ADR-0015) nunca: ninguna sesión de empleado puede activarse,
   * aunque el teléfono traiga una guardada de antes.
   */
  const haySesionEmpleado = computed(
    () => CUENTAS_EMPLEADOS_ACTIVO && sesionVigente(sesion.value) && empleadoActivo.value !== null
  );

  /**
   * Correo derivado de la cuenta del empleado (para mostrar el vínculo
   * en «Nube y cuenta»); null si el empleado no tiene usuario.
   */
  const correoVinculo = computed(() => {
    const e = empleadoActivo.value;
    if (!e?.usuario) return null;
    return correoDeUsuarioEmpleado(e.usuario);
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
          // La tienda cambia también para la BAJADA: el cursor de
          // lectura era de su tienda vacía y las filas del jefe con
          // versión menor o igual nunca bajarían. Y la cuarentena era
          // contra la tienda anterior. Todo desde cero, idempotente.
          await db.syncMeta.delete(CLAVE_TIRADO);
          await db.syncMeta.delete(CLAVE_CUARENTENA);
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
   * Renueva la credencial del empleado si le queda poco (≤ 1 día) o ya
   * caducó (Lote A13): la regla pura `renovarCredencial` existía desde
   * A4 («lo llama la sincronización en cada sync»), pero nadie la
   * llamaba — la credencial caducaba a los 7 días aunque el empleado
   * sincronizara a diario y el login sin internet dejaba de entrar
   * (`credencial-caducada`). La renovación es una escritura normal de
   * `empleados` (el `seguimiento` la lleva a `cambios`, así que viaja
   * al otro teléfono con la próxima sync). Solo escribe cuando toca:
   * con la credencial sana no se toca nada.
   */
  async function renovarCredencialSiToca(empleado: Empleado, ahora: Date = new Date()): Promise<Empleado> {
    // Credencial INDEFINIDA (null): nunca se le pone fecha ni caduca.
    if (!empleado.caducidadCredencial) return empleado;
    const ahoraMs = ahora.getTime();
    if (!credencialPorCaducar(empleado, ahoraMs) && !credencialCaducada(empleado, ahoraMs)) return empleado;
    const renovado = renovarCredencial(empleado, ahora);
    await P(db.empleados, renovado);
    return renovado;
  }

  /**
   * Comprueba si la fila del empleado cambió tras una sincronización
   * (Lote A10): la llaman `useNubeStore` tras cada vuelta de nube y
   * `useRedTiendaStore` al aplicar un delta local. Sin empleado activo
   * no hace nada.
   *
   * - Revocado (o fila desaparecida): aplica la revocación (borrado
   *   de los datos del negocio + pantalla «Tu acceso fue revocado»).
   * - Sin membresía en el servidor (aunque la fila local siga activa):
   *   tras el corte en el servidor la cuenta deja de ver la tienda y
   *   la sync ya no trae la fila con `activo: false`, así que la fila
   *   local sola no basta. Si la cuenta sigue con sesión de nube, se
   *   pregunta al servidor (`mi_rol()`): sin membresía activa, la
   *   revocación se aplica igual. Sin sesión de nube, sin red o si el
   *   servidor no responde, no se sabe y NO se revoca: manda la fila
   *   local.
   * - Bloqueado: el terminal deja de vender (la vista muestra
   *   «Terminal bloqueado por el jefe») hasta que el jefe lo quite.
   * - Activo y sin bloqueo: actualiza la fila en memoria y quita el
   *   bloqueo si lo había (el jefe lo quitó).
   * - Credencial por caducar o caducada (Lote A13): se renueva (7 días
   *   más) y se guarda, así el login sin internet no se queda sin
   *   entrada a los 7 días aunque el empleado sincronice a diario.
   *
   * El `clienteSupabase` opcional es solo para las pruebas (lo usa el
   * cierre de sesión de nube de `aplicarRevocacion`); el `ahora`
   * opcional fija el momento de la renovación (también solo pruebas).
   */
  async function comprobarEstadoTrasSync(clienteSupabase?: SupabaseClient, ahora: Date = new Date()): Promise<void> {
    const actual = empleadoActivo.value;
    if (!actual) return;
    const fila = await db.empleados.get(actual.id).catch(() => undefined);
    if (!fila || !fila.activo) {
      await aplicarRevocacion(clienteSupabase);
      return;
    }
    // R6 E1: la revocación puede no llegar como fila (ver cabecera).
    // Sin membresía activa en el servidor, se aplica aunque la fila
    // local siga activa. `null` = no se pudo saber: no se revoca.
    if ((await membresiaActivaEnServidor(clienteSupabase)) === false) {
      await aplicarRevocacion(clienteSupabase);
      return;
    }
    empleadoActivo.value = await renovarCredencialSiToca(fila, ahora);
    bloqueado.value = empleadoBloqueado(empleadoActivo.value);
  }

  /**
   * Aplica la revocación en este teléfono (Lote A10, diseño §2.1):
   * guarda un registro local de lo que vendió el empleado (auditoría),
   * cierra su sesión local y de nube, BORRA los datos del negocio
   * (catálogo, ventas, fiados, cambios y cursores: reutiliza
   * `borrarDatosLocales`, la configuración del teléfono se conserva),
   * borra TAMBIÉN la carpeta de respaldos (Documents/backups/) y la
   * clave del dispositivo en Preferences (sin ella ningún sobre de
   * respaldo que quedara fuera del teléfono se puede abrir), olvida
   * los emparejamientos de la red local y para la red, el tiempo real
   * y la vuelta de fondo. Al final pone `revocado` para que la vista
   * muestre «Tu acceso fue revocado».
   *
   * El borrado NO depende de la nube: aunque el cierre de sesión falle
   * (sin internet), los datos se borran igual. Si el borrado fallara,
   * la sesión ya está cerrada y la pantalla de revocado se muestra
   * igual: el empleado no puede vender, solo quedarían datos
   * inaccesibles en el teléfono (se registra el error).
   *
   * El `clienteSupabase` opcional es solo para las pruebas.
   */
  async function aplicarRevocacion(clienteSupabase?: SupabaseClient): Promise<void> {
    const e = empleadoActivo.value;
    try {
      const ventas = await db.ventas.toArray();
      if (e) {
        guardarRegistroRevocacion({
          empleadoId: e.id,
          nombre: e.nombre,
          fechaRevocacion: e.fechaRevocacion ?? new Date().toISOString(),
          ventas: ventasPropiasParaAuditoria(ventas, e.id),
        });
      }
    } catch (err) {
      Log.warn('empleado: no se pudo guardar el registro de auditoría de la revocación', err);
    }
    cerrarSesionLocal();
    empleadoActivo.value = null;
    sesion.value = null;
    vinculo.value = 'sin-cuenta';
    entradaPorNube.value = false;
    bloqueado.value = false;
    try {
      const { salirDeNube, borrarDatosLocales, borrarCarpetaRespaldos } = await import('../sync/nube');
      const ctx = { db, seg: seguimiento };
      try {
        await salirDeNube(ctx, { borrarDatosLocales: false }, clienteSupabase);
      } catch (err) {
        Log.warn('empleado: no se pudo cerrar la sesión de nube al revocar', err);
      }
      // Revocación: elección expresa de borrar también las copias
      // (P1-3: sin esta opción los respaldos en config se conservan).
      await borrarDatosLocales(ctx, { borrarRespaldos: true });
      // La carpeta de respaldos y la clave del dispositivo no son
      // «datos locales» de `borrarDatosLocales`: se borran aquí, en la
      // revocación, para que en el teléfono no quede ninguna copia del
      // negocio (ni los sobres cifrados ni la clave que los abre). Cada
      // borrado es independiente: si uno falla, el otro se intenta igual.
      try {
        await borrarCarpetaRespaldos();
      } catch (err) {
        Log.warn('empleado: no se pudo borrar la carpeta de respaldos al revocar', err);
      }
      try {
        const { olvidarClaveDispositivo } = await import('../services/claveRespaldo');
        await olvidarClaveDispositivo();
      } catch (err) {
        Log.warn('empleado: no se pudo olvidar la clave del dispositivo al revocar', err);
      }
    } catch (err) {
      Log.error('empleado: no se pudieron borrar los datos del negocio al revocar', err);
    }
    try {
      localStorage.removeItem(CLAVE_EMPAREJAMIENTOS);
    } catch {
      // Sin almacenamiento: nada que olvidar.
    }
    try {
      const { useRedTiendaStore } = await import('./useRedTiendaStore');
      useRedTiendaStore().detener();
    } catch {
      // Best-effort.
    }
    try {
      const { useNubeStore } = await import('./useNubeStore');
      const nube = useNubeStore();
      nube.detenerSyncFondo();
      nube.detenerTiempoReal();
    } catch {
      // Best-effort.
    }
    revocado.value = true;
  }

  /**
   * Restaura la sesión guardada al arrancar (o al abrir «Nube y
   * cuenta»): la sesión tiene que seguir vigente Y el empleado tiene
   * que seguir activo con credencial vigente; si no, se cierra sola
   * (un revocado no sigue vendiendo por tener la sesión guardada).
   */
  async function cargarSesion(): Promise<void> {
    // ADR-0015: con las cuentas desactivadas la sesión guardada no se
    // restaura (ni se aplica revocación alguna): la app arranca como
    // usuario único. La sesión guardada queda intacta en el teléfono
    // por si el sistema se retoma.
    if (!CUENTAS_EMPLEADOS_ACTIVO) {
      empleadoActivo.value = null;
      sesion.value = null;
      vinculo.value = 'sin-cuenta';
      bloqueado.value = false;
      revocado.value = false;
      return;
    }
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
      // La sesión guardada es de un empleado ya revocado (la app se
      // cerró entre el sync que trajo la revocación y la comprobación):
      // se aplica la revocación completa (registro de auditoría +
      // borrado de los datos del negocio) y queda `revocado` para que
      // Ventas muestre «Tu acceso fue revocado» (Lote A10).
      empleadoActivo.value = empleado ?? null;
      await aplicarRevocacion();
      return;
    }
    empleadoActivo.value = empleado;
    sesion.value = guardada;
    bloqueado.value = empleadoBloqueado(empleado);
    revocado.value = false;
    await refrescarVinculo();
  }

  /**
   * Entra como empleado con usuario + contraseña (LOGIN DIRECTO,
   * rediseño 2026-12-07, ver ADR-0013). Con internet, entra PRIMERO
   * en la cuenta de Auth con el correo derivado solo del usuario y
   * comprueba que esté en una tienda: la nube ya verificó la
   * contraseña, así que la sesión local se abre sin el hash (que puede
   * ir desfasado si el jefe cambió la clave y aún no sincronizó). Si el
   * teléfono no tiene el registro del empleado, lo baja con una vuelta
   * de sync (la tabla `empleados` baja con la tienda). Sin internet,
   * o si la cuenta aún no existe en la nube, verifica contra el hash
   * guardado (sin internet funciona). La contraseña solo vive en esta
   * llamada.
   *
   * Opciones (solo para las pruebas): `soloLocal` salta el intento de
   * nube (login solo local); `clienteSupabase` es el cliente falso de
   * nube; `sincronizar` sustituye la vuelta de sync que baja el
   * registro (la vuelta real necesita el motor de sync entero); `ahora`
   * fija el momento de la verificación y la renovación (por defecto, el
   * real).
   */
  async function iniciarSesion(
    usuario: string,
    clave: string,
    opciones: {
      soloLocal?: boolean;
      clienteSupabase?: SupabaseClient;
      sincronizar?: () => Promise<boolean>;
      ahora?: Date;
    } = {}
  ): Promise<SesionEmpleadoLocal> {
    // ADR-0015: con las cuentas desactivadas no hay entrada como
    // empleado (la UI ni siquiera muestra el formulario; esto es la
    // defensa en profundidad para cualquier llamada directa).
    if (!CUENTAS_EMPLEADOS_ACTIVO) {
      error.value = 'Las cuentas de empleado están desactivadas en esta versión.';
      throw new Error(error.value);
    }
    ocupado.value = true;
    error.value = '';
    try {
      const usuarioLimpio = normalizarUsuarioEmpleado(usuario);
      if (!usuarioLimpio || !clave) {
        error.value = 'Escribe el usuario y la contraseña.';
        throw new Error(error.value);
      }
      // Con internet, el login directo va primero por la nube.
      const hayInternet = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (hayInternet && !opciones.soloLocal) {
        try {
          const nube = await entrarEmpleadoNube(usuarioLimpio, clave, opciones.clienteSupabase);
          // La nube verificó la contraseña: la sesión de nube pasa a ser
          // la del empleado (misma que el jefe). Método 'correo': una
          // cuenta de empleado NO puede crear tienda, solo unirse
          // (decisión de Alain 2026-12-07: el primer jefe es Google).
          const { useNubeStore } = await import('./useNubeStore');
          const nubeStore = useNubeStore();
          nubeStore.setSesion(nube.correo, 'correo');
          let empleado = buscarEmpleadoPorUsuario(await db.empleados.toArray(), usuarioLimpio);
          if (!empleado) {
            // Teléfono nuevo: el registro baja con una vuelta de sync.
            const ok = opciones.sincronizar
              ? await opciones.sincronizar()
              : await nubeStore.sincronizarAhora({ origen: 'manual' });
            if (ok) empleado = buscarEmpleadoPorUsuario(await db.empleados.toArray(), usuarioLimpio);
          }
          if (!empleado) {
            // Decisión definitiva: la nube ya verificó la contraseña y
            // la membresía; si el registro no bajó, el login falla con
            // este mensaje (código 'sin-registro') y NO cae al local.
            throw errorConCodigo(
              'No se pudo bajar tu registro de la tienda: revisa la conexión e inténtalo de nuevo.',
              'sin-registro'
            );
          }
          if (!empleado.activo) {
            // Decisión definitiva (código 'revocado'): no se cae al local.
            throw errorConCodigo('Este empleado está revocado: pídele al jefe que te cree de nuevo.', 'revocado');
          }
          // La contraseña ya la verificó la nube: no se exige el hash
          // local (puede ir desfasado). La sesión dura el día.
          const sesionNueva = abrirSesionLocal(empleado);
          entradaPorNube.value = true;
          // La nube verificó quién es: si la credencial caducó (el
          // login offline ya no entraría), se renueva aquí (A13).
          empleadoActivo.value = await renovarCredencialSiToca(empleado, opciones.ahora ?? new Date());
          sesion.value = sesionNueva;
          bloqueado.value = empleadoBloqueado(empleado);
          revocado.value = false;
          await refrescarVinculo();
          return sesionNueva;
        } catch (e) {
          // Sin membresía la nube ya dijo que esta cuenta no está en
          // ninguna tienda, y sin registro o revocado son decisiones
          // definitivas: no se abre la sesión local (podría ser un
          // revocado) ni se cae al login local con otro mensaje.
          // El resto de fallos de nube (sin internet, credenciales)
          // caen al login local.
          if (esErrorDefinitivoNube(e)) {
            error.value = textoError(e, { contexto: 'Tu cuenta no está unida a ninguna tienda' });
            // Fallo definitivo: la sesión de nube ya es la de esta
            // cuenta (el `signIn` entró) y `setSesion` ya la registró,
            // así que hay que cerrarla: si no, el teléfono seguiría
            // sincronizando con la cuenta de un empleado sin registro
            // o revocado. `salirDeNube` también resetea los cursores
            // (la vuelta de sync del login ya avanzó el de bajada bajo
            // la tienda de esta cuenta). Best-effort: si el cierre
            // falla (sin red), el login ya falló igual.
            try {
              const { salirDeNube } = await import('../sync/nube');
              await salirDeNube({ db, seg: seguimiento }, { borrarDatosLocales: false }, opciones.clienteSupabase);
            } catch (err) {
              Log.warn('empleado: no se pudo cerrar la sesión de nube tras un fallo definitivo', err);
            }
            try {
              const { useNubeStore } = await import('./useNubeStore');
              useNubeStore().setSesion(null);
            } catch {
              // Best-effort.
            }
            throw e instanceof Error ? e : new Error(error.value);
          }
          Log.warn('empleado: el login directo por nube falló, se intenta en local', e);
        }
      }
      // Login local (sin internet, o la cuenta aún no existe en la nube):
      // verifica contra el hash guardado.
      const empleados = await db.empleados.toArray();
      const empleado = buscarEmpleadoPorUsuario(empleados, usuarioLimpio);
      if (!empleado) {
        error.value = 'Usuario o contraseña incorrectos.';
        throw new Error(error.value);
      }
      const resultado = await iniciarSesionLocal(empleado, clave, (opciones.ahora ?? new Date()).getTime());
      if (!resultado.ok) {
        error.value = mensajeErrorAcceso(resultado);
        throw new Error(error.value);
      }
      entradaPorNube.value = false;
      // Si a la credencial le queda poco, se renueva al entrar (A13).
      empleadoActivo.value = await renovarCredencialSiToca(empleado, opciones.ahora ?? new Date());
      sesion.value = resultado.sesion;
      bloqueado.value = empleadoBloqueado(empleado);
      revocado.value = false;
      await refrescarVinculo();
      return resultado.sesion;
    } finally {
      ocupado.value = false;
    }
  }

  /**
   * Cierra la sesión local del empleado Y su sesión de nube. La de nube
   * se cierra a propósito: con el empleado fuera, el teléfono no debe
   * seguir sincronizando (ni recibiendo por tiempo real) los datos del
   * negocio con su cuenta — los datos seguirían bajando a un teléfono
   * sin empleado activo, y «Nube y cuenta» mostraría una sesión que ya
   * no es de nadie. La próxima entrada vuelve a abrirla. Los datos
   * locales del negocio NO se borran (son de la tienda, no del
   * empleado; el borrado completo es solo al revocar). El cierre de
   * nube es best-effort (sin red, la sesión local se cierra igual y la
   * de nube caduca sola): si falla, solo queda constancia.
   *
   * El `clienteSupabase` opcional es solo para las pruebas.
   */
  async function cerrarSesion(clienteSupabase?: SupabaseClient): Promise<void> {
    cerrarSesionLocal();
    empleadoActivo.value = null;
    sesion.value = null;
    vinculo.value = 'sin-cuenta';
    entradaPorNube.value = false;
    bloqueado.value = false;
    revocado.value = false;
    error.value = '';
    try {
      const { salirDeNube } = await import('../sync/nube');
      await salirDeNube({ db, seg: seguimiento }, { borrarDatosLocales: false }, clienteSupabase);
    } catch (err) {
      Log.warn('empleado: no se pudo cerrar la sesión de nube al salir', err);
    }
    try {
      const { useNubeStore } = await import('./useNubeStore');
      useNubeStore().setSesion(null);
    } catch {
      // Best-effort.
    }
  }

  return {
    empleadoActivo,
    sesion,
    vinculo,
    entradaPorNube,
    ocupado,
    error,
    bloqueado,
    revocado,
    haySesionEmpleado,
    correoVinculo,
    cargarSesion,
    refrescarVinculo,
    comprobarVinculacion,
    comprobarEstadoTrasSync,
    aplicarRevocacion,
    iniciarSesion,
    cerrarSesion,
  };
});
