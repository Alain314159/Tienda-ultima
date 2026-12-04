<script setup lang="ts">
/**
 * Barra de progreso de la sincronización (SyncWifi, fase 'sincronizando').
 */
import { computed } from 'vue';
import type { ProgresoSync } from '../../sync/enlace';

const props = defineProps<{ progreso: ProgresoSync }>();

const porcentaje = computed(() => {
  const p = props.progreso;
  const total = p.porEnviar + p.porRecibir || 1;
  return Math.round(((p.enviadas + p.recibidas) / total) * 100);
});

const textoProgreso = computed(() => {
  const p = props.progreso;
  if (p.fase === 'conectando') return 'Conectando con el otro teléfono…';
  if (p.fase === 'preparando') return 'Preparando los datos…';
  return `Enviados ${p.enviadas} de ${p.porEnviar} · Recibidos ${p.recibidas} de ${p.porRecibir}`;
});
</script>

<template>
  <p class="sync-estado">{{ textoProgreso }}</p>
  <div class="sync-barra"><div class="sync-barra-lleno" :style="{ width: porcentaje + '%' }" /></div>
</template>

<style scoped>
.sync-estado {
  margin: 0;
  font-size: 0.95rem;
  line-height: 1.5;
}

.sync-barra {
  height: 8px;
  overflow: hidden;
  background: var(--bg-2);
  border-radius: 999px;
}

.sync-barra-lleno {
  height: 100%;
  background: var(--ok);
  transition: width var(--tr);
}
</style>
