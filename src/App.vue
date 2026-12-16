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
        <span v-if="CUENTAS_EMPLEADOS_ACTIVO" style="font-size: 0.75rem"
          >Tenerla abierta en dos lugares puede causar problemas. Jefe y empleado no pueden trabajar en dos pestañas del
          mismo navegador: la sesión es compartida y la segunda pestaña cambia la sesión de la primera. Usa otro
          navegador o otro teléfono para el empleado.</span
        >
        <span v-else style="font-size: 0.75rem"
          >Tenerla abierta en dos lugares puede causar problemas: la sesión es compartida y la segunda pestaña cambia la
          sesión de la primera. Cierra una de las dos.</span
        >
      </div>
      <button
        class="btn ghost"
        style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.75rem"
        @click="otraPestana = false"
      >
        Entendido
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
            >La app está configurada pero la base de datos está vacía. Restaura desde un respaldo.</span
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
    <!-- R3 E4: el banner vive DENTRO de .cabecera-fija (en flujo, no
         fixed): antes, fuera del bloque sticky, tapaba la cabecera al
         hacer scroll (mismo solapamiento que A13). -->

    <!-- CABECERA FIJA (A13): banner de modo empleado + header en UN
         solo bloque sticky. Antes el banner era `position: fixed` y
         el header `sticky` por separado: al hacer scroll el header
         se pegaba arriba (top: 0) y el banner (z-index mayor) lo
         tapaba, así que en modo empleado no se podía pulsar «Nube y
         cuenta» ni el resto de botones del header sin volver arriba. -->
    <div class="cabecera-fija no-print">
      <!-- BANNER DE ACTUALIZACIÓN (R3 E4): dentro del bloque sticky,
           en flujo: empuja la cabecera sin taparla. -->
      <div v-if="hayUpdate" class="banner upd no-print" role="group" aria-label="Nueva versión disponible">
        <span>Nueva versión disponible</span>
        <button type="button" class="banner-btn" @click="aplicarUpdate">Actualizar ahora</button>
        <button type="button" class="banner-btn banner-btn--ghost" @click="posponerUpdate">Actualizar más tarde</button>
      </div>
      <!-- SAFE MODE BANNER -->
      <div v-if="safeMode" class="safe-mode-banner no-print">
        <div style="flex: 1">
          <b>Modo seguro activado</b><br />
          <span style="font-size: 0.75rem"
            >La app falló al iniciar varias veces. Algunas funciones están deshabilitadas.</span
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
            @click="abrirBusquedaGlobal"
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
            v-if="CUENTAS_EMPLEADOS_ACTIVO && cfg.modoEmpleado && red.hayEquipo"
            class="h-btn"
            @click="sincronizarAhoraEmpleado"
            aria-label="Sincronizar ahora"
          >
            <icon name="refresh" :size="18" color="#fff"></icon>
            <span>Sincronizar</span>
          </button>
        </div>
      </header>
    </div>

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

    <SyncWifi v-if="ui.syncAbierto" :abierto="ui.syncAbierto" @cerrar="ui.syncAbierto = false" />
    <CuentaNube v-if="ui.cuentaAbierta" :abierto="ui.cuentaAbierta" @cerrar="ui.cuentaAbierta = false" />

    <!-- MORE MENU SHEET -->
    <SheetMas
      v-if="ui.masAbierto"
      :abierto="ui.masAbierto"
      :sec="sec"
      :conflictos="ventasStore.ventasEnConflicto.length"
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
    <AjustesModal v-if="ui.ajustesAbierto" :otra-pestana="otraPestana" />

    <!-- RECIBO DE VENTA (se ofrece al terminar una venta si el ajuste está activado) -->
    <ReciboModal v-if="ui.reciboAbierto" />

    <!-- CONFIRM MODAL -->
    <ModalConfirm
      v-if="ui.confirm.activo"
      :activo="ui.confirm.activo"
      :titulo="ui.confirm.titulo"
      :msg="ui.confirm.msg"
      @ok="ui.okConfirm"
      @cancelar="ui.confirm.activo = false"
    />

    <!-- PROMPT MODAL -->
    <ModalPrompt
      v-if="ui.prompt.activo"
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
      v-if="ui.busquedaGlobalAbierta"
      :abierto="ui.busquedaGlobalAbierta"
      :state="estadoBusqueda"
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
import { ref, computed, watch, onMounted, onBeforeUnmount, defineAsyncComponent } from 'vue';
import { useRouter } from 'vue-router';
import { useTitle, watchDebounced } from '@vueuse/core';
import { Toaster } from 'vue-sonner';
import 'vue-sonner/style.css';

