<template>
  <!-- R3 P1: diálogo reka-ui (trampa de foco, Escape y retorno de foco):
       antes era un div casero con role manual. -->
  <DialogRoot :open="ui.reciboAbierto" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="modal no-print" />
      <DialogContent class="modal-box">
        <DialogTitle as="div" class="modal-title">
          <icon name="receipt" :size="20"></icon> {{ esAbono ? 'Recibo de abono' : 'Recibo de venta' }}
        </DialogTitle>
        <DialogDescription class="sr-only">
          Recibo listo para compartir por WhatsApp, copiar como texto o guardar en PDF.
        </DialogDescription>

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
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { useRecibo } from '../composables/useRecibo';
import { esReciboAbono } from '../utils/recibo';

defineOptions({ name: 'ReciboModal' });

const configStore = useConfigStore();
const ui = useUIStore();
const { textoRecibo, cerrarRecibo, compartirRecibo, copiarRecibo, guardarPdfRecibo } = useRecibo();

/** R3 P1: reka-ui cierra con Escape/click fuera -> mismo camino que Cerrar. */
function onOpenChange(open: boolean) {
  if (!open) cerrarRecibo();
}

/** El recibo que se muestra es de un abono (no de una venta). */
const esAbono = computed(() => !!ui.reciboDatos && esReciboAbono(ui.reciboDatos));

const mutColor = computed(() => (configStore.tema === 'dark' ? '#94a3b8' : '#6b7280'));
</script>

<style scoped>
.recibo-texto {
  white-space: pre-wrap;
  overflow-wrap: break-word;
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
