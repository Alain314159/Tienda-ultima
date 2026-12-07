<template>
  <div v-cloak :data-theme="cfg.tema">
    <!-- A-P7: enlace "Saltar al contenido": el href da la semántica de
         enlace y el destino, pero el clic se intercepta (el router es
         hash: un href="#contenido" cambiaría de ruta) y el foco va al
         <main> con JS. Oculto hasta recibir el foco (ver .skip-link). -->
    <a class="skip-link" href="#contenido" @click.prevent="saltarAlContenido">Saltar al contenido</a>
    <!-- MULTI-TAB WARNING -->
    <div v-if="otraPestana" class="multi-tab-warn no-print">
      <div style="flex: 1">
        <b>⚠ App abierta en otra pestaña</b><br />
        <span style="font-size: 0.75rem">Tenerla abierta en dos lugares puede causar problemas. Cierra la otra.</span>
      </div>
      <button
        class="btn ghost"
        style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.75rem"
        @click="otraPestana = false"
      >
        OK
      </button>
    </div>

    <!-- AVISOS DE DATOS (H-E1/H-E2, lote r3) -->
    <!-- Región con nombre (landmark): sin ella, axe marca «region» — el
         contenido de los banners quedaría fuera de los landmarks (lo vio
         a11y-b13 al dispararse el banner con la BD vacía). El wrapper
         solo existe cuando algún aviso está visible. -->
    <div
      v-if="alertaPerdidaDatos || errorCargaInicio.length > 0 || falloSW || bdBloqueada || versionNuevaBD"
      role="region"
      aria-label="Avisos de datos"
      class="no-print"
    >
      <!-- ALERTA DE PERDIDA DE DATOS -->
      <div
        v-if="alertaPerdidaDatos"
        class="multi-tab-warn aviso-claro no-print"
        style="background: rgb(239 68 68 / 15%); border: 1px solid var(--bad)"
      >
        <div style="flex: 1">
          <b style="color: var(--bad-txt)">⚠ Tus datos parecen haberse perdido</b><br />
          <span style="font-size: 0.75rem"
            >La app esta configurada pero la base de datos esta vacia. Restaura desde un backup.</span
          >
          <div style="display: flex; gap: 0.4rem; margin-top: 0.5rem; flex-wrap: wrap">
            <button
              v-if="backup.ultimoBackup"
              class="btn ok"
              style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.75rem"
              @click="backup.restaurarBackupAuto"
            >
              Restaurar backup local
            </button>
            <button
              class="btn ghost"
              style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.75rem"
              @click="alertaPerdidaDatos = false"
            >
              Descartar
            </button>
          </div>
        </div>
      </div>

      <!-- ERROR DE CARGA DE INICIO (H-E2) -->
      <!-- Banner persistente NO descartable: alguna tabla del conjunto de
         inicio no se pudo leer y los totales en memoria son ceros o
         parciales. Solo «Reintentar» lo quita (cuando la carga tenga
         éxito). Mientras esté visible, arqueo y cobro están bloqueados. -->
      <div
        v-if="errorCargaInicio.length > 0"
        class="multi-tab-warn aviso-claro no-print"
        role="alert"
        style="background: rgb(239 68 68 / 15%); border: 1px solid var(--bad)"
      >
        <div style="flex: 1">
          <b style="color: var(--bad-txt)">⚠ No se pudieron cargar los datos</b><br />
          <span style="font-size: 0.75rem"
            >No se pudo leer la base de datos ({{ errorCargaInicio.join(', ') }}). Los totales pueden estar en cero: no
            vendas ni hagas arqueos hasta reintentarlo.</span
          >
          <div style="display: flex; gap: 0.4rem; margin-top: 0.5rem; flex-wrap: wrap">
            <button
              class="btn ok"
              style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.75rem"
              :disabled="reintentandoCarga"
              @click="reintentarCargaInicio"
            >
              {{ reintentandoCarga ? 'Reintentando…' : 'Reintentar' }}
            </button>
          </div>
        </div>
      </div>

      <!-- FALLO DE REGISTRO DEL SERVICE WORKER (H-P3) -->
      <!-- Banner persistente NO descartable: sin SW la PWA web no abre sin
         conexión. «Reintentar» recarga la app (el registro se reintenta
         al arrancar). En flujo normal, arriba del todo: un banner fijo
         abajo taparía botones (lección del fix E2E). -->
      <div
        v-if="falloSW"
        class="multi-tab-warn aviso-claro no-print"
        role="alert"
        style="background: rgb(239 68 68 / 15%); border: 1px solid var(--bad)"
      >
        <div style="flex: 1">
          <b style="color: var(--bad-txt)">⚠ El modo sin conexión no está disponible</b><br />
          <span style="font-size: 0.75rem"
            >El service worker no se pudo registrar: sin él, la app no abre sin internet. Revisa la conexión y
            reintenta.</span
          >
          <div style="display: flex; gap: 0.4rem; margin-top: 0.5rem; flex-wrap: wrap">
            <button
              class="btn ok"
              style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.75rem"
              @click="recargarApp"
            >
              Reintentar
            </button>
          </div>
        </div>
      </div>

      <!-- BD BLOQUEADA POR OTRA PESTAÑA (H-P4) -->
      <!-- Esta pestaña no pudo abrir la base de datos porque otra (con una
         versión vieja) la tiene abierta. Descartable: la otra pestaña
         también avisa que recargue. -->
      <div
        v-if="bdBloqueada"
        class="multi-tab-warn aviso-claro no-print"
        role="alert"
        style="background: rgb(239 68 68 / 15%); border: 1px solid var(--bad)"
      >
        <div style="flex: 1">
          <b style="color: var(--bad-txt)">⚠ Cierra la otra pestaña o ventana de Tienda Pro</b><br />
          <span style="font-size: 0.75rem"
            >Otra pestaña tiene la base de datos abierta y bloquea la actualización. Ciérrala y vuelve a
            intentarlo.</span
          >
          <div style="display: flex; gap: 0.4rem; margin-top: 0.5rem; flex-wrap: wrap">
            <button
              class="btn ghost"
              style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.75rem"
              @click="bdBloqueada = false"
            >
              Entendido
            </button>
          </div>
        </div>
      </div>

      <!-- VERSIÓN NUEVA DE LA BD EN OTRA PESTAÑA (H-P4) -->
      <!-- Esta pestaña tiene código viejo y otra pide subir la versión de
         la base de datos. La conexión ya se cerró para no bloquear la
         actualización; «Recargar» trae el código nuevo. -->
      <div
        v-if="versionNuevaBD"
        class="multi-tab-warn aviso-claro no-print"
        role="alert"
        style="background: rgb(239 68 68 / 15%); border: 1px solid var(--bad)"
      >
        <div style="flex: 1">
          <b style="color: var(--bad-txt)">⚠ Hay una versión nueva de Tienda Pro</b><br />
          <span style="font-size: 0.75rem"
            >Esta pestaña tiene una versión vieja. Recarga para usar la versión nueva.</span
          >
          <div style="display: flex; gap: 0.4rem; margin-top: 0.5rem; flex-wrap: wrap">
            <button
              class="btn ok"
              style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.75rem"
              @click="recargarApp"
            >
              Recargar ahora
            </button>
          </div>
        </div>
      </div>
    </div>
    <!-- /AVISOS DE DATOS -->

    <!-- SAFE MODE BANNER -->
    <div v-if="safeMode" class="safe-mode-banner no-print">
      <div style="flex: 1">
        <b>Modo seguro activado</b><br />
        <span style="font-size: 0.75rem"
          >La app fallo al iniciar varias veces. Algunas funciones estan deshabilitadas.</span
        >
      </div>
      <button
        class="btn ghost"
        style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.75rem"
        @click="salirSafeMode"
      >
        Reintentar
      </button>
    </div>

    <!-- MODO EMPLEADO: solo se puede vender. Solo el dueño sale, con su PIN.
         El guard del router bloquea las demás rutas; aquí solo se avisa y
         se ofrece la salida. En sesión de empleado identificado (A6) la
         salida cierra SU sesión, sin PIN del jefe: es su propia sesión. -->
    <div v-if="modoEmpleadoEfectivo" class="safe-mode-banner no-print">
      <div style="flex: 1">
        <b>{{ cfg.modoEmpleado ? 'Modo empleado — Solo ventas' : 'Sesión de empleado — Solo ventas' }}</b><br />
        <span v-if="cfg.modoEmpleado" style="font-size: 0.75rem"
          >El resto de la app está bloqueado. Solo el dueño puede salir con su PIN.</span
        >
        <span v-else style="font-size: 0.75rem"
          >Vendiendo como {{ empleadoStore.empleadoActivo?.nombre ?? 'empleado' }}. El resto de la app está
          bloqueado.</span
        >
      </div>
      <button
        class="btn ghost"
        style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.75rem"
        @click="salirModoEmpleado"
      >
        Salir
      </button>
    </div>

    <!-- SPLASH -->
    <div v-if="splashVisible" class="splash-screen">
      <div class="splash-logo">
        <icon name="store" :size="48" color="#fff"></icon>
      </div>
      <div class="splash-title">{{ configStore.nombreTienda || 'Tienda Pro' }}</div>
      <div class="splash-spinner"></div>
    </div>

    <!-- PULL TO REFRESH INDICATOR -->
    <div
      v-if="pullDist > 0 || refrescando"
      class="pull-indicator"
      :style="{ transform: 'translateY(' + Math.min(pullDist, 70) + 'px)' }"
    >
      <div class="pull-spinner" :class="{ spin: refrescando || pullDist >= 70 }"></div>
      <span>{{
        refrescando ? 'Actualizando...' : pullDist >= 70 ? 'Suelta para actualizar' : 'Desliza para actualizar'
      }}</span>
    </div>

    <!-- BANNERS -->
    <!-- W-M5: el banner ya no recarga en caliente sin preguntar: el
         usuario elige el momento. «Más tarde» solo lo oculta: el SW ya
         instalado se activará en la próxima apertura. -->
    <div v-if="hayUpdate" class="banner upd no-print" role="group" aria-label="Nueva versión disponible">
      <span>Nueva versión disponible</span>
      <button type="button" class="banner-btn" @click="aplicarUpdate">Actualizar ahora</button>
      <button type="button" class="banner-btn banner-btn--ghost" @click="posponerUpdate">Actualizar más tarde</button>
    </div>

    <!-- HEADER -->
    <header class="header no-print">
      <div class="hbrand">
        <h1><icon name="store" :size="20" color="#fff"></icon> {{ configStore.nombreTienda || 'Tienda Pro' }}</h1>
        <SyncIndicador :online="online" @abrir-cuenta="ui.cuentaAbierta = true" />
      </div>
      <div class="hacts">
        <button
          v-if="configStore.busquedaGlobalActiva !== false && !modoEmpleadoEfectivo"
          class="h-btn"
          @click="ui.busquedaGlobalAbierta = true"
          aria-label="Buscar"
        >
          <icon name="search" :size="18" color="#fff"></icon>
        </button>
        <!-- WCAG 2.5.3 Label in Name: el nombre accesible contiene el texto visible -->
        <button class="h-btn" @click="toggleTema()" :aria-label="configStore.tema === 'dark' ? 'Claro' : 'Oscuro'">
          <icon :name="configStore.tema === 'dark' ? 'sun' : 'moon'" :size="18" color="#fff"></icon>
          <span>{{ configStore.tema === 'dark' ? 'Claro' : 'Oscuro' }}</span>
        </button>
        <button v-if="!modoEmpleadoEfectivo" class="h-btn" @click="ui.ajustesAbierto = true" aria-label="Ajustes">
          <icon name="settings" :size="18" color="#fff"></icon>
          <span>Ajustes</span>
        </button>
        <!-- Sincronizar ahora (Lote A7): visible en modo empleado con equipo.
             Usa el selector de camino: empuja por WiFi local si hay canal
             y si no, sincroniza por nube como respaldo. En modo solo no
             existe: el jefe solo no ve UI de equipo. -->
        <button
          v-if="cfg.modoEmpleado && red.hayEquipo"
          class="h-btn"
          @click="sincronizarAhoraEmpleado"
          aria-label="Sincronizar ahora"
        >
          <icon name="refresh" :size="18" color="#fff"></icon>
          <span>Sincronizar</span>
        </button>
      </div>
    </header>

    <main
      id="contenido"
      ref="mainEl"
      tabindex="-1"
      @touchstart.passive="onTouchStart"
      @touchmove.passive="onTouchMove"
      @touchend="onTouchEnd"
    >
      <router-view />
    </main>

    <!-- ==================== BOTTOM NAV ==================== -->
    <BottomNav
      :sec="sec"
      :mas-activo="ui.masAbierto"
      :anomalias-criticas="anomaliasCriticas"
      :modo-empleado="modoEmpleadoEfectivo"
      @ir="ir"
      @toggle-mas="ui.masAbierto = !ui.masAbierto"
    />

    <SyncWifi :abierto="ui.syncAbierto" @cerrar="ui.syncAbierto = false" />
    <CuentaNube :abierto="ui.cuentaAbierta" @cerrar="ui.cuentaAbierta = false" />

    <!-- MORE MENU SHEET -->
    <SheetMas
      :abierto="ui.masAbierto"
      :sec="sec"
      @cerrar="ui.masAbierto = false"
      @ir="ir"
      @abrir-sync="
        ui.masAbierto = false;
        ui.syncAbierto = true;
      "
      @abrir-cuenta="
        ui.masAbierto = false;
        ui.cuentaAbierta = true;
      "
      @abrir-ajustes="
        ui.masAbierto = false;
        ui.ajustesAbierto = true;
      "
    />

    <!-- ==================== SETTINGS MODAL ==================== -->
    <AjustesModal :otra-pestana="otraPestana" />

    <!-- RECIBO DE VENTA (se ofrece al terminar una venta si el ajuste está activado) -->
    <ReciboModal />

    <!-- CONFIRM MODAL -->
    <ModalConfirm
      :activo="ui.confirm.activo"
      :titulo="ui.confirm.titulo"
      :msg="ui.confirm.msg"
      @ok="ui.okConfirm"
      @cancelar="ui.confirm.activo = false"
    />

    <!-- PROMPT MODAL -->
    <ModalPrompt
      :activo="ui.prompt.activo"
      :titulo="ui.prompt.titulo"
      :msg="ui.prompt.msg"
      :placeholder="ui.prompt.placeholder"
      :type="ui.prompt.type"
      :value="ui.prompt.value"
      :opciones="ui.prompt.opciones"
      @update:value="ui.prompt.value = $event"
      @ok="ui.okPrompt"
      @cancelar="ui.cancelPrompt"
    />

    <!-- GLOBAL SEARCH -->
    <!-- M10b (LOTE UX-1): "Ver todos en Inventario" llega como refId
         "busq:<texto>": se aplica como búsqueda de productos y se
         navega sin ancla. -->
    <GlobalSearch
      :abierto="ui.busquedaGlobalAbierta"
      :state="{
        productos: productosStore.productos,
        ventas: ventasStore.ventas,
        socios: capitalStore.socios,
        gastos: gastosStore.gastos,
        compras: comprasStore.compras,
        fiados: fiadosStore.fiados,
        stockDe: (pid: string) => productosStore.stock(pid),
        formatMoney: fmt,
      }"
      @cerrar="ui.busquedaGlobalAbierta = false"
      @ir="
        (secDestino, refId) => {
          ui.busquedaGlobalAbierta = false;
          if (typeof refId === 'string' && refId.startsWith('busq:')) {
            // C-P6 (lote r15): la búsqueda de productos vive en useUIStore.
            ui.setBusqProd(refId.slice(5));
            ir(secDestino);
            return;
          }
          ir(secDestino, refId);
        }
      "
    />

    <!-- TOAST -->
    <Toaster position="top-center" :duration="3000" :visible-toasts="3" rich-colors close-button />
    <!-- A-M4: live region propia para errores críticos (assertiva). El
         Toaster de vue-sonner anuncia con aria-live="polite"; los errores
         graves se escriben además aquí (ver utils/toast.ts) para que el
         lector de pantalla los anuncie de inmediato, sin esperar. -->
    <div id="anuncios-errores" class="sr-only" role="alert" aria-live="assertive"></div>
    <!-- A-P3: al cerrar el panel se vuelve al menú de Ajustes (cerrar()
         resetea la sección: se vuelve al menú, no a la sección): el panel
         se abrió cerrándolo porque un modal casero no puede vivir sobre
         el Dialog (su capa desactiva los clics fuera de él y atrapa el
         foco). -->
    <BackupPanel
      v-if="ui.backupPanelAbierto"
      @close="
        ui.backupPanelAbierto = false;
        ui.ajustesAbierto = true;
      "
      @restore="backup.onRestoreBackup"
    />
    <StatusPanel
      v-if="ui.statusPanelAbierto"
      @close="
        ui.statusPanelAbierto = false;
        ui.ajustesAbierto = true;
      "
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { useOnline, watchDebounced } from '@vueuse/core';
import { Toaster } from 'vue-sonner';
import 'vue-sonner/style.css';

