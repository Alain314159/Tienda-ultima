<template>
  <div class="card">
    <h2 class="card-title"><icon name="calendar" :size="18" :color="mutColor"></icon> Cuadre por Turno</h2>

    <!-- SIN TURNO ABIERTO: formulario de apertura -->
    <div v-if="!turnosStore.turnoAbierto">
      <div class="info-box" style="margin-bottom: 0.6rem">
        Abre el turno con el efectivo que hay en caja. Al cerrarlo verás las ventas del turno, lo que debería haber y la
        diferencia con lo contado.
      </div>
      <div class="grid2" style="margin-top: 0.4rem">
        <div>
          <label class="fld-label" for="turno-inicial">Efectivo inicial en caja</label>
          <input
            id="turno-inicial"
            v-model="aperturaForm.inicial"
            type="text"
            inputmode="decimal"
            placeholder="Efectivo inicial"
          />
        </div>
        <div>
          <label class="fld-label" for="turno-vendedor">Quién vende (opcional)</label>
          <input
            id="turno-vendedor"
            v-model="aperturaForm.vendedor"
            type="text"
            placeholder="Nombre del empleado"
            maxlength="40"
            autocorrect="on"
            autocapitalize="sentences"
          />
        </div>
      </div>
      <button class="btn pri" style="margin-top: 0.5rem" @click="abrirTurnoUI" :disabled="procesando">
        {{ procesando ? 'Abriendo…' : 'Abrir turno' }}
      </button>
    </div>

    <!-- TURNO ABIERTO: resumen en vivo + formulario de cierre -->
    <div v-else-if="turnosStore.resumenAbierto">
      <div class="row">
        <span>Turno abierto</span>
        <b>{{ fmtFH(turnosStore.resumenAbierto.turno.fechaApertura) }}</b>
      </div>
      <div v-if="turnosStore.resumenAbierto.turno.vendedor" class="row">
        <span>Vende</span>
        <b>{{ turnosStore.resumenAbierto.turno.vendedor }}</b>
      </div>
      <div class="row">
        <span>Efectivo inicial</span>
        <b>{{ fmt(turnosStore.resumenAbierto.turno.efectivoInicial) }}</b>
      </div>
      <div class="row">
        <span>Ventas del turno ({{ turnosStore.resumenAbierto.numVentas }})</span>
        <b class="pos">{{ fmt(turnosStore.resumenAbierto.ventas) }}</b>
      </div>
      <!-- Desglose del efectivo esperado (E4): que el cuadre se pueda
           auditar — cada fila solo aparece si movió dinero en el turno. -->
      <div v-if="turnosStore.resumenAbierto.abonos" class="row">
        <span>Abonos de fiados</span>
        <b class="pos">+{{ fmt(turnosStore.resumenAbierto.abonos) }}</b>
      </div>
      <div v-if="turnosStore.resumenAbierto.aportes" class="row">
        <span>Aportes</span>
        <b class="pos">+{{ fmt(turnosStore.resumenAbierto.aportes) }}</b>
      </div>
      <div v-if="turnosStore.resumenAbierto.movIngresos" class="row">
        <span>Otros ingresos de caja</span>
        <b class="pos">+{{ fmt(turnosStore.resumenAbierto.movIngresos) }}</b>
      </div>
      <div v-if="turnosStore.resumenAbierto.gastosCaja" class="row">
        <span>Gastos de caja</span>
        <b class="neg">-{{ fmt(turnosStore.resumenAbierto.gastosCaja) }}</b>
      </div>
      <div v-if="turnosStore.resumenAbierto.retiros" class="row">
        <span>Retiros</span>
        <b class="neg">-{{ fmt(turnosStore.resumenAbierto.retiros) }}</b>
      </div>
      <div v-if="turnosStore.resumenAbierto.movEgresos" class="row">
        <span>Otros egresos de caja</span>
        <b class="neg">-{{ fmt(turnosStore.resumenAbierto.movEgresos) }}</b>
      </div>
      <div class="row">
        <span>Efectivo esperado</span>
        <b>{{ fmt(turnosStore.resumenAbierto.efectivoEsperado) }}</b>
      </div>
      <div class="grid2" style="margin-top: 0.4rem">
        <div>
          <label class="fld-label" for="turno-contado">Efectivo contado al cerrar</label>
          <input
            id="turno-contado"
            v-model="cierreForm.contado"
            type="text"
            inputmode="decimal"
            placeholder="Efectivo contado"
          />
        </div>
        <div>
          <label class="fld-label" for="turno-nota">Nota (opcional)</label>
          <input
            id="turno-nota"
            v-model="cierreForm.nota"
            type="text"
            placeholder="Nota (opcional)"
            maxlength="80"
            autocorrect="on"
            autocapitalize="sentences"
          />
        </div>
      </div>
      <div v-if="diferenciaCierre !== null" class="row" style="margin-top: 0.4rem">
        <span>Diferencia (contado − esperado)</span>
        <b :class="Math.abs(diferenciaCierre) < 0.01 ? 'pos' : 'neg'">
          {{
            Math.abs(diferenciaCierre) < 0.01
              ? 'Cuadra ✓'
              : (diferenciaCierre > 0 ? 'Sobra ' : 'Falta ') + fmt(Math.abs(diferenciaCierre))
          }}
        </b>
      </div>
      <button class="btn warn" style="margin-top: 0.5rem" @click="cerrarTurnoUI" :disabled="procesando">
        {{ procesando ? 'Cerrando…' : 'Cerrar turno' }}
      </button>
      <div class="det" style="margin-top: 0.4rem">
        El cierre solo guarda el registro: no mueve la caja ni genera asientos. Si la diferencia hay que ajustarla, se
        hace con un arqueo.
      </div>
    </div>

    <!-- HISTORIAL DE TURNOS CERRADOS (solo modo completo, en Turnos y empleados) -->
    <div v-if="!compact && turnosStore.turnosCerrados.length" style="margin-top: 0.6rem">
      <h3 class="card-title" style="margin-top: 0"><icon name="list" :size="16"></icon> Turnos cerrados</h3>
      <div
        v-for="t in turnosStore.turnosCerrados.slice(0, 6)"
        :key="t.id"
        class="item"
        style="flex-direction: column; align-items: stretch; gap: 0.3rem"
      >
        <div style="display: flex; justify-content: space-between; gap: 0.5rem; align-items: center">
          <div>
            <div class="nm">{{ t.vendedor ? t.vendedor + ' · ' : '' }}{{ fmtFH(t.fechaApertura) }}</div>
            <div class="det" style="font-size: 0.7rem">
              Ventas {{ fmt(t.ventas) }} ({{ t.numVentas }}) · esperado {{ fmt(t.efectivoEsperado) }} · contado
              {{ fmt(t.efectivoContado) }}<span v-if="t.nota"> · {{ t.nota }}</span>
            </div>
          </div>
          <b :class="Math.abs(n(t.diferencia)) < 0.01 ? 'pos' : 'neg'">{{
            Math.abs(n(t.diferencia)) < 0.01 ? '✓' : fmt(t.diferencia)
          }}</b>
        </div>
        <!-- Desglose del esperado (E4): solo las partidas que movieron dinero. -->
        <div
          v-if="t.abonos || t.aportes || t.gastosCaja || t.retiros || t.movIngresos || t.movEgresos"
          class="det"
          style="font-size: 0.7rem"
        >
          <span v-if="t.abonos">Abonos +{{ fmt(t.abonos) }}</span>
          <span v-if="t.aportes"> · Aportes +{{ fmt(t.aportes) }}</span>
          <span v-if="t.movIngresos"> · Otros ing. +{{ fmt(t.movIngresos) }}</span>
          <span v-if="t.gastosCaja"> · Gastos −{{ fmt(t.gastosCaja) }}</span>
          <span v-if="t.retiros"> · Retiros −{{ fmt(t.retiros) }}</span>
          <span v-if="t.movEgresos"> · Otros egr. −{{ fmt(t.movEgresos) }}</span>
        </div>
        <div>
          <button class="link-btn" style="font-size: 0.75rem; padding: 0.2rem 0" @click="$emit('verCuadre', t)">
            Ver cuadre del turno
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { n, m } from '../utils/numero';
import { fmt, fmtFH } from '../utils/formato';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import type { Turno } from '../types';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { useTurnosStore } from '../stores/useTurnosStore';

