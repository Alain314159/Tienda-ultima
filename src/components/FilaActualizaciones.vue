<template>
  <!-- Actualizaciones en Ajustes → Mantenimiento: UNA sola acción,
       «Buscar actualizaciones», que comprueba y, si hay una nueva, la
       descarga en el mismo flujo. Los detalles de estado (versión,
       bundle, última comprobación, progreso, último fallo, volver a
       la anterior) viven aquí mismo; no hay panel duplicado. -->
  <div class="set-row">
    <span class="lbl"><icon name="file" :size="18"></icon> Actualizaciones</span>
    <button
      v-if="esNativoApp"
      class="btn ghost u-3dcdb356"
      :disabled="buscando || ocupado || estadoOta.descargando"
      @click="buscar"
    >
      {{ buscando ? 'Buscando…' : 'Buscar actualizaciones' }}
    </button>
  </div>
  <div class="aviso-ayuda" aria-live="polite">
    <div>{{ textoEstado }}</div>
    <div v-if="esNativoApp && textoInstalada">{{ textoInstalada }}</div>
    <div v-if="esNativoApp">Última comprobación: {{ textoUltimaComprobacion }}</div>
    <div v-if="mensaje">{{ mensaje }}</div>
    <div v-if="estadoOta.descargando && estadoOta.progreso">
      Descargando… {{ porcentaje }}% ({{ fmtMB(estadoOta.progreso.descargado) }} de
      {{ fmtMB(estadoOta.progreso.total) }})
      <button class="btn ghost u-3dcdb356" @click="pausar">Pausar</button>
    </div>
    <div v-else-if="pausado">
      Descarga pausada<template v-if="estadoOta.progreso"> en {{ porcentaje }}%</template>. Se reanuda donde quedó.
      <button class="btn ghost u-3dcdb356" :disabled="ocupado" @click="descargar(false)">Reanudar descarga</button>
    </div>
    <div v-if="preguntarDatos && manifiesto">
      La actualización {{ manifiesto.version }} ({{ tamanoManifiesto }}) se descargaría con datos móviles. ¿Desea
      descargarla ahora?
      <button class="btn ghost u-3dcdb356" :disabled="ocupado" @click="descargar(true)">Sí, descargar</button>
      <button class="btn ghost u-3dcdb356" :disabled="ocupado" @click="rechazarDatos">No, ahora no</button>
    </div>
    <div v-if="estadoOta.salud === 'sin-confirmar'">
      La última actualización tardó en arrancar. Si la app va mal, vuelve a la versión anterior.
    </div>
    <div v-if="estadoOta.huboRollback">La última actualización no arrancó y se volvió sola a la versión anterior.</div>
    <div v-if="estadoOta.ultimoError">Error: {{ estadoOta.ultimoError.mensaje }}</div>
    <button
      v-if="esNativoApp && estadoOta.bundleActual && !estadoOta.descargando"
      class="link-btn"
      :disabled="ocupado"
      @click="volverAnterior"
    >
      Volver a la versión anterior
    </button>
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
  descargaGuardada,
  descargarActualizacion,
  estadoOta,
  guardarPreguntarAntesDatosMoviles,
  manifiestoGuardado,
  pausarDescarga,
  rechazarDescargaDatos,
  versionInstalada,
  volverVersionAnterior,
  type ManifiestoOta,
} from '../sync/ota';
import { esNativo } from '../services/platform';
import { fmtUltimaSync } from '../utils/formato';
import { toastMsg } from '../utils/toast';
import { TOAST } from '../constants';
import { useUIStore } from '../stores/useUIStore';
import { version as versionApp } from '../../package.json';

defineOptions({ name: 'FilaActualizaciones' });

const esNativoApp = esNativo();
const ui = useUIStore();
const manifiesto = ref<ManifiestoOta | null>(null);
const buscando = ref(false);
const ocupado = ref(false);
const pausado = ref(false);
const preguntarDatos = ref(false);
const mensaje = ref('');
const instalada = ref<{ version: string; versionCode: number } | null>(null);

const textoEstado = computed(() => {
  if (!esNativoApp) return `Versión ${versionApp} · en el navegador se actualiza sola al recargar`;
  if (buscando.value) return `Versión ${versionApp} · comprobando si hay una nueva…`;
  if (estadoOta.value.descargando) return `Versión ${versionApp} · descargando la nueva…`;
  if (estadoOta.value.disponible && estadoOta.value.versionDisponible) {
    return `Versión ${versionApp} · hay una nueva: ${estadoOta.value.versionDisponible}`;
  }
  if (estadoOta.value.ultimaComprobacion) return `Versión ${versionApp} · al día`;
  return `Versión ${versionApp} · sin comprobar todavía`;
});

const textoInstalada = computed(() => {
  if (!instalada.value) return '';
  const bundle = estadoOta.value.bundleActual;
  return bundle
    ? `Instalada: ${instalada.value.version} (actualización ${bundle})`
    : `Instalada: ${instalada.value.version} (APK)`;
});

const porcentaje = computed(() => {
  const p = estadoOta.value.progreso;
  if (!p || p.total <= 0) return 0;
  return Math.round((p.descargado / p.total) * 100);
});

const tamanoManifiesto = computed(() =>
  manifiesto.value ? `${(manifiesto.value.size / (1024 * 1024)).toFixed(1).replace('.', ',')} MB` : ''
);

