<template>
  <section v-if="sec === 'reportes'" class="fade-up">
    <!-- ARQUEO DE CAJA (restaurado: la notificación diaria existía pero la UI
         se perdió al eliminar la vista Caja) -->
    <div class="card" id="ref-arqueo">
      <h2 class="card-title">
        <icon name="dollar" :size="18" :color="sec === 'reportes' ? '#2196F3' : mutColor"></icon> Arqueo de Caja
      </h2>
      <div class="row">
        <span>Caja según sistema</span>
        <b>{{ fmt(cajaStore.saldoCaja) }}</b>
      </div>
      <div class="grid2" style="margin-top: 0.4rem">
        <div>
          <label class="fld-label" for="arqueo-fisico">Contado físico en caja</label>
          <input
            id="arqueo-fisico"
            v-model="arqueoForm.fisico"
            type="text"
            inputmode="decimal"
            placeholder="Contado físico en caja"
          />
        </div>
        <div>
          <label class="fld-label" for="arqueo-nota">Nota (opcional)</label>
          <input
            id="arqueo-nota"
            v-model="arqueoForm.nota"
            type="text"
            placeholder="Nota (opcional)"
            maxlength="80"
            autocorrect="on"
            autocapitalize="sentences"
          />
        </div>
      </div>
      <div v-if="arqueoDiff !== null" class="row" style="margin-top: 0.4rem">
        <span>Diferencia (físico − sistema)</span>
        <b :class="Math.abs(arqueoDiff) < 0.01 ? 'pos' : 'neg'">
          {{
            Math.abs(arqueoDiff) < 0.01
              ? 'Cuadra ✓'
              : (arqueoDiff > 0 ? 'Sobra ' : 'Falta ') + fmt(Math.abs(arqueoDiff))
          }}
        </b>
      </div>
      <button class="btn pri" style="margin-top: 0.5rem" @click="hacerArqueoUI" :disabled="guardandoArqueo">
        {{ guardandoArqueo ? 'Registrando…' : 'Registrar arqueo' }}
      </button>
      <div v-if="cargandoArqueos" class="det" style="margin-top: 0.6rem">Cargando arqueos…</div>
      <div v-if="cajaStore.arqueosOrdenados.length" style="margin-top: 0.6rem">
        <h3 class="card-title" style="margin-top: 0"><icon name="list" :size="16"></icon> Últimos arqueos</h3>
        <div v-for="a in cajaStore.arqueosOrdenados.slice(0, 5)" :key="a.id" class="item">
          <div style="display: flex; justify-content: space-between; gap: 0.5rem; align-items: center">
            <div>
              <div class="det">{{ fmtFH(a.fecha) }} · sistema {{ fmt(a.cajaSistema) }}</div>
              <div class="det" style="font-size: 0.7rem">
                físico {{ fmt(a.cajaFisica) }}<span v-if="a.nota"> · {{ a.nota }}</span>
              </div>
            </div>
            <b :class="Math.abs(n(a.faltanteSobrante)) < 0.01 ? 'pos' : 'neg'">{{
              Math.abs(n(a.faltanteSobrante)) < 0.01 ? '✓' : fmt(a.faltanteSobrante)
            }}</b>
          </div>
        </div>
      </div>
    </div>

    <!-- CUADRE POR TURNO: solo si el interruptor está encendido en Ajustes >
         Ventas (cfg.turnosActivos, apagado por defecto). -->
    <PanelTurno v-if="cfg.turnosActivos" @ver-cuadre="verCuadreTurno" />

    <!-- Cerrar Período -->
    <div class="card">
      <h2 class="card-title">
        <icon name="calendar" :size="18" :color="sec === 'reportes' ? '#2196F3' : mutColor"></icon> Cerrar Período
      </h2>
      <div
        v-if="cfg.turnosActivos && turnosStore.turnoAbierto"
        class="info-box"
        style="margin-bottom: 0.6rem; background: rgb(245 158 11 / 12%); border-color: var(--warn)"
      >
        Hay un turno abierto ({{ turnosStore.turnoAbierto.vendedor || 'sin nombre' }}): ciérralo antes para que su
        cuadre quede en el historial del período.
      </div>
      <div class="info-box" style="margin-bottom: 0.6rem">
        Al cerrar, los contadores del inicio se reinician. El historial se conserva y la ganancia se acumula.
      </div>
      <div style="font-size: 0.82rem; color: var(--mut); margin-bottom: 0.5rem">
        Período actual: desde {{ fmtFecha(cfg.periodoInicio) }}
      </div>
      <div class="grid2" style="margin-bottom: 0.5rem">
        <div>
          <span class="det">Ventas</span>
          <div style="font-weight: 800">{{ fmt(ventasStore.ventasPeriodo) }}</div>
        </div>
        <div>
          <span class="det">Compras</span>
          <div style="font-weight: 800" class="neg">{{ fmt(cierresStore.comprasPeriodo) }}</div>
        </div>
      </div>
      <div style="font-size: 0.9rem; font-weight: 800; margin-bottom: 0.6rem">
        Ganancia:
        <span :class="gananciaNetaPeriodo >= 0 ? 'pos' : 'neg'">{{ fmt(cierresStore.gananciaNetaPeriodo) }}</span>
      </div>
      <button class="btn warn" @click="cerrarPeriodo()" :disabled="cerrandoPeriodo">
        <icon name="calendar" :size="16" color="#fff"></icon>
        {{ cerrandoPeriodo ? 'Cerrando…' : 'Cerrar Período y Empezar Nuevo' }}
      </button>
    </div>

    <!-- Historial de Cierres -->
    <div class="card">
      <h2 class="card-title">
        <icon name="list" :size="18" :color="sec === 'reportes' ? '#2196F3' : mutColor"></icon> Historial de Cierres
      </h2>
      <div v-if="cierres.length === 0" class="empty">Sin cierres</div>
      <div
        v-for="c in cierresStore.cierresOrdenados"
        :key="c.id"
        class="item"
        style="flex-direction: column; align-items: stretch; gap: 0.3rem"
      >
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem">
          <div class="nm">{{ c.periodo }}</div>
          <b :class="c.ganancia >= 0 ? 'pos' : 'neg'">{{ fmt(c.ganancia) }}</b>
        </div>
        <div class="det" style="font-size: 0.72rem">
          Cerrado {{ fmtFecha(c.fechaCierre || c.fecha || '') }}
          <span v-if="c.numVentas !== undefined"> · {{ c.numVentas }} venta(s)</span>
        </div>
        <div
          v-if="c.cogs !== undefined"
          style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.2rem; font-size: 0.7rem; margin-top: 0.2rem"
        >
          <div style="color: var(--mut)">
            Ventas: <b class="pos">{{ fmt(c.ventas) }}</b>
          </div>
          <div style="color: var(--mut)">
            COGS: <b class="neg">-{{ fmt(c.cogs) }}</b>
          </div>
          <div style="color: var(--mut)">
            Gastos: <b class="neg">-{{ fmt(c.gastos) }}</b>
          </div>
          <div style="color: var(--mut)">
            Mermas: <b class="neg">-{{ fmt(c.mermas) }}</b>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { n, m } from '../utils/numero';
