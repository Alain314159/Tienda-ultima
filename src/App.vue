<template>
  <div v-cloak :data-theme="configStore.temaEfectivo">
    <!-- A-P7: enlace "Saltar al contenido": el href da la semántica de
         enlace y el destino, pero el clic se intercepta (el router es
         hash: un href="#contenido" cambiaría de ruta) y el foco va al
         <main> con JS. Oculto hasta recibir el foco (ver .skip-link). -->
    <a class="skip-link" href="#contenido" @click.prevent="saltarAlContenido">Saltar al contenido</a>
    <!-- MULTI-TAB WARNING -->
    <div v-if="otraPestana" class="multi-tab-warn no-print">
      <div class="u-634a28be">
        <b>⚠ App abierta en otra pestaña</b><br />
        <span class="u-de0c8012" v-if="CUENTAS_EMPLEADOS_ACTIVO"
          >Tenerla abierta en dos lugares puede causar problemas. Jefe y empleado no pueden trabajar en dos pestañas del
          mismo navegador: la sesión es compartida y la segunda pestaña cambia la sesión de la primera. Usa otro
          navegador o otro teléfono para el empleado.</span
        >
        <span class="u-de0c8012" v-else
          >Tenerla abierta en dos lugares puede causar problemas: la sesión es compartida y la segunda pestaña cambia la
          sesión de la primera. Cierra una de las dos.</span
        >
      </div>
      <button class="btn ghost u-3dcdb356" @click="otraPestana = false">Entendido</button>
    </div>

    <AvisosDatosApp
      :alerta-perdida-datos="alertaPerdidaDatos"
      :fallo-s-w="falloSW"
      :bd-bloqueada="bdBloqueada"
      :version-nueva-b-d="versionNuevaBD"
      :reintentando-carga="reintentandoCarga"
      :reintentar-carga-inicio="reintentarCargaInicio"
      :recargar-app="recargarApp"
      @descartar-perdida="descartarPerdidaDatos"
      @descartar-bd-bloqueada="bdBloqueada = false"
    />

    <!-- SPLASH -->
    <div v-if="splashVisible" class="splash-screen">
      <div class="splash-logo">
        <icon name="store" :size="48" color="#fff"></icon>
      </div>
      <div class="splash-title">{{ nombreTiendaVisible }}</div>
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
        refrescando ? 'Sincronizando…' : pullDist >= 70 ? 'Suelta para sincronizar' : 'Desliza para sincronizar'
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
      <AvisoActualizado :version="avisoVersionActualizada" @entendido="marcarAvisoActualizado" />
      <div v-if="hayUpdate" class="banner upd no-print" role="group" aria-label="Nueva versión disponible">
        <span>Nueva versión disponible</span>
        <button type="button" class="banner-btn" @click="aplicarUpdate">Actualizar ahora</button>
        <button type="button" class="banner-btn banner-btn--ghost" @click="posponerUpdate">Actualizar más tarde</button>
      </div>
      <!-- SAFE MODE BANNER -->
      <div v-if="safeMode" class="safe-mode-banner no-print">
        <div class="u-634a28be">
          <b>Modo seguro activado</b><br />
          <span class="u-de0c8012">La app falló al iniciar varias veces. Algunas funciones están deshabilitadas.</span>
        </div>
        <button class="btn ghost u-3dcdb356" @click="salirSafeMode">Reintentar</button>
      </div>

      <!-- MODO EMPLEADO: solo se puede vender. Solo el dueño sale, con su PIN.
         El guard del router bloquea las demás rutas; aquí solo se avisa y
         se ofrece la salida. En sesión de empleado identificado (A6) la
         salida cierra SU sesión, sin PIN del jefe: es su propia sesión. -->
      <div v-if="modoEmpleadoEfectivo" class="safe-mode-banner no-print">
        <div class="u-634a28be">
          <b>{{ cfg.modoEmpleado ? 'Modo empleado — Solo ventas' : 'Sesión de empleado — Solo ventas' }}</b><br />
          <span class="u-de0c8012" v-if="cfg.modoEmpleado"
            >El resto de la app está bloqueado. Solo el dueño puede salir con su PIN.</span
          >
          <span class="u-de0c8012" v-else
            >Vendiendo como {{ empleadoStore.empleadoActivo?.nombre ?? 'empleado' }}. El resto de la app está
            bloqueado.</span
          >
        </div>
        <button class="btn ghost u-3dcdb356" @click="salirModoEmpleado">Salir</button>
      </div>

      <!-- HEADER -->
      <header class="header no-print">
        <div class="hbrand">
          <!-- Multi-tienda: con más de una tienda la marca es el
               selector (nombre de la activa + chevron; un toque abre
               Ajustes → Tiendas y el segundo cambia, con recarga).
               Con una sola, la barra queda como siempre. En modo
               empleado no se ofrece cambiar de tienda. -->
          <button
            v-if="hayVariasTiendas && !modoEmpleadoEfectivo"
            type="button"
            class="selector-tiendas"
            data-accion="selector-tiendas"
            :aria-label="'Tienda activa: ' + nombreTiendaVisible + '. Cambiar de tienda'"
            @click="abrirSelectorTiendas"
          >
            <icon name="store" :size="20" color="#fff"></icon>
            <span class="selector-tiendas-nombre">{{ nombreTiendaVisible }}</span>
            <icon name="chevron" :size="16" color="#fff"></icon>
          </button>
          <h1 v-else><icon name="store" :size="20" color="#fff"></icon> {{ nombreTiendaVisible }}</h1>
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
            <span>Buscar</span>
          </button>
          <!-- WCAG 2.5.3 Label in Name: el nombre accesible contiene el texto visible -->
          <!-- El botón fija el tema contrario al visible; con la
               preferencia Automático el aria-label lo dice, porque el
               toque deja de seguir al sistema (se vuelve en Ajustes). -->
          <button
            class="h-btn"
            @click="toggleTema()"
            :aria-label="
              (configStore.temaEfectivo === 'dark' ? 'Claro' : 'Oscuro') +
              (configStore.tema === 'auto' ? ' (ahora automático, según el sistema)' : '')
            "
          >
            <icon :name="configStore.temaEfectivo === 'dark' ? 'sun' : 'moon'" :size="18" color="#fff"></icon>
            <span>{{ configStore.temaEfectivo === 'dark' ? 'Claro' : 'Oscuro' }}</span>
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
      :fiados-vencidos="fiadosStore.fiadosVencidos.length"
      :conflictos="ventasStore.ventasEnConflicto.length"
      :modo-empleado="modoEmpleadoEfectivo"
      @ir="ir"
      @toggle-mas="ui.masAbierto = !ui.masAbierto"
    />

    <SyncWifi v-if="ui.syncAbierto" :abierto="ui.syncAbierto" @cerrar="ui.syncAbierto = false" />
    <!-- Dormir superficie (2026-12-22): el WiFi se abre desde dentro
         de «Nube y sincronización» («Pasar a otro teléfono sin
         internet»); la nube, desde el indicador de la cabecera. -->
    <CuentaNube
      v-if="ui.cuentaAbierta"
      :abierto="ui.cuentaAbierta"
      @cerrar="ui.cuentaAbierta = false"
      @abrir-sync="
        ui.cuentaAbierta = false;
        ui.syncAbierto = true;
      "
    />

    <!-- MORE MENU SHEET -->
    <SheetMas
      v-if="ui.masAbierto"
      :abierto="ui.masAbierto"
      :sec="sec"
      :conflictos="ventasStore.ventasEnConflicto.length"
      @cerrar="ui.masAbierto = false"
      @ir="ir"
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
      :texto-ok="ui.confirm.textoOk"
      :tono="ui.confirm.tono"
      :texto-extra="ui.confirm.textoExtra"
      @ok="ui.okConfirm"
      @extra="ui.extraConfirm"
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
      :modo="ui.prompt.modo"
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
          if (typeof refId === 'string' && refId.startsWith('cliente:')) {
            // Cliente: su ficha vive en /clientes/:id (no es un ancla
            // ref-<id> de una lista), se navega con el id como parámetro.
            void router.push({ name: 'clientes-detalle', params: { id: refId.slice(8) } });
            return;
          }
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

    <!-- BARRA DESHACER DE SALDAR (oleada 1): global y durable, fuera
         del Toaster y de dismissToasts() del router: sobrevive a
         navegar y se reofrece al reabrir dentro de su ventana. -->
    <BarraDeshacer v-if="!modoEmpleadoEfectivo" />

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
import BarraDeshacer from './components/BarraDeshacer.vue';
import { escucharToqueRecordatorio } from './services/notificacionesProgramadas';
import SyncIndicador from './components/SyncIndicador.vue';
import AvisoActualizado from './components/AvisoActualizado.vue';
import { esNativo } from './services/platform';
// REND-96: los paneles y modales que solo se abren bajo demanda se
// cargan perezosos (defineAsyncComponent + v-if en el template): antes
// vivían en el entry junto con reka-ui/Dialog y pesaban en cada arranque
// aunque nadie los abriera. Se quedan estáticos BottomNav y
// SyncIndicador (siempre visibles). Al abrir uno por primera vez su
// chunk se descarga (queda en caché después); las aperturas siguientes
// no esperan nada.
const SheetMas = defineAsyncComponent(() => import('./components/SheetMas.vue'));
const AvisosDatosApp = defineAsyncComponent(() => import('./components/AvisosDatosApp.vue'));
const SyncWifi = defineAsyncComponent(() => import('./components/SyncWifi.vue'));
const CuentaNube = defineAsyncComponent(() => import('./components/CuentaNube.vue'));
const ModalConfirm = defineAsyncComponent(() => import('./components/ModalConfirm.vue'));
const ModalPrompt = defineAsyncComponent(() => import('./components/ModalPrompt.vue'));
const GlobalSearch = defineAsyncComponent(() => import('./components/GlobalSearch.vue'));
const BackupPanel = defineAsyncComponent(() => import('./components/BackupPanel.vue'));
const AjustesModal = defineAsyncComponent(() => import('./components/AjustesModal.vue'));
const ReciboModal = defineAsyncComponent(() => import('./components/ReciboModal.vue'));