const textoUltimaComprobacion = computed(() => {
  const f = estadoOta.value.ultimaComprobacion;
  return f ? fmtUltimaSync(f) || 'nunca' : 'nunca';
});

function fmtMB(bytes: number): string {
  if (!bytes) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return v.toFixed(i === 0 ? 0 : 1) + ' ' + u[i];
}

onMounted(async () => {
  try {
    await cargarEstadoOta();
    instalada.value = await versionInstalada();
    manifiesto.value = await manifiestoGuardado();
    const guardada = await descargaGuardada();
    if (guardada && manifiesto.value && guardada.bundleId === manifiesto.value.bundleId) {
      pausado.value = true;
      mensaje.value = 'Hay una descarga a medias: puedes reanudarla donde quedó.';
    }
  } catch {
    mensaje.value = 'No se pudo leer el estado de actualizaciones.';
  }
});

/**
 * La única acción: comprueba y, si hay una nueva, la descarga en el
 * mismo flujo. Todo resultado se dice aquí mismo (antes «Buscar» solo
 * comprobaba y descargar vivía en otro panel: parecía no funcionar).
 */
async function buscar() {
  buscando.value = true;
  mensaje.value = 'Comprobando…';
  preguntarDatos.value = false;
  try {
    const c = await comprobarActualizacion({ forzar: true });
    if (c.disponible && c.manifiesto) {
      manifiesto.value = c.manifiesto;
      pausado.value = false;
      mensaje.value = `Hay una actualización: versión ${c.manifiesto.version}. Descargando…`;
      buscando.value = false;
      await descargar(false);
    } else if (c.motivo === 'actualizado') {
      manifiesto.value = null;
      mensaje.value = 'Ya tienes la última versión.';
    } else if (c.motivo === 'esquema-nuevo' || c.motivo === 'apk-viejo') {
      mensaje.value = 'Esta actualización exige reinstalar la app (no llega sola).';
    } else if (c.motivo === 'sin-internet') {
      mensaje.value = 'Sin internet: no se pudo comprobar.';
    } else if (c.motivo === 'manifiesto-invalido' || c.motivo === 'red') {
      mensaje.value = 'No se pudo comprobar (fallo de red). Inténtalo de nuevo.';
    } else {
      mensaje.value = 'No se pudo comprobar. Inténtalo de nuevo.';
    }
  } catch {
    mensaje.value = 'No se pudo comprobar. Inténtalo de nuevo.';
  } finally {
    buscando.value = false;
  }
}

async function descargar(permitirDatos = false) {
  if (!manifiesto.value) return;
  ocupado.value = true;
  preguntarDatos.value = false;
  try {
    const r = await descargarActualizacion(manifiesto.value, { permitirDatos });
    if (r.ok) {
      pausado.value = false;
      mensaje.value = 'Actualización lista: se aplicará al cerrar y abrir la app.';
      toastMsg('Actualización descargada: se aplicará al cerrar y abrir');
    } else if (r.motivo === 'necesita-permiso-datos') {
      preguntarDatos.value = true;
      mensaje.value = '';
    } else if (r.motivo === 'rechazado-datos') {
      mensaje.value = 'No se descargará con datos móviles. Se descargará automáticamente cuando haya conexión WiFi.';
    } else if (r.motivo === 'actualizado') {
      manifiesto.value = null;
      mensaje.value = 'Ya tienes la última versión.';
    } else if (r.motivo === 'esquema-nuevo' || r.motivo === 'apk-viejo') {
      mensaje.value = 'Esta actualización exige reinstalar la app (no llega sola).';
    } else if (r.motivo === 'verificacion') {
      mensaje.value = 'La actualización no pasó la verificación y se descartó.';
      toastMsg('La actualización no pasó la verificación', TOAST.BAD);
    } else if (r.motivo === 'pausado') {
      pausado.value = true;
      mensaje.value = 'Descarga pausada: se reanuda donde quedó.';
    } else if (r.motivo === 'red') {
      pausado.value = true;
      mensaje.value = 'Se cortó la conexión: la descarga quedó guardada para reanudarla.';
    } else {
      mensaje.value = 'No se pudo descargar. Inténtalo de nuevo.';
    }
  } catch {
    mensaje.value = 'No se pudo descargar. Inténtalo de nuevo.';
  } finally {
    ocupado.value = false;
  }
}

function pausar() {
  pausarDescarga();
  pausado.value = true;
}

async function volverAnterior() {
  ui.confirmar({
    titulo: 'Volver a la versión anterior',
    tono: 'warn',
    msg: 'La app volverá a la versión anterior que funcionaba bien al reiniciar. Si no queda ninguna guardada, volverá a la versión instalada con el APK. ¿Seguro?',
    onOk: async () => {
      ocupado.value = true;
      try {
        const vuelta = await volverVersionAnterior();
        if (vuelta) {
          manifiesto.value = null;
          pausado.value = false;
          mensaje.value =
            vuelta.destino === 'anterior'
              ? `Se volverá a la versión ${vuelta.version} al reiniciar la app.`
              : 'Se volverá a la versión del APK al reiniciar la app.';
          toastMsg('Se volverá a la versión anterior al reiniciar');
        } else {
          mensaje.value = 'No se pudo volver a la versión anterior.';
        }
      } catch {
        mensaje.value = 'No se pudo volver a la versión anterior.';
      } finally {
        ocupado.value = false;
      }
    },
  });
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