import { fmt } from './utils/formato';
import BottomNav from './components/BottomNav.vue';
import SyncIndicador from './components/SyncIndicador.vue';
// REND-96: los paneles y modales que solo se abren bajo demanda se
// cargan perezosos (defineAsyncComponent + v-if en el template): antes
// vivían en el entry junto con reka-ui/Dialog y pesaban en cada arranque
// aunque nadie los abriera. Se quedan estáticos BottomNav y
// SyncIndicador (siempre visibles). Al abrir uno por primera vez su
// chunk se descarga (queda en caché después); las aperturas siguientes
// no esperan nada.
const SheetMas = defineAsyncComponent(() => import('./components/SheetMas.vue'));
const SyncWifi = defineAsyncComponent(() => import('./components/SyncWifi.vue'));
const CuentaNube = defineAsyncComponent(() => import('./components/CuentaNube.vue'));
const ModalConfirm = defineAsyncComponent(() => import('./components/ModalConfirm.vue'));
const ModalPrompt = defineAsyncComponent(() => import('./components/ModalPrompt.vue'));
const GlobalSearch = defineAsyncComponent(() => import('./components/GlobalSearch.vue'));
const BackupPanel = defineAsyncComponent(() => import('./components/BackupPanel.vue'));
const StatusPanel = defineAsyncComponent(() => import('./components/StatusPanel.vue'));
const AjustesModal = defineAsyncComponent(() => import('./components/AjustesModal.vue'));
const ReciboModal = defineAsyncComponent(() => import('./components/ReciboModal.vue'));

import { useConfigStore } from './stores/useConfigStore';
import { useProductosStore } from './stores/useProductosStore';
import { useVentasStore } from './stores/useVentasStore';
import { useComprasStore } from './stores/useComprasStore';
import { useCajaStore } from './stores/useCajaStore';
import { useSociosStore } from './stores/useSociosStore';
import { useGastosStore } from './stores/useGastosStore';
import { useFiadosStore } from './stores/useFiadosStore';
import { useUIStore } from './stores/useUIStore';
import { asegurarStores } from './stores/recarga';
import { useInsightsStore } from './stores/useInsightsStore';
import { useBackupStore } from './stores/useBackupStore';
import { useNotificacionesStore } from './stores/useNotificacionesStore';
import { useNubeStore } from './stores/useNubeStore';
import { useEmpleadoStore } from './stores/useEmpleadoStore';
import { esModoEmpleadoActivo } from './services/modoEmpleado';
import { useRedTiendaStore } from './stores/useRedTiendaStore';
import { errorCargaInicio } from './stores/cargaInicio';
import { P } from './utils/persistencia';
import { db } from './db';
import { useGestos } from './composables/useGestos';
import { useArranqueApp } from './composables/useArranqueApp';
import { useStorageInfo } from './composables/useStorageInfo';
import { Log } from './services/logger';
import { aplicarActualizacion } from './services/actualizacion';
import { iniciarCapturaInstalacion } from './services/instalacion';
import { ir as irA } from './utils/navegacion';
import { tituloSeccion } from './utils/titulo';
/** R3 M5 + R5 P7: una sola instancia de `useOnline` en toda la app, la
 *  del servicio de conectividad (que además cubre el plugin nativo en
 *  Android); App.vue ya no crea la suya. */
import { online } from './services/conectividad';
import { TOAST } from './constants';
import { toastMsg } from './utils/toast';
import { CUENTAS_EMPLEADOS_ACTIVO } from './features';

defineOptions({ name: 'App' });

const router = useRouter();

const configStore = useConfigStore();
const ui = useUIStore();
const productosStore = useProductosStore();
const ventasStore = useVentasStore();
const comprasStore = useComprasStore();
const cajaStore = useCajaStore();
const sociosStore = useSociosStore();
const gastosStore = useGastosStore();
const fiadosStore = useFiadosStore();
const insights = useInsightsStore();
const backup = useBackupStore();
const notificaciones = useNotificacionesStore();
const nube = useNubeStore();
const red = useRedTiendaStore();
const { avisarSiPocoEspacio } = useStorageInfo();

