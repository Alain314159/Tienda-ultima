<script setup lang="ts">
/**
 * Nube y cuenta (con las cuentas desactivadas, ADR-0015, se titula
 * «Nube y sincronización» y solo muestra entrar con Google y el
 * estado de sincronización: sin formulario de empleado, sin correo y
 * clave y sin elección de tienda; el código sigue aquí, tras la
 * llave `CUENTAS_EMPLEADOS_ACTIVO`).
 *
 * Con la llave encendida: entrar con correo y clave o con Google, ver
 * el estado y forzar la sincronización. Sin auto-registro
 * (Corrección 1): la cuenta la crea el jefe; aquí solo se entra con
 * una cuenta que ya existe.
 *
 * LOGIN DIRECTO DEL EMPLEADO (rediseño 2026-12-07, ver ADR-0013): el
 * empleado entra DIRECTO con usuario + contraseña en «Entrar como
 * empleado», sin WiFi previo. Por eso el formulario SIEMPRE se ve (antes
 * solo aparecía si el teléfono ya tenía empleados): en un teléfono nuevo
 * no hay ningún registro y el empleado solo sabe su usuario y su clave.
 * El usuario solo ve un formulario más («¿Eres empleado de una tienda?»)
 * y no se le pide nada: el modo solo sigue intacto en todo lo demás.
 *
 * La sync automática ya no vive aquí (3.1): el temporizador de fondo está en
 * useNubeStore y lo arranca App.vue, así que sincroniza aunque el panel esté
 * cerrado. Aquí queda el estado, el botón manual y el regreso a primer plano.
 * Cerrar sesión abre una confirmación con dos opciones: conservar los datos
 * locales o borrarlos. Borrarlos pide el PIN (si está activo) y solo con el
 * PIN correcto se borran y se cierra la sesión (1.10): antes, tras pasar el
 * PIN de entrada, un toque accidental en el botón rojo vaciaba la IndexedDB
 * del teléfono sin más barrera.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { db, seguimiento } from '../db';
import { recargarTodoStores } from '../stores/recarga';
import { useEmpleadoStore } from '../stores/useEmpleadoStore';
import { useNubeStore } from '../stores/useNubeStore';
import { useRedTiendaStore } from '../stores/useRedTiendaStore';
import { useUIStore } from '../stores/useUIStore';
import { toastMsg } from '../utils/toast';
import { TOAST } from '../constants';
import { Log } from '../services/logger';
import { textoVinculo, textoDuracionSesionEmpleado } from '../services/sesionEmpleado';
import { alVolverDeGoogle, salirDeNube, sesionNube, entrarConGoogle, googleListo } from '../sync/nube';
import { listarDescartesPagina } from '../sync/descartes';
import type { Descarte } from '../sync/tipos';
import SyncDescartes from './syncWifi/SyncDescartes.vue';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';

defineOptions({ name: 'CuentaNube' });

const props = defineProps({ abierto: Boolean });
const emit = defineEmits(['cerrar']);

/** A-E3: reka-ui cierra con Escape/click fuera -> lo tratamos como cerrar. */
function onOpenChange(open: boolean) {
  if (!open) emit('cerrar');
}

// La sesión y el estado de sync viven en el store compartido para que el
// indicador del header los lea sin duplicar lógica; aquí solo queda el
// texto local y el diálogo de cierre de sesión.
const nube = useNubeStore();
const ui = useUIStore();
const router = useRouter();
/** Sesión local del empleado (Lote A5): usuario + contraseña, sin internet vale. */
const empleado = useEmpleadoStore();
/**
 * ¿Hay a dónde mandar los cambios? (misma regla que SyncIndicador:
 * sesión de nube, equipo emparejado o sesión de empleado activa, cuyo
 * destino es el jefe). Sin destino, la cola no se vacía nunca: no
 * prometer «se pasarán solas» (prueba 2026-12-09).
 */
const red = useRedTiendaStore();
const hayDestinoSync = computed(
  () => !!nube.sesionCorreo || red.hayEquipo || (CUENTAS_EMPLEADOS_ACTIVO && empleado.haySesionEmpleado)
);
const empUsuario = ref('');
const empClave = ref('');
/** Contraseña para entrar en la nube (se pide de nuevo: nunca se guarda). */
const empClaveNube = ref('');
const empOcupado = ref(false);
const empAviso = ref('');