import { n } from './utils/numero';
import { fmt } from './utils/formato';
import { P, genId, clean } from './utils/id';
import { db, seguimiento } from './db';
import { reconciliarCambiosHuerfanos } from './sync/reconciliador';
import BottomNav from './components/BottomNav.vue';
import SheetMas from './components/SheetMas.vue';
import SyncWifi from './components/SyncWifi.vue';
import CuentaNube from './components/CuentaNube.vue';
import SyncIndicador from './components/SyncIndicador.vue';
import ModalConfirm from './components/ModalConfirm.vue';
import ModalPrompt from './components/ModalPrompt.vue';
import GlobalSearch from './components/GlobalSearch.vue';
import BackupPanel from './components/BackupPanel.vue';
import StatusPanel from './components/StatusPanel.vue';
import AjustesModal from './components/AjustesModal.vue';
import ReciboModal from './components/ReciboModal.vue';

import { useConfigStore } from './stores/useConfigStore';
import { useProductosStore } from './stores/useProductosStore';
import { useVentasStore } from './stores/useVentasStore';
import { useComprasStore } from './stores/useComprasStore';
import { useCajaStore } from './stores/useCajaStore';
import { useCapitalStore } from './stores/useCapitalStore';
import { useGastosStore } from './stores/useGastosStore';
import { useFiadosStore } from './stores/useFiadosStore';
import { useUIStore } from './stores/useUIStore';
import { useInsightsStore } from './stores/useInsightsStore';
import { useBackupStore } from './stores/useBackupStore';
import { useNotificacionesStore } from './stores/useNotificacionesStore';
import { useNubeStore } from './stores/useNubeStore';
import { useEmpleadoStore } from './stores/useEmpleadoStore';
import { esModoEmpleadoActivo } from './services/modoEmpleado';
import { useRedTiendaStore } from './stores/useRedTiendaStore';
import { cargarInicioStores } from './stores/recarga';
import { errorCargaInicio } from './stores/cargaInicio';
import { useGestos } from './composables/useGestos';
import { useStorageInfo } from './composables/useStorageInfo';
import { esErrorCuota } from './services/backupFolder';
import { Log } from './services/logger';
import { aplicarActualizacion } from './services/actualizacion';
import { iniciarCapturaInstalacion } from './services/instalacion';
import { ir as irA } from './utils/navegacion';
import { TOAST } from './constants';
import { toastMsg } from './utils/toast';

