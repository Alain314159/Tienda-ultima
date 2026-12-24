<template>
  <div class="info-box" data-guia-cambio-telefono>
    <b>Cambiar de teléfono sin perder la tienda</b>
    <p class="det">
      Sigue los pasos en orden y marca cada uno al terminarlo. No borres nada del teléfono viejo hasta verificar el
      nuevo: la copia de seguridad es el puente entre los dos.
    </p>
    <div v-for="(paso, i) in PASOS_CAMBIO_TELEFONO" :key="paso.id" class="row">
      <span>
        <label>
          <input type="checkbox" :checked="hechos.includes(paso.id)" @change="alternar(paso.id)" />
          <b>{{ i + 1 }}. {{ paso.titulo }}</b>
        </label>
        <span class="det">{{ paso.detalle }}</span>
        <button
          v-if="paso.accion"
          type="button"
          class="btn ghost"
          :disabled="ocupado"
          @click="$emit('accion', paso.accion)"
        >
          {{ textoAccion(paso.accion) }}
        </button>
      </span>
    </div>
    <p class="det" role="status">
      {{
        hechos.length === PASOS_CAMBIO_TELEFONO.length
          ? 'Guía completa. Conserva el teléfono viejo unos días más por seguridad.'
          : hechos.length + ' de ' + PASOS_CAMBIO_TELEFONO.length + ' pasos marcados en este teléfono.'
      }}
    </p>
    <button v-if="hechos.length" type="button" class="btn ghost" @click="reiniciar">Empezar la guía de nuevo</button>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { PASOS_CAMBIO_TELEFONO, type PasoCambioTelefono } from '../services/cambioTelefono';

defineProps<{ ocupado?: boolean }>();
defineEmits<{ accion: [accion: NonNullable<PasoCambioTelefono['accion']>] }>();

const CLAVE = 'tiendaProGuiaCambioTelefono';
function leerHechos(): string[] {
  try {
    const crudo = JSON.parse(localStorage.getItem(CLAVE) || '[]') as unknown;
    return Array.isArray(crudo) ? crudo.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
const hechos = ref<string[]>(leerHechos());

function guardar() {
  try {
    localStorage.setItem(CLAVE, JSON.stringify(hechos.value));
  } catch {
    // Sin almacenamiento local la guía sigue usable en esta sesión.
  }
}
function alternar(id: string) {
  hechos.value = hechos.value.includes(id) ? hechos.value.filter((x) => x !== id) : [...hechos.value, id];
  guardar();
}
function reiniciar() {
  hechos.value = [];
  guardar();
}
function textoAccion(accion: NonNullable<PasoCambioTelefono['accion']>): string {
  return accion === 'exportar'
    ? 'Hacer este paso: exportar la copia'
    : accion === 'comprobar'
      ? 'Hacer este paso: comprobar la copia'
      : 'Hacer este paso: importar la copia';
}
</script>