/**
 * Entra como empleado con usuario + contraseña (LOGIN DIRECTO, rediseño
 * 2026-12-07): con internet entra en la cuenta de Auth y baja el
 * registro si el teléfono no lo tiene; sin internet verifica en local
 * (vale si ya entró antes en este teléfono).
 */
async function entrarEmpleado(): Promise<void> {
  if (empOcupado.value) return;
  empOcupado.value = true;
  empAviso.value = '';
  try {
    await empleado.iniciarSesion(empUsuario.value, empClave.value);
    empClave.value = '';
    toastMsg(`Sesión de empleado: ${empleado.empleadoActivo?.nombre ?? ''}`);
  } catch (e) {
    empAviso.value = e instanceof Error ? e.message : 'No se pudo entrar. Inténtalo de nuevo.';
    Log.error('CuentaNube: entrar como empleado falló', e);
  } finally {
    empOcupado.value = false;
  }
}

/**
 * Entra en la nube con la sesión local ya abierta (el vínculo estaba
 * pendiente: la cuenta aún no existía o nunca se entró con internet).
 * Vuelve a entrar con el usuario de la sesión y la contraseña: el
 * login directo crea la sesión de nube y baja la membresía. Si el jefe
 * aún no creó la cuenta, el error lo dice y el vínculo sigue pendiente.
 */
async function entrarNubeEmpleado(): Promise<void> {
  if (empOcupado.value) return;
  const usuario = empleado.empleadoActivo?.usuario;
  if (!usuario) return;
  empOcupado.value = true;
  empAviso.value = '';
  try {
    await empleado.iniciarSesion(usuario, empClaveNube.value);
    empClaveNube.value = '';
    // El login pudo caer al local (contraseña de la nube distinta o
    // cuenta aún no creada): no decir «lista» si no fue por nube.
    if (empleado.entradaPorNube) {
      toastMsg('Cuenta en la nube lista');
      // La membresía baja con la próxima vuelta: se fuerza una para que
      // el vínculo se vea ya como vinculado.
      void nube.sincronizarAhora({ origen: 'manual' });
    } else {
      empAviso.value =
        'No se pudo entrar en la nube con esa contraseña: pídele al jefe que cree tu cuenta en Equipo o que actualice tu contraseña en la nube.';
    }
  } catch (e) {
    empAviso.value = e instanceof Error ? e.message : 'No se pudo entrar en la nube. Inténtalo de nuevo.';
    Log.error('CuentaNube: entrar en la nube como empleado falló', e);
  } finally {
    empOcupado.value = false;
  }
}

/** Cierra la sesión del empleado: la local y la de nube (ver `cerrarSesion`). */
function salirEmpleado(): void {
  void empleado.cerrarSesion();
  toastMsg('Sesión de empleado cerrada');
}
const sesion = computed(() => (nube.sesionCorreo ? { correo: nube.sesionCorreo } : null));
const ocupado = ref(false);
const aviso = ref('');
/** Entrada por correo (Lote A2): la clave se borra de la memoria al entrar. */
const correo = ref('');
const clave = ref('');
const resumen = computed(() => nube.ultimoResumen);
const confirmandoSalida = ref(false);
const ultima = computed(() => (nube.ultimaSync ? new Date(nube.ultimaSync) : null));
/** Borrar también la carpeta de respaldos al salir (P1-B): opción explícita, por defecto no. */
const borrarRespaldos = ref(false);

/** Reanuda la sync de fondo tras la pausa por restaurar un respaldo (P1-B). */
async function reanudar(): Promise<void> {
  if (ocupado.value) return;
  ocupado.value = true;
  aviso.value = '';
  try {
    await nube.reanudarSyncFondo();
    toastMsg('Sincronización reanudada');
  } catch (e) {
    aviso.value = 'No se pudo reanudar la sincronización.';
    Log.error('CuentaNube: reanudar sync falló', e);
  } finally {
    ocupado.value = false;
  }
}

const textoUltima = computed(() => (ultima.value ? ultima.value.toLocaleTimeString() : 'aún no'));

