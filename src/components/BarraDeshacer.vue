<template>
  <!-- BARRA DESHACER DE SALDAR (oleada 1, frentes 20/43): global, fija
       abajo sobre la navegación, fuera del alcance de dismissToasts()
       del router: sobrevive a cambiar de pantalla. El pendiente vive
       persistido 10 min (services/deshacerSaldar): si la app se cierra
       o se va la luz y se reabre dentro de la ventana, reaparece con
       su contexto. Deshacer = corregir el abono a 0 (mismo rastro que
       Corregir en Fiados), con PIN si está activo. -->
  <div v-if="visible && pendiente" class="barra-deshacer no-print" role="status">
    <div class="barra-deshacer-texto">
      <div>{{ textoPrincipal }}</div>
      <div class="barra-deshacer-limite">Puedes deshacer hasta las {{ horaLimite }}.</div>
    </div>
    <button type="button" class="barra-deshacer-btn" :disabled="deshaciendo" @click="deshacer">
      {{ deshaciendo ? 'Deshaciendo…' : 'Deshacer' }}
    </button>
    <button v-if="configStore.cfg.reciboActivo" type="button" class="barra-deshacer-btn ghost" @click="verRecibo">
      Recibo
    </button>
    <button
      type="button"
      class="barra-deshacer-btn ghost"
      aria-label="Ya está bien, cerrar aviso de deshacer"
      @click="descartar"
    >
      ✕
    </button>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { db } from '../db';
import { fmt } from '../utils/formato';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';
import {
  guardarDeshacerSaldar,
  leerDeshacerPendiente,
  borrarDeshacerPendiente,
  validarDeshacerPendiente,
  alCambiarDeshacerPendiente,
  VISIBLE_DESHACER_MS,
  type DeshacerPendiente,
} from '../services/deshacerSaldar';
import { useFiadosStore, deudaTotalCliente } from '../stores/useFiadosStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { useRecibo } from '../composables/useRecibo';

const fiadosStore = useFiadosStore();
const configStore = useConfigStore();
const ui = useUIStore();
const recibo = useRecibo();

const pendiente = ref<DeshacerPendiente | null>(null);
const visible = ref(false);
const deshaciendo = ref(false);
// ¿La barra nace de un saldar de esta sesión o de reabrir la app?
// Al reabrir se dice cuándo fue («Saldaste a Juan $X a las …»).
const reofrecida = ref(false);
let temporizador: ReturnType<typeof setTimeout> | null = null;
let dejarDeEscuchar: (() => void) | null = null;

const horaLimite = computed(() =>
  pendiente.value
    ? new Date(pendiente.value.expiraEn).toLocaleTimeString('es-ES', { hour: 'numeric', minute: '2-digit' })
    : ''
);
const textoPrincipal = computed(() => {
  const p = pendiente.value;
  if (!p) return '';
  if (reofrecida.value) {
    const hora = new Date(p.creadoEn).toLocaleTimeString('es-ES', { hour: 'numeric', minute: '2-digit' });
    return (
      'Saldaste a ' +
      p.cliente +
      ' ' +
      fmt(p.monto) +
      ' a las ' +
      hora +
      '.' +
      (p.deudaRestante > 0 ? ' Aún debe ' + fmt(p.deudaRestante) + ' en total.' : '')
    );
  }
  return p.deudaRestante > 0
    ? 'Saldado ' + fmt(p.monto) + '. ' + p.cliente + ' aún debe ' + fmt(p.deudaRestante) + ' en total.'
    : 'Saldado. ' + p.cliente + ' ya no debe nada.';
});

function programarOcultado() {
  if (temporizador) clearTimeout(temporizador);
  const p = pendiente.value;
  if (!p) return;
  const ms = Math.min(VISIBLE_DESHACER_MS, Math.max(p.expiraEn - Date.now(), 0));
  temporizador = setTimeout(() => {
    // Se esconde, pero el pendiente sigue vivo hasta caducar: reabrir
    // la app dentro de la ventana lo reofrece.
    visible.value = false;
  }, ms);
}

/** Carga y valida el pendiente contra la BD fresca. */
async function refrescar(esReofrecida: boolean) {
  const p = await leerDeshacerPendiente();
  if (!p) {
    pendiente.value = null;
    visible.value = false;
    return;
  }
  const fiado = await db.fiados.get(p.fiadoId).catch(() => undefined);
  const validacion = validarDeshacerPendiente(p, fiado, configStore.cfg.periodoInicio);
  if (!validacion.ok) {
    // Caducado o ya no es la inversa exacta: se limpia en silencio al
    // reofrecer (al tocar Deshacer sí se explica, ver deshacer()).
    await borrarDeshacerPendiente();
    pendiente.value = null;
    visible.value = false;
    return;
  }
  // P3 (revisión oleada 1): la deuda restante se recalcula al
  // mostrar, no se fía de la foto guardada al saldar: entre el
  // saldar y reabrir la app el cliente pudo abonar otra deuda (o
  // nacer una nueva) y el texto mentiría («aún debe $200» debiendo
  // $50). Se lee de la BD fresca, como la validación.
  const fiadosAhora = await db.fiados.toArray().catch(() => null);
  pendiente.value = fiadosAhora && fiado ? { ...p, deudaRestante: deudaTotalCliente(fiadosAhora, fiado) } : p;
  reofrecida.value = esReofrecida;
  visible.value = true;
  programarOcultado();
}

