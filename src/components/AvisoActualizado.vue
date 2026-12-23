<template>
  <!-- Aviso de una sola vez tras aplicar una actualización OTA
       (añadido oleada 2): claro, sin jerga, y queda hasta tocar
       «Entendido» (el pendiente vive en el estado OTA persistente). -->
  <div v-if="version" class="banner upd no-print" role="group" aria-label="App actualizada">
    <span>Actualizado a la versión {{ version }}</span>
    <button type="button" class="banner-btn" @click="$emit('entendido')">Entendido</button>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'AvisoActualizado' });
defineProps<{ version: string | null }>();
defineEmits(['entendido']);
</script>