/**
 * Descartes (W-P1): las versiones que perdieron en la sync de nube o de
 * WiFi, con restaurar, paginadas. Antes solo se veían entrando a
 * «Compartir por WiFi» y solo las 30 últimas.
 */
const descartes = ref<Descarte[]>([]);
const hayMasDescartes = ref(false);
const invalidosDescartes = ref(0);
const rechazadosServidorDescartes = ref(0);
const fusionadosDescartes = ref(0);
let ultimoIdDescartes: number | null = null;

async function cargarDescartes(): Promise<void> {
  ultimoIdDescartes = null;
  const pagina = await listarDescartesPagina();
  descartes.value = pagina.items;
  hayMasDescartes.value = pagina.hayMas;
  invalidosDescartes.value = pagina.invalidos;
  rechazadosServidorDescartes.value = pagina.rechazadosServidor;
  fusionadosDescartes.value = pagina.fusionados;
  ultimoIdDescartes = pagina.ultimoId;
}

async function cargarMasDescartes(): Promise<void> {
  if (!hayMasDescartes.value) return;
  const pagina = await listarDescartesPagina({ ultimoId: ultimoIdDescartes });
  descartes.value = [...descartes.value, ...pagina.items];
  hayMasDescartes.value = pagina.hayMas;
  invalidosDescartes.value = pagina.invalidos;
  rechazadosServidorDescartes.value = pagina.rechazadosServidor;
  fusionadosDescartes.value = pagina.fusionados;
  ultimoIdDescartes = pagina.ultimoId;
}

watch(
  () => props.abierto,
  (abierto) => {
    if (abierto) {
      void cargarDescartes();
    }
  }
);

/** Una vuelta de sincronización manual. Silenciosa salvo si hay novedades o falla. */
async function sincronizar(): Promise<void> {
  if (ocupado.value || !sesion.value) return;
  ocupado.value = true;
  aviso.value = '';
  try {
    const ok = await nube.sincronizarAhora({ origen: 'manual' });
    if (!ok && nube.ultimoError) {
      aviso.value = 'No se pudo sincronizar con la nube. Revisa la conexión a internet.';
    }
  } catch (e) {
    aviso.value = 'No se pudo sincronizar con la nube. Revisa la conexión a internet.';
    Log.error('CuentaNube: sincronización manual falló', e);
  } finally {
    ocupado.value = false;
  }
}

async function entrar(): Promise<void> {
  ocupado.value = true;
  aviso.value = '';
  try {
    if (!(await googleListo())) {
      aviso.value =
        'Google todavía no está conectado al proyecto de la nube. Falta un paso del dueño de la cuenta de Supabase.';
      return;
    }
    await entrarConGoogle();
  } catch (e) {
    aviso.value = 'No se pudo abrir el acceso con Google.';
    Log.error('CuentaNube: entrar con Google falló', e);
  } finally {
    ocupado.value = false;
  }
}

/**
 * Entrada con correo y clave (Lote A2). El error ya viene en español
 * desde `entrarConCorreo` (correo/clave incorrectos, sin internet).
 * Sin auto-registro: si no hay cuenta, la crea el jefe (ver el texto
 * bajo el formulario). Al entrar, la clave se borra del formulario.
 */
async function entrarCorreo(): Promise<void> {
  if (ocupado.value) return;
  ocupado.value = true;
  aviso.value = '';
  try {
    await nube.entrarConCorreo(correo.value, clave.value);
    clave.value = '';
    toastMsg('Sesión iniciada con correo');
    void nube.sincronizarAhora({ origen: 'manual' });
  } catch (e) {
    aviso.value = e instanceof Error ? e.message : 'No se pudo entrar. Inténtalo de nuevo.';
    Log.error('CuentaNube: entrar con correo falló', e);
  } finally {
    ocupado.value = false;
  }
}

/** Elección «Crear mi tienda / Unirme a una tienda» (D11): vive en el store. */
async function elegirTienda(opcion: 'crear' | 'unirme' | null): Promise<void> {
  aviso.value = '';
  try {
    await nube.elegirTienda(opcion);
  } catch (e) {
    aviso.value = e instanceof Error ? e.message : 'No se pudo guardar la elección.';
  }
}

