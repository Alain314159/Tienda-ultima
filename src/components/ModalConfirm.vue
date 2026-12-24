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
          <button :class="'btn ' + tono" data-confirm-ok @click="$emit('ok')">
            <icon v-if="tono === 'bad'" name="trash" :size="16" color="#fff"></icon>
            <icon v-else-if="tono === 'warn'" name="alert" :size="16" color="#fff"></icon>
            <icon v-else name="check" :size="16" color="#fff"></icon>
            {{ textoOk }}
          </button>
          <button class="btn ghost" @click="$emit('cancelar')"><icon name="x" :size="16"></icon> Cancelar</button>
        </div>
        <button v-if="textoExtra" class="btn bad" data-confirm-extra @click="$emit('extra')">
          <icon name="trash" :size="16" color="#fff"></icon> {{ textoExtra }}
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
  // Color con significado (2026-12-23): 'bad' rojo destructivo, 'warn'
  // ámbar aviso, 'ok' verde solo positivo/cobrar, 'pri' azul el resto.
  // Antes era verde siempre, incluso «Borrar todo».
  tono: { type: String, default: 'pri' },
  textoExtra: { type: String, default: '' },
});

const emit = defineEmits(['ok', 'cancelar', 'extra']);

// reka-ui cierra el dialogo con Escape/click-fuera -> lo tratamos como cancelar
function onOpenChange(open: boolean) {
  if (!open) emit('cancelar');
}
</script>