const cfg = configStore.cfg;
// R4 P12: el estado de la búsqueda global es UN computed estable: el
// literal inline de antes se recreaba en cada render e invalidaba los
// índices MiniSearch de GlobalSearch en cada pulsación.
const estadoBusqueda = computed(() => ({
  productos: productosStore.productos,
  ventas: ventasStore.ventas,
  socios: sociosStore.socios,
  gastos: gastosStore.gastos,
  compras: comprasStore.compras,
  fiados: fiadosStore.fiados,
  stockDe: (pid: string) => productosStore.stock(pid),
  formatMoney: fmt,
}));
// Lote A6: la sub-ruta de abonos del empleado es Ventas a efectos de
// navegación (el botón Ventas queda activo en `ventas/abonos`).
const sec = computed(() => {
  const nombre = String(router.currentRoute.value.name || 'dashboard');
  return nombre === 'ventas-abonos' ? 'ventas' : nombre;
});
// R3 P12: el título del documento sigue a la ruta («Ventas · Tienda Pro»).
useTitle(computed(() => tituloSeccion(String(router.currentRoute.value.name || 'dashboard'))));
/**
 * Modo empleado EFECTIVO (Lote A6): el interruptor legado (sin
 * identidad) O una sesión de empleado identificado (A5). El jefe solo
 * (sin empleados, sin sesión) nunca lo ve activo: sin sesión no hay
 * pantallas de empleado ni le piden equipo. Es lo que oculta el resto
 * de la app (búsqueda, Ajustes, BottomNav) y muestra el banner.
 */
const empleadoStore = useEmpleadoStore();
// ADR-0015: con las cuentas desactivadas el modo empleado nunca está
// activo (ni el interruptor legado guardado ni una sesión vieja): la
// app es de un solo usuario y no se muestra nada de empleados.
const modoEmpleadoEfectivo = computed(
  () => CUENTAS_EMPLEADOS_ACTIVO && esModoEmpleadoActivo(cfg.modoEmpleado, empleadoStore.haySesionEmpleado)
);
const anomaliasCriticas = computed(() => insights.recomendacionesUrgentes);

// ===== ESTADO DEL SHELL (antes del arranque: el composable los recibe) =====
const cargando = ref(true);
const splashVisible = ref(true);
const otraPestana = ref(false);
const alertaPerdidaDatos = ref(false);
const safeMode = ref(false);

// ===== ARRANQUE (C-M3, lote r16) =====
// La inicialización vive en useArranqueApp; aquí solo se cablea con
// los stores y el estado del shell que necesita.
const { inicializar, reintentarCargaInicio, reintentandoCarga, cerrarCanal } = useArranqueApp({
  configStore,
  productosStore,
  ventasStore,
  comprasStore,
  cajaStore,
  gastosStore,
  fiadosStore,
  backup,
  notificaciones,
  nube,
  red,
  avisarSiPocoEspacio,
  cargando,
  splashVisible,
  otraPestana,
  alertaPerdidaDatos,
  safeMode,
});

// ===== RESTO DEL ESTADO DEL SHELL =====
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

// ===== GESTOS (swipe: VueUse useSwipe + pull-to-refresh propio) =====
const mainEl = ref<HTMLElement | null>(null);
const { pullDist, refrescando, onTouchStart, onTouchMove, onTouchEnd } = useGestos(router, () => sec.value, mainEl);

// ===== NAVEGACIÓN =====
/** A-P7: el skip link lleva el foco al contenido principal. */
function saltarAlContenido() {
  mainEl.value?.focus();
}

// Oleada 4: la búsqueda global indexa ventas/socios/gastos/compras;
// se aseguran al abrirla (no al arrancar).
function abrirBusquedaGlobal() {
  ui.busquedaGlobalAbierta = true;
  void asegurarStores('ventas', 'socios', 'gastos', 'compras').catch(() => undefined);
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
    void empleadoStore.cerrarSesion();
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
    // ADR-0015: con las cuentas desactivadas el interruptor legado se
    // ignora (su valor guardado queda intacto por si se retoma).
    if (!v || !CUENTAS_EMPLEADOS_ACTIVO) return;
    alEntrarModoEmpleado();
  }
);

// Lote A6: al entrar el empleado con su usuario y contraseña (A5) la
// app también se cierra a Ventas: su sesión es modo empleado aunque el
// interruptor legado siga apagado.
watch(
  () => empleadoStore.haySesionEmpleado,
  (v) => {
    if (!v || !CUENTAS_EMPLEADOS_ACTIVO) return;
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
/** (a) 2026-12-09: importar un respaldo apaga el aviso de pérdida de
 * datos: si el aviso ya estaba visible, los datos ya están y el banner
 * quedaría obsoleto (lo emite importarData tras recargar los stores). */
const _onDatosRestaurados = () => {
  alertaPerdidaDatos.value = false;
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
  window.addEventListener('datos:restaurados', _onDatosRestaurados);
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
  window.removeEventListener('datos:restaurados', _onDatosRestaurados);
  window.removeEventListener('beforeunload', _flushPendientes);
  window.removeEventListener('pagehide', _flushPendientes);
  document.removeEventListener('visibilitychange', _onVisibility);
  cerrarCanal();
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