/**
 * «Crear mi tienda» ya está hecho al elegirlo: la tienda del jefe ES su
 * propia cuenta (su uid), así que no hay nada que crear en el servidor.
 * Este botón solo lleva a Equipo, donde se crean los empleados.
 */
function irAEquipo(): void {
  emit('cerrar');
  void router.push({ name: 'equipo' });
}

/** Primer toque a «Cerrar sesión»: abre la confirmación. El PIN se pide al elegir borrar los datos, que es lo destructivo (1.10). */
function pedirSalir(): void {
  borrarRespaldos.value = false;
  confirmandoSalida.value = true;
}

/**
 * «Cerrar sesión y borrar los datos locales»: pide el PIN con el patrón
 * habitual (`ui.pedirPin`, como anular una venta o borrar todos los datos)
 * y solo con el PIN correcto borra y cierra la sesión. Cancelar o fallar el
 * PIN no borra nada. Sin PIN activo `pedirPin` ejecuta directo.
 */
function pedirBorrarDatos(): void {
  ui.pedirPin(() => {
    void salir(true);
  });
}

async function salir(borrarDatos: boolean): Promise<void> {
  ocupado.value = true;
  confirmandoSalida.value = false;
  const borrarCarpeta = borrarDatos && borrarRespaldos.value;
  try {
    await salirDeNube({ db, seg: seguimiento }, { borrarDatosLocales: borrarDatos, borrarRespaldos: borrarCarpeta });
    nube.setSesion(null);
    nube.ultimoResumen = '';
    if (borrarDatos) {
      // La BD quedó vacía: recargar los stores para que la UI no siga
      // mostrando los datos borrados.
      await recargarTodoStores();
      toastMsg(
        borrarCarpeta
          ? 'Sesión cerrada, datos locales y respaldos borrados'
          : 'Sesión cerrada y datos locales borrados',
        TOAST.WARN
      );
    } else {
      toastMsg('Sesión cerrada. Los datos quedan en este teléfono.');
    }
  } catch (e) {
    aviso.value = 'No se pudo cerrar la sesión.';
    Log.error('CuentaNube: cerrar sesión falló', e);
  } finally {
    ocupado.value = false;
  }
}

function alCambiarVisibilidad(): void {
  if (document.visibilityState === 'visible') void nube.sincronizarAhora({ origen: 'fondo' });
}

let quitarEnlace: (() => void) | undefined;

onMounted(async () => {
  await nube.cargarUltimaSync();
  await cargarDescartes();
  // Sesión local del empleado (Lote A5): se restaura al abrir el panel
  // para no mostrar «sin sesión» con una sesión del día guardada.
  await empleado.cargarSesion();
  // App.vue ya restaura la sesión al arrancar; si el panel se abre antes
  // de que termine (o la sesión quedó pendiente por falta de red), se
  // intenta aquí para no mostrar «Sin sesión» con una sesión guardada.
  if (!nube.sesionCorreo && !nube.sesionPendiente) {
    try {
      const s = await sesionNube();
      nube.setSesion(s?.correo ?? null);
    } catch (e) {
      Log.warn('CuentaNube: no se pudo leer la sesión al abrir el panel', e);
    }
  }
  quitarEnlace = alVolverDeGoogle((s) => {
    // Regreso de Google: el método queda en 'google' (puede crear tienda).
    nube.setSesion(s?.correo ?? null, 'google');
    toastMsg('Sesión iniciada con Google');
    void nube.sincronizarAhora({ origen: 'manual' });
  });
  void nube.sincronizarAhora({ origen: 'fondo' });
  document.addEventListener('visibilitychange', alCambiarVisibilidad);
});

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', alCambiarVisibilidad);
  quitarEnlace?.();
});
</script>

