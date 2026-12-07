<template>
  <div v-if="ui.reciboAbierto" class="modal no-print" @click.self="cerrarRecibo">
    <div
      class="modal-box"
      role="dialog"
      aria-modal="true"
      :aria-label="esAbono ? 'Recibo de abono' : 'Recibo de venta'"
      @click.stop
    >
      <div class="modal-title">
        <icon name="receipt" :size="20"></icon> {{ esAbono ? 'Recibo de abono' : 'Recibo de venta' }}
      </div>

      <pre class="recibo-texto">{{ textoRecibo }}</pre>

      <button class="btn pri" @click="compartirRecibo">
        <icon name="share" :size="16" color="#fff"></icon> Compartir por WhatsApp
      </button>
      <button class="btn ghost" @click="copiarRecibo">
        <icon name="file" :size="16" :color="mutColor"></icon> Copiar texto
      </button>
      <button class="btn ghost" @click="guardarPdfRecibo">
        <icon name="download" :size="16" :color="mutColor"></icon> Guardar en PDF
      </button>
      <button class="btn ghost" style="margin-bottom: 0" @click="cerrarRecibo">Cerrar</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { useRecibo } from '../composables/useRecibo';
import { esReciboAbono } from '../utils/recibo';

defineOptions({ name: 'ReciboModal' });

const configStore = useConfigStore();
const ui = useUIStore();
const { textoRecibo, cerrarRecibo, compartirRecibo, copiarRecibo, guardarPdfRecibo } = useRecibo();

/** El recibo que se muestra es de un abono (no de una venta). */
const esAbono = computed(() => !!ui.reciboDatos && esReciboAbono(ui.reciboDatos));

const mutColor = computed(() => (configStore.tema === 'dark' ? '#94a3b8' : '#6b7280'));
</script>

<style scoped>
.recibo-texto {
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 0.85rem;
  line-height: 1.5;
  background: var(--bg);
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
  padding: 0.7rem 0.8rem;
  margin: 0.5rem 0 0.8rem;
}
</style>
