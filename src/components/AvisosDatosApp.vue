<template>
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
            @click="emit('descartar-perdida')"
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
          >Otra pestaña tiene la base de datos abierta y bloquea la actualización. Ciérrala y vuelve a intentarlo.</span
        >
        <div style="display: flex; gap: 0.4rem; margin-top: 0.5rem; flex-wrap: wrap">
          <button
            class="btn ghost"
            style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.75rem"
            @click="emit('descartar-bd-bloqueada')"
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
</template>

<script setup lang="ts">
/**
 * Avisos de datos del shell (oleada 4: extraídos de App.vue, sin
 * cambio visible): pérdida de datos, error de carga de inicio, fallo
 * del service worker y BD bloqueada/versión nueva en otra pestaña.
 */
import { useBackupStore } from '../stores/useBackupStore';
import { errorCargaInicio } from '../stores/cargaInicio';

defineOptions({ name: 'AvisosDatosApp' });
defineProps<{
  alertaPerdidaDatos: boolean;
  falloSW: boolean;
  bdBloqueada: boolean;
  versionNuevaBD: boolean;
  reintentandoCarga: boolean;
  reintentarCargaInicio: () => void;
  recargarApp: () => void;
}>();
const emit = defineEmits<{
  (e: 'descartar-perdida'): void;
  (e: 'descartar-bd-bloqueada'): void;
}>();

const backup = useBackupStore();
</script>