import { useConfigStore } from './stores/useConfigStore';
import { useProductosStore } from './stores/useProductosStore';
import { useVentasStore } from './stores/useVentasStore';
import { useComprasStore } from './stores/useComprasStore';
import { useCajaStore } from './stores/useCajaStore';
import { useGastosStore } from './stores/useGastosStore';
import { useFiadosStore } from './stores/useFiadosStore';
import { useClientesStore } from './stores/useClientesStore';
import { useUIStore } from './stores/useUIStore';
import { asegurarStores } from './stores/recarga';
import { useInsightsStore } from './stores/useInsightsStore';
import { useBackupStore } from './stores/useBackupStore';
import { useNotificacionesStore } from './stores/useNotificacionesStore';
import { useNubeStore } from './stores/useNubeStore';
import { cargarStoresEmpleados, useEmpleadoDormido } from './stores/empleadosDormidos';
import { esModoEmpleadoActivo } from './services/modoEmpleado';
import { useRedTiendaStore } from './stores/useRedTiendaStore';
import { P } from './utils/persistencia';
import { db } from './db';
import { useGestos } from './composables/useGestos';
import { useArranqueApp } from './composables/useArranqueApp';
import { useStorageInfo } from './composables/useStorageInfo';
import { Log } from './services/logger';
import { aplicarActualizacion } from './services/actualizacion';
import { iniciarCapturaInstalacion } from './services/instalacion';
import {
  ir as irA,
  seccionDeArranque,
  marcarArranqueNavegacionAplicado,
  guardarUltimaSeccion,
} from './utils/navegacion';
import { tituloSeccion } from './utils/titulo';
/** R3 M5 + R5 P7: una sola instancia de `useOnline` en toda la app, la
 *  del servicio de conectividad (que además cubre el plugin nativo en
 *  Android); App.vue ya no crea la suya. */