defineOptions({ name: 'App' });

const router = useRouter();
const online = useOnline();

const configStore = useConfigStore();
const ui = useUIStore();
const productosStore = useProductosStore();
const ventasStore = useVentasStore();
const comprasStore = useComprasStore();
const cajaStore = useCajaStore();
const capitalStore = useCapitalStore();
const gastosStore = useGastosStore();
const fiadosStore = useFiadosStore();
const insights = useInsightsStore();
const backup = useBackupStore();
const notificaciones = useNotificacionesStore();
const nube = useNubeStore();
const red = useRedTiendaStore();
const { avisarSiPocoEspacio } = useStorageInfo();

const cfg = configStore.cfg;
// Lote A6: la sub-ruta de abonos del empleado es Ventas a efectos de
// navegación (el botón Ventas queda activo en `ventas/abonos`).
const sec = computed(() => {
  const nombre = String(router.currentRoute.value.name || 'dashboard');
  return nombre === 'ventas-abonos' ? 'ventas' : nombre;
});
/**
 * Modo empleado EFECTIVO (Lote A6): el interruptor legado (sin
 * identidad) O una sesión de empleado identificado (A5). El jefe solo
 * (sin empleados, sin sesión) nunca lo ve activo: sin sesión no hay
 * pantallas de empleado ni le piden equipo. Es lo que oculta el resto
 * de la app (búsqueda, Ajustes, BottomNav) y muestra el banner.
 */
