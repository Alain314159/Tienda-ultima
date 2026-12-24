<template>
  <section v-if="sec === 'equipo'" class="fade-up">
    <h1 class="view-title">Equipo</h1>

    <div class="card">
      <h2 class="card-title"><icon name="users" :size="18"></icon> Equipo de la tienda</h2>
      <div class="info-box u-88ed4cc0">
        Solo el jefe ve esta pantalla. Aquí se crean los empleados (nombre + usuario y contraseña), se les entrega su
        invitación (código de 6 dígitos o QR) y se les revoca el acceso. El empleado vende con su usuario y su
        contraseña y nunca ve esta pantalla. Con internet, la cuenta del empleado en la nube se crea al crearlo (o
        después, con «Crear cuenta en la nube» en su fila): entra directo en su teléfono, sin WiFi previo. También se le
        puede mandar un aviso (nota de una vía que ve en Ventas) o bloquearle el terminal temporalmente (deja de vender
        sin perder nada) hasta desbloquearlo.
      </div>

      <!-- Añadir empleado -->
      <h3 class="card-title u-000a3510">Añadir empleado</h3>
      <div class="form-grid">
        <label class="lbl" for="eq-nombre">Nombre</label>
        <input
          id="eq-nombre"
          v-model="form.nombre"
          type="text"
          placeholder="Nombre del empleado"
          autocorrect="on"
          autocapitalize="words"
        />
        <!-- R8: el PIN NO se pide en el alta: es legado, el empleado
             identificado nunca lo usa para entrar (entra con usuario y
             contraseña). El PIN sigue existiendo como dato (cambiar PIN,
             PIN de anulación): solo sale del formulario de alta. -->
        <label class="lbl" for="eq-usuario">Usuario (para entrar: único, mín. 3 caracteres)</label>
        <input
          id="eq-usuario"
          v-model="form.usuario"
          type="text"
          placeholder="ana"
          autocapitalize="off"
          autocomplete="username"
          autocorrect="off"
          spellcheck="false"
        />
        <label class="lbl" for="eq-clave">Contraseña (mín. 8 caracteres, con letra y número)</label>
        <input
          id="eq-clave"
          v-model="form.clave"
          type="text"
          placeholder="Contraseña del empleado"
          autocomplete="new-password"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
        />
        <span class="lbl" id="eq-validez-lbl">Validez de la credencial</span>
        <div class="radio-row" role="radiogroup" aria-labelledby="eq-validez-lbl">
          <label class="radio-opt">
            <input type="radio" v-model="form.validez" value="7dias" /> 7 días (se renueva sola)
          </label>
          <label class="radio-opt">
            <input type="radio" v-model="form.validez" value="indefinida" /> Indefinida (nunca caduca)
          </label>
        </div>
      </div>
      <p v-if="errorForm" class="error-msg" role="alert">{{ errorForm }}</p>
      <p class="muted u-c0c6b991">
        La contraseña se guarda solo como hash y nunca se muestra. Dísela al empleado en persona: no se puede recuperar
        después, solo cambiarla. Con su usuario y su contraseña entra directo en su teléfono (con internet); sin
        internet entra si ya entró antes en ese teléfono. El usuario es único en toda la nube: si otra tienda ya lo usa,
        habrá que elegir otro.
      </p>
      <button class="btn pri" :disabled="creando" @click="crear">
        <icon name="plus" :size="18"></icon> {{ creando ? 'Creando…' : 'Crear empleado' }}
      </button>
    </div>

    <!-- Empleados activos -->
    <!-- Lote A8: ventas en conflicto (solo el jefe llega aquí). El bloque
         vive arriba de «La tienda ahora mismo»: «Revisar» lleva ahí y
         hace scroll hasta él. -->
    <div v-if="ventas.ventasEnConflicto.length > 0" class="card">
      <div class="set-row">
        <span class="lbl">
          <icon name="alert" :size="18" color="var(--bad-d)"></icon>
          Ventas en conflicto ({{ ventas.ventasEnConflicto.length }})
          <span class="muted">· ventas sin stock o fuera de período por resolver</span>
        </span>
        <button class="btn pri btn-inline" @click="ir(router, 'tienda-ahora', 'conflictos')">Revisar</button>
      </div>
    </div>
    <div class="card">
      <h2 class="card-title"><icon name="users" :size="18"></icon> Empleados ({{ equipo.empleadosActivos.length }})</h2>
      <p v-if="equipo.empleadosActivos.length === 0" class="muted">Todavía no hay empleados. Crea el primero arriba.</p>
      <div v-for="e in equipo.empleadosActivos" :key="e.id" class="empleado-row">
        <div class="empleado-info">
          <strong>{{ e.nombre }}</strong>
          <span v-if="e.usuario" class="muted"> · @{{ e.usuario }}</span>
          <span v-else class="badge badge-warn">Sin acceso</span>
          <span class="muted"> · {{ textoCamino(equipo.caminoDe(e.id)) }}</span>
          <span v-if="e.bloqueado" class="badge badge-danger">Bloqueado</span>
          <div class="muted u-ac4a3003">
            Último contacto: {{ formatearUltimoContacto(equipo.ultimoContactoDe(e.id)) }}
            <span v-if="credencialCaducada(e)" class="badge badge-danger">Credencial caducada</span>
            <span v-else-if="credencialPorCaducar(e)" class="badge badge-warn">Credencial por caducar</span>
          </div>
          <div v-if="e.caducidadCredencial" class="muted u-ac4a3003">
            Credencial válida hasta {{ fechaCorta(e.caducidadCredencial) }} · {{ textoDuracionSesionEmpleado() }}
          </div>
          <div v-else class="muted u-ac4a3003">
            Credencial válida: indefinida · {{ textoDuracionSesionEmpleado(true) }}
          </div>
          <div v-if="e.bloqueado" class="muted u-ac4a3003">
            Terminal bloqueado{{ e.bloqueadoEn ? ` el ${fechaCorta(e.bloqueadoEn)}` : '' }}: no puede vender ni cobrar
            abonos hasta que lo desbloquees.
          </div>
        </div>
        <div class="empleado-acciones">
          <button class="btn ghost btn-inline" @click="mostrarInvitacion(e.id)">Invitación</button>
          <button class="btn ghost btn-inline" @click="empezarAviso(e.id)">Enviar aviso</button>
          <button v-if="!e.bloqueado" class="btn warn btn-inline" @click="pedirBloquear(e)">Bloquear</button>
          <button v-else class="btn ok btn-inline" @click="pedirDesbloquear(e)">Desbloquear</button>
          <button class="btn ghost btn-inline" @click="empezarCambioPin(e.id)">Cambiar PIN (revoca y recrea)</button>
          <button class="btn ghost btn-inline" @click="pedirCambiarValidez(e)">
            {{ e.caducidadCredencial ? 'Poner credencial indefinida' : 'Poner credencial de 7 días' }}
          </button>
          <button v-if="e.usuario" class="btn ghost btn-inline" @click="empezarCambioClave(e.id)">Cambiar clave</button>
          <button v-else class="btn ghost btn-inline" @click="empezarAsignarAcceso(e.id)">Dar acceso</button>
          <button
            v-if="e.usuario && equipo.caminoDe(e.id) !== 'nube'"
            class="btn ghost btn-inline"
            @click="empezarCrearCuentaNube(e.id)"
          >
            Crear cuenta en la nube
          </button>
          <button class="btn bad btn-inline" @click="pedirRevocar(e)">Revocar</button>
        </div>
        <!-- Enviar aviso (Lote A10, diseño §7.3): nota de una vía que el empleado ve en Ventas; la lectura vuelve como «visto». -->
        <div v-if="avisoPara === e.id" class="cambio-pin">
          <p class="muted u-ac4a3003">
            Aviso para {{ e.nombre }}: lo verá como tarjeta en Ventas hasta que lo marque como leído (máx.
            {{ AVISO_TEXTO_MAX }} caracteres).
          </p>
          <div class="u-9f35ffe4">
            <input
              class="u-dc1cfae5"
              v-model="textoAviso"
              type="text"
              :maxlength="AVISO_TEXTO_MAX"
              placeholder="Ej.: Cierra a las 6"
              aria-label="Texto del aviso"
              autocorrect="on"
              autocapitalize="sentences"
            />
            <button class="btn pri btn-inline" :disabled="enviandoAviso" @click="confirmarAviso(e.id)">Enviar</button>
            <button class="btn ghost btn-inline" @click="cancelarAviso">Cancelar</button>
          </div>
          <p v-if="errorAviso" class="error-msg" role="alert">{{ errorAviso }}</p>
        </div>
        <!-- Avisos enviados a este empleado, con su acuse de lectura. -->
        <div v-if="avisos.avisosDe(e.id).length > 0" class="cambio-pin u-3860e58b">
          <p class="muted u-83e9b067">Avisos enviados:</p>
          <div v-for="a in avisos.avisosDe(e.id)" :key="a.id" class="muted u-ac4a3003">
            «{{ a.texto }}» · {{ fechaCorta(a.fecha) }} ·
            <span v-if="a.leido" class="badge badge-ok">Visto{{ a.leidoEn ? ` ${fechaCorta(a.leidoEn)}` : '' }}</span>
            <span v-else class="badge badge-warn">Sin leer</span>
          </div>
        </div>
        <!-- Cambio de PIN: revocar y volver a crear (diseño §2.1) -->
        <div v-if="cambioPinPara === e.id" class="cambio-pin">
          <p class="muted u-ac4a3003">
            Cambiar el PIN revoca a {{ e.nombre }} y lo crea de nuevo con el PIN nuevo (mismo nombre). El PIN viejo deja
            de funcionar en la siguiente sincronización.
          </p>
          <div class="u-d93d58fa">
            <input
              v-model="pinNuevo"
              type="password"
              inputmode="numeric"
              maxlength="4"
              placeholder="PIN nuevo (4 dígitos)"
              aria-label="PIN nuevo de 4 dígitos"
              autocomplete="new-password"
              autocapitalize="off"
              autocorrect="off"
              spellcheck="false"
            />
            <button class="btn pri btn-inline" :disabled="cambiandoPin" @click="confirmarCambioPin(e.id)">
              Guardar
            </button>
            <button class="btn ghost btn-inline" @click="cancelarCambioPin">Cancelar</button>
          </div>
          <p v-if="errorPin" class="error-msg" role="alert">{{ errorPin }}</p>
        </div>
        <!-- Cambio de contraseña: misma fila, solo cambia el hash (D9 nuevo) -->
        <div v-if="cambioClavePara === e.id" class="cambio-pin">
          <p class="muted u-ac4a3003">
            La contraseña nueva es la que usará {{ e.nombre }} para entrar. La vieja deja de funcionar en cuanto su
            teléfono sincronice. El usuario (@{{ e.usuario }}) no cambia.
            <span v-if="equipo.caminoDe(e.id) === 'nube'">
              Como ya tiene cuenta en la nube, escribe también la actual: sin ella no se puede cambiar la de la nube.
            </span>
          </p>
          <div class="u-9f35ffe4">
            <input
              v-if="equipo.caminoDe(e.id) === 'nube'"
              v-model="claveActual"
              type="text"
              placeholder="Contraseña actual"
              aria-label="Contraseña actual"
              autocomplete="current-password"
              autocapitalize="off"
              autocorrect="off"
              spellcheck="false"
            />
            <input
              v-model="claveNueva"
              type="text"
              placeholder="Contraseña nueva (mín. 8 caracteres, con letra y número)"
              aria-label="Contraseña nueva"
              autocomplete="new-password"
              autocapitalize="off"
              autocorrect="off"
              spellcheck="false"
            />
            <button class="btn pri btn-inline" :disabled="cambiandoClave" @click="confirmarCambioClave(e.id)">
              Guardar
            </button>
            <button class="btn ghost btn-inline" @click="cancelarCambioClave">Cancelar</button>
          </div>
          <p v-if="errorClave" class="error-msg" role="alert">{{ errorClave }}</p>
        </div>
        <!-- Crear la cuenta en la nube (login directo, rediseño 2026-12-07): el empleado entra directo con su usuario y su contraseña. -->
        <div v-if="cuentaNubePara === e.id" class="cambio-pin">
          <p class="muted u-ac4a3003">
            Crea la cuenta de {{ e.nombre }} (@{{ e.usuario }}) en la nube y la une a tu tienda: entra directo en su
            teléfono con su usuario y su contraseña, sin WiFi previo. Escribe su contraseña (la que le diste al
            crearlo).
          </p>
          <div class="u-9f35ffe4">
            <input
              v-model="claveCuentaNube"
              type="text"
              placeholder="Contraseña del empleado"
              aria-label="Contraseña del empleado"
              autocomplete="new-password"
              autocapitalize="off"
              autocorrect="off"
              spellcheck="false"
            />
            <button class="btn pri btn-inline" :disabled="creandoCuentaNube" @click="confirmarCrearCuentaNube(e.id)">
              Crear cuenta
            </button>
            <button class="btn ghost btn-inline" @click="cancelarCrearCuentaNube">Cancelar</button>
          </div>
          <p v-if="errorCuentaNube" class="error-msg" role="alert">{{ errorCuentaNube }}</p>
        </div>
        <!-- Dar acceso a un empleado creado antes de A5 (solo con PIN local) -->
        <div v-if="accesoPara === e.id" class="cambio-pin">
          <p class="muted u-ac4a3003">
            {{ e.nombre }} no tiene usuario ni contraseña todavía: dale un acceso para que pueda entrar en su teléfono.
          </p>
          <div class="u-9f35ffe4">
            <input
              v-model="accesoUsuario"
              type="text"
              placeholder="Usuario (mín. 3 caracteres)"
              aria-label="Usuario nuevo"
              autocapitalize="off"
              autocomplete="username"
              autocorrect="off"
              spellcheck="false"
            />
            <input
              v-model="accesoClave"
              type="text"
              placeholder="Contraseña (mín. 8 caracteres, con letra y número)"
              aria-label="Contraseña nueva"
              autocomplete="new-password"
              autocapitalize="off"
              autocorrect="off"
              spellcheck="false"
            />
            <button class="btn pri btn-inline" :disabled="asignandoAcceso" @click="confirmarAsignarAcceso(e.id)">
              Guardar
            </button>
            <button class="btn ghost btn-inline" @click="cancelarAsignarAcceso">Cancelar</button>
          </div>
          <p v-if="errorAcceso" class="error-msg" role="alert">{{ errorAcceso }}</p>
        </div>
      </div>
    </div>

    <!-- Invitación: código + QR -->
    <div v-if="invitacionPara" class="card">
      <h2 class="card-title"><icon name="share" :size="18"></icon> Invitación de {{ nombreInvitacion }}</h2>
      <p class="muted u-0fedcf94">
        En el teléfono del empleado: «Nube y cuenta» → «Entrar como empleado» con su usuario
        <span v-if="usuarioInvitacion"
          >(<strong>@{{ usuarioInvitacion }}</strong
          >)</span
        >
        y su contraseña: con internet entra directo a tu tienda. Si aún no tiene cuenta en la nube (se crea al crearlo o
        con «Crear cuenta en la nube» en su fila), primero tiene que entrar por WiFi: «Compartir por WiFi» → «Me uno
        como empleado» con el código que muestra este teléfono (el acceso llega por la red local, sin crear ninguna
        cuenta por QR).
      </p>
      <div class="codigo-invitacion" aria-label="Código de invitación">{{ codigoInvitacion }}</div>
      <div class="u-eaba1c9f">
        <button class="btn ghost btn-inline" @click="copiarCodigo">Copiar código</button>
        <button class="btn ghost btn-inline" @click="regenerarCodigo">Generar código nuevo</button>
        <button class="btn ghost btn-inline" @click="invitacionPara = null">Cerrar</button>
      </div>
      <canvas ref="qrCanvas" width="320" height="320" aria-label="Código QR de invitación"></canvas>
      <p v-if="errorQr" class="error-msg" role="alert">{{ errorQr }}</p>
      <div v-if="invitacionLocal" class="muted u-ac4a3003">
        <span v-if="usuarioInvitacion"
          >Usuario: <strong>@{{ usuarioInvitacion }}</strong> · </span
        >La contraseña dísela en persona: no se muestra ni se puede recuperar, solo cambiarla.
      </div>
    </div>

    <!-- Empleados revocados -->
    <div v-if="equipo.empleadosRevocados.length > 0" class="card">
      <h2 class="card-title">
        <icon name="trash" :size="18"></icon> Revocados ({{ equipo.empleadosRevocados.length }})
      </h2>
      <div v-for="e in equipo.empleadosRevocados" :key="e.id" class="empleado-row">
        <div class="empleado-info">
          <strong>{{ e.nombre }}</strong>
          <div class="muted u-ac4a3003">
            Revocado el {{ e.fechaRevocacion ? fechaCorta(e.fechaRevocacion) : '—' }}
            <span v-if="equipo.revocacionPendienteDe(e.id)" class="badge badge-warn">
              Revocación pendiente de entrega
            </span>
            <span v-else class="badge badge-ok">Revocación entregada</span>
            <span v-if="equipo.cortePendienteDe(e.id)" class="badge badge-warn"> Corte en el servidor pendiente </span>
          </div>
        </div>
      </div>
      <p class="muted u-ac4a3003">
        «Pendiente de entrega» = su teléfono no se ha visto desde la revocación y aún no pudo recibirla. En cuanto
        sincronice, se bloquea solo y borra los datos del negocio.
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { mostrarError, textoError } from '../utils/errorClaro';
import { useRouter } from 'vue-router';
import { ir } from '../utils/navegacion';
import { useEquipoStore } from '../stores/useEquipoStore';
import { useAvisosStore } from '../stores/useAvisosStore';
import { useVentasStore } from '../stores/useVentasStore';
import { useNubeStore } from '../stores/useNubeStore';
import { useUIStore } from '../stores/useUIStore';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { fechaLocal } from '../utils/fecha';
import { credencialCaducada } from '../types/empleado';
import { AVISO_TEXTO_MAX } from '../services/avisos';
import { credencialPorCaducar, formatearUltimoContacto, textoCamino } from '../services/empleados';
import { esErrorSinConexion, esErrorUsuarioEnUso, textoDuracionSesionEmpleado } from '../services/sesionEmpleado';
import type { Empleado } from '../types/empleado';
import { ERROR_QR_VENDOR, qrACanvas } from '../sync/qr';

