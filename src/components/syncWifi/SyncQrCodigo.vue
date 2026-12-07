<script setup lang="ts">
/**
 * Muestra un código de enlace como QR (SyncWifi, fases 'sala' y 'codigo').
 * Dibuja el canvas al montar y cada vez que cambia el código; si el código
 * no cabe en un QR, avisa que se copie y se pegue en su lugar.
 */
import { onMounted, ref, watch } from 'vue';
import { qrACanvas, ERROR_QR_VENDOR } from '../../sync/qr';

const props = defineProps<{ codigo: string }>();

const lienzoQr = ref<HTMLCanvasElement | null>(null);
const codigoDibujado = ref(false);
/** W-P4: el vendor de QR no cargó (la primera vez necesita internet). */
const vendorNoDisponible = ref(false);

async function dibujar(): Promise<void> {
  const c = lienzoQr.value;
  if (!c || !props.codigo) return;
  try {
    await qrACanvas(c, props.codigo);
    codigoDibujado.value = true;
    vendorNoDisponible.value = false;
  } catch (e) {
    codigoDibujado.value = false;
    vendorNoDisponible.value = e instanceof Error && e.message === ERROR_QR_VENDOR;
  }
}

onMounted(dibujar);
watch(() => props.codigo, dibujar);

defineExpose({ codigoDibujado });
</script>

<template>
  <canvas v-show="codigoDibujado" ref="lienzoQr" class="sync-qr" />
  <p v-if="!codigoDibujado && vendorNoDisponible" class="sync-aviso">
    El código QR necesita internet la primera vez: conéctate una vez y después funciona sin internet. Mientras tanto usa
    «Copiar código» y pégalo en el otro teléfono.
  </p>
  <p v-else-if="!codigoDibujado" class="sync-aviso">
    El código no cabe en un QR: usa «Copiar código» y pégalo en el otro teléfono.
  </p>
</template>

<style scoped>
.sync-qr {
  align-self: center;
  width: min(78vw, 320px);
  height: min(78vw, 320px);
  background: #fff;
  border-radius: var(--r-sm);
}

.sync-aviso {
  margin: 0;
  font-size: 0.95rem;
  line-height: 1.5;
  color: var(--bad-txt);
}
</style>