const empleadoStore = useEmpleadoStore();
const modoEmpleadoEfectivo = computed(() => esModoEmpleadoActivo(cfg.modoEmpleado, empleadoStore.haySesionEmpleado));
const anomaliasCriticas = computed(() => insights.recomendacionesUrgentes);

// ===== ESTADO DEL SHELL =====
const cargando = ref(true);
const splashVisible = ref(true);
const otraPestana = ref(false);
const alertaPerdidaDatos = ref(false);
const safeMode = ref(false);
const hayUpdate = ref(false);
/** H-P3: el service worker no se registró → sin offline (aviso persistente). */
const falloSW = ref(false);
/** H-P4: otra pestaña bloquea la apertura de la BD con la versión nueva. */
const bdBloqueada = ref(false);
/** H-P4: otra pestaña pidió subir la versión de la BD (esta tiene código viejo). */
const versionNuevaBD = ref(false);

/** Recarga la app (H-P3/H-P4): reintenta el registro del SW / trae el código nuevo. */
function recargarApp() {
  window.location.reload();
}

let _tabId: string | null = null;
let _bc: BroadcastChannel | null = null;

// ===== GESTOS (swipe: VueUse useSwipe + pull-to-refresh propio) =====
const mainEl = ref<HTMLElement | null>(null);
const { pullDist, refrescando, onTouchStart, onTouchMove, onTouchEnd } = useGestos(router, () => sec.value, mainEl);