const sec = 'equipo';
const router = useRouter();
const equipo = useEquipoStore();
const avisos = useAvisosStore();
const ventas = useVentasStore();
const nube = useNubeStore();
const ui = useUIStore();

const form = ref({ nombre: '', usuario: '', clave: '', validez: '7dias' });
const errorForm = ref('');
const creando = ref(false);

/** Aviso: a qué empleado se le está escribiendo (Lote A10). */
const avisoPara = ref<string | null>(null);
const textoAviso = ref('');
const errorAviso = ref('');
const enviandoAviso = ref(false);

const cambioPinPara = ref<string | null>(null);
const pinNuevo = ref('');
const errorPin = ref('');
const cambiandoPin = ref(false);

const cambioClavePara = ref<string | null>(null);
const claveNueva = ref('');
/** Contraseña actual: obligatoria si el empleado ya tiene cuenta en la nube (para cambiar la de la nube hay que entrar en ella). */
const claveActual = ref('');
const errorClave = ref('');
const cambiandoClave = ref(false);

const cuentaNubePara = ref<string | null>(null);
const claveCuentaNube = ref('');
const errorCuentaNube = ref('');
const creandoCuentaNube = ref(false);

const accesoPara = ref<string | null>(null);
const accesoUsuario = ref('');
const accesoClave = ref('');
const errorAcceso = ref('');
const asignandoAcceso = ref(false);

