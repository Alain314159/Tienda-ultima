<template>
  <details class="historial-cambios" @toggle="alAbrir">
    <summary>Historial de cambios de este registro</summary>
    <p v-if="cargando" class="det">Cargando historial…</p>
    <p v-else-if="error" class="det">{{ error }}</p>
    <template v-else-if="cargado">
      <p v-if="total === 0" class="det">
        Todavía no hay cambios registrados en este teléfono para este registro. Los cambios anteriores a la
        sincronización o hechos en otro teléfono pueden no aparecer aquí.
      </p>
      <template v-else>
        <div v-for="e in entradas" :key="e.id" class="row">
          <span>
            <b>{{ e.texto }}</b>
            <span class="det"> · {{ e.detalle }}</span>
          </span>
          <span class="det">{{ e.fecha ? fmtFH(e.fecha) : 'Fecha desconocida' }}</span>
        </div>
        <p class="det">
          {{ total }} {{ total === 1 ? 'cambio conocido' : 'cambios conocidos' }} en este teléfono<template
            v-if="total > entradas.length"
          >
            (se muestran los {{ entradas.length }} más recientes)</template
          >. El historial dice cuándo se guardó, no qué campo cambió.
        </p>
      </template>
    </template>
  </details>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { fmtFH } from '../utils/formato';
import { historialDeRegistro, type EntradaHistorial } from '../services/historialCambios';

const props = defineProps<{ tabla: string; registroId: string }>();

const entradas = ref<EntradaHistorial[]>([]);
const total = ref(0);
const cargando = ref(false);
const cargado = ref(false);
const error = ref('');

async function cargar() {
  if (cargando.value) return;
  cargando.value = true;
  error.value = '';
  try {
    const r = await historialDeRegistro(props.tabla, props.registroId);
    entradas.value = r.entradas;
    total.value = r.total;
    cargado.value = true;
  } catch {
    error.value = 'No se pudo cargar el historial de cambios. Vuelve a abrirlo para reintentar.';
    cargado.value = false;
  } finally {
    cargando.value = false;
  }
}

function alAbrir(e: Event) {
  if ((e.target as HTMLDetailsElement).open && !cargado.value) void cargar();
}

watch(
  () => props.registroId,
  () => {
    cargado.value = false;
    entradas.value = [];
    total.value = 0;
  }
);
</script>