defineOptions({ name: 'PanelTurno' });

defineProps({
  /** Modo compacto (Ventas en modo empleado): sin historial ni "Ver cuadre". */
  compact: { type: Boolean, default: false },
});

defineEmits<{
  (e: 'verCuadre', turno: Turno): void;
}>();

const configStore = useConfigStore();
const ui = useUIStore();
const turnosStore = useTurnosStore();

const mutColor = computed(() => (configStore.tema === 'dark' ? '#94a3b8' : '#6b7280'));

const aperturaForm = ref({ inicial: '', vendedor: '' });
const cierreForm = ref({ contado: '', nota: '' });
const procesando = ref(false);

/** Diferencia prevista al cerrar con lo contado hasta ahora. */
const diferenciaCierre = computed(() => {
  const resumen = turnosStore.resumenAbierto;
  if (!resumen) return null;
  const c = n(cierreForm.value.contado);
  if (cierreForm.value.contado.trim() === '' || isNaN(c)) return null;
  return m(c - resumen.efectivoEsperado);
});

async function abrirTurnoUI() {
  const ini = n(aperturaForm.value.inicial);
  if (aperturaForm.value.inicial.trim() === '' || isNaN(ini) || !isFinite(ini) || ini < 0) {
    return toastMsg('Ingresa el efectivo inicial en caja', TOAST.BAD);
  }
  if (procesando.value) return;
  procesando.value = true;
  try {
    await turnosStore.abrirTurno(ini, aperturaForm.value.vendedor.trim());
    aperturaForm.value = { inicial: '', vendedor: '' };
    toastMsg('Turno abierto');
  } catch (e) {
    toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
  } finally {
    procesando.value = false;
  }
}