const invitacionPara = ref<string | null>(null);
const qrCanvas = ref<HTMLCanvasElement | null>(null);
const errorQr = ref('');

const nombreInvitacion = computed(() => equipo.empleadoPorId(invitacionPara.value ?? '')?.nombre ?? '');
const usuarioInvitacion = computed(() => equipo.empleadoPorId(invitacionPara.value ?? '')?.usuario ?? '');
const codigoInvitacion = computed(() => equipo.invitacionDeEmpleado(invitacionPara.value ?? '')?.codigo ?? '');
const invitacionLocal = computed(() => equipo.invitacionDeEmpleado(invitacionPara.value ?? ''));

onMounted(() => {
  void equipo.cargaEquipo.asegurar();
  void avisos.cargaAvisos.asegurar();
  // Lote A8: la tarjeta de conflictos necesita las ventas cargadas.
  void ventas.asegurarVentas();
});

/** Fecha corta local (YYYY-MM-DD) para mostrar caducidades y revocaciones. */
function fechaCorta(iso: string): string {
  return fechaLocal(iso);
}

async function crear() {
  errorForm.value = '';
  creando.value = true;
  try {
    const clave = form.value.clave;
    // R8: sin PIN en el alta (legado): el empleado nace sin PIN
    // (pinHash ''); el PIN se puede poner después con «Cambiar PIN».
    const empleado = await equipo.crearEmpleado({
      nombre: form.value.nombre,
      usuario: form.value.usuario,
      clave,
      credencialIndefinida: form.value.validez === 'indefinida',
    });
    form.value = { nombre: '', usuario: '', clave: '', validez: '7dias' };
    // Login directo (rediseño 2026-12-07): con sesión de nube, la
    // cuenta del empleado se crea ya, para que entre directo en su
    // teléfono. Sin sesión de nube (o sin internet) el empleado queda
    // creado solo en local y su cuenta se crea después desde su fila.
    if (empleado.usuario && nube.sesionCorreo) {
      try {
        await equipo.crearCuentaNube(empleado.id, clave);
        toastMsg(`Empleado ${empleado.nombre} creado: ya puede entrar directo en su teléfono`, TOAST.OK);
      } catch (e) {
        if (esErrorUsuarioEnUso(e)) {
          errorForm.value = `${empleado.nombre} se creó solo en este teléfono: el usuario @${empleado.usuario} ya está en uso en la nube. Revócalo y créalo con otro usuario.`;
        } else if (esErrorSinConexion(e)) {
          toastMsg(
            `Empleado ${empleado.nombre} creado solo en este teléfono (sin conexión): crea su cuenta en la nube desde Equipo cuando tengas internet`,
            TOAST.WARN
          );
        } else {
          toastMsg(
            `Empleado ${empleado.nombre} creado solo en este teléfono: no se pudo crear su cuenta en la nube. ${textoError(e)}`,
            TOAST.WARN
          );
        }
      }
    } else {
      toastMsg(`Empleado ${empleado.nombre} creado`, TOAST.OK);
    }
    invitacionPara.value = empleado.id;
  } catch (e) {
    errorForm.value = textoError(e, { contexto: 'No se pudo crear el empleado' });
  } finally {
    creando.value = false;
  }
}

