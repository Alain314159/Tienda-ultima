<template>
  <section v-if="sec === 'turnos-empleados'" class="fade-up">
    <h1 class="view-title">Turnos y empleados</h1>
    <div class="card">
      <h2 class="card-title">
        <icon name="users" :size="18" :color="sec === 'turnos-empleados' ? '#2196F3' : mutColor"></icon> Turnos y
        empleados
      </h2>
      <div class="info-box" style="margin-bottom: 0.6rem">
        El cuadre por turno está aparcado por decisión de Alain (2026-12-09): no se puede activar. Aquí solo se controla
        el modo empleado. Los dos interruptores vivían en Ajustes; se mudaron aquí (HITO 3) para no duplicarlos.
      </div>
      <div class="set-row">
        <span class="lbl"><icon name="calendar" :size="18"></icon> Cuadre por turno</span>
        <label class="switch">
          <!-- R3 E3: el texto está en un span hermano fuera del label:
               el input lleva su propio nombre accesible, como los demás
               interruptores de la app. -->
          <!-- ADR-0014 (2026-12-09): el cuadre por turno está APARCADO:
               el interruptor no es un v-model directo (mismo patrón que
               el modo empleado de abajo): encenderlo se rechaza siempre
               y el checkbox vuelve a su estado real; apagarlo sí se
               permite, para quien lo tuviera encendido de antes. -->
          <input
            type="checkbox"
            :checked="cfg.turnosActivos"
            aria-label="Cuadre por turno"
            @change="cambiarCuadrePorTurno"
          />
          <span class="slider"></span>
        </label>
      </div>
      <div style="font-size: 0.72rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
        Permite abrir y cerrar turnos de venta con su cuadre de caja (ventas, efectivo esperado y diferencia).
        <strong>Aparcado por decisión de Alain (2026-12-09): no se puede activar.</strong> Si lo tenías encendido,
        apágalo aquí; los turnos ya cerrados se siguen consultando en Resúmenes.
      </div>

      <div class="set-row">
        <span class="lbl"><icon name="users" :size="18"></icon> Modo empleado</span>
        <label class="switch">
          <input type="checkbox" :checked="cfg.modoEmpleado" aria-label="Modo empleado" @change="cambiarModoEmpleado" />
          <span class="slider"></span>
        </label>
      </div>
      <div style="font-size: 0.72rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
        Solo permite vender. Para salir hace falta el PIN del dueño. Necesitas tener el PIN activado para encenderlo.
      </div>
    </div>

    <!-- Cuadre por Turno: solo si el interruptor está encendido (cfg.turnosActivos, apagado por defecto). -->
    <PanelTurno v-if="cfg.turnosActivos" @ver-cuadre="verCuadreTurno" />
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { puedeActivarModoEmpleado } from '../services/modoEmpleado';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import type { Turno } from '../types';
import PanelTurno from '../components/PanelTurno.vue';

const router = useRouter();
const configStore = useConfigStore();
const ui = useUIStore();

const sec = 'turnos-empleados';
const cfg = configStore.cfg;
const mutColor = computed(() => (configStore.tema === 'dark' ? '#94a3b8' : '#6b7280'));

function guardarCfg() {
  return configStore.guardarCfg();
}

/**
 * Cuadre por turno APARCADO (ADR-0014, decisión de Alain 2026-12-09):
 * el interruptor no se puede encender. El cambio se rechaza y el
 * checkbox vuelve a su estado real (mismo patrón que el modo empleado:
 * al no cambiar nada reactivo Vue no lo re-renderiza). Apagarlo sí se
 * permite: quien lo tuviera encendido de antes puede salir del modo
 * turnos, y los turnos ya cerrados se siguen viendo en Resúmenes.
 */
function cambiarCuadrePorTurno(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.checked) {
    input.checked = false;
    return toastMsg('El cuadre por turno está aparcado: no se puede activar.', TOAST.BAD);
  }
  cfg.turnosActivos = false;
  guardarCfg();
}

// ===== MODO EMPLEADO: el interruptor no es un v-model directo porque
// encenderlo exige tener PIN configurado, y apagarlo exige el PIN.
// El checkbox va con :checked: si se rechaza el cambio, queda como estaba.
// Ojo: el navegador ya marcó el interruptor al hacer clic; si el cambio se
// rechaza (o el PIN se cancela) hay que devolverlo a mano a su estado real,
// porque al no cambiar nada reactivo Vue no lo re-renderiza y se quedaría
// encendido en pantalla aunque el modo siga apagado (o al revés).
// (Movido de AjustesModal en el HITO 3, sin tocar la lógica.)
function cambiarModoEmpleado(e: Event) {
  const input = e.target as HTMLInputElement;
  const encender = input.checked;
  if (encender) {
    if (!puedeActivarModoEmpleado(cfg)) {
      input.checked = false;
      return toastMsg(
        'Activa primero el PIN en Seguridad: sin PIN cualquiera podría salir del modo empleado.',
        TOAST.BAD
      );
    }
    cfg.modoEmpleado = true;
    guardarCfg();
    // La App cierra los paneles y lleva a Ventas al activarse (watch en App.vue).
    toastMsg('Modo empleado activado: solo se puede vender', TOAST.OK);
    return;
  }
  // Apagar solo lo puede hacer el dueño con su PIN. La salida normal es el
  // botón "Salir" del aviso de App.vue, que también pide el PIN.
  // Mientras se pide el PIN el modo sigue encendido: el interruptor vuelve
  // a su estado real (si el PIN se cancela o falla, no se apaga nada).
  input.checked = true;
  ui.pedirPin(() => {
    cfg.modoEmpleado = false;
    guardarCfg();
    toastMsg('Modo empleado desactivado', TOAST.OK);
  });
}

/**
 * Cuadre de un turno cerrado (HITO 2): el cuadre y el Libro Diario
 * viven en Resúmenes; desde aquí solo se navega allí con el turno en
 * la query (?turno=<id>) y ResumenesView genera su cuadre con las
 * mismas reglas (ventas no anuladas, COGS FIFO, gastos y mermas del
 * rango). (Movido de ReportesView en el HITO 3, sin tocar la lógica.)
 */
function verCuadreTurno(t: Turno) {
  router.push({ name: 'resumenes', query: { turno: t.id } });
}
</script>