import { online } from './services/conectividad';
import { TOAST } from './constants';
import { toastMsg } from './utils/toast';
import { CUENTAS_EMPLEADOS_ACTIVO } from './features';
import { leerRegistro, tiendaCargada } from './services/registroTiendas';
import { CLAVE_CARRITO } from './stores/ventas/carrito';

// El chunk del panel (con OTA) no va en el precache web: la primera
// apertura sin internet no puede cargarlo. Sin onError, el panel
// simplemente no aparecía y el flag quedaba encendido; ahora avisa y
// se puede reintentar cuando vuelva la conexión.
const StatusPanel = defineAsyncComponent({
  loader: () => import('./components/StatusPanel.vue'),
  onError: (e, _retry, fail) => {
    console.warn('App: no cargó el panel de estado', e);
    toastMsg(
      'No se pudo abrir el panel de estado: hace falta internet la primera vez. Inténtalo con conexión.',
      TOAST.WARN
    );
    const ui = useUIStore();
    ui.statusPanelAbierto = false;
    ui.ajustesAbierto = true;
    fail();
  },
});

defineOptions({ name: 'App' });

const router = useRouter();

const configStore = useConfigStore();
const ui = useUIStore();
const productosStore = useProductosStore();
const ventasStore = useVentasStore();
const comprasStore = useComprasStore();
const cajaStore = useCajaStore();
const gastosStore = useGastosStore();
const fiadosStore = useFiadosStore();
const clientesStore = useClientesStore();
const insights = useInsightsStore();
const backup = useBackupStore();
const notificaciones = useNotificacionesStore();
const nube = useNubeStore();
const red = useRedTiendaStore();
const { avisarSiPocoEspacio } = useStorageInfo();