function pedirRevocar(empleado: Empleado) {
  ui.confirmar({
    titulo: `Revocar a ${empleado.nombre}`,
    tono: 'bad',
    msg: 'Su PIN dejará de funcionar y su teléfono se bloqueará solo en cuanto reciba la revocación (por la red local o por la nube). Sus ventas anteriores se conservan y se pueden anular una por una. ¿Revocar?',
    onOk: async () => {
      await equipo.revocarEmpleado(empleado.id);
      toastMsg(`${empleado.nombre} revocado`, TOAST.OK);
    },
  });
}

/**
 * Bloqueo temporal remoto (Lote A10, diseño §7.3): el terminal deja
 * de vender hasta que el jefe lo desbloquee. No se borra nada.
 */
function pedirBloquear(empleado: Empleado) {
  ui.confirmar({
    titulo: `Bloquear a ${empleado.nombre}`,
    tono: 'warn',
    msg: 'Su teléfono dejará de vender y de cobrar abonos hasta que lo desbloquees. No se borra nada: al desbloquearlo sigue como estaba. ¿Bloquear?',
    onOk: async () => {
      await equipo.bloquearEmpleado(empleado.id);
      toastMsg(`${empleado.nombre} bloqueado`, TOAST.OK);
    },
  });
}

function pedirDesbloquear(empleado: Empleado) {
  ui.confirmar({
    titulo: `Desbloquear a ${empleado.nombre}`,
    tono: 'ok',
    msg: 'Su teléfono volverá a vender y a cobrar abonos en cuanto reciba el desbloqueo. ¿Desbloquear?',
    onOk: async () => {
      await equipo.desbloquearEmpleado(empleado.id);
      toastMsg(`${empleado.nombre} desbloqueado`, TOAST.OK);
    },
  });
}

