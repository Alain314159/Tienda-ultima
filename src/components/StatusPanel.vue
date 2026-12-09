<template>
  <!-- R3 P1: diálogo reka-ui (trampa de foco, Escape y retorno de foco):
       antes era un div casero sin role ni teclado. -->
  <DialogRoot :open="abierto" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="modal no-print" />
      <DialogContent class="modal-box" style="max-width: 560px; max-height: 85vh; overflow-y: auto">
        <DialogTitle
          as="div"
          class="modal-title"
          style="display: flex; justify-content: space-between; align-items: center"
        >
          <span><icon name="alert" :size="18" :color="'var(--mut)'"></icon> Actualizaciones de la app</span>
          <button
            class="link-btn"
            aria-label="Cerrar"
            @click="$emit('close')"
            style="font-size: 1.2rem; padding: 0 0.5rem"
          >
            ×
          </button>
        </DialogTitle>
        <DialogDescription class="sr-only">
          Versión instalada, actualizaciones disponibles y estado de la sincronización y de GitHub.
        </DialogDescription>

        <!-- SECCION 1: OTA (actualización de la app)            -->
        <!-- ================================================ -->
        <div class="status-section">
          <div class="status-section-title">
            <icon name="download" :size="16" :color="'var(--ok-txt)'"></icon>
            Actualización de la app
          </div>

          <div class="status-row">
            <span>Versión instalada</span>
            <b>{{ versionTexto }}</b>
          </div>
          <div class="status-row">
            <span>Última comprobación</span>
            <b>{{ ultimaComprobacionTexto }}</b>
          </div>

          <!-- El bundle nuevo no arrancó: el plugin volvió solo al APK. -->
          <div
            v-if="estadoOta.huboRollback"
            class="info-box"
            style="background: rgb(245 158 11 / 10%); border-color: var(--warn); margin-top: 0.6rem"
          >
            <b class="texto-08" style="color: var(--warn-txt)">
              La última actualización no arrancó y se volvió sola a la versión del APK.
            </b>
          </div>

          <!-- Último fallo OTA. -->
          <div
            v-if="estadoOta.ultimoError"
            class="info-box"
            style="background: rgb(239 68 68 / 10%); border-color: var(--bad); margin-top: 0.6rem"
          >
            <b class="texto-08" style="color: var(--bad-txt)">Error: {{ estadoOta.ultimoError.mensaje }}</b>
          </div>

          <!-- Actualización disponible. -->
          <div v-if="manifiesto && estadoOta.disponible" class="info-box" style="margin-top: 0.6rem">
            <div style="font-size: 0.75rem; color: var(--mut); margin-bottom: 0.3rem">HAY UNA ACTUALIZACIÓN</div>
            <div class="texto-09" style="font-weight: 700; margin-bottom: 0.2rem">
              Versión {{ manifiesto.version }} · {{ fmtMB(manifiesto.size) }}
            </div>
            <div v-if="manifiesto.notes" style="font-size: 0.75rem; color: var(--mut)">{{ manifiesto.notes }}</div>
          </div>

          <!-- Progreso de descarga. -->
          <div v-if="estadoOta.descargando && estadoOta.progreso" style="margin-top: 0.6rem">
            <div
              style="
                display: flex;
                justify-content: space-between;
                font-size: 0.75rem;
                color: var(--mut);
                margin-bottom: 0.3rem;
              "
            >
              <span>Descargando…</span>
              <span>
                {{ porcentaje }}% · {{ fmtMB(estadoOta.progreso.descargado) }} /
                {{ fmtMB(estadoOta.progreso.total) }}
              </span>
            </div>
            <div class="storage-bar">
              <div class="storage-bar-fill" :style="{ width: porcentaje + '%' }"></div>
            </div>
          </div>
          <div
            v-if="pausado && estadoOta.progreso && !estadoOta.descargando"
            style="font-size: 0.75rem; color: var(--mut); margin-top: 0.6rem"
          >
            Descarga pausada en {{ porcentaje }}% ({{ fmtMB(estadoOta.progreso.descargado) }} de
            {{ fmtMB(estadoOta.progreso.total) }}). Se reanuda donde quedó.
          </div>

          <!-- Pregunta por datos móviles (una vez por versión). -->
          <div
            v-if="preguntarDatos && manifiesto"
            class="info-box"
            style="background: rgb(245 158 11 / 10%); border-color: var(--warn); margin-top: 0.6rem"
          >
            <div class="texto-09" style="font-weight: 700; margin-bottom: 0.2rem">Descargar con datos móviles</div>
            <div style="font-size: 0.75rem; color: var(--mut); margin-bottom: 0.5rem">
              La actualización {{ manifiesto.version }} pesa {{ fmtMB(manifiesto.size) }}. Con WiFi descarga sola; con
              datos móviles se pregunta una vez.
            </div>
            <div style="display: flex; gap: 0.5rem; flex-wrap: wrap">
              <button class="btn" @click="descargar(true)" :disabled="ocupado">Sí, descargar</button>
              <button class="btn ghost" @click="rechazarDatos" :disabled="ocupado">No, ahora no</button>
            </div>
          </div>

          <!-- Botones OTA: solo en la app instalada (APK). En web
               (W5, 2026-12-09) no se muestran: «Buscar actualizaciones»
               era un control muerto que solo dejaba un mensaje diciendo
               que en web la app se actualiza al recargar; esa explicación
               queda en el texto de abajo, sin botón. -->
          <div v-if="esNativoApp" style="display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 0.7rem">
            <button
              v-if="manifiesto && estadoOta.disponible && !estadoOta.descargando && !pausado"
              class="btn"
              @click="descargar(false)"
              :disabled="ocupado"
            >
              Descargar actualización
            </button>
            <button v-if="pausado" class="btn" @click="reanudar" :disabled="ocupado">Reanudar descarga</button>
            <button v-if="estadoOta.descargando" class="btn ghost" @click="pausar">Pausar</button>
            <button class="btn ghost" @click="buscarActualizaciones" :disabled="buscando || estadoOta.descargando">
              {{ buscando ? 'Buscando…' : 'Buscar actualizaciones' }}
            </button>
            <button v-if="usaBundleOta" class="btn ghost" @click="volverApk" :disabled="ocupado">
              Volver a la versión del APK
            </button>
          </div>
          <div v-if="mensajeOta" style="font-size: 0.75rem; color: var(--mut); margin-top: 0.5rem">
            {{ mensajeOta }}
          </div>
          <div v-if="!esNativoApp" style="font-size: 0.75rem; color: var(--mut); margin-top: 0.5rem">
            Las actualizaciones OTA solo funcionan en la app instalada (APK). En el navegador la app se actualiza sola
            al recargar.
          </div>
        </div>

        <!-- SECCION 2: GITHUB                                -->
        <!-- ================================================ -->
        <div class="status-section">
          <div class="status-section-title">
            <icon name="file" :size="16" :color="'var(--purple)'"></icon>
            Actividad en GitHub
          </div>

          <!-- R5 P5 (revisión final): sin token no hay sección muerta:
               el panel lo detecta y lo dice, en vez de un error rojo y
               un botón que no hace nada. El token es una variable de
               compilación (Vite lo incrusta al construir); las
               compilaciones del APK y de la demo web no lo incluyen,
               así que ahí esta sección siempre está deshabilitada.
               Sin token no se pide nada a api.github.com. -->
          <div v-if="!ghDisponible" class="info-box" style="margin-bottom: 0.6rem">
            <div style="font-size: 0.75rem; color: var(--mut)">
              La actividad de GitHub no está disponible en esta compilación: no se configuró token de GitHub al compilar
              la app. Las actualizaciones de la app no dependen de esto.
            </div>
          </div>

          <div v-else-if="ghError" class="info-box" style="background: rgb(239 68 68 / 10%); border-color: var(--bad)">
            <b class="texto-08" style="color: var(--bad-txt)">Error: {{ ghError }}</b>
          </div>

          <div v-else>
            <!-- Ultimo commit -->
            <div v-if="ghCommit" class="info-box" style="margin-bottom: 0.6rem">
              <div style="font-size: 0.75rem; color: var(--mut); margin-bottom: 0.3rem">ULTIMO COMMIT</div>
              <div class="texto-09" style="font-weight: 700; margin-bottom: 0.2rem">{{ ghCommit.msg }}</div>
              <div style="font-size: 0.75rem; color: var(--mut)">{{ ghCommit.hash }} · {{ ghCommit.date }}</div>
            </div>

            <!-- Workflows recientes -->
            <div v-if="ghRuns.length" style="margin-bottom: 0.6rem">
              <div style="font-size: 0.75rem; color: var(--mut); margin-bottom: 0.4rem">WORKFLOWS RECIENTES</div>
              <div
                v-for="r in ghRuns"
                :key="r.id"
                style="
                  display: flex;
                  justify-content: space-between;
                  align-items: center;
                  padding: 0.4rem 0.6rem;
                  border: 1px solid var(--brd);
                  border-radius: 8px;
                  margin-bottom: 0.3rem;
                  font-size: 0.75rem;
                "
              >
                <div style="flex: 1; overflow: hidden">
                  <div style="font-weight: 600; text-overflow: ellipsis; white-space: nowrap; overflow: hidden">
                    {{ r.name }}
                  </div>
                  <div style="color: var(--mut); font-size: 0.75rem">{{ r.date }}</div>
                </div>
                <span :class="'status-badge status-' + r.status">{{ r.statusLabel }}</span>
              </div>
            </div>

            <div v-if="ghLoading" style="text-align: center; font-size: 0.75rem; color: var(--mut); padding: 0.5rem">
              Cargando...
            </div>
          </div>

          <button v-if="ghDisponible" class="btn ghost" @click="cargarGitHub" :disabled="ghLoading" style="width: 100%">
            {{ ghLoading ? 'Cargando...' : 'Refrescar GitHub' }}
          </button>
        </div>

        <!-- La sección de notificaciones se eliminó (2026-12-06): estaba
           duplicada, las notificaciones ya viven en
           Ajustes → Notificaciones y avisos. Este panel queda solo con
           la actividad de GitHub. -->
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import { computed, ref, onMounted } from 'vue';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { useUIStore } from '../stores/useUIStore';
import { toastMsg } from '../utils/toast';
import { TOAST } from '../constants';
import {
  cargarEstadoOta,
  comprobarActualizacion,
  descargaGuardada,
  descargarActualizacion,
  estadoOta,
  manifiestoGuardado,
  pausarDescarga,
  rechazarDescargaDatos,
  versionInstalada,
  volverVersionApk,
  type ManifiestoOta,
} from '../sync/ota';
import { esNativo } from '../services/platform';

