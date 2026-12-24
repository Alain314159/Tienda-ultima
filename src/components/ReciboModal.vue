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
          Recibo listo para compartir por WhatsApp o copiar como texto.
        </DialogDescription>

        <pre class="recibo-texto">{{ textoRecibo }}</pre>

        <button class="btn pri" @click="compartirRecibo">
          <icon name="share" :size="16" color="#fff"></icon> Compartir por WhatsApp
        </button>
        <button class="btn ghost" @click="copiarRecibo">
          <icon name="file" :size="16" :color="mutColor"></icon> Copiar texto
        </button>
        <button
          v-if="ui.deshacerVentaRecibo && !esAbono"
          class="btn ghost"
          :disabled="deshaciendo"
          @click="deshacerVenta"
        >
          Deshacer venta
        </button>
        <button class="btn ghost u-50435ff2" @click="cerrarRecibo">Cerrar</button>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { useRecibo } from '../composables/useRecibo';
import { esReciboAbono } from '../utils/recibo';

defineOptions({ name: 'ReciboModal' });

const configStore = useConfigStore();
const ui = useUIStore();
const { textoRecibo, cerrarRecibo, compartirRecibo, copiarRecibo } = useRecibo();

/** R3 P1: reka-ui cierra con Escape/click fuera -> mismo camino que Cerrar. */
function onOpenChange(open: boolean) {
  if (!open) cerrarRecibo();
}

const deshaciendo = ref(false);
/** Deshacer el cobro recién hecho desde el recibo (oleada 1): mismas
 * guardas que el toast (PIN si activo, carrito solo si vacío). */
function deshacerVenta() {
  if (deshaciendo.value || !ui.deshacerVentaRecibo) return;
  deshaciendo.value = true;
  ui.deshacerVentaRecibo();
  // Si el PIN se cancela, el botón vuelve: la guarda real contra el
  // doble toque vive en useCobro (prompt activo / ya deshaciendo).
  setTimeout(() => {
    deshaciendo.value = false;
  }, 800);
}

/** El recibo que se muestra es de un abono (no de una venta). */
const esAbono = computed(() => !!ui.reciboDatos && esReciboAbono(ui.reciboDatos));

const mutColor = computed(() => (configStore.temaEfectivo === 'dark' ? '#94a3b8' : '#6b7280'));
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
