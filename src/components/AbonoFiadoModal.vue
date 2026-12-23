<template>
  <!-- ABONO DE FIADO (compartido: Fiados y ficha de cliente, oleada 2).
       R3 P1: diálogo reka-ui (trampa de foco, Escape y retorno de foco). -->
  <DialogRoot :open="!!fiado" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="modal no-print" />
      <DialogContent class="modal-box">
        <DialogTitle as="div" class="modal-title"><icon name="dollar" :size="20"></icon> Abonar fiado</DialogTitle>
        <DialogDescription as="p" class="texto-09 u-42a53c7d">
          {{ fiado?.cliente }} — debe
          <b class="u-39c5da7c">{{ fiado ? fmt(saldoPendienteDe(fiado)) : '' }}</b>
          de {{ fiado ? fmt(fiado.total) : '' }}
        </DialogDescription>
        <div class="u-4d1411da">
          <label class="u-4f571e53" for="abono-monto">Monto del abono</label>
          <input
            class="u-16000cc0"
            id="abono-monto"
            v-model="monto"
            type="text"
            inputmode="decimal"
            placeholder="Monto (≤ saldo pendiente)"
            autocomplete="off"
          />
        </div>
        <div class="u-4d1411da">
          <label class="u-4f571e53" for="abono-nota">Nota (opcional)</label>
          <input
            class="u-16000cc0"
            id="abono-nota"
            v-model="nota"
            type="text"
            maxlength="120"
            placeholder="Nota (opcional)"
            autocorrect="on"
            autocapitalize="sentences"
          />
        </div>
        <p v-if="avisoPlausibilidad" class="texto-08 aviso-plausibilidad" role="alert">
          {{ avisoPlausibilidad }}
        </p>
        <p class="texto-08 u-42a53c7d">
          El abono entra a caja como ingreso. Si abonas el saldo completo, el fiado queda pagado.
        </p>
        <button class="btn ok" @click="confirmarAbono" :disabled="guardando">
          {{ guardando ? 'Guardando…' : 'Registrar abono' }}
        </button>
        <button class="btn ghost u-50435ff2" @click="pedirCerrar">Cancelar</button>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { nDinero } from '../utils/numero';
import { fmt } from '../utils/formato';
import type { Fiado } from '../types';
import { useFiadosStore, saldoPendienteDe, ultimoAbonoDe, avisoPlausibilidadAbono } from '../stores/useFiadosStore';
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

// Plausibilidad (salida a errores §3.1): teclear más de lo que debe
// avisa aquí mismo, antes de guardar (antes se limitaba en silencio
// al saldo). Saldar exacto no avisa y guardar sigue disponible.
const avisoPlausibilidad = computed(() => {
  const f = props.fiado;
  if (!f || !monto.value.trim()) return null;
  return avisoPlausibilidadAbono(nDinero(monto.value), saldoPendienteDe(f), f.cliente);
});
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
  const montoNum = nDinero(monto.value);
  if (!isFinite(montoNum) || montoNum <= 0) {
    toastMsg('Escribe un monto mayor que 0', TOAST.BAD);
    return;
  }
  guardando.value = true;
  try {
    const actualizado = await fiadosStore.registrarAbono(f.id, montoNum, nota.value);
    emit('cerrar');
    emit('registrado', actualizado);
    // El toast dice el monto REGISTRADO, no el tecleado: si tecleó más
    // que el saldo, a caja entró solo el saldo (defecto vecino §5.2).
    const abono = ultimoAbonoDe(actualizado);
    const registrado = abono ? abono.monto : Math.min(montoNum, saldoPendienteDe(f));
    toastMsg(
      actualizado.estado === 'pagado'
        ? 'Abono registrado: ' + fmt(registrado) + ' — Fiado pagado: ' + f.cliente + ' ya no debe nada'
        : 'Abono registrado: ' + fmt(registrado) + ' — quedan ' + fmt(saldoPendienteDe(actualizado))
    );
    // Recibo de abono (#8): con el ajuste de recibo activado se ofrece
    // el comprobante del abono recién registrado.
    if (abono) recibo.ofrecerReciboAbono(actualizado, abono);
  } catch (e) {
    toastMsg(mensajeErrorClaro(e), TOAST.BAD);
  } finally {
    guardando.value = false;
  }
}
</script>

<style scoped>
.aviso-plausibilidad {
  color: var(--warn-txt);
  font-weight: 700;
}
</style>