<template>
  <!-- A-E3: dialogo reka-ui (trampa de foco, Escape y retorno de foco):
       antes tenia role="dialog" pero sin trampa ni Escape. -->
  <DialogRoot :open="abierto" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="nube-mascara" />
      <DialogContent class="nube-panel">
        <header class="nube-cab">
          <DialogTitle>{{ CUENTAS_EMPLEADOS_ACTIVO ? 'Nube y cuenta' : 'Nube y sincronización' }}</DialogTitle>
          <button class="nube-cerrar" type="button" aria-label="Cerrar" @click="$emit('cerrar')">×</button>
        </header>
        <!-- R3 M1: descripción del diálogo. -->
        <DialogDescription class="sr-only">
          Sesión en la nube, copias de seguridad y sincronización de la tienda.
        </DialogDescription>

        <!-- ADR-0015: con las cuentas desactivadas no se muestra nada de
             empleados (ni sesión ni formulario); el código queda tras
             la llave por si se retoma. -->
        <template v-if="CUENTAS_EMPLEADOS_ACTIVO">
          <!-- Sesión del empleado (Lote A5, D9 nuevo): usuario + contraseña
             del jefe, verificación local (vale sin internet). La sesión
             dura el día; el vínculo con la cuenta se hace con internet. -->
          <section v-if="empleado.haySesionEmpleado" aria-label="Sesión de empleado">
            <p class="nube-texto">
              Sesión de empleado: <strong>{{ empleado.empleadoActivo?.nombre }}</strong>
              <span v-if="empleado.empleadoActivo?.usuario">(@{{ empleado.empleadoActivo.usuario }})</span>.
              {{ textoVinculo(empleado.vinculo)
              }}<span v-if="empleado.correoVinculo">: {{ empleado.correoVinculo }}</span
              >.
            </p>
            <!-- Cola de ventas (Lote A5, requisito de Alain 2026-12-07): si
               estás lejos y sin internet, tus ventas esperan en el
               teléfono y se pasan solas en cuanto tengas internet o estés
               cerca del jefe. Sin pasos manuales. Solo con destino (nube
               o equipo): sin destino la cola no se vacía nunca y no se
               promete lo que no va a pasar (prueba 2026-12-09). -->
            <p v-if="nube.ventasEnCola > 0 && hayDestinoSync" class="nube-texto">
              Tienes {{ nube.ventasEnCola === 1 ? '1 venta' : `${nube.ventasEnCola} ventas` }} en cola: se
              {{ nube.ventasEnCola === 1 ? 'pasará sola' : 'pasarán solas' }} en cuanto tengas internet o estés cerca
              del jefe.
            </p>
            <p v-else-if="nube.ventasEnCola > 0" class="nube-texto">
              Tienes {{ nube.ventasEnCola === 1 ? '1 venta' : `${nube.ventasEnCola} ventas` }} guardada solo en este
              teléfono: sin nube ni red local no se pasa a ningún otro teléfono.
            </p>
            <template v-if="empleado.vinculo === 'pendiente'">
              <p class="nube-texto">
                Tu cuenta en la nube aún no está lista: con internet, entra aquí con tu contraseña y se vincula sola. Si
                el jefe aún no creó tu cuenta, pídele que la cree en Equipo.
              </p>
              <label class="nube-campo">
                Contraseña
                <input
                  v-model="empClaveNube"
                  type="password"
                  autocomplete="current-password"
                  placeholder="Tu contraseña"
                  @keyup.enter="entrarNubeEmpleado"
                />
              </label>
              <button class="nube-boton" type="button" :disabled="empOcupado" @click="entrarNubeEmpleado">
                Entrar en la nube
              </button>
            </template>
            <template v-else-if="empleado.vinculo === 'sin-cuenta'">
              <p class="nube-texto">
                Este empleado no tiene usuario ni contraseña: pídele al jefe que te añada el acceso en Equipo.
              </p>
            </template>
            <button class="nube-boton nube-secundario" type="button" :disabled="empOcupado" @click="salirEmpleado">
              Salir como empleado
            </button>
          </section>
          <section v-else aria-label="Entrar como empleado">
            <p class="nube-texto"><strong>¿Eres empleado de una tienda?</strong></p>
            <p class="nube-texto">
              Entra con el usuario y la contraseña que te dio el jefe. Con internet entras directo a tu tienda; sin
              internet funciona si ya entraste antes en este teléfono. {{ textoDuracionSesionEmpleado() }}
            </p>
            <label class="nube-campo">
              Usuario
              <input
                v-model="empUsuario"
                type="text"
                autocapitalize="off"
                autocomplete="username"
                placeholder="tu usuario"
              />
            </label>
            <label class="nube-campo">
              Contraseña
              <input
                v-model="empClave"
                type="password"
                autocomplete="current-password"
                placeholder="Tu contraseña"
                @keyup.enter="entrarEmpleado"
              />
            </label>
            <button class="nube-boton" type="button" :disabled="empOcupado" @click="entrarEmpleado">
              Entrar como empleado
            </button>
            <p v-if="empAviso" class="nube-aviso">{{ empAviso }}</p>
          </section>
        </template>

        <!-- ADR-0015: sin cuentas, la entrada es solo con Google (la
             cuenta de Google de siempre) y el estado de sincronización. -->
        <section v-if="!CUENTAS_EMPLEADOS_ACTIVO && !sesion" aria-label="Entrar con Google">
          <p class="nube-texto">
            Entra con tu cuenta de Google para guardar una copia en la nube y tener los mismos datos en todos tus
            teléfonos. Lo que ya está en este teléfono no se pierde: se une con lo de la cuenta.
          </p>
          <button class="nube-boton" type="button" :disabled="ocupado" @click="entrar">Entrar con Google</button>
        </section>

        <section v-if="CUENTAS_EMPLEADOS_ACTIVO && !sesion" aria-label="Entrar con correo y clave">
          <p class="nube-texto">
            Entra con tu correo y tu clave para guardar una copia en la nube y tener los mismos datos en todos tus
            teléfonos. Lo que ya está en este teléfono no se pierde: se une con lo de la cuenta.
          </p>
          <label class="nube-campo">
            Correo
            <input v-model="correo" type="email" autocomplete="email" placeholder="tu-correo@ejemplo.com" />
          </label>
          <label class="nube-campo">
            Clave
            <input
              v-model="clave"
              type="password"
              autocomplete="current-password"
              placeholder="Tu clave"
              @keyup.enter="entrarCorreo"
            />
          </label>
          <button class="nube-boton" type="button" :disabled="ocupado" @click="entrarCorreo">Entrar con correo</button>
          <p class="nube-texto">
            ¿No tienes cuenta? La crea el jefe de tu tienda: pídele tu usuario y tu contraseña y entra arriba como
            empleado. No hay registro desde la app.
          </p>
          <button class="nube-boton nube-secundario" type="button" :disabled="ocupado" @click="entrar">
            Entrar con Google
          </button>
        </section>

        <template v-if="sesion && !confirmandoSalida">
          <p class="nube-texto">
            Sesión iniciada como <strong>{{ sesion.correo ?? 'usuario de Google' }}</strong>.
          </p>
          <p class="nube-texto">La sincronización es automática. Última: {{ textoUltima }}.</p>
          <p v-if="resumen" class="nube-texto">{{ resumen }}</p>
          <p v-if="nube.avisoReloj" class="nube-aviso">{{ nube.avisoReloj }}</p>
          <!-- R2 M4 (ADR-0014, 2026-12-09): la cuenta es miembro activo
               de OTRA tienda (el servidor es «un usuario, una tienda»):
               la nube opera sobre esa tienda, no sobre la de este
               teléfono. Solo se avisa; nada se bloquea. No se muestra
               con sesión de empleado activa: ahí ser miembro es lo
               normal (es el empleado, no el jefe). -->
          <p
            v-if="CUENTAS_EMPLEADOS_ACTIVO && nube.miembroOtraTienda && !empleado.haySesionEmpleado"
            class="nube-aviso"
          >
            Esta cuenta es miembro de otra tienda: en la nube ves la tienda de tu jefe, no la de este teléfono. Si esta
            es tu tienda, sal de esa otra tienda o entra con otra cuenta.
          </p>
          <!-- D11: la cuenta no es la tienda. La tienda del jefe ES su
               propia cuenta (su uid): «Crear mi tienda» no necesita
               llamada al servidor, ya eres jefe de tu tienda al
               elegirlo. «Unirme» no tiene flujo de solicitud (decisión
               de Alain 2026-12-09, ADR-0014): se mantiene el modelo
               actual — el jefe crea la cuenta del empleado en persona
               en Equipo y el empleado entra con su usuario y su
               contraseña. Decisión de Alain 2026-12-07:
               «Crear mi tienda» SOLO para quien entró con Google (el
               primer jefe se crea con Google); quien entró por correo
               solo puede «Unirme a una tienda». -->
          <!-- ADR-0015: la elección de tienda es del sistema de cuentas;
               con la llave apagada no se muestra (la sincronización con
               Google sigue igual, sobre la tienda de la propia cuenta). -->
          <template v-if="CUENTAS_EMPLEADOS_ACTIVO && !nube.eleccionTienda">
            <p class="nube-texto"><strong>¿Qué quieres hacer con esta cuenta?</strong></p>
            <button
              v-if="nube.puedeCrearTienda"
              class="nube-boton"
              type="button"
              :disabled="ocupado"
              @click="elegirTienda('crear')"
            >
              Crear mi tienda
            </button>
            <button
              class="nube-boton nube-secundario"
              type="button"
              :disabled="ocupado"
              @click="elegirTienda('unirme')"
            >
              Unirme a una tienda
            </button>
            <p v-if="nube.puedeCrearTienda" class="nube-texto">
              «Crear mi tienda» te hace jefe de tu propia tienda: tu tienda es tu propia cuenta, no hay nada que crear
              en el servidor. «Unirme a una tienda» es para entrar como empleado en la tienda de tu jefe: él te crea la
              cuenta en persona en Equipo y entras con tu usuario y tu contraseña.
            </p>
            <p v-else class="nube-texto">
              Entraste con correo: para crear una tienda entra con Google. Para unirte como empleado en la tienda de tu
              jefe, elige «Unirme a una tienda»: tu jefe te crea la cuenta en persona en Equipo y entras con tu usuario
              y tu contraseña.
            </p>
          </template>
          <template v-else-if="CUENTAS_EMPLEADOS_ACTIVO && nube.eleccionTienda === 'crear'">
            <p class="nube-texto">
              <strong>Ya eres jefe de tu tienda.</strong> Tu tienda es tu propia cuenta: no hay nada más que crear. Ve a
              Equipo para crear empleados.
            </p>
            <button class="nube-boton" type="button" :disabled="ocupado" @click="irAEquipo">Ir a Equipo</button>
            <button class="nube-boton nube-secundario" type="button" :disabled="ocupado" @click="elegirTienda(null)">
              Cambiar elección
            </button>
          </template>
          <template v-else-if="CUENTAS_EMPLEADOS_ACTIVO">
            <p class="nube-texto">
              <strong>Para unirte, tu jefe te crea la cuenta en persona en Equipo.</strong> Pídele tu usuario y tu
              contraseña y entra arriba como empleado.
            </p>
            <button class="nube-boton nube-secundario" type="button" :disabled="ocupado" @click="elegirTienda(null)">
              Cambiar elección
            </button>
          </template>
          <template v-if="nube.syncPausada">
            <p class="nube-aviso">
              La sincronización está en pausa desde que restauraste un respaldo: nada se sube ni se baja. Revisa los
              datos y reanúdala cuando estés seguro.
            </p>
            <button class="nube-boton" type="button" :disabled="ocupado" @click="reanudar">
              Reanudar sincronización
            </button>
          </template>
          <button class="nube-boton" type="button" :disabled="ocupado" @click="sincronizar">
            {{ ocupado ? 'Sincronizando…' : 'Sincronizar ahora' }}
          </button>
          <button class="nube-boton nube-secundario" type="button" :disabled="ocupado" @click="pedirSalir">
            Cerrar sesión
          </button>
        </template>

        <template v-if="sesion && confirmandoSalida">
          <p class="nube-texto">
            <strong>¿Cerrar la sesión de {{ sesion.correo ?? 'Google' }}?</strong>
          </p>
          <p class="nube-texto">
            Si borras los datos locales, este teléfono quedará vacío y la próxima cuenta descargará solo lo suyo desde
            la nube. Si los conservas, seguirán en este teléfono y se mezclarán con la siguiente cuenta.
          </p>
          <p class="nube-texto">
            Los respaldos exportados en Documents/backups/ NO se borran con los datos locales. Si quieres borrarlos
            también, marca la casilla: pide el PIN igual que borrar los datos.
          </p>
          <label class="nube-opcion">
            <input v-model="borrarRespaldos" type="checkbox" />
            Borrar también la carpeta de respaldos (Documents/backups/)
          </label>
          <button class="nube-boton" type="button" :disabled="ocupado" @click="salir(false)">
            Cerrar sesión y conservar los datos
          </button>
          <button class="nube-boton nube-peligro" type="button" :disabled="ocupado" @click="pedirBorrarDatos">
            Cerrar sesión y borrar los datos locales
          </button>
          <button
            class="nube-boton nube-secundario"
            type="button"
            :disabled="ocupado"
            @click="confirmandoSalida = false"
          >
            Cancelar
          </button>
        </template>

        <!-- W-P1: versiones que perdieron en la sync (nube o WiFi), con restaurar. -->
        <section
          v-if="descartes.length || invalidosDescartes || rechazadosServidorDescartes || fusionadosDescartes"
          class="nube-descartes"
        >
          <h3>Versiones que perdieron al sincronizar</h3>
          <SyncDescartes
            :descartes="descartes"
            :hay-mas="hayMasDescartes"
            :invalidos="invalidosDescartes"
            :rechazados-servidor="rechazadosServidorDescartes"
            :fusionados="fusionadosDescartes"
            @restaurado="cargarDescartes"
            @mas="cargarMasDescartes"
          />
        </section>

        <p v-if="aviso" class="nube-aviso">{{ aviso }}</p>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.nube-mascara {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgb(0 0 0 / 55%);
}

