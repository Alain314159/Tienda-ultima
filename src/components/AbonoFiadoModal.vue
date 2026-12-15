<template>
  <!-- ABONO DE FIADO (compartido: Fiados y ficha de cliente, oleada 2).
       R3 P1: diálogo reka-ui (trampa de foco, Escape y retorno de foco). -->
  <DialogRoot :open="!!fiado" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="modal no-print" />
      <DialogContent class="modal-box">
        <DialogTitle as="div" class="modal-title"><icon name="dollar" :size="20"></icon> Abonar fiado</DialogTitle>
        <DialogDescription as="p" class="texto-09" style="color: var(--mut)">
          {{ fiado?.cliente }} — debe
          <b style="color: var(--pri-txt)">{{ fiado ? fmt(saldoPendienteDe(fiado)) : '' }}</b>
          de {{ fiado ? fmt(fiado.total) : '' }}
        </DialogDescription>
        <div style="margin-bottom: 0.5rem">
          <label
            for="abono-monto"
            style="font-size: 0.75rem; color: var(--mut); font-weight: 700; display: block; margin-bottom: 0.25rem"
            >Monto del abono</label
          >
          <input
            id="abono-monto"
            v-model="monto"
            type="text"
            inputmode="decimal"
            placeholder="Monto (≤ saldo pendiente)"
            autocomplete="off"
            style="width: 100%"
          />
        </div>
        <div style="margin-bottom: 0.5rem">
          <label
            for="abono-nota"
            style="font-size: 0.75rem; color: var(--mut); font-weight: 700; display: block; margin-bottom: 0.25rem"
            >Nota (opcional)</label
          >
          <input
            id="abono-nota"
            v-model="nota"
            type="text"
            maxlength="120"
            placeholder="Nota (opcional)"
            autocorrect="on"
            autocapitalize="sentences"
            style="width: 100%"
          />
        </div>
        <p class="texto-08" style="color: var(--mut)">
          El abono entra a caja como ingreso. Si abonas el saldo completo, el fiado queda pagado.
        </p>
        <button class="btn ok" @click="confirmarAbono" :disabled="guardando">
          {{ guardando ? 'Guardando…' : 'Registrar abono' }}
        </button>
        <button class="btn ghost" style="margin-bottom: 0" @click="pedirCerrar">Cancelar</button>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { n } from '../utils/numero';
import { fmt } from '../utils/formato';
import type { Fiado } from '../types';
import { useFiadosStore, saldoPendienteDe, ultimoAbonoDe } from '../stores/useFiadosStore';
import { useUIStore } from '../stores/useUIStore';
import { useRecibo } from '../composables/useRecibo';
import { useDialogoLocal } from '../composables/useDialogoLocal';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';

const props = defineProps<{ fiado: Fiado | null }>();
const emit = defineEmits<{
  cerrar: [];
  /** El abono quedó registrado (la ficha refresca su historial). */
  registrado: [actualizado: Fiado];
}>();

const ui = useUIStore();
const fiadosStore = useFiadosStore();
const recibo = useRecibo();

const monto = ref('');
const nota = ref('');
const guardando = ref(false);

// Al abrir con otro fiado, el formulario arranca vacío.
watch(
  () => props.fiado?.id,
  () => {
    monto.value = '';
    nota.value = '';
  }
);

const abierto = computed(() => !!props.fiado);
// Botón atrás de Android (oleada 2, punto 9): cierra este modal antes
// de navegar; con monto/nota tecleados pide confirmación.
useDialogoLocal('abono-fiado', abierto, pedirCerrar);

function pedirCerrar() {
  if (monto.value.trim() || nota.value.trim()) {
    ui.confirmar({
      titulo: 'Descartar abono',
      msg: 'Ya escribiste datos del abono. Si sales ahora, se pierde lo tecleado. ¿Descartar el abono?',
      onOk: () => emit('cerrar'),
    });
    return;
  }
  emit('cerrar');
}

/** R3 P1: reka-ui cierra con Escape/click fuera -> mismo camino que Cancelar. */
function onOpenChange(open: boolean) {
  if (!open) pedirCerrar();
}

async function confirmarAbono() {
  const f = props.fiado;
  if (!f) return;
  const montoNum = n(monto.value);
  if (!isFinite(montoNum) || montoNum <= 0) {
    toastMsg('Escribe un monto mayor que 0', TOAST.BAD);
    return;
  }
  guardando.value = true;
  try {
    const actualizado = await fiadosStore.registrarAbono(f.id, montoNum, nota.value);
    emit('cerrar');
    emit('registrado', actualizado);
    toastMsg(
      actualizado.estado === 'pagado'
        ? 'Fiado pagado: ' + f.cliente + ' ya no debe nada'
        : 'Abono registrado: ' + fmt(montoNum) + ' — quedan ' + fmt(saldoPendienteDe(actualizado))
    );
    // Recibo de abono (#8): con el ajuste de recibo activado se ofrece
    // el comprobante del abono recién registrado.
    const abono = ultimoAbonoDe(actualizado);
    if (abono) recibo.ofrecerReciboAbono(actualizado, abono);
  } catch (e) {
    toastMsg(mensajeErrorClaro(e), TOAST.BAD);
  } finally {
    guardando.value = false;
  }
}
</script>
