<template>
  <div class="card">
    <h2 class="card-title"><icon name="calendar" :size="18" :color="mutColor"></icon> Cuadre por Turno</h2>

    <!-- SIN TURNO ABIERTO: formulario de apertura -->
    <div v-if="!turnosStore.turnoAbierto">
      <div class="info-box u-88ed4cc0">
        Abre el turno con el efectivo que hay en caja. Al cerrarlo verás las ventas del turno, lo que debería haber y la
        diferencia con lo contado.
      </div>
      <div class="grid2 u-3860e58b">
        <div>
          <label class="fld-label" for="turno-inicial">Efectivo inicial en caja</label>
          <input
            id="turno-inicial"
            v-model="aperturaForm.inicial"
            type="text"
            inputmode="decimal"
            placeholder="Efectivo inicial"
            autocomplete="off"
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
      <button class="btn pri u-fc215b96" @click="abrirTurnoUI" :disabled="procesando">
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
      <div class="grid2 u-3860e58b">
        <div>
          <label class="fld-label" for="turno-contado">Efectivo contado al cerrar</label>
          <input
            id="turno-contado"
            v-model="cierreForm.contado"
            type="text"
            inputmode="decimal"
            placeholder="Efectivo contado"
            autocomplete="off"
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
      <div v-if="diferenciaCierre !== null" class="row u-3860e58b">
        <span>Diferencia (contado − esperado)</span>
        <b :class="Math.abs(diferenciaCierre) < 0.01 ? 'pos' : 'neg'">
          {{
            Math.abs(diferenciaCierre) < 0.01
              ? 'Cuadra ✓'
              : (diferenciaCierre > 0 ? 'Sobra ' : 'Falta ') + fmt(Math.abs(diferenciaCierre))
          }}
        </b>
      </div>
      <button class="btn warn u-fc215b96" @click="cerrarTurnoUI" :disabled="procesando">
        {{ procesando ? 'Cerrando…' : 'Cerrar turno' }}
      </button>
      <div class="det u-3860e58b">
        El cierre solo guarda el registro: no mueve la caja ni genera asientos. Si la diferencia hay que ajustarla, se
        hace con un arqueo.
      </div>
    </div>

    <!-- HISTORIAL DE TURNOS CERRADOS (solo modo completo, en Turnos y empleados) -->
    <div class="u-7f03210f" v-if="!compact && turnosStore.turnosCerrados.length">
      <h3 class="card-title u-ec0f7ffa"><icon name="list" :size="16"></icon> Turnos cerrados</h3>
      <div v-for="t in turnosStore.turnosCerrados.slice(0, 6)" :key="t.id" class="item u-9bda1490">
        <div class="u-bc650798 hist-cabecera-acciones">
          <div>
            <div class="nm">{{ t.vendedor ? t.vendedor + ' · ' : '' }}{{ fmtFH(t.fechaApertura) }}</div>
            <div class="det u-3921effe">
              Ventas {{ fmt(t.ventas) }} ({{ t.numVentas }}) · esperado {{ fmt(t.efectivoEsperado) }} · contado
              {{ fmt(t.efectivoContado) }}<span v-if="t.nota"> · {{ t.nota }}</span>
            </div>
          </div>
          <b :class="Math.abs(n(t.diferencia)) < 0.01 ? 'pos' : 'neg'">{{
            Math.abs(n(t.diferencia)) < 0.01 ? '✓' : fmt(t.diferencia)
          }}</b>
          <div class="hist-acciones">
            <button
              class="hist-icon-btn"
              title="Ver cuadre"
              :aria-label="'Ver cuadre del turno del ' + fmtFH(t.fechaApertura)"
              @click="$emit('verCuadre', t)"
            >
              <icon name="eye" :size="18"></icon>
            </button>
          </div>
        </div>
        <!-- Desglose del esperado (E4): solo las partidas que movieron dinero. -->
        <div
          v-if="t.abonos || t.aportes || t.gastosCaja || t.retiros || t.movIngresos || t.movEgresos"
          class="det u-3921effe"
        >
          <span v-if="t.abonos">Abonos +{{ fmt(t.abonos) }}</span>
          <span v-if="t.aportes"> · Aportes +{{ fmt(t.aportes) }}</span>
          <span v-if="t.movIngresos"> · Otros ing. +{{ fmt(t.movIngresos) }}</span>
          <span v-if="t.gastosCaja"> · Gastos −{{ fmt(t.gastosCaja) }}</span>
          <span v-if="t.retiros"> · Retiros −{{ fmt(t.retiros) }}</span>
          <span v-if="t.movEgresos"> · Otros egr. −{{ fmt(t.movEgresos) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { mostrarError } from '../utils/errorClaro';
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

const mutColor = computed(() => (configStore.temaEfectivo === 'dark' ? '#94a3b8' : '#6b7280'));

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
    mostrarError(e, { contexto: 'No se pudo abrir el turno' });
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
        mostrarError(e, { contexto: 'No se pudo cerrar el turno' });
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