import { fmt, fmtFecha, fmtFH } from '../utils/formato';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { useConfigStore } from '../stores/useConfigStore';
import { useVentasStore } from '../stores/useVentasStore';
import { useCierresStore } from '../stores/useCierresStore';
import { useTurnosStore } from '../stores/useTurnosStore';
import type { Turno } from '../types';
import PanelTurno from '../components/PanelTurno.vue';
import { useCajaStore } from '../stores/useCajaStore';
import { useUIStore } from '../stores/useUIStore';

const router = useRouter();
const configStore = useConfigStore();
const ui = useUIStore();
const ventasStore = useVentasStore();
const cierresStore = useCierresStore();
const turnosStore = useTurnosStore();
const cajaStore = useCajaStore();

const sec = 'reportes';
const cfg = configStore.cfg;
const mutColor = computed(() => (configStore.tema === 'dark' ? '#94a3b8' : '#6b7280'));

// ===== CIERRES =====
const cierres = computed(() => cierresStore.cierres);
const gananciaNetaPeriodo = computed(() => cierresStore.gananciaNetaPeriodo);

const cerrandoPeriodo = ref(false);
const cargandoArqueos = ref(false);

function cerrarPeriodo() {
  // Acción irreversible (reinicia contadores del período): confirmar como
  // el resto de operaciones destructivas de la app. M7 (lote C2): con un
  // turno abierto el diálogo lo dice explícito —ese «sí» ES la
  // confirmación que el store exige (turnoAbiertoConfirmado)— y sin
  // turno no se pasa el flag.
  const turnoAbierto = turnosStore.turnoAbierto;
  const msgTurno = turnoAbierto
    ? '\n\n⚠ Hay un turno abierto (' +
      (turnoAbierto.vendedor || 'sin nombre') +
      '): su cuadre quedará fuera del historial de este período. Ciérralo primero si quieres que entre.'
    : '';
  ui.confirmar({
    titulo: 'Cerrar período',
    msg:
      'Se acumulará la ganancia del período y los contadores empezarán de cero. El historial se conserva. ¿Continuar?' +
      msgTurno,
    onOk: async () => {
      if (cerrandoPeriodo.value) return;
      cerrandoPeriodo.value = true;
      try {
        await cierresStore.cerrarPeriodo({ turnoAbiertoConfirmado: !!turnoAbierto });
      } catch (e) {
        toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
      } finally {
        cerrandoPeriodo.value = false;
      }
    },
  });
}

