<!--
  Calculadora de billetes (conteo de efectivo por denominación).

  Es LA MISMA calculadora del cobro (antes vivía incrustada en
  VentasView): el arqueo (#9, mercado 2) la reutiliza para contar el
  efectivo físico por denominación en vez de escribir el total a mano.
  Un cambio aquí cambia los dos sitios a la vez.

  Uso: v-model con el conteo (Record<denominación, cantidad>) y el
  evento `cambio` con el total contado, para que el padre lo escriba
  donde le haga falta (en el cobro alimenta «recibido»; en el arqueo,
  el campo «contado físico»).
-->
<template>
  <div class="calc-billetes">
    <div v-for="d in denominaciones" :key="d" class="denom-row" style="grid-template-columns: 72px 70px auto 1fr">
      <span class="denom-label">{{ fmt(d) }}</span>
      <input
        type="number"
        inputmode="numeric"
        min="0"
        step="1"
        :aria-label="'Cantidad de billetes de ' + fmt(d)"
        :value="conteo[d] ?? ''"
        placeholder="0"
        @input="alCambiar(d, ($event.target as HTMLInputElement).value)"
      />
      <button
        type="button"
        class="link-btn"
        style="font-size: 0.8rem; padding: 0.2rem 0.4rem"
        :aria-label="'Sumar un billete de ' + fmt(d)"
        @click="sumar(d)"
      >
        +1
      </button>
      <span class="denom-sub">{{ fmt(d * (n(conteo[d]) || 0)) }}</span>
    </div>
    <div class="calc-total">
      <div class="row">
        <span>Total contado</span><b>{{ fmt(total) }}</b>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { n } from '../utils/numero';
import { fmt } from '../utils/formato';
import { DENOMINACIONES, totalBilletes, type ConteoBilletes } from '../utils/billetes';

defineOptions({ name: 'CalculadoraBilletes' });

const props = defineProps<{
  /** Conteo por denominación (v-model). */
  modelValue: ConteoBilletes;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', v: ConteoBilletes): void;
  /** Total contado tras cada cambio (para que el padre lo use). */
  (e: 'cambio', total: number): void;
}>();

const denominaciones = DENOMINACIONES;
const conteo = computed(() => props.modelValue || {});
const total = computed(() => totalBilletes(props.modelValue));

function emitir(nuevo: ConteoBilletes) {
  emit('update:modelValue', nuevo);
  emit('cambio', totalBilletes(nuevo));
}

function alCambiar(d: number, valor: string) {
  const cant = valor.trim() === '' ? 0 : n(valor);
  emitir({ ...props.modelValue, [d]: Number.isFinite(cant) && cant > 0 ? Math.floor(cant) : 0 });
}

/** Atajo: suma un billete/moneda de la denominación. */
function sumar(d: number) {
  emitir({ ...props.modelValue, [d]: (n(props.modelValue[d]) || 0) + 1 });
}
</script>