const cfg = configStore.cfg;

// ===== MULTI-TIENDA (nombre visible y selector de la barra) =====
// El registro vive en localStorage (services/registroTiendas). Se
// relee al cerrar Ajustes (crear/renombrar/eliminar sin recarga) para
// que el selector aparezca o desaparezca sin reiniciar la app.
const registroTiendas = ref(leerRegistro());
const hayVariasTiendas = computed(() => registroTiendas.value.tiendas.length > 1);
// La tienda de la barra es la CARGADA en esta pestaña (identidad
// congelada junto a la base), no la activa del registro: si otra
// pestaña cambió de tienda, esta sigue mostrando —y usando— la suya
// hasta recargar. Del registro solo se refresca el nombre por id.
const tiendaActivaRegistro = computed(
  () => registroTiendas.value.tiendas.find((t) => t.id === tiendaCargada().id) ?? tiendaCargada()
);
/**
 * Nombre de la tienda activa que se ve en la barra: con una sola
 * tienda, el de siempre (configuración). Con varias, el del registro,
 * salvo la principal con nombre propio en la configuración, que es el
 * que el dueño ya conoce.
 */
const nombreTiendaVisible = computed(() => {
  const cfgNombre = String(cfg.nombre ?? '').trim();
  if (!hayVariasTiendas.value) return cfgNombre || 'Tienda Pro';
  const activa = tiendaActivaRegistro.value;
  if (activa?.id === 'principal' && cfgNombre && cfgNombre !== 'Tienda Pro') return cfgNombre;
  return activa?.nombre || cfgNombre || 'Tienda Pro';
});
function abrirSelectorTiendas() {
  ui.ajustesSeccion = 'tiendas';
  ui.ajustesAbierto = true;
}
watch(
  () => ui.ajustesAbierto,
  (abierto) => {
    if (!abierto) registroTiendas.value = leerRegistro();
  }
);
// Tienda nueva recién creada: su configuración nace con el nombre por
// defecto («Tienda Pro»); al cargar, adopta el nombre del registro
// para que barra, recibos y «Mi tienda» coincidan. Solo tiendas no
// principales y solo si nadie puso un nombre propio todavía.
watch(
  () => configStore.cargado,
  (cargado) => {
    if (!cargado) return;
    const activa = tiendaActivaRegistro.value;
    const cfgNombre = String(cfg.nombre ?? '').trim();
    if (activa && activa.id !== 'principal' && (!cfgNombre || cfgNombre === 'Tienda Pro') && activa.nombre) {
      cfg.nombre = activa.nombre;
      void configStore.guardarCfg();
    }
  },
  { immediate: true }
);

