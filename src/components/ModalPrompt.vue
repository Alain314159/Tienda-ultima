<template>
  <DialogRoot :open="activo" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="modal no-print" />
      <DialogContent class="modal-box">
        <DialogTitle class="modal-title">{{ titulo }}</DialogTitle>
        <DialogDescription class="u-1e688bdc" as="p">
          {{ msg }}
        </DialogDescription>
        <!-- Frente 1: el teclado lo decide el modo explícito que pide
             quien pregunta (pin|clave|texto|nombre|confirmar), nunca el
             título ni el type=password: inferir numérico desde password
             bloquearía la contraseña de cifrado libre. -->
        <label class="fld-label" for="modal-prompt-input">{{ titulo }}</label>
        <input
          id="modal-prompt-input"
          :value="value"
          @input="$emit('update:value', ($event.target as HTMLInputElement).value)"
          :type="type || 'text'"
          :placeholder="placeholder"
          :inputmode="modo === 'pin' ? 'numeric' : undefined"
          :autocomplete="type === 'password' ? 'current-password' : undefined"
          :autocorrect="modo === 'texto' || modo === 'nombre' ? 'on' : 'off'"
          :autocapitalize="capitalizacion"
          :spellcheck="modo === 'texto' || modo === 'nombre' ? undefined : 'false'"
          @keyup.enter="$emit('ok', value)"
          autofocus
        />
        <!-- Opciones sugeridas (preguntar({ opciones })): tocar una rellena
             el campo; el campo libre sigue existiendo y se puede editar. -->
        <div class="u-90217a25" v-if="opciones && opciones.length">
          <button
            v-for="op in opciones"
            :key="op"
            type="button"
            class="btn ghost u-b61023eb"
            @click="$emit('update:value', op)"
          >
            {{ op }}
          </button>
        </div>
        <div class="grid2 u-fc215b96">
          <button class="btn ok" @click="$emit('ok', value)">
            <icon name="check" :size="16" color="#fff"></icon> Aceptar
          </button>
          <button class="btn ghost" @click="$emit('cancelar')"><icon name="x" :size="16"></icon> Cancelar</button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import { computed, type PropType } from 'vue';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';

const props = defineProps({
  activo: Boolean,
  titulo: { type: String, default: '' },
  msg: { type: String, default: '' },
  placeholder: { type: String, default: '' },
  type: { type: String, default: 'text' },
  value: { type: String, default: '' },
  opciones: { type: Array as PropType<string[]>, default: () => [] },
  /** Teclado explícito: pin|clave|texto|nombre|confirmar (frente 1). */
  modo: { type: String, default: 'texto' },
});

const emit = defineEmits(['update:value', 'ok', 'cancelar']);

const capitalizacion = computed(() => {
  if (props.modo === 'confirmar') return 'characters';
  if (props.modo === 'nombre') return 'words';
  if (props.modo === 'texto') return 'sentences';
  return 'off'; // pin y clave
});

function onOpenChange(open: boolean) {
  if (!open) emit('cancelar');
}
</script>