// ===== NAVEGACIÓN =====
/** A-P7: el skip link lleva el foco al contenido principal. */
function saltarAlContenido() {
  mainEl.value?.focus();
}

function ir(s: string, refId?: string) {
  ui.masAbierto = false;
  irA(router, s, refId);
}

// ===== TEMA =====
function toggleTema() {
  cfg.tema = configStore.tema === 'dark' ? 'light' : 'dark';
  try {
    document.documentElement.setAttribute('data-theme', cfg.tema);
  } catch {
    // Best-effort (P2-B, 4.6): el tema ya quedó en la config y se
    // reaplica al arrancar; el atributo es cosmético.
  }
  configStore.guardarCfg();
}

// ===== MODO EMPLEADO =====
/**
 * Salir del modo empleado. Sesión de empleado identificado (Lote A6):
 * cierra SU sesión, sin PIN del jefe (es su propia sesión; la salida
 * con PIN del jefe sigue siendo solo para el modo legado).
 */
function salirModoEmpleado() {
  if (empleadoStore.haySesionEmpleado && !cfg.modoEmpleado) {
    empleadoStore.cerrarSesion();
    toastMsg('Sesión de empleado cerrada', TOAST.OK);
    return;
  }
  ui.pedirPin(() => {
    configStore.actualizarCfg({ modoEmpleado: false });
    toastMsg('Modo empleado desactivado', TOAST.OK);
  });
}

/**
 * «Sincronizar ahora» en modo empleado (Lote A7): el selector de camino
 * decide — empuje inmediato por WiFi local si hay canal, si no la nube
 * como respaldo. El empleado no hace nada más: al cobrar, los cambios ya
 * se empujaron solos; esto es solo el botón manual para forzar la vuelta.
 */
async function sincronizarAhoraEmpleado(): Promise<void> {
  const por = await nube.sincronizarPorCamino();
  if (por === 'local') toastMsg('Sincronizado por WiFi local.', TOAST.OK);
  else if (por === 'nube') toastMsg('Sincronizado por nube.', TOAST.OK);
  else toastMsg('Sin conexión: tus ventas quedan en cola y se pasarán solas.', TOAST.WARN);
}

/**
 * Al entrar en modo empleado: cerrar todos los paneles (Ajustes, Más,
 * cuenta, sync, respaldos, estado, búsqueda) y llevar a Ventas. El guard
 * del router bloquea el resto de rutas; esto deja la pantalla limpia.
 */
function alEntrarModoEmpleado() {
  ui.ajustesAbierto = false;
  ui.masAbierto = false;
  ui.cuentaAbierta = false;
  ui.syncAbierto = false;
  ui.backupPanelAbierto = false;
  ui.statusPanelAbierto = false;
  ui.busquedaGlobalAbierta = false;
  if (router.currentRoute.value.name !== 'ventas') router.push({ name: 'ventas' });
}
watch(
  () => cfg.modoEmpleado,
  (v) => {
    if (!v) return;
    alEntrarModoEmpleado();
  }
);

// Lote A6: al entrar el empleado con su usuario y contraseña (A5) la
// app también se cierra a Ventas: su sesión es modo empleado aunque el
// interruptor legado siga apagado.
watch(
  () => empleadoStore.haySesionEmpleado,
  (v) => {
    if (!v) return;
    alEntrarModoEmpleado();
  }
);

// ===== SAFE MODE =====
async function salirSafeMode() {
  ui.confirmar({
    titulo: 'Salir de modo seguro',
    msg: 'Se reintentara arrancar normalmente. Si falla de nuevo, vuelve a modo seguro.',
    onOk: async () => {
      try {
        await P(db.config, { key: 'safeModeCounter', value: 0 });
      } catch (e) {
        Log.warn('App: no se pudo resetear el contador al salir de modo seguro', e);
      }
      location.reload();
    },
  });
}

// ===== PWA UPDATE =====
/** W-M5: posponer la actualización: el SW ya instalado se activará en la próxima apertura. */
function posponerUpdate() {
  hayUpdate.value = false;
}

function aplicarUpdate() {
  // W-P5: recargar en `controllerchange` (tope 3 s), no a los 500 ms fijos:
  // con CPU lenta la recarga servía la versión vieja y el banner desaparecía.
  void aplicarActualizacion({
    serviceWorker: 'serviceWorker' in navigator ? navigator.serviceWorker : null,
    recargar: () => location.reload(),
  });
}

// ===== WATCHERS GLOBALES =====
watch(
  () => cfg.tema,
  (t) => {
    try {
      document.documentElement.setAttribute('data-theme', t);
    } catch {
      // Best-effort (P2-B, 4.6): el tema ya quedó en la config; el
      // atributo es cosmético y se reaplica al arrancar.
    }
  }
);

watch(
  () => cfg.fontScale,
  (v) => {
    try {
      document.documentElement.style.setProperty('--font-scale', String(Number(v) || 1));
    } catch {
      // Best-effort (P2-B, 4.6): la escala de fuente es cosmética.
    }
  }
);

watch(
  () => cfg.busquedaGlobalActiva,
  (v) => {
    if (v === false) ui.busquedaGlobalAbierta = false;
  }
);

// Persistencia del carrito (debounce 300ms)
watchDebounced(
  () => ventasStore.carrito,
  (val) => {
    try {
      localStorage.setItem('carritoPro', JSON.stringify(val));
    } catch (e) {
      Log.warn('App: no se pudo persistir el carrito', e);
    }
  },
  { deep: true, debounce: 300 }
);