// R4 P12: el estado de la búsqueda global es UN computed estable: el
// literal inline de antes se recreaba en cada render e invalidaba los
// índices MiniSearch de GlobalSearch en cada pulsación.
const estadoBusqueda = computed(() => ({
  productos: productosStore.productos,
  ventas: ventasStore.ventas,
  gastos: gastosStore.gastos,
  compras: comprasStore.compras,
  fiados: fiadosStore.fiados,
  clientes: clientesStore.clientes,
  saldoClienteDe: (id: string) => clientesStore.saldoDe(id),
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
// Dormir de verdad (ADR-0015): el store de empleados no se importa
// estáticamente; con la llave encendida se carga por import() dinámico
// y el computed pasa del sustituto en reposo al store real.
const empleadoStore = useEmpleadoDormido();
if (CUENTAS_EMPLEADOS_ACTIVO)
  void cargarStoresEmpleados().catch((e) => console.warn('no cargó el chunk de empleados', e));
// ADR-0015: con las cuentas desactivadas el modo empleado nunca está
// activo (ni el interruptor legado guardado ni una sesión vieja): la
// app es de un solo usuario y no se muestra nada de empleados.
const modoEmpleadoEfectivo = computed(
  () => CUENTAS_EMPLEADOS_ACTIVO && esModoEmpleadoActivo(cfg.modoEmpleado, empleadoStore.value.haySesionEmpleado)
);
const anomaliasCriticas = computed(() => insights.recomendacionesUrgentes);

// ===== TOQUE EN AVISO DE FIADO VENCIDO (oleada 1, frente 20) =====
// El aviso lleva directo al abono: Fiados abre el modal del vencido
// más antiguo con el monto ya puesto. Se registra en el setup (antes
// de montar/restaurar sección) para no perder el toque en frío. En
// modo empleado el destino se ignora: no se le abre Fiados por la
// puerta de atrás.
let dejarDeEscucharToque: (() => void) | null = null;
void escucharToqueRecordatorio((extra) => {
  if (extra.destino !== 'fiados-vencidos' || modoEmpleadoEfectivo.value) return;
  void router.push({ name: 'fiados', query: extra.fiadoId ? { abono: extra.fiadoId } : {} });
}).then((quitar) => {
  dejarDeEscucharToque = quitar;
});

// ===== ESTADO DEL SHELL (antes del arranque: el composable los recibe) =====
const cargando = ref(true);
const splashVisible = ref(true);
const otraPestana = ref(false);
const alertaPerdidaDatos = ref(false);
const safeMode = ref(false);

// ===== NAVEGACIÓN DE ARRANQUE (oleada 1, frente 25) =====
// Al abrir: carrito a medias → Ventas; mismo día → donde estabas; día
// nuevo → Inicio (utils/navegacion.seccionDeArranque). Se decide tras
// restaurar el carrito (callback de useArranqueApp), nunca antes: sin
// saber si hay venta a medias no se puede elegir. Una ruta explícita
// al abrir (enlace profundo, atajo del manifiesto «Nueva Venta») se
// respeta tal cual, y si el usuario ya navegó mientras cargaba tampoco
// se le mueve de sitio: en ambos casos solo se fija la pila del botón
// atrás con la sección actual.
const hashInicial = typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : '';
const rutaExplicitaInicial = hashInicial !== '' && hashInicial !== '/' && hashInicial !== '/dashboard';
let arranqueNavAplicado = false;
let usuarioNavegoDuranteArranque = false;
watch(sec, (nueva, anterior) => {
  if (!arranqueNavAplicado && anterior && nueva !== anterior) usuarioNavegoDuranteArranque = true;
});
function aplicarArranqueNavegacion(hayCarrito: boolean) {
  if (arranqueNavAplicado) return;
  arranqueNavAplicado = true;
  // P2-4: hasta aquí el router no guardaba la última sección (la
  // primera llegada en frío es el redirect a Inicio y pisaba la
  // guardada del mismo día). Al decidir, se abre la puerta y se
  // guarda dónde se queda de verdad.
  marcarArranqueNavegacionAplicado();
  if (modoEmpleadoEfectivo.value) {
    ui.limpiarPilaModoEmpleado();
    return;
  }
  // La bandera del watch no basta: una navegación pedida mientras
  // la app carga puede estar aún pendiente de su chunk (sec sigue
  // en Inicio pero el hash ya pide otra sección; el router recupera
  // además el hashchange perdido durante la navegación inicial,
  // ver router/index.ts) o haber confirmado sin que el watch
  // corriera aún. Sin esto, el replace de arranque pisaba esa
  // navegación y el usuario volvía a Inicio sin tocar nada (flake
  // E2E lote r4, CI 51488619829: goto #/caja tras reload acababa
  // en #/dashboard). Se mira también el estado real al decidir:
  // sección actual distinta de Inicio o hash explícito en la URL.
  const hashActual = typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : '';
  const rutaExplicitaActual = hashActual !== '' && hashActual !== '/' && hashActual !== '/dashboard';
  if (rutaExplicitaInicial || usuarioNavegoDuranteArranque || rutaExplicitaActual || sec.value !== 'dashboard') {
    ui.inicializarPila(sec.value);
    guardarUltimaSeccion(sec.value);
    return;
  }
  const destino = seccionDeArranque({ hayCarrito });
  ui.inicializarPila(destino);
  guardarUltimaSeccion(destino);
  if (destino !== sec.value) {
    void router.replace({ name: destino }).catch((e: unknown) => {
      console.warn('App: no se pudo abrir en la sección de arranque', destino, e);
    });
  }
}

// ===== ARRANQUE (C-M3, lote r16) =====
// La inicialización vive en useArranqueApp; aquí solo se cablea con
// los stores y el estado del shell que necesita.
const { inicializar, reintentarCargaInicio, reintentandoCarga, cerrarCanal, descartarPerdidaDatos } = useArranqueApp({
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
  alRestaurarCarrito: aplicarArranqueNavegacion,
  cargando,
  splashVisible,
  otraPestana,
  alertaPerdidaDatos,
  safeMode,
});

// ===== RESTO DEL ESTADO DEL SHELL =====
const hayUpdate = ref(false);
/** Aviso «Actualizado a la versión X» de una sola vez (añadido oleada 2). */
const avisoVersionActualizada = ref<string | null>(null);
async function marcarAvisoActualizado() {
  avisoVersionActualizada.value = null;
  try {
    const ota = await import('./sync/ota');
    await ota.marcarAvisoActualizadoVisto();
  } catch {
    /* el pendiente sigue guardado y volverá a salir: mejor que perderlo */
  }
}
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

// La búsqueda global indexa productos, clientes, ventas, gastos,
// compras y fiados (ADR-0016: sin socios en la superficie); las
// tablas perezosas se aseguran al abrirla (no al arrancar), para que
// un cliente o un gasto no falte por no haber entrado aún a su vista.
function abrirBusquedaGlobal() {
  ui.busquedaGlobalAbierta = true;
  void asegurarStores('ventas', 'gastos', 'compras', 'fiados', 'clientes').catch(() => undefined);
}

function ir(s: string, refId?: string) {
  ui.masAbierto = false;
  irA(router, s, refId);
}

// ===== TEMA =====
function toggleTema() {
  // Fija el contrario al visible (con «auto» deja de seguir al
  // sistema; se vuelve a Automático en Ajustes → Pantalla).
  configStore.toggleTema();
  try {
    document.documentElement.setAttribute('data-theme', configStore.temaEfectivo);
  } catch {
    // Best-effort (P2-B, 4.6): el tema ya quedó en la config y se
    // reaplica al arrancar; el atributo es cosmético.
  }
}

// ===== MODO EMPLEADO =====
/**
 * Salir del modo empleado. Sesión de empleado identificado (Lote A6):
 * cierra SU sesión, sin PIN del jefe (es su propia sesión; la salida
 * con PIN del jefe sigue siendo solo para el modo legado).
 */
function salirModoEmpleado() {
  if (empleadoStore.value.haySesionEmpleado && !cfg.modoEmpleado) {
    void empleadoStore.value.cerrarSesion();
    // De vuelta el jefe: atrás desde Ventas vuelve a Inicio, no minimiza.
    ui.inicializarPila('ventas');
    toastMsg('Sesión de empleado cerrada', TOAST.OK);
    return;
  }
  ui.pedirPin(() => {
    configStore.actualizarCfg({ modoEmpleado: false });
    ui.inicializarPila('ventas');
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
  else if (por === 'error') toastMsg('No se pudo sincronizar. Revisa la conexión e inténtalo de nuevo.', TOAST.WARN);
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
  // La pila del botón atrás se limpia a Ventas: ahí atrás minimiza, no
  // vuelve a las secciones del jefe que el empleado no puede ver.
  ui.limpiarPilaModoEmpleado();
  if (router.currentRoute.value.name !== 'ventas') void router.replace({ name: 'ventas' });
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
  () => empleadoStore.value.haySesionEmpleado,
  (v) => {
    if (!v || !CUENTAS_EMPLEADOS_ACTIVO) return;
    alEntrarModoEmpleado();
  }
);

// ===== SAFE MODE =====
async function salirSafeMode() {
  ui.confirmar({
    titulo: 'Salir de modo seguro',
    tono: 'warn',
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
// El atributo sigue al tema EFECTIVO: cambia al fijar claro/oscuro y
// también solo, cuando el sistema cambia y la preferencia es «auto».
watch(
  () => configStore.temaEfectivo,
  (t) => {
    try {
      document.documentElement.setAttribute('data-theme', t);
    } catch {
      // Best-effort (P2-B, 4.6): el tema ya quedó en la config; el
      // atributo es cosmético y se reaplica al arrancar.
    }
  },
  { immediate: true }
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
      localStorage.setItem(CLAVE_CARRITO, JSON.stringify(val));
    } catch (e) {
      Log.warn('App: no se pudo persistir el carrito', e);
    }
  },
  { deep: true, debounce: 300 }
);

// ===== FLUSH AL CERRAR (antes de que el SO mate la pestaña) =====
function _flushPendientes() {
  try {
    localStorage.setItem(CLAVE_CARRITO, JSON.stringify(ventasStore.carrito));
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
    // OTA sin servicio permanente: al volver a primer plano se
    // comprueba si hay actualización (con freno de 15 min dentro).
    if (esNativo()) {
      void import('./sync/ota')
        .then((ota) => ota.comprobarEnSegundoPlano({ disparador: 'primer-plano' }))
        .catch(() => {});
    }
  }
};

onMounted(() => {
  inicializar();

  // Aviso de actualizado (solo app instalada): el estado OTA es
  // reactivo; main.ts registra la versión tras confirmar el bundle y
  // aquí se refleja en cuanto quede el aviso pendiente.
  if (esNativo()) {
    void import('./sync/ota')
      .then(async (ota) => {
        await ota.cargarEstadoOta();
        // Urgente: solo se reinicia sin carrito ni operación en curso.
        const esSeguroReiniciar = () =>
          ventasStore.carrito.length === 0 &&
          !ui.cobroAbierto &&
          !ui.hayDialogoLocal &&
          !ui.confirm.activo &&
          !ui.prompt.activo &&
          !nube.sincronizando;
        ota.registrarSeguridadReinicioOta(esSeguroReiniciar);
        watch(
          () => ota.estadoOta.value.avisoActualizadoPendiente,
          (v) => {
            avisoVersionActualizada.value = v;
          },
          { immediate: true }
        );
        // Urgente descargada esperando: avisar una vez y aplicarla en
        // cuanto termine la venta en curso (carrito vacío y sin cobro).
        let urgenteAvisada: string | null = null;
        watch(
          () => [
            ota.estadoOta.value.urgentePendienteAplicar,
            ventasStore.carrito.length,
            ui.cobroAbierto,
            ui.hayDialogoLocal,
          ],
          ([pendiente]) => {
            if (!pendiente) return;
            if (esSeguroReiniciar()) {
              void ota.aplicarUrgentePendiente();
            } else if (urgenteAvisada !== pendiente) {
              urgenteAvisada = pendiente as string;
              toastMsg('Actualización urgente descargada. Se aplicará al terminar la venta en curso.', TOAST.WARN);
            }
          },
          { immediate: true }
        );
      })
      .catch(() => {});
  }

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
  dejarDeEscucharToque?.();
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