/**
 * Cambia la validez de la credencial de un empleado (7 días ↔
 * indefinida) desde su fila. Con indefinida, el empleado puede seguir
 * entrando sin internet aunque se le revoque o bloquee, hasta que su
 * teléfono sincronice; con 7 días, a los 7 días de su última
 * sincronización deja de entrar offline aunque no vuelva a conectar.
 */
function pedirCambiarValidez(empleado: Empleado) {
  const aIndefinida = Boolean(empleado.caducidadCredencial);
  ui.confirmar({
    titulo: aIndefinida
      ? `Credencial indefinida para ${empleado.nombre}`
      : `Credencial de 7 días para ${empleado.nombre}`,
    msg: aIndefinida
      ? 'Con credencial indefinida podrá seguir entrando sin internet aunque lo revoques o lo bloquees, hasta que su teléfono sincronice. ¿Ponerla indefinida?'
      : 'Con credencial de 7 días dejará de poder entrar sin internet a los 7 días de su última sincronización, aunque no vuelva a conectar. ¿Ponerla de 7 días?',
    onOk: async () => {
      await equipo.cambiarValidezCredencial(empleado.id, aIndefinida);
      toastMsg(
        aIndefinida
          ? `Credencial de ${empleado.nombre} puesta indefinida`
          : `Credencial de ${empleado.nombre} puesta a 7 días`,
        TOAST.OK
      );
    },
  });
}

