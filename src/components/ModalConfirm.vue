<template>
  <AlertDialogRoot :open="activo" @update:open="onOpenChange">
    <AlertDialogPortal>
      <AlertDialogOverlay class="modal no-print" />
      <AlertDialogContent class="modal-box">
        <AlertDialogTitle class="modal-title">{{ titulo }}</AlertDialogTitle>
        <AlertDialogDescription class="u-af738129" as="p">
          {{ msg }}
        </AlertDialogDescription>
        <div class="grid2">
          <button class="btn ok" @click="$emit('ok')">{{ textoOk }}</button>
          <button class="btn ghost" @click="$emit('cancelar')">Cancelar</button>
        </div>
        <button v-if="textoExtra" class="btn bad" data-confirm-extra @click="$emit('extra')">
          {{ textoExtra }}
        </button>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>

<script setup lang="ts">
import {
  AlertDialogRoot,
  AlertDialogPortal,
  AlertDialogOverlay,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
} from 'reka-ui';

defineProps({
  activo: Boolean,
  titulo: { type: String, default: '' },
  msg: { type: String, default: '' },
  textoOk: { type: String, default: 'Confirmar' },
  textoExtra: { type: String, default: '' },
});

const emit = defineEmits(['ok', 'cancelar', 'extra']);

// reka-ui cierra el dialogo con Escape/click-fuera -> lo tratamos como cancelar
function onOpenChange(open: boolean) {
  if (!open) emit('cancelar');
}
</script>