// ===== ARQUEO DE CAJA =====
const arqueoForm = ref({ fisico: '', nota: '' });
const guardandoArqueo = ref(false);
const arqueoDiff = computed(() => {
  const f = n(arqueoForm.value.fisico);
  if (arqueoForm.value.fisico.trim() === '' || isNaN(f)) return null;
  return m(f - cajaStore.saldoCaja);
});

function hacerArqueoUI() {
  const f = n(arqueoForm.value.fisico);
  if (arqueoForm.value.fisico.trim() === '' || isNaN(f) || !isFinite(f) || f < 0) {
    return toastMsg('Ingresa el efectivo contado', TOAST.BAD);
  }
  const diff = m(f - cajaStore.saldoCaja);
  const msg =
    Math.abs(diff) < 0.01
      ? 'El conteo cuadra con el saldo del sistema (' + fmt(cajaStore.saldoCaja) + ').'
      : diff > 0
        ? 'El conteo SOBRA ' + fmt(diff) + ' respecto al sistema. Se registrará como ingreso.'
        : 'El conteo FALTA ' + fmt(Math.abs(diff)) + ' respecto al sistema. Se registrará como egreso.';
  ui.confirmar({
    titulo: 'Registrar arqueo',
    msg: msg + '\n\n¿Confirmar?',
    onOk: async () => {
      if (guardandoArqueo.value) return;
      guardandoArqueo.value = true;
      try {
        await cajaStore.hacerArqueo(f, diff, arqueoForm.value.nota.trim());
        arqueoForm.value = { fisico: '', nota: '' };
        toastMsg('Arqueo registrado');
      } catch (e) {
        toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
      } finally {
        guardandoArqueo.value = false;
      }
    },
  });
}

onMounted(async () => {
  // Carga perezosa (4.8): `arqueos` no se carga al arrancar (solo esta vista
  // y el aviso de arqueo la usan); se asegura al entrar.
  cargandoArqueos.value = true;
  try {
    await cajaStore.asegurarArqueos();
  } catch (e) {
    console.warn('reportes: arqueos', e);
  } finally {
    cargandoArqueos.value = false;
  }
});

/**
 * Cuadre de un turno cerrado (HITO 2): el cuadre y el Libro Diario
 * viven ahora en Resúmenes; desde aquí solo se navega allí con el
 * turno en la query (?turno=<id>) y ResumenesView genera su cuadre
 * con las mismas reglas (ventas no anuladas, COGS FIFO, gastos y
 * mermas del rango). El reparto fino de turnos es del Hito 3.
 */
function verCuadreTurno(t: Turno) {
  router.push({ name: 'resumenes', query: { turno: t.id } });
}
</script>