// ===== FLUSH AL CERRAR (antes de que el SO mate la pestaña) =====
function _flushPendientes() {
  try {
    localStorage.setItem('carritoPro', JSON.stringify(ventasStore.carrito));
  } catch (e) {
    console.warn('flush carrito', e);
  }
  backup.backupAuto().catch((e) => console.warn('flush backup', e));
}

// ===== B13: MIGRAR GASTOS VIEJOS DE movCaja A LA TABLA gastos =====
async function migrarGastosViejos() {
  try {
    const movsGasto = cajaStore.movCaja.filter(
      (mv) =>
        mv.tipo === 'egreso' &&
        mv.concepto &&
        /gasto/i.test(mv.concepto) &&
        !mv.concepto.startsWith('Pago deuda:') &&
        !mv.concepto.startsWith('Gasto:')
    );
    const gastosConMov = new Set(gastosStore.gastos.filter((g) => g.movId).map((g) => g.movId));
    const aMigrar = movsGasto.filter((mv) => !gastosConMov.has(mv.id));
    if (aMigrar.length > 0) {
      const nuevosGastos = aMigrar.map((mv) => {
        const cat = /luz/i.test(mv.concepto)
          ? 'Luz'
          : /agua/i.test(mv.concepto)
            ? 'Agua'
            : /alquiler|renta/i.test(mv.concepto)
              ? 'Alquiler'
              : /internet|wifi/i.test(mv.concepto)
                ? 'Internet'
                : /transport/i.test(mv.concepto)
                  ? 'Transporte'
                  : /publicid|anuncio/i.test(mv.concepto)
                    ? 'Publicidad'
                    : /mantenim|reparac/i.test(mv.concepto)
                      ? 'Mantenimiento'
                      : /limpiez/i.test(mv.concepto)
                        ? 'Limpieza'
                        : 'Otros';
        return {
          id: genId('g'),
          fecha: mv.fecha,
          categoria: cat,
          concepto: mv.concepto,
          monto: n(mv.monto),
          nota: mv.nota || '',
          metodoPago: 'efectivo',
          saleDeCaja: true,
          movId: mv.id,
          migrado: true,
        };
      });
      // Las entradas en `cambios` nacen en la misma transacción que las
      // filas (P1-1): estos gastos nuevos también tienen que viajar.
      await db.transaction('rw', db.gastos, db.cambios, () => db.gastos.bulkPut(nuevosGastos.map((x) => clean(x))));
      gastosStore.gastos = await db.gastos.toArray();
      toastMsg('Migrados ' + aMigrar.length + ' gasto(s) antiguos');
    }
  } catch (e) {
    console.error('migrar gastos', e);
  }
}

// ===== DETECCIÓN DE PÉRDIDA DE DATOS (H-E1) =====
/** H-E1 (lote r3): la condición lee el nombre REAL (`cfg.nombre`, vía el
 * computed `nombreTienda`), no el campo legacy `cfg.nombreTienda` que
 * nadie escribe y que dejaba el detector muerto. Solo se evalúa con la
 * carga de inicio completa: con la carga fallida, las tablas vacías no
 * dicen nada (podría ser solo un fallo de lectura) y el banner que toca
 * es el de error de carga, no este. */
function detectarPerdidaDatos() {
  try {
    const totalDatos = productosStore.productos.length + ventasStore.ventas.length + comprasStore.compras.length;
    if (totalDatos === 0 && configStore.nombreTienda) {
      console.warn('⚠ POSIBLE PERDIDA DE DATOS: app configurada pero base vacia');
      setTimeout(() => {
        alertaPerdidaDatos.value = true;
      }, 1200);
    }
  } catch (e) {
    console.warn('deteccion perdida', e);
  }
}

// ===== RESTAURAR CARRITO =====
/** Restaura el carrito persistido si los productos cargaron. Con la
 * carga de inicio fallida (H-E2) los productos en memoria están vacíos
 * y la validación borraría el carrito guardado: por eso solo se llama
 * con la carga completa. */
function restaurarCarrito() {
  try {
    const savedCarrito = localStorage.getItem('carritoPro');
    if (savedCarrito) {
      const parsed = JSON.parse(savedCarrito);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const validos = parsed.filter((it) => {
          if (!it || !it.productoId) return false;
          const prod = productosStore.productos.find((x) => x.id === it.productoId && !x.archivado);
          return !!prod && productosStore.stock(it.productoId) > 0;
        });
        // H-M2: los ítems descartados (sin stock o producto archivado)
        // antes se filtraban en silencio: el toast dice cuántos cayeron.
        const descartados = parsed.length - validos.length;
        if (validos.length > 0) {
          ventasStore.carrito = validos;
          toastMsg(
            'Carrito restaurado (' +
              validos.length +
              ' ítem(s))' +
              (descartados > 0
                ? '; ' + descartados + ' ya no ' + (descartados === 1 ? 'tenía' : 'tenían') + ' stock'
                : '')
          );
        } else {
          localStorage.removeItem('carritoPro');
          if (descartados > 0) {
            toastMsg(
              'Carrito no restaurado: ' +
                descartados +
                (descartados === 1 ? ' ítem ya no tenía' : ' ítems ya no tenían') +
                ' stock',
              TOAST.WARN
            );
          }
        }
      }
    }
  } catch (e) {
    console.error('restaurar carrito', e);
  }
}

// ===== REINTENTO DE CARGA DE INICIO (H-E2) =====
const reintentandoCarga = ref(false);
/** Reintenta la carga de inicio tras un fallo (botón del banner). Las
 * tablas que sí cargaron no se re-leen (su `cargado` sigue en true) y
 * solo las fallidas vuelven a intentarlo. Si la carga ya está completa,
 * corre lo que el primer arranque saltó por el fallo (detección de
 * pérdida de datos, carrito) y el banner desaparece solo. */