/** Enviar aviso (Lote A10, diseño §7.3): nota de una vía al empleado. */
function empezarAviso(id: string) {
  avisoPara.value = id;
  textoAviso.value = '';
  errorAviso.value = '';
}

function cancelarAviso() {
  avisoPara.value = null;
  textoAviso.value = '';
  errorAviso.value = '';
}

async function confirmarAviso(empleadoId: string) {
  errorAviso.value = '';
  enviandoAviso.value = true;
  try {
    await avisos.enviarAviso(empleadoId, textoAviso.value);
    toastMsg('Aviso enviado', TOAST.OK);
    cancelarAviso();
  } catch (e) {
    errorAviso.value = textoError(e, { contexto: 'No se pudo enviar el aviso' });
  } finally {
    enviandoAviso.value = false;
  }
}

function empezarCambioPin(id: string) {
  cambioPinPara.value = id;
  pinNuevo.value = '';
  errorPin.value = '';
}

function cancelarCambioPin() {
  cambioPinPara.value = null;
  pinNuevo.value = '';
  errorPin.value = '';
}

async function confirmarCambioPin(id: string) {
  errorPin.value = '';
  cambiandoPin.value = true;
  try {
    const nuevo = await equipo.cambiarPin(id, pinNuevo.value);
    toastMsg(`PIN cambiado: ${nuevo.nombre} tiene acceso nuevo`, TOAST.OK);
    cancelarCambioPin();
    invitacionPara.value = nuevo.id;
  } catch (e) {
    errorPin.value = textoError(e, { contexto: 'No se pudo cambiar el PIN' });
  } finally {
    cambiandoPin.value = false;
  }
}