function cerrarTurnoUI() {
  const resumen = turnosStore.resumenAbierto;
  if (!resumen) return;
  const c = n(cierreForm.value.contado);
  if (cierreForm.value.contado.trim() === '' || isNaN(c) || !isFinite(c) || c < 0) {
    return toastMsg('Ingresa el efectivo contado', TOAST.BAD);
  }
  const diff = m(c - resumen.efectivoEsperado);
  const msg =
    Math.abs(diff) < 0.01
      ? 'El conteo cuadra con lo esperado (' + fmt(resumen.efectivoEsperado) + ').'
      : diff > 0
        ? 'El conteo SOBRA ' + fmt(diff) + ' respecto a lo esperado.'
        : 'El conteo FALTA ' + fmt(Math.abs(diff)) + ' respecto a lo esperado.';
  ui.confirmar({
    titulo: 'Cerrar turno',
    msg: msg + '\n\nLa diferencia queda guardada en el turno; la caja no se mueve.',
    onOk: async () => {
      if (procesando.value) return;
      procesando.value = true;
      try {
        await turnosStore.cerrarTurno(c, cierreForm.value.nota.trim());
        cierreForm.value = { contado: '', nota: '' };
        toastMsg('Turno cerrado');
      } catch (e) {
        toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
      } finally {
        procesando.value = false;
      }
    },
  });
}

onMounted(() => {
  // Carga perezosa (4.8): `turnos` no se carga al arrancar; se asegura al
  // entrar a la vista que muestra el panel.
  void turnosStore.asegurarTurnos();
});
</script>
