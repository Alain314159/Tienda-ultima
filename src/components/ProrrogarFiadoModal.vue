<template>
  <!-- PRORROGAR VENCIMIENTO (diario de fiados): dar más tiempo a un
       fiado, o ponerle fecha a uno que no tenía. Solo cambia la fecha:
       ni el saldo, ni la caja, ni el libro se tocan. -->
  <DialogRoot :open="!!fiado" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="modal no-print" />
      <DialogContent class="modal-box densidad-pantalla">
        <DialogTitle as="div" class="modal-title">
          <icon name="calendar" :size="20"></icon>
          {{ fiado?.fechaVencimiento ? 'Prorrogar vencimiento' : 'Poner fecha de vencimiento' }}
        </DialogTitle>
        <DialogDescription as="p" class="texto-09 u-42a53c7d">
          {{ fiado?.cliente }} debe <b class="u-39c5da7c">{{ fiado ? fmt(saldoPendienteDe(fiado)) : '' }}</b>
          <span v-if="fiado?.fechaVencimiento"> · vence el {{ fechaCorta(fiado.fechaVencimiento) }}</span>
          <span v-else> · este fiado no tiene fecha de vencimiento</span>
        </DialogDescription>
        <div class="prorroga-chips">
          <button type="button" class="link-btn" @click="fecha = fechaMasDias(7)">En 7 días</button>
          <button type="button" class="link-btn" @click="fecha = fechaMasDias(15)">En 15 días</button>
          <button type="button" class="link-btn" @click="fecha = fechaMasDias(30)">En 30 días</button>
        </div>
        <div class="u-4d1411da">
          <label class="u-4f571e53" for="prorroga-fecha">Nueva fecha de vencimiento</label>
          <input class="u-16000cc0" id="prorroga-fecha" v-model="fecha" type="date" :min="hoyLocal()" />
        </div>
        <p class="texto-08 u-42a53c7d">
          Solo cambia la fecha. Lo que debe, la caja y el libro quedan como están. La app avisará en la fecha nueva.
        </p>
        <button class="btn ok" @click="confirmar" :disabled="guardando">
          {{ guardando ? 'Guardando…' : 'Guardar fecha' }}
        </button>
        <button class="btn ghost u-50435ff2" @click="emit('cerrar')">Cancelar</button>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { fmt } from '../utils/formato';
import { fechaLocal, hoyLocal } from '../utils/fecha';
import type { Fiado } from '../types';
import { useFiadosStore, saldoPendienteDe } from '../stores/useFiadosStore';
import { useDialogoLocal } from '../composables/useDialogoLocal';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';

const props = defineProps<{ fiado: Fiado | null }>();
const emit = defineEmits<{
  cerrar: [];
  registrado: [actualizado: Fiado];
}>();

const fiadosStore = useFiadosStore();
const fecha = ref('');
const guardando = ref(false);

/** Fecha local dentro de N días contando desde hoy o desde el vencimiento, lo que sea posterior. */
function fechaMasDias(dias: number): string {
  const hoy = hoyLocal();
  const actual = props.fiado?.fechaVencimiento?.slice(0, 10) || '';
  const base = actual > hoy ? actual : hoy;
  const d = new Date(base + 'T12:00:00');
  d.setDate(d.getDate() + dias);
  return fechaLocal(d);
}

function fechaCorta(fechaIso?: string | null): string {
  if (!fechaIso) return '';
  const d = new Date(fechaIso.length === 10 ? fechaIso + 'T00:00:00' : fechaIso);
  if (isNaN(d.getTime())) return fechaIso;
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

watch(
  () => props.fiado?.id,
  () => {
    fecha.value = props.fiado ? fechaMasDias(7) : '';
  }
);

const abierto = computed(() => !!props.fiado);
useDialogoLocal('prorrogar-fiado', abierto, () => emit('cerrar'));

function onOpenChange(open: boolean) {
  if (!open) emit('cerrar');
}

async function confirmar() {
  const f = props.fiado;
  if (!f) return;
  if (!fecha.value) {
    toastMsg('Elige la fecha nueva', TOAST.BAD);
    return;
  }
  guardando.value = true;
  try {
    const actualizado = await fiadosStore.prorrogarVencimiento(f.id, fecha.value);
    emit('cerrar');
    emit('registrado', actualizado);
    toastMsg(
      'Vencimiento de ' +
        f.cliente +
        ' movido al ' +
        fechaCorta(actualizado.fechaVencimiento) +
        '. Sigue debiendo ' +
        fmt(saldoPendienteDe(actualizado)) +
        '.'
    );
  } catch (e) {
    toastMsg(mensajeErrorClaro(e), TOAST.BAD);
  } finally {
    guardando.value = false;
  }
}
</script>

<style scoped>
.prorroga-chips {
  display: flex;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}
</style>