function empezarCambioClave(id: string) {
  cambioClavePara.value = id;
  claveNueva.value = '';
  claveActual.value = '';
  errorClave.value = '';
}

function cancelarCambioClave() {
  cambioClavePara.value = null;
  claveNueva.value = '';
  claveActual.value = '';
  errorClave.value = '';
}

async function confirmarCambioClave(id: string) {
  errorClave.value = '';
  cambiandoClave.value = true;
  try {
    await equipo.cambiarClave(id, claveNueva.value, claveActual.value);
    toastMsg('Contraseña cambiada: dísela al empleado en persona', TOAST.OK);
    cancelarCambioClave();
  } catch (e) {
    errorClave.value = textoError(e, { contexto: 'No se pudo cambiar la contraseña' });
  } finally {
    cambiandoClave.value = false;
  }
}

/** Crear la cuenta en la nube de un empleado que aún no la tiene (creado sin internet, o migrado del esquema viejo). */
function empezarCrearCuentaNube(id: string) {
  cuentaNubePara.value = id;
  claveCuentaNube.value = '';
  errorCuentaNube.value = '';
}

function cancelarCrearCuentaNube() {
  cuentaNubePara.value = null;
  claveCuentaNube.value = '';
  errorCuentaNube.value = '';
}

async function confirmarCrearCuentaNube(id: string) {
  errorCuentaNube.value = '';
  creandoCuentaNube.value = true;
  try {
    await equipo.crearCuentaNube(id, claveCuentaNube.value);
    toastMsg('Cuenta en la nube creada: el empleado ya puede entrar directo en su teléfono', TOAST.OK);
    cancelarCrearCuentaNube();
  } catch (e) {
    errorCuentaNube.value = textoError(e, { contexto: 'No se pudo crear la cuenta en la nube' });
  } finally {
    creandoCuentaNube.value = false;
  }
}

function empezarAsignarAcceso(id: string) {
  accesoPara.value = id;
  accesoUsuario.value = '';
  accesoClave.value = '';
  errorAcceso.value = '';
}

function cancelarAsignarAcceso() {
  accesoPara.value = null;
  accesoUsuario.value = '';
  accesoClave.value = '';
  errorAcceso.value = '';
}

