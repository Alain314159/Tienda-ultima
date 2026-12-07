<template>
  <div class="modal no-print" @click.self="$emit('close')">
    <div class="modal-box" style="max-width: 560px; max-height: 85vh; overflow-y: auto">
      <div class="modal-title" style="display: flex; justify-content: space-between; align-items: center">
        <span><icon name="alert" :size="18" :color="mutColor"></icon> Actualizaciones de la app</span>
        <button class="link-btn" @click="$emit('close')" style="font-size: 1.2rem; padding: 0 0.5rem">×</button>
      </div>

      <!-- SECCION 2: GITHUB                                -->
      <!-- ================================================ -->
      <div class="status-section">
        <div class="status-section-title">
          <icon name="file" :size="16" :color="'#6e40c9'"></icon>
          Actividad en GitHub
        </div>

        <div v-if="ghError" class="info-box" style="background: rgb(239 68 68 / 10%); border-color: var(--bad)">
          <b style="color: var(--bad); font-size: 0.8rem">Error: {{ ghError }}</b>
        </div>

        <div v-else>
          <!-- Ultimo commit -->
          <div v-if="ghCommit" class="info-box" style="margin-bottom: 0.6rem">
            <div style="font-size: 0.7rem; color: var(--mut); margin-bottom: 0.3rem">ULTIMO COMMIT</div>
            <div style="font-weight: 700; font-size: 0.85rem; margin-bottom: 0.2rem">{{ ghCommit.msg }}</div>
            <div style="font-size: 0.72rem; color: var(--mut)">{{ ghCommit.hash }} · {{ ghCommit.date }}</div>
          </div>

          <!-- Workflows recientes -->
          <div v-if="ghRuns.length" style="margin-bottom: 0.6rem">
            <div style="font-size: 0.7rem; color: var(--mut); margin-bottom: 0.4rem">WORKFLOWS RECIENTES</div>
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
                <div style="color: var(--mut); font-size: 0.68rem">{{ r.date }}</div>
              </div>
              <span :class="'status-badge status-' + r.status">{{ r.statusLabel }}</span>
            </div>
          </div>

          <div v-if="ghLoading" style="text-align: center; font-size: 0.75rem; color: var(--mut); padding: 0.5rem">
            Cargando...
          </div>
        </div>

        <button class="btn ghost" @click="cargarGitHub" :disabled="ghLoading" style="width: 100%">
          {{ ghLoading ? 'Cargando...' : 'Refrescar GitHub' }}
        </button>
      </div>

      <!-- La sección de notificaciones se eliminó (2026-12-06): estaba
           duplicada, las notificaciones ya viven en
           Ajustes → Notificaciones y avisos. Este panel queda solo con
           la actividad de GitHub. -->
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';

defineOptions({ name: 'StatusPanel' });

defineEmits(['close']);

// Token de solo-lectura para la API de GitHub (opcional, via .env.local)
const GITHUB_TOKEN = import.meta.env.VITE_GITHUB_TOKEN || '';
const GITHUB_REPO = 'Alain314159/Tienda-ultima';

// GitHub
const ghLoading = ref(false);
const ghError = ref('');
const ghCommit = ref<{ msg: string; hash: string; date: string } | null>(null);
const ghRuns = ref<{ id: number; name: string; date: string; status: string; statusLabel: string }[]>([]);

const mutColor = computed(
  () => getComputedStyle(document.documentElement).getPropertyValue('--mut').trim() || '#64748B'
);

onMounted(async () => {
  await cargarGitHub();
});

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
  ghLoading.value = true;
  ghError.value = '';
  try {
    if (!GITHUB_TOKEN) {
      ghError.value = 'Token de GitHub no configurado';
      return;
    }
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
  font-size: 0.65rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  white-space: nowrap;
}

.status-ok {
  background: rgb(34 197 94 / 15%);
  color: var(--ok);
}

.status-bad {
  background: rgb(239 68 68 / 15%);
  color: var(--bad);
}

.status-run {
  background: rgb(245 158 11 / 15%);
  color: var(--warn);
}

.status-warn {
  background: rgb(100 116 139 / 15%);
  color: var(--mut);
}
</style>