defineOptions({ name: 'StatusPanel' });

// R3 P1: App.vue lo monta con v-if cuando está abierto; el prop deja
// controlarlo (y cerrarlo por Escape/click fuera) como los demás diálogos.
defineProps({
  abierto: { type: Boolean, default: true },
});

const emit = defineEmits(['close']);

/** R3 P1: reka-ui cierra con Escape/click fuera -> lo tratamos como cerrar. */
function onOpenChange(open: boolean) {
  if (!open) emit('close');
}

// Token de solo-lectura para la API de GitHub (opcional, via .env.local).
// R5 P5: es una variable de compilación (Vite la incrusta al construir);
// las compilaciones del APK y de la demo web nunca lo incluyen, así que
// en la app instalada esta sección está deshabilitada (ver ghDisponible).
const GITHUB_TOKEN = import.meta.env.VITE_GITHUB_TOKEN || '';
const GITHUB_REPO = 'Alain314159/Tienda-ultima';

/** `true` si la compilación incluye token y la sección puede consultar GitHub. */
const ghDisponible = GITHUB_TOKEN !== '';

const ui = useUIStore();
const esNativoApp = esNativo();

// GitHub
const ghLoading = ref(false);
const ghError = ref('');
const ghCommit = ref<{ msg: string; hash: string; date: string } | null>(null);
const ghRuns = ref<{ id: number; name: string; date: string; status: string; statusLabel: string }[]>([]);