onMounted(() => {
  void refrescar(true);
  dejarDeEscuchar = alCambiarDeshacerPendiente(() => {
    // Un saldar nuevo (o el borrado) refresca la barra al momento.
    if (deshaciendo.value) return;
    void refrescar(false);
  });
});
onBeforeUnmount(() => {
  if (temporizador) clearTimeout(temporizador);
  dejarDeEscuchar?.();
});

/** ✕ / «Ya está bien»: el saldar queda hecho y ya no se reofrece. */
async function descartar() {
  visible.value = false;
  pendiente.value = null;
  await borrarDeshacerPendiente();
}

async function verRecibo() {
  const p = pendiente.value;
  if (!p) return;
  const fiado = await db.fiados.get(p.fiadoId).catch(() => undefined);
  const abono = fiado?.abonos?.find((a) => a.id === p.abonoId);
  if (fiado && abono) recibo.mostrarReciboAbono(fiado, abono);
}

function deshacer() {
  if (deshaciendo.value || !pendiente.value) return;
  // PIN paritario con corregir/anular un abono: Deshacer no es una
  // puerta trasera. Sin PIN activo, pedirPin ejecuta directo (1 toque).
  ui.pedirPin(() => void ejecutarDeshacer());
}

async function ejecutarDeshacer() {
  const p = pendiente.value;
  if (!p || deshaciendo.value) return;
  deshaciendo.value = true;
  try {
    // Revalidar contra la BD fresca en el momento del toque.
    const fiado = await db.fiados.get(p.fiadoId).catch(() => undefined);
    const validacion = validarDeshacerPendiente(p, fiado, configStore.cfg.periodoInicio);
    if (!validacion.ok) {
      await borrarDeshacerPendiente();
      pendiente.value = null;
      visible.value = false;
      toastMsg('Ya no se puede deshacer desde aquí. Corrígelo en Fiados.', TOAST.WARN);
      return;
    }
    // Reclamar y anular van juntos: el pendiente se borra ANTES de
    // corregir para que un doble toque (o reabrir a mitad) no anule
    // dos veces; si la corrección falla, se restaura si sigue válido.
    await borrarDeshacerPendiente();
    try {
      const res = await fiadosStore.corregirAbono(p.fiadoId, p.abonoId, 0, 'Toque sin querer');
      pendiente.value = null;
      visible.value = false;
      const deudaTotal = deudaTotalCliente(fiadosStore.fiados, res.fiado);
      toastMsg(
        deudaTotal > 0
          ? 'Listo. ' + p.cliente + ' vuelve a deber ' + fmt(deudaTotal) + ' en total.'
          : 'Listo. ' + p.cliente + ' vuelve a deber ' + fmt(p.monto) + '.'
      );
    } catch (e) {
      // Restaurar el pendiente para poder reintentar dentro de la ventana.
      const fiadoAhora = await db.fiados.get(p.fiadoId).catch(() => undefined);
      const abono = fiadoAhora?.abonos?.find((a) => a.id === p.abonoId);
      if (fiadoAhora && abono && validarDeshacerPendiente(p, fiadoAhora, configStore.cfg.periodoInicio).ok) {
        await guardarDeshacerSaldar({
          fiado: fiadoAhora,
          abono,
          deudaRestante: p.deudaRestante,
          periodoInicio: p.periodoInicio,
          ahora: p.creadoEn,
        });
      }
      toastMsg(mensajeErrorClaro(e), TOAST.BAD);
    }
  } finally {
    deshaciendo.value = false;
  }
}
</script>

<style scoped>
.barra-deshacer {
  position: fixed;
  left: 0.6rem;
  right: 0.6rem;

  /* Sobre la navegación inferior fija (.nav: bottom 0.6rem, ~4.2rem). */
  bottom: calc(5.1rem + env(safe-area-inset-bottom));
  z-index: 60;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.6rem 0.8rem;
  border-radius: 1rem;
  background: var(--card);
  border: 1px solid var(--brd);
  box-shadow: 0 8px 28px rgb(15 23 42 / 22%);
}

.barra-deshacer-texto {
  flex: 1;
  min-width: 0;
  font-weight: 700;
}

.barra-deshacer-limite {
  font-weight: 400;
  font-size: 0.8rem;
  color: var(--mut);
}

.barra-deshacer-btn {
  min-height: 48px;
  min-width: 48px;
  padding: 0.5rem 0.9rem;
  border-radius: 0.8rem;
  border: 1px solid var(--pri);
  background: var(--pri);
  color: #fff;
  font-weight: 700;
  cursor: pointer;
}

.barra-deshacer-btn.ghost {
  background: transparent;
  color: var(--pri-txt, var(--pri));
}

.barra-deshacer-btn:disabled {
  opacity: 0.6;
}
</style>
