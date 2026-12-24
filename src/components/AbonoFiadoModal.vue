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
          de {{ fiado ? fmt(fiado.total) : ''
          }}<span v-if="deudaTotal > (fiado ? saldoPendienteDe(fiado) : 0)">
            · en total debe {{ fmt(deudaTotal) }}</span
          >
        </DialogDescription>
        <div v-if="fiado" class="abono-chips">
          <button type="button" class="link-btn" @click="monto = String(saldoPendienteDe(fiado))">
            Todo {{ fmt(saldoPendienteDe(fiado)) }}
          </button>
          <button
            type="button"
            class="link-btn"
            @click="monto = String(Math.round(saldoPendienteDe(fiado) * 50) / 100)"
          >
            Mitad {{ fmt(Math.round(saldoPendienteDe(fiado) * 50) / 100) }}
          </button>
        </div>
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
        <!-- Fecha plegada (oleada 2, frente 48): hoy por defecto, sin
             toques extra; «Fue otro día» despliega el selector. -->
        <div class="u-4d1411da">
          <span class="u-4f571e53">Fecha: {{ etiquetaFechaAbono }}</span>
          <button type="button" class="link-btn" @click="fechaAbierta = !fechaAbierta">
            {{ fechaAbierta ? 'Ocultar fecha' : 'Fue otro día' }}
          </button>
          <template v-if="fechaAbierta">
            <label class="u-4f571e53" for="abono-fecha">Día en que pagó</label>
            <input
              class="u-16000cc0"
              id="abono-fecha"
              v-model="fechaAbono"
              type="date"
              :min="fechaMinAbono"
              :max="hoyLocal()"
            />
          </template>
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
import { estadoFiadoDe } from '../types';
import {
  useFiadosStore,
  saldoPendienteDe,
  abonoRecienRegistradoDe,
  avisoPlausibilidadAbono,
  deudaTotalCliente,
  resolverFechaAbono,
} from '../stores/useFiadosStore';
import { useConfigStore } from '../stores/useConfigStore';
import { db } from '../db';
import { fechaLocal, fechaLocalHaceDias, hoyLocal } from '../utils/fecha';
import { useSaldarFiado } from '../composables/useSaldarFiado';
import { useUIStore } from '../stores/useUIStore';
import { useRecibo } from '../composables/useRecibo';
import { useDialogoLocal } from '../composables/useDialogoLocal';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';

/** `montoInicial`: el aviso de vencido abre el abono con el saldo ya
 *  puesto; sin él, el formulario arranca vacío como siempre. */
const props = withDefaults(defineProps<{ fiado: Fiado | null; montoInicial?: number | null }>(), {
  montoInicial: null,
});
const emit = defineEmits<{
  cerrar: [];
  /** El abono quedó registrado (la ficha refresca su historial). */
  registrado: [actualizado: Fiado];
}>();

const ui = useUIStore();
const configStore = useConfigStore();
const fiadosStore = useFiadosStore();
const recibo = useRecibo();
const { registrarDeshacerSiPagado } = useSaldarFiado();

const monto = ref('');
const nota = ref('');
const guardando = ref(false);
/** Día en que pagó ('' = hoy). Plegado tras «Fue otro día». */
const fechaAbono = ref('');
const fechaAbierta = ref(false);
const arqueoConfirmado = ref(false);

/** El selector no ofrece días de períodos cerrados (la guarda del store manda). */
const fechaMinAbono = computed(() => fechaLocal(configStore.cfg.periodoInicio));
const etiquetaFechaAbono = computed(() => {
  if (!fechaAbono.value || fechaAbono.value === hoyLocal()) return 'hoy';
  if (fechaAbono.value === fechaLocalHaceDias(1)) return 'ayer';
  return fechaAbono.value;
});

// Al abrir con otro fiado, el formulario arranca vacío.
watch(
  () => props.fiado?.id,
  () => {
    monto.value = props.montoInicial != null && props.montoInicial > 0 ? String(props.montoInicial) : '';
    nota.value = '';
    fechaAbono.value = '';
    fechaAbierta.value = false;
    arqueoConfirmado.value = false;
  }
);