// OTA
const manifiesto = ref<ManifiestoOta | null>(null);
const buscando = ref(false);
const ocupado = ref(false);
const pausado = ref(false);
const preguntarDatos = ref(false);
const mensajeOta = ref('');
const instalada = ref<{ version: string; versionCode: number } | null>(null);

const versionTexto = computed(() => {
  if (!instalada.value) return esNativoApp ? '…' : 'Web (navegador)';
  const bundle = estadoOta.value.bundleActual;
  return bundle ? `${instalada.value.version} (bundle OTA ${bundle})` : `${instalada.value.version} (APK)`;
});

const ultimaComprobacionTexto = computed(() => {
  const f = estadoOta.value.ultimaComprobacion;
  return f ? new Date(f).toLocaleString() : 'nunca';
});

const porcentaje = computed(() => {
  const p = estadoOta.value.progreso;
  if (!p || p.total <= 0) return 0;
  return Math.round((p.descargado / p.total) * 100);
});

/** `true` si se está usando un bundle OTA (no el del APK). */
const usaBundleOta = computed(() => estadoOta.value.bundleActual !== null);

function fmtMB(bytes: number): string {
  if (!bytes) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return v.toFixed(i === 0 ? 0 : 1) + ' ' + u[i];
}

onMounted(async () => {
  await cargarOta();
  await cargarGitHub();
});