async function reintentarCargaInicio() {
  if (reintentandoCarga.value) return;
  reintentandoCarga.value = true;
  try {
    const fallos = await cargarInicioStores();
    if (fallos.length === 0) {
      detectarPerdidaDatos();
      restaurarCarrito();
      toastMsg('Datos cargados', TOAST.OK);
    }
  } finally {
    reintentandoCarga.value = false;
  }
}

// ===== INICIALIZACIÓN =====
async function inicializar() {
  const t0 = performance.now();
  // Deteccion multi-pestana
  try {
    _tabId = genId('tab');
    if (typeof BroadcastChannel !== 'undefined') {
      _bc = new BroadcastChannel('tienda-pro');
      _bc.onmessage = (e) => {
        if (e.data && e.data.tipo === 'hello' && e.data.tabId !== _tabId) {
          otraPestana.value = true;
          _bc?.postMessage({ tipo: 'existe', tabId: _tabId });
        }
      };
      _bc.postMessage({ tipo: 'hello', tabId: _tabId as string });
    }
  } catch (e) {
    Log.warn('App: no se pudo detectar otra pestaña', e);
  }

  try {
    // SAFE MODE: contar intentos fallidos
    let intentos = 0;
    try {
      const sm = await db.config.get('safeModeCounter');
      intentos = sm && sm.value ? Number(sm.value) : 0;
    } catch (e) {
      Log.warn('App: no se pudo leer el contador de modo seguro', e);
    }
    if (intentos >= 3) {
      safeMode.value = true;
      console.warn('SAFE MODE activado (3+ intentos fallidos)');
    }
    try {
      await P(db.config, { key: 'safeModeCounter', value: intentos + 1 });
    } catch (e) {
      Log.warn('App: no se pudo guardar el contador de modo seguro', e);
    }

    const c = await db.config.get('cfg');
    // Object.assign IN-PLACE (no spread): no crear un objeto nuevo que deje
    // huérfanas las referencias ya capturadas de configStore.cfg.
    // El guard evita contaminar cfg si el valor quedó corrupto en la BD.
    const cv = c?.value;
    if (cv && typeof cv === 'object' && !Array.isArray(cv)) Object.assign(configStore.cfg, cv);
    else if (!c) await configStore.guardarCfg();
    try {
      document.documentElement.setAttribute('data-theme', cfg.tema);
    } catch {
      // Best-effort (P2-B, 4.6): el tema ya quedó en la config; el
      // atributo es cosmético y se reaplica al arrancar.
    }
    try {
      document.documentElement.style.setProperty('--font-scale', String(Number(cfg.fontScale) || 1));
    } catch {
      // Best-effort (P2-B, 4.6): la escala de fuente es cosmética.
    }

    // Arranque perezoso (4.8): solo el conjunto que el Dashboard necesita
    // para sus totales. `arqueos` y `distribuciones` NO se cargan aquí:
    // Reportes y Socios las aseguran al entrar a la vista.
    // H-E2 (lote r3): cargarInicioStores NO lanza: devuelve las tablas
    // que fallaron y las deja en `errorCargaInicio` (banner persistente
    // con Reintentar en el template). Con la carga fallida no se puede
    // distinguir «BD vacía» de «carga fallida»: la detección de pérdida
    // de datos y la restauración del carrito se saltan hasta que la
    // carga tenga éxito.
    const fallosCarga = await cargarInicioStores();

    // LOTE UX-1 (E16): la búsqueda global indexa fiados, pero `fiados`
    // es perezosa (solo FiadosView la cargaba): sin esto el índice
    // estaría vacío hasta visitar Fiados. Una lectura Dexie al arrancar.
    try {
      await fiadosStore.asegurarFiados();
    } catch (e) {
      Log.warn('App: no se pudieron cargar los fiados para la búsqueda', e);
    }

    // Reconciliador (P1-1): filas guardadas sin entrada en `cambios` (de
    // antes del registro atómico, o de un fallo del rescate aparte) que el
    // push incremental no volvería a subir nunca. Idempotente y en su
    // propia transacción por tabla; si falla, el arranque sigue: lo único
    // que se pierde es recuperar esas filas hasta el próximo arranque.
    try {
      const rec = await reconciliarCambiosHuerfanos(db, seguimiento);
      if (rec.recuperadas > 0) Log.warn('App: reconciliador recuperó filas huérfanas', rec.porTabla);
    } catch (e) {
      Log.warn('App: reconciliador de cambios falló', e);
    }

    // DETECCION DE PERDIDA DE DATOS (H-E1): solo con la carga completa
    // (ver detectarPerdidaDatos).
    if (fallosCarga.length === 0) detectarPerdidaDatos();

    // Restaurar carrito persistido (por si cerro la app a media venta):
    // solo con la carga completa (ver restaurarCarrito).
    if (fallosCarga.length === 0) restaurarCarrito();

    // Backup auto local al arrancar (si pasaron >2h)
    const b = await db.config.get('backupAuto');
    if (b) backup.ultimoBackup = b as { fecha: string; value: unknown };
    const ahora = Date.now();
    if (!cfg.ultimoBackupAuto || ahora - cfg.ultimoBackupAuto > 7200000) {
      await backup.backupAuto();
      cfg.ultimoBackupAuto = ahora;
      await configStore.guardarCfg();
      const b2 = await db.config.get('backupAuto');
      if (b2) backup.ultimoBackup = b2 as { fecha: string; value: unknown };
    }

    // B13: migrar gastos viejos
    await migrarGastosViejos();
  } catch (e) {
    // Sin espacio no se puede ni abrir la BD: el mensaje genérico no ayuda.
    if (esErrorCuota(e)) {
      Log.error('App: inicialización sin espacio en el teléfono', e);
      toastMsg('Queda poco espacio en el teléfono: exporta un respaldo y libera espacio antes de seguir.', TOAST.BAD);
    } else {
      console.error(e);
      toastMsg('Error al cargar datos', TOAST.BAD);
    }
  } finally {
    // Si todo fue bien, resetear contador
    try {
      await P(db.config, { key: 'safeModeCounter', value: 0 });
    } catch (e) {
      Log.warn('App: no se pudo resetear el contador de modo seguro', e);
    }
    cargando.value = false;
    splashVisible.value = false;
    console.log('Inicializacion: ' + (performance.now() - t0).toFixed(1) + 'ms');

    // Cargar info pre-import
    await backup.cargarPreImportInfo();

    // Timers de fondo
    backup.iniciarBackupInterval();
    notificaciones.iniciarChequeos();

    // Sesión de nube (REN-P2, lote r9): al arrancar NO se restaura la
    // sesión ni se importa el cliente de Supabase (226 KB): eso lo hace
    // la primera vuelta de fondo (~30 s después, ver
    // ESPERA_PRIMERA_VUELTA_MS en useNubeStore), que restaura la sesión
    // si hace falta antes de sincronizar. Si el refresh falla por falta
    // de red, la sesión queda pendiente y la sync de fondo la reintenta;
    // solo se avisa si Supabase dice que la sesión es inválida (eso lo
    // hace el propio store). Si el usuario abre «Nube y cuenta» antes de
    // esa primera vuelta, CuentaNube lee la sesión directamente al
    // montarse, así que nunca ve «Sin sesión» con una sesión guardada.
    // `cargarUltimaSync` sí es local (Dexie) y sigue al arrancar: el
    // indicador de última sync lo necesita desde el primer pintado.
    try {
      await nube.cargarUltimaSync();
      nube.iniciarSyncFondo();
    } catch (e) {
      Log.error('App: no se pudo arrancar la sync de fondo', e);
    }

    // Red local persistente (Lote A7): con empleados emparejados, el canal
    // WebRTC se abre solo al arrancar si se ve la red de la tienda. Sin
    // empleados (modo solo) no hace nada: ni canal ni indicador de equipo.
    try {
      await red.iniciar();
    } catch (e) {
      Log.error('App: no se pudo arrancar la red local persistente', e);
    }

    // Aviso de poco espacio antes de que las escrituras empiecen a fallar.
    try {
      await avisarSiPocoEspacio();
    } catch (e) {
      Log.warn('App: no se pudo comprobar el espacio disponible', e);
    }
  }
}