.nube-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(100%, 520px);
  padding: 16px 16px 24px;
  color: var(--txt);
  background: var(--card);
  border-radius: var(--r-md) var(--r-md) 0 0;
}

.nube-cab {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.nube-cab h2 {
  margin: 0;
  font-size: 1.15rem;
}

/* W-P1: listado de descartes dentro de «Nube y sincronización». */
.nube-descartes {
  padding-top: 12px;
  border-top: 1px solid var(--brd);
}

.nube-descartes h3 {
  margin: 0 0 8px;
  font-size: 1rem;
}

.nube-cerrar {
  padding: 4px 10px;
  font-size: 1.6rem;
  line-height: 1;
  color: var(--mut);
  cursor: pointer;
  background: none;
  border: 0;
}

.nube-texto,
.nube-aviso {
  margin: 0;
  font-size: 0.95rem;
  line-height: 1.5;
}

.nube-campo {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.95rem;
  font-weight: 600;
}

.nube-campo input {
  padding: 10px 12px;
  font-size: 1rem;
  color: var(--txt);
  background: var(--bg);
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
}

.nube-opcion {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  font-size: 0.95rem;
  line-height: 1.5;
  cursor: pointer;
}

.nube-opcion input {
  width: 18px;
  height: 18px;
  margin-top: 2px;
  flex-shrink: 0;
  accent-color: var(--pri);
}

.nube-aviso {
  color: var(--bad-txt);
}

.nube-boton {
  padding: 12px 14px;
  font-size: 1rem;
  font-weight: 600;
  color: var(--bg);
  text-align: center;
  cursor: pointer;
  background: var(--pri);
  border: 1px solid var(--pri);
  border-radius: var(--r-sm);
}

.nube-boton:disabled {
  cursor: default;
  opacity: 0.6;
}

.nube-secundario {
  font-weight: 500;
  color: var(--txt);
  background: transparent;
  border-color: var(--brd);
}

.nube-peligro {
  color: #fff;
  background: var(--bad);
  border-color: var(--bad);
}

@media (width >= 640px) {
  .nube-mascara {
    align-items: center;
  }

  .nube-panel {
    border-radius: var(--r-md);
  }
}

/* A-E3: DialogContent se teleporta a <body> (fuera de .nube-mascara):
   el panel necesita su propio posicionamiento fijo. */
body > .nube-panel {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 91;
  max-height: 92vh;
  margin: 0 auto;
  overflow-y: auto;
}

@media (width >= 640px) {
  body > .nube-panel {
    top: 50%;
    bottom: auto;
    transform: translateY(-50%);
  }
}
</style>
