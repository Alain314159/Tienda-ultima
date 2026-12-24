<template>
  <!-- Fila «Actualizaciones» de Ajustes (añadido oleada 2): versión
       puesta, última comprobación y Buscar sin saltar de panel.
       Reutiliza el motor OTA de sync/ota.ts; el panel de detalles
       (StatusPanel) queda para volver al APK y ver fallos. -->
  <div class="set-row">
    <span class="lbl"><icon name="file" :size="18"></icon> Actualizaciones</span>
    <button v-if="esNativoApp" class="btn ghost u-3dcdb356" :disabled="buscando || ocupado" @click="buscar">
      {{ buscando ? 'Buscando…' : 'Buscar' }}
    </button>
  </div>
  <div class="aviso-ayuda">
    <div>{{ textoEstado }}</div>
    <div v-if="esNativoApp">Última comprobación: {{ textoUltimaComprobacion }}</div>
    <div v-if="mensaje">{{ mensaje }}</div>
    <div v-if="preguntarDatos && manifiesto">
      La actualización {{ manifiesto.version }} ({{ tamanoManifiesto }}) se descargaría con datos móviles. ¿Desea
      descargarla ahora?
      <button class="btn ghost u-3dcdb356" :disabled="ocupado" @click="descargar(true)">Sí, descargar</button>
      <button class="btn ghost u-3dcdb356" :disabled="ocupado" @click="rechazarDatos">No, ahora no</button>
    </div>
    <button
      v-if="esNativoApp && manifiesto && estadoOta.disponible && !estadoOta.descargando && !preguntarDatos"
      class="btn ghost u-3dcdb356"
      :disabled="ocupado"
      @click="descargar(false)"
    >
      Descargar la versión {{ manifiesto.version }}
    </button>
    <button v-if="esNativoApp" class="link-btn" @click="$emit('detalles')">Ver detalles</button>
  </div>
  <div v-if="esNativoApp" class="set-row">
    <span class="lbl">Preguntar antes de descargar con datos móviles</span>
    <label class="switch">
      <input
        type="checkbox"
        :checked="estadoOta.preguntarAntesDatosMoviles"
        aria-label="Preguntar antes de descargar con datos móviles"
        @change="cambiarPreguntarDatos"
      />
      <span class="slider"></span>
    </label>
  </div>
  <div v-if="esNativoApp" class="aviso-ayuda">
    Desactivado, las actualizaciones se descargan automáticamente también con datos móviles (aproximadamente 1 MB) y se
    aplican al volver a abrir la aplicación.
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  cargarEstadoOta,
  comprobarActualizacion,
  descargarActualizacion,
  estadoOta,
  guardarPreguntarAntesDatosMoviles,
  manifiestoGuardado,
  rechazarDescargaDatos,
  type ManifiestoOta,
} from '../sync/ota';
import { esNativo } from '../services/platform';
import { fmtUltimaSync } from '../utils/formato';
import { version as versionApp } from '../../package.json';

defineOptions({ name: 'FilaActualizaciones' });
defineEmits(['detalles']);

const esNativoApp = esNativo();
const manifiesto = ref<ManifiestoOta | null>(null);
const buscando = ref(false);
const ocupado = ref(false);
const preguntarDatos = ref(false);
const mensaje = ref('');

const textoEstado = computed(() => {
  if (!esNativoApp) return `Versión ${versionApp} · en el navegador se actualiza sola al recargar`;
  if (estadoOta.value.descargando) return `Versión ${versionApp} · descargando la nueva…`;
  if (estadoOta.value.disponible && estadoOta.value.versionDisponible) {
    return `Versión ${versionApp} · hay una nueva: ${estadoOta.value.versionDisponible}`;
  }
  if (estadoOta.value.ultimaComprobacion) return `Versión ${versionApp} · al día`;
  return `Versión ${versionApp} · sin comprobar todavía`;
});

const tamanoManifiesto = computed(() =>
  manifiesto.value ? `${(manifiesto.value.size / (1024 * 1024)).toFixed(1).replace('.', ',')} MB` : ''
);

const textoUltimaComprobacion = computed(() => {
  const f = estadoOta.value.ultimaComprobacion;
  return f ? fmtUltimaSync(f) || 'nunca' : 'nunca';
});

onMounted(async () => {
  await cargarEstadoOta();
  manifiesto.value = await manifiestoGuardado();
});

async function buscar() {
  buscando.value = true;
  mensaje.value = '';
  preguntarDatos.value = false;
  try {
    const c = await comprobarActualizacion({ forzar: true });
    if (c.disponible && c.manifiesto) {
      manifiesto.value = c.manifiesto;
      mensaje.value = `Hay una actualización: versión ${c.manifiesto.version}.`;
    } else if (c.motivo === 'actualizado') {
      manifiesto.value = null;
      mensaje.value = 'Ya tienes la última versión.';
    } else if (c.motivo === 'esquema-nuevo' || c.motivo === 'apk-viejo') {
      mensaje.value = 'Esta actualización exige reinstalar la app (no llega sola).';
    } else if (c.motivo === 'sin-internet') {
      mensaje.value = 'Sin internet: no se pudo comprobar.';
    } else {
      mensaje.value = 'No se pudo comprobar. Inténtalo de nuevo.';
    }
  } finally {
    buscando.value = false;
  }
}

async function descargar(permitirDatos = false) {
  if (!manifiesto.value) return;
  ocupado.value = true;
  preguntarDatos.value = false;
  mensaje.value = '';
  try {
    const r = await descargarActualizacion(manifiesto.value, { permitirDatos });
    if (r.ok) {
      mensaje.value = 'Actualización lista: se aplicará al cerrar y abrir la app.';
    } else if (r.motivo === 'necesita-permiso-datos') {
      preguntarDatos.value = true;
    } else if (r.motivo === 'rechazado-datos') {
      mensaje.value = 'No se descargará con datos móviles. Se descargará automáticamente cuando haya conexión WiFi.';
    } else if (r.motivo === 'actualizado') {
      manifiesto.value = null;
      mensaje.value = 'Ya tienes la última versión.';
    } else if (r.motivo === 'esquema-nuevo' || r.motivo === 'apk-viejo') {
      mensaje.value = 'Esta actualización exige reinstalar la app (no llega sola).';
    } else if (r.motivo === 'verificacion') {
      mensaje.value = 'La actualización no pasó la verificación y se descartó.';
    } else if (r.motivo === 'pausado') {
      mensaje.value = 'Descarga pausada: se reanuda donde quedó.';
    } else {
      mensaje.value = 'No se pudo descargar. Inténtalo de nuevo.';
    }
  } finally {
    ocupado.value = false;
  }
}

async function cambiarPreguntarDatos(e: Event) {
  await guardarPreguntarAntesDatosMoviles((e.target as HTMLInputElement).checked);
}

async function rechazarDatos() {
  if (!manifiesto.value) return;
  preguntarDatos.value = false;
  await rechazarDescargaDatos(manifiesto.value.version);
  mensaje.value = 'No se descargará con datos móviles. Se descargará automáticamente cuando haya conexión WiFi.';
}
</script>