// ===== CICLO DE VIDA =====
const _onPwaUpdate = () => {
  hayUpdate.value = true;
};
/** H-P3: el registro del SW falló (main.ts) → aviso persistente de «sin offline». */
const _onSwError = () => {
  falloSW.value = true;
};
/** H-P4: otra pestaña bloquea la apertura de la BD (`db.on('blocked')`). */
const _onDbBlocked = () => {
  bdBloqueada.value = true;
};
/** H-P4: otra pestaña pidió subir la versión de la BD (`db.on('versionchange')`). */
const _onDbVersionChange = () => {
  versionNuevaBD.value = true;
};
const _onVisibility = () => {
  if (document.visibilityState === 'hidden') _flushPendientes();
  else if (document.visibilityState === 'visible') {
    // Al volver a primer plano, sync inmediata (P1-B): la vuelta de fondo
    // comprueba sesión y conexión, y no duplica la vuelta si acaba de
    // correr (ventana anti-duplicado del store).
    void nube.vueltaFondo();
    // Red local (Lote A7): reintentar los canales caídos al volver.
    red.reintentarSiToca();
  }
};

onMounted(() => {
  inicializar();

  // W-P6: capturar `beforeinstallprompt` desde el arranque (hay que
  // escucharlo antes de que el navegador decida mostrar su propio prompt).
  iniciarCapturaInstalacion();

  window.addEventListener('pwa:update', _onPwaUpdate);
  window.addEventListener('pwa:sw-error', _onSwError);
  window.addEventListener('db:blocked', _onDbBlocked);
  window.addEventListener('db:versionchange', _onDbVersionChange);
  // Flush al cerrar/cambiar de visibilidad (evita perder carrito por debounce)
  window.addEventListener('beforeunload', _flushPendientes);
  window.addEventListener('pagehide', _flushPendientes);
  document.addEventListener('visibilitychange', _onVisibility);
});

onBeforeUnmount(() => {
  window.removeEventListener('pwa:update', _onPwaUpdate);
  window.removeEventListener('pwa:sw-error', _onSwError);
  window.removeEventListener('db:blocked', _onDbBlocked);
  window.removeEventListener('db:versionchange', _onDbVersionChange);
  window.removeEventListener('beforeunload', _flushPendientes);
  window.removeEventListener('pagehide', _flushPendientes);
  document.removeEventListener('visibilitychange', _onVisibility);
  if (_bc) {
    try {
      _bc.close();
    } catch {
      // Best-effort (P2-B, 4.6): cerrar el canal al desmontar; si ya está
      // cerrado, no hay nada que hacer.
    }
  }
  backup.detenerBackupInterval();
  notificaciones.detenerChequeos();
  nube.detenerSyncFondo();
  red.detener();
});

// Exponer la instancia para debugging (Eruda/F12)
defineExpose({
  ui,
  configStore,
  backup,
  sec,
});
</script>
