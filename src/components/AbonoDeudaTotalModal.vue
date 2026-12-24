<template>
  <!-- ABONO A LA DEUDA TOTAL (diario de fiados): un solo pago que se
       reparte entre los fiados del cliente, del más viejo al más
       nuevo. El reparto se enseña antes de guardar. -->
  <DialogRoot :open="!!cliente" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="modal no-print" />
      <DialogContent class="modal-box densidad-pantalla">
        <DialogTitle as="div" class="modal-title"
          ><icon name="dollar" :size="20"></icon> Abonar a la deuda total</DialogTitle
        >
        <DialogDescription as="p" class="texto-09 u-42a53c7d">
          {{ cliente?.nombre }} debe en total <b class="u-39c5da7c">{{ fmt(deudaTotal) }}</b> en
          {{ pendientesCliente.length }} fiados. El pago se aplica primero al fiado más viejo.
        </DialogDescription>
        <div class="abono-chips">
          <button type="button" class="link-btn" @click="monto = String(deudaTotal)">Todo {{ fmt(deudaTotal) }}</button>
        </div>
        <div class="u-4d1411da">
          <label class="u-4f571e53" for="abono-total-monto">Monto del abono</label>
          <input
            class="u-16000cc0"
            id="abono-total-monto"
            v-model="monto"
            type="text"
            inputmode="decimal"
            placeholder="Monto (≤ deuda total)"
            autocomplete="off"
          />
        </div>
        <div class="u-4d1411da">
          <label class="u-4f571e53" for="abono-total-nota">Nota (opcional)</label>
          <input
            class="u-16000cc0"
            id="abono-total-nota"
            v-model="nota"
            type="text"
            maxlength="120"
            placeholder="Nota (opcional)"
            autocorrect="on"
            autocapitalize="sentences"
          />
        </div>
        <div v-if="reparto.length" class="reparto">
          <p class="texto-08 u-42a53c7d">Así se reparte:</p>
          <div v-for="parte in reparto" :key="parte.fiado.id" class="det">
            Fiado del {{ fmtFH(parte.fiado.fechaVenta) }}: {{ fmt(parte.monto) }}
            <span v-if="parte.monto >= parte.saldoAntes">· queda pagado</span>
            <span v-else>· seguirá debiendo {{ fmt(parte.saldoAntes - parte.monto) }}</span>
          </div>
        </div>
        <p v-if="avisoPlausibilidad" class="texto-08 aviso-plausibilidad" role="alert">
          {{ avisoPlausibilidad }}
        </p>
        <p class="texto-08 u-42a53c7d">
          El abono entra a caja como ingreso y queda registrado en cada fiado. Cada parte se puede corregir después
          desde su fiado.
        </p>
        <button class="btn ok" @click="confirmar" :disabled="guardando">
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
import { fmt, fmtFH } from '../utils/formato';
import type { Cliente } from '../types';
import { estadoFiadoDe } from '../types';
import {
  useFiadosStore,
  deudaTotalCliente,
  repartirAbonoDeudaTotal,
  avisoPlausibilidadAbono,
} from '../stores/useFiadosStore';
import { useDialogoLocal } from '../composables/useDialogoLocal';
import { useUIStore } from '../stores/useUIStore';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';

const props = defineProps<{ cliente: Cliente | null }>();
const emit = defineEmits<{
  cerrar: [];
  registrado: [];
}>();

const ui = useUIStore();
const fiadosStore = useFiadosStore();
const monto = ref('');
const nota = ref('');
const guardando = ref(false);

const referencia = computed(() =>
  props.cliente ? { clienteId: props.cliente.id, cliente: props.cliente.nombre } : { cliente: '' }
);
const deudaTotal = computed(() => (props.cliente ? deudaTotalCliente(fiadosStore.fiados, referencia.value) : 0));
const pendientesCliente = computed(() =>
  props.cliente
    ? fiadosStore.fiados.filter((f) => f.clienteId === props.cliente?.id && estadoFiadoDe(f) === 'pendiente')
    : []
);
const reparto = computed(() => {
  const valor = nDinero(monto.value);
  if (!props.cliente || !isFinite(valor) || valor <= 0) return [];
  return repartirAbonoDeudaTotal(fiadosStore.fiados, referencia.value, valor);
});
const avisoPlausibilidad = computed(() => {
  if (!props.cliente || !monto.value.trim()) return null;
  return avisoPlausibilidadAbono(nDinero(monto.value), deudaTotal.value, props.cliente.nombre);
});

watch(
  () => props.cliente?.id,
  () => {
    monto.value = '';
    nota.value = '';
  }
);

const abierto = computed(() => !!props.cliente);
useDialogoLocal('abono-deuda-total', abierto, pedirCerrar);

function pedirCerrar() {
  if (monto.value.trim() || nota.value.trim()) {
    ui.confirmar({
      titulo: 'Descartar abono',
      tono: 'bad',
      msg: 'Ya escribiste datos del abono. Si sales ahora, se pierde lo tecleado. ¿Descartar el abono?',
      onOk: () => emit('cerrar'),
    });
    return;
  }
  emit('cerrar');
}

function onOpenChange(open: boolean) {
  if (!open) pedirCerrar();
}

async function confirmar() {
  const c = props.cliente;
  if (!c) return;
  const montoNum = nDinero(monto.value);
  if (!isFinite(montoNum) || montoNum <= 0) {
    toastMsg('Escribe un monto mayor que 0', TOAST.BAD);
    return;
  }
  guardando.value = true;
  try {
    const res = await fiadosStore.registrarAbonoDeudaTotal(
      { clienteId: c.id, cliente: c.nombre },
      montoNum,
      nota.value
    );
    emit('cerrar');
    emit('registrado');
    const partes =
      res.partes.length === 1
        ? ' en 1 fiado'
        : ' repartido en ' + res.partes.length + ' fiados, del más viejo al más nuevo';
    toastMsg(
      'Abono registrado: ' +
        fmt(res.montoRegistrado) +
        partes +
        '. ' +
        (res.deudaRestante > 0
          ? c.nombre + ' sigue debiendo ' + fmt(res.deudaRestante) + ' en total.'
          : c.nombre + ' ya no debe nada.')
    );
  } catch (e) {
    toastMsg(mensajeErrorClaro(e), TOAST.BAD);
  } finally {
    guardando.value = false;
  }
}
</script>

<style scoped>
.abono-chips {
  display: flex;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}

.reparto {
  margin-bottom: 0.5rem;
}

.aviso-plausibilidad {
  color: var(--warn-txt);
  font-weight: 700;
}
</style>