async function cargarOta() {
  await cargarEstadoOta();
  instalada.value = await versionInstalada();
  manifiesto.value = await manifiestoGuardado();
  // Si quedó una descarga a medias, se ofrece reanudarla.
  const guardada = await descargaGuardada();
  if (guardada && manifiesto.value && guardada.bundleId === manifiesto.value.bundleId) {
    pausado.value = true;
    mensajeOta.value = 'Hay una descarga a medias: puedes reanudarla donde quedó.';
  }
}

async function buscarActualizaciones() {
  if (!esNativoApp) {
    mensajeOta.value = 'En el navegador la app se actualiza sola al recargar.';
    return;
  }
  buscando.value = true;
  mensajeOta.value = '';
  try {
    const c = await comprobarActualizacion({ forzar: true });
    if (c.disponible && c.manifiesto) {
      manifiesto.value = c.manifiesto;
      pausado.value = false;
      mensajeOta.value = `Hay una actualización: versión ${c.manifiesto.version}.`;
    } else if (c.motivo === 'actualizado') {
      manifiesto.value = null;
      mensajeOta.value = 'La app ya está actualizada.';
    } else if (c.motivo === 'esquema-nuevo' || c.motivo === 'apk-viejo') {
      mensajeOta.value = 'Esta actualización exige reinstalar el APK (no llega por OTA).';
    } else if (c.motivo === 'sin-internet') {
      mensajeOta.value = 'Sin internet: no se pudo comprobar.';
    } else if (c.motivo === 'manifiesto-invalido' || c.motivo === 'red') {
      mensajeOta.value = 'No se pudo comprobar (fallo de red). Inténtalo de nuevo.';
    } else {
      mensajeOta.value = 'No se pudo comprobar.';
    }
  } finally {
    buscando.value = false;
  }
}

async function descargar(permitirDatos = false) {
  if (!manifiesto.value) return;
  ocupado.value = true;
  preguntarDatos.value = false;
  mensajeOta.value = '';
  try {
    const r = await descargarActualizacion(manifiesto.value, { permitirDatos });
    if (r.ok) {
      pausado.value = false;
      mensajeOta.value = 'Actualización lista: se aplicará al reiniciar la app.';
      toastMsg('Actualización descargada: se aplicará al reiniciar');
      return;
    }
    if (r.motivo === 'necesita-permiso-datos') {
      // Con datos móviles se pregunta UNA vez por versión (decisión de Alain).
      // Se pregunta en el propio panel (no con el diálogo global, que no
      // tiene «cancelar» para guardar el rechazo).
      preguntarDatos.value = true;
      mensajeOta.value = '';
      return;
    }
    if (r.motivo === 'rechazado-datos') {
      mensajeOta.value = 'Descartada para esta versión (no se descargará con datos móviles).';
      return;
    }
    if (r.motivo === 'pausado') {
      pausado.value = true;
      mensajeOta.value = 'Descarga pausada: se reanuda donde quedó.';
      return;
    }
    if (r.motivo === 'red') {
      mensajeOta.value = 'Se cortó la conexión: la descarga quedó guardada para reanudarla.';
      toastMsg('Se cortó la conexión: la descarga quedó guardada', TOAST.WARN);
      return;
    }
    if (r.motivo === 'verificacion') {
      mensajeOta.value = 'La actualización no pasó la verificación y se descartó.';
      toastMsg('La actualización no pasó la verificación', TOAST.BAD);
      return;
    }
    mensajeOta.value = 'No se pudo descargar la actualización.';
  } finally {
    ocupado.value = false;
  }
}

async function reanudar() {
  if (!manifiesto.value) return;
  pausado.value = false;
  await descargar(false);
}

/** El usuario dijo que no a descargar con datos: queda guardado para esta versión. */
async function rechazarDatos() {
  if (!manifiesto.value) return;
  preguntarDatos.value = false;
  await rechazarDescargaDatos(manifiesto.value.version);
  mensajeOta.value = 'No se descargará con datos móviles (esta versión). Con WiFi descarga sola.';
}