/** Deuda total del cliente en todos sus fiados (#21). */
const deudaTotal = computed(() => (props.fiado ? deudaTotalCliente(fiadosStore.fiados, props.fiado) : 0));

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
  if (monto.value.trim() || nota.value.trim() || fechaAbono.value) {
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
  // Guardas de fecha en texto llano antes de guardar (el store las
  // repite dentro de la transacción con datos frescos).
  let avisoPeriodoActual = false;
  let fechaHecho = '';
  try {
    const resuelta = resolverFechaAbono(fechaAbono.value || null, {
      periodoInicio: configStore.cfg.periodoInicio,
      fechaVenta: f.fechaVenta,
    });
    avisoPeriodoActual = resuelta.avisoPeriodoActual;
    fechaHecho = resuelta.fecha;
  } catch (e) {
    toastMsg(mensajeErrorClaro(e), TOAST.BAD);
    return;
  }
  // Arqueo ya hecho (frente 48): si pagó antes del último arqueo y ese
  // dinero ya estaba en caja al arquear, el ajuste de esa noche quedó
  // de más. Se avisa y se registra sin tocar el arqueo si Alain lo
  // confirma; nunca se ofrece «con fecha de hoy» como arreglo, porque
  // el saldo de caja ignora la fecha y el descuadre seguiría vivo.
  if (fechaAbono.value && fechaAbono.value < hoyLocal() && !arqueoConfirmado.value) {
    try {
      const arqueos = await db.arqueos.toArray();
      const ultimoArqueo = arqueos
        .map((a) => a.fecha)
        .filter(Boolean)
        .sort()
        .pop();
      if (ultimoArqueo && fechaHecho < ultimoArqueo) {
        ui.confirmar({
          titulo: '⚠ Ya arqueaste la caja después de ese día',
          tono: 'warn',
          msg:
            'Este abono es de ' +
            etiquetaFechaAbono.value +
            ' y después arqueaste la caja. Si este dinero ya estaba en la caja al arquear, el ajuste de esa noche quedó de más y habrá que corregirlo en el arqueo.\n\n¿Registrar el abono sin tocar el arqueo?',
          onOk: () => {
            arqueoConfirmado.value = true;
            void confirmarAbono();
          },
        });
        return;
      }
    } catch (e) {
      console.warn('arqueo al abonar con fecha pasada', e);
    }
  }
  guardando.value = true;
  try {
    const actualizado = await fiadosStore.registrarAbono(f.id, montoNum, nota.value, {
      fecha: fechaAbono.value || null,
    });
    emit('cerrar');
    emit('registrado', actualizado);
    // El toast dice el monto REGISTRADO, no el tecleado: si tecleó más
    // que el saldo, a caja entró solo el saldo (defecto vecino §5.2).
    // El abono de este toque se busca por registradaEn: si fue
    // retroactivo, el «último» por fecha del hecho sería otro.
    const abono = abonoRecienRegistradoDe(actualizado);
    const registrado = abono ? abono.monto : Math.min(montoNum, saldoPendienteDe(f));
    // La confirmación nombra el día: es lo que evita registrarlo dos
    // veces por «no lo vi» cuando el abono fue de otro día.
    const esRetroactivo = !!fechaAbono.value && fechaAbono.value < hoyLocal();
    const textoDia = esRetroactivo ? 'Abono de ' + etiquetaFechaAbono.value + ' registrado: ' : 'Abono registrado: ';
    const textoPeriodo = avisoPeriodoActual ? ' Ese día cerraste el período: contará en el período actual.' : '';
    if (estadoFiadoDe(actualizado) === 'pagado') {
      // Abono por el total = saldar: mismo camino, barra Deshacer
      // durable con la deuda total restante (#21) y [Recibo] en la
      // barra, sin toast «ya no debe nada» si le queda otra deuda.
      await registrarDeshacerSiPagado(actualizado);
      if (esRetroactivo || avisoPeriodoActual) toastMsg(textoDia + fmt(registrado) + '.' + textoPeriodo);
    } else {
      const quedanFiado = saldoPendienteDe(actualizado);
      const quedanTotal = deudaTotalCliente(fiadosStore.fiados, actualizado);
      toastMsg(
        textoDia +
          fmt(registrado) +
          ' — quedan ' +
          fmt(quedanFiado) +
          (quedanTotal > quedanFiado ? ' de este fiado; en total debe ' + fmt(quedanTotal) : '') +
          '.' +
          textoPeriodo
      );
      // Recibo de abono (#8): con el ajuste de recibo activado se ofrece
      // el comprobante del abono recién registrado.
      if (abono) recibo.ofrecerReciboAbono(actualizado, abono);
    }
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

.aviso-plausibilidad {
  color: var(--warn-txt);
  font-weight: 700;
}
</style>