async function confirmarAsignarAcceso(id: string) {
  errorAcceso.value = '';
  asignandoAcceso.value = true;
  try {
    const clave = accesoClave.value;
    await equipo.asignarAcceso(id, accesoUsuario.value, clave);
    // Login directo (rediseño 2026-12-07): con sesión de nube, la
    // cuenta se crea ya para que entre directo; si no, queda pendiente
    // y se crea después desde su fila.
    if (nube.sesionCorreo) {
      try {
        await equipo.crearCuentaNube(id, clave);
        toastMsg('Acceso creado: el empleado ya puede entrar directo en su teléfono', TOAST.OK);
      } catch (e) {
        if (esErrorUsuarioEnUso(e)) {
          errorAcceso.value = `Acceso creado solo en este teléfono: el usuario @${accesoUsuario.value} ya está en uso en la nube. Revoca este empleado y créalo con otro usuario.`;
        } else if (esErrorSinConexion(e)) {
          toastMsg(
            'Acceso creado solo en este teléfono (sin conexión): crea su cuenta en la nube desde Equipo cuando tengas internet',
            TOAST.WARN
          );
        } else {
          toastMsg(
            `Acceso creado solo en este teléfono: no se pudo crear su cuenta en la nube. ${textoError(e)}`,
            TOAST.WARN
          );
        }
      }
    } else {
      toastMsg('Acceso creado: dile su usuario y su contraseña en persona', TOAST.OK);
    }
    cancelarAsignarAcceso();
    invitacionPara.value = id;
  } catch (e) {
    errorAcceso.value = textoError(e, { contexto: 'No se pudo crear el acceso' });
  } finally {
    asignandoAcceso.value = false;
  }
}

function mostrarInvitacion(id: string) {
  invitacionPara.value = id;
  errorQr.value = '';
}

async function dibujarQr() {
  const texto = invitacionPara.value ? equipo.textoInvitacionDe(invitacionPara.value) : null;
  if (!texto || !qrCanvas.value) return;
  try {
    await qrACanvas(qrCanvas.value, texto);
  } catch (e) {
    // La librería de QR se carga bajo demanda: la primera vez necesita
    // internet. Sin ella el código de 6 dígitos sigue valiendo.
    errorQr.value =
      e instanceof Error && e.message === ERROR_QR_VENDOR
        ? 'El QR no se pudo dibujar (la librería necesita internet la primera vez). El código de 6 dígitos sigue valiendo.'
        : 'No se pudo dibujar el QR. El código de 6 dígitos sigue valiendo.';
  }
}

watch(
  [invitacionPara, codigoInvitacion],
  () => {
    void nextTick(() => void dibujarQr());
  },
  { immediate: true }
);

async function copiarCodigo() {
  const codigo = codigoInvitacion.value;
  if (!codigo) return;
  try {
    await navigator.clipboard.writeText(codigo);
    toastMsg('Código copiado', TOAST.OK);
  } catch {
    toastMsg('No se pudo copiar: escribe el código a mano', TOAST.WARN);
  }
}

function regenerarCodigo() {
  if (!invitacionPara.value) return;
  try {
    equipo.regenerarCodigoInvitacion(invitacionPara.value);
    toastMsg('Código nuevo generado (el viejo ya no vale)', TOAST.OK);
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo generar el código' });
  }
}
</script>

<style scoped>
.form-grid {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  margin-bottom: 0.5rem;
}

.form-grid input {
  width: 100%;
}

.radio-row {
  display: flex;
  gap: 1rem;
  flex-wrap: wrap;
  padding: 0.3rem 0;
}

.radio-opt {
  display: flex;
  gap: 0.35rem;
  align-items: center;
  font-size: 0.85rem;
  cursor: pointer;
}

.radio-opt input {
  width: auto;
  accent-color: var(--pri);
}

.empleado-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  align-items: flex-start;
  justify-content: space-between;
  padding: 0.6rem 0;
  border-top: 1px solid var(--brd);
}

.empleado-info {
  flex: 1 1 12rem;
}

.empleado-acciones {
  display: flex;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.cambio-pin {
  flex: 1 1 100%;
  margin-top: 0.4rem;
  padding: 0.5rem;
  background: var(--card-2);
  border-radius: 0.5rem;
}

.codigo-invitacion {
  font-size: 2rem;
  font-weight: 700;
  letter-spacing: 0.35em;
  text-align: center;
  padding: 0.6rem;
  border: 2px dashed var(--brd-2);
  border-radius: 0.5rem;
  user-select: all;
}

.btn-inline {
  display: inline-block;
  width: auto;
  padding: 0.45rem 0.8rem;
  margin-bottom: 0;
  font-size: 0.85rem;
}

.error-msg {
  color: var(--bad-txt);
  font-size: 0.85rem;
}

.badge {
  display: inline-block;
  font-size: 0.72rem;
  font-weight: 600;
  padding: 0.1rem 0.4rem;
  border-radius: 0.5rem;
  margin-left: 0.3rem;
}

.badge-danger {
  background: color-mix(in srgb, var(--danger) 15%, transparent);
  color: var(--bad-txt);
}

.badge-warn {
  background: var(--bg-2);
  color: var(--warn-txt);
}

.badge-ok {
  background: var(--bg-2);
  color: var(--ok-txt);
}
</style>