function pausar() {
  pausarDescarga();
  pausado.value = true;
}

async function volverApk() {
  ui.confirmar({
    titulo: 'Volver a la versión del APK',
    msg: 'Se olvidará la actualización OTA y la app volverá a la versión instalada con el APK al reiniciar. ¿Seguro?',
    onOk: async () => {
      ocupado.value = true;
      try {
        if (await volverVersionApk()) {
          manifiesto.value = null;
          pausado.value = false;
          mensajeOta.value = 'Se volverá a la versión del APK al reiniciar la app.';
          toastMsg('Se volverá a la versión del APK al reiniciar');
        } else {
          mensajeOta.value = 'No se pudo volver a la versión del APK.';
        }
      } finally {
        ocupado.value = false;
      }
    },
  });
}

// ==========================================
// GITHUB
// ==========================================
interface GhWorkflowRun {
  id: number;
  name: string;
  head_branch?: string | null;
  created_at: string;
  status: string;
  conclusion: string | null;
}

async function cargarGitHub() {
  // R5 P5: sin token no se pide nada (antes ponía un error rojo y el
  // botón de refrescar no hacía nada útil).
  if (!ghDisponible) return;
  ghLoading.value = true;
  ghError.value = '';
  try {
    const headers = {
      Authorization: 'token ' + GITHUB_TOKEN,
      Accept: 'application/vnd.github+json',
    };

    // Commits
    const r1 = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/commits?per_page=1`, { headers });
    if (!r1.ok) throw new Error('GitHub commits: HTTP ' + r1.status);
    const commits = await r1.json();
    if (commits[0]) {
      ghCommit.value = {
        msg: commits[0].commit.message.split('\n')[0].slice(0, 80),
        hash: commits[0].sha.slice(0, 7),
        date: new Date(commits[0].commit.author.date).toLocaleString(),
      };
    }

    // Workflows
    const r2 = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/actions/runs?per_page=5`, { headers });
    if (!r2.ok) throw new Error('GitHub runs: HTTP ' + r2.status);
    const runs = await r2.json();
    ghRuns.value = (runs.workflow_runs || []).map((r: GhWorkflowRun) => ({
      id: r.id,
      name: r.name + ' · ' + (r.head_branch || ''),
      date: new Date(r.created_at).toLocaleString(),
      status: statusDeRun(r),
      statusLabel: labelDeRun(r),
    }));
  } catch (e) {
    ghError.value = e instanceof Error ? e.message : String(e);
  } finally {
    ghLoading.value = false;
  }
}

function statusDeRun(r: GhWorkflowRun) {
  if (r.status === 'in_progress' || r.status === 'queued') return 'run';
  if (r.conclusion === 'success') return 'ok';
  if (r.conclusion === 'failure') return 'bad';
  return 'warn';
}

function labelDeRun(r: GhWorkflowRun) {
  if (r.status === 'in_progress') return 'corriendo';
  if (r.status === 'queued') return 'en cola';
  if (r.conclusion === 'success') return 'OK';
  if (r.conclusion === 'failure') return 'fallo';
  return r.conclusion || r.status;
}
</script>

<style scoped>
.status-section {
  padding: 1rem 0;
  border-bottom: 1px solid var(--brd);
}

.status-section:last-child {
  border-bottom: none;
}

.status-section-title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.85rem;
  font-weight: 700;
  margin-bottom: 0.7rem;
}

.status-row {
  display: flex;
  justify-content: space-between;
  padding: 0.3rem 0;
  font-size: 0.78rem;
  border-bottom: 1px solid var(--brd);
}

.status-row:last-child {
  border-bottom: none;
}

.status-row > span {
  color: var(--mut);
}

.status-badge {
  padding: 0.15rem 0.5rem;
  border-radius: 6px;
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  white-space: nowrap;
}

.status-ok {
  background: rgb(34 197 94 / 15%);
  color: var(--ok-txt);
}

.status-bad {
  background: rgb(239 68 68 / 15%);
  color: var(--bad-txt);
}

.status-run {
  background: rgb(245 158 11 / 15%);
  color: var(--warn-txt);
}

.status-warn {
  background: rgb(100 116 139 / 15%);
  color: var(--mut);
}
</style>
