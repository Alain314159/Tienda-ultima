<template>
  <!-- CORREGIR REGISTRO (compartido abono/ajuste/arqueo, salida a
       errores §3.0): un solo diálogo con el valor actual precargado,
       motivo chip «Error al teclear» preseleccionado, resumen en una
       frase antes de guardar, «Anular» secundario en el mismo diálogo
       y PIN solo si está activo, pedido al tocar Guardar.
       La API completa está documentada en el bloque de script. -->
  <DialogRoot :open="abierto" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="modal no-print" />
      <DialogContent class="modal-box densidad-pantalla">
        <DialogTitle as="div" class="modal-title">{{ titulo }}</DialogTitle>
        <DialogDescription v-if="contexto" as="p" class="texto-09 corregir-contexto">
          {{ contexto }}
        </DialogDescription>
        <p v-if="aviso" class="texto-08 corregir-aviso">{{ aviso }}</p>

        <div v-if="conSigno" class="grid2" role="group" aria-label="Quitar o añadir">
          <button
            type="button"
            class="btn"
            :class="signo === 'quitar' ? 'warn' : 'ghost'"
            :aria-pressed="signo === 'quitar'"
            :disabled="guardando"
            @click="setSigno('quitar')"
          >
            {{ etiquetaQuitar }}
          </button>
          <button
            type="button"
            class="btn"
            :class="signo === 'anadir' ? 'ok' : 'ghost'"
            :aria-pressed="signo === 'anadir'"
            :disabled="guardando"
            @click="setSigno('anadir')"
          >
            {{ etiquetaAnadir }}
          </button>
        </div>

        <div>
          <label class="fld-label" :for="idValor">{{ etiquetaValor }}</label>
          <input
            :id="idValor"
            ref="inputValor"
            v-model="valorTexto"
            type="text"
            inputmode="decimal"
            :disabled="guardando"
            @input="alTeclearValor"
            autocomplete="off"
          />
        </div>

        <div v-if="muestraCosto">
          <label class="fld-label" :for="idCosto">{{ etiquetaCosto }}</label>
          <input
            :id="idCosto"
            v-model="costoTexto"
            type="text"
            inputmode="decimal"
            :disabled="guardando"
            @input="anulando = false"
            autocomplete="off"
          />
        </div>

        <div>
          <span class="fld-label" :id="idMotivoLabel">¿Qué pasó?</span>
          <div class="corregir-chips" role="group" :aria-labelledby="idMotivoLabel">
            <button
              v-for="chip in chips"
              :key="chip"
              type="button"
              class="btn ghost corregir-chip"
              :class="{ 'corregir-chip-activo': chipElegido === chip }"
              :aria-pressed="chipElegido === chip"
              :disabled="guardando"
              @click="elegirChip(chip)"
            >
              {{ chip }}
            </button>
          </div>
          <label class="sr-only" :for="idMotivoTexto">Cuenta qué pasó (opcional)</label>
          <input
            :id="idMotivoTexto"
            ref="inputMotivo"
            v-model="motivoTexto"
            type="text"
            :maxlength="MOTIVO_CORRECCION_MAX"
            placeholder="Cuenta qué pasó (opcional)"
            autocorrect="on"
            autocapitalize="sentences"
            :disabled="guardando"
          />
        </div>

        <p class="corregir-resumen" aria-live="polite">{{ resumenVisible }}</p>

        <button type="button" class="btn ok" :disabled="!puedeGuardar" @click="tocarGuardar">
          {{ guardando ? 'Guardando…' : 'Guardar corrección' }}
        </button>
        <button type="button" class="btn ghost corregir-anular" :disabled="!puedeAnular" @click="tocarAnular">
          {{ textoAnular }}
        </button>
        <button type="button" class="btn ghost" :disabled="guardando" @click="pedirCerrar">Cancelar</button>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
/**
 * Diálogo compartido para corregir un abono, un ajuste/merma o un
 * arqueo (salida a errores, diseño §3.0). Zona compartida: las tres
 * piezas lo consumen con su configuración y nadie más lo edita en
 * paralelo. Este componente NO escribe en la base ni conoce stores de
 * negocio: recoge valor + motivo, pide el PIN al guardar si está
 * activo y entrega los datos a la acción de la pieza.
 *
 * API — props:
 * - `abierto` (v-model:abierto): si el diálogo se ve. Al pasar a true
 *   el formulario se precarga desde cero con el valor actual, el chip
 *   «Error al teclear» preseleccionado y el valor seleccionado para
 *   teclear encima. Para corregir otro registro, cerrar y volver a
 *   abrir (o cambiar `clave` con el diálogo abierto).
 * - `clave`: identidad del registro (p. ej. el id del abono). Si
 *   cambia con el diálogo abierto, se precarga de nuevo.
 * - `titulo`: «Corregir abono» / «Corregir ajuste» / «Corregir arqueo».
 * - `contexto`: una línea de quién/qué y cuándo, con el valor
 *   registrado («Abono de María · 20/12/26 10:30 · registrado $1,000.00»).
 * - `aviso` (opcional): línea extra simple, p. ej. que el arqueo se
 *   contó por billetes y ese conteo se quita al corregir el total.
 * - `etiquetaValor`: «Monto correcto» / «Cantidad correcta» /
 *   «Efectivo contado correcto».
 * - `valorActual`: valor vigente del registro. En ajuste va CON signo
 *   (− quita, + añade) y el diálogo muestra la magnitud con selector
 *   Quitar/Añadir precargado según el signo; en abono/arqueo sin signo.
 * - `conSigno` (ajuste): muestra el selector Quitar/Añadir.
 *   `etiquetaQuitar`/`etiquetaAnadir` permiten «Quitar (merma)» etc.
 * - `costoUnitarioActual` (ajuste): si no es null/undefined y el
 *   selector está en Añadir, se muestra el costo por unidad
 *   precargado (`etiquetaCosto`). En Quitar no se muestra y llega
 *   null en los datos.
 * - `motivoExtra`: segundo chip según la pieza («Cliente se
 *   arrepintió» en abono, «Conteo equivocado» en ajuste/arqueo; ver
 *   `motivosCorreccion` en types/correcciones). Los chips son
 *   «Error al teclear» (preseleccionado), ese y «Otro», que enfoca el
 *   texto libre opcional. El motivo guardado es el texto libre si se
 *   escribió algo; si no, el chip.
 * - `textoAnular`: «Anular este abono» / «…ajuste» / «…arqueo».
 *   Secundario en el mismo diálogo: pone el valor en `valorAnulado` y
 *   el resumen cambia a la frase de anulación, sin otro diálogo.
 * - `valorAnulado`: valor al que lleva Anular. 0 en abono/ajuste; en
 *   arqueo, el `cajaSistema` original (anular deja la diferencia en 0,
 *   no el contado en 0).
 * - `maximo` + `textoMaximo` (abono): tope del valor; si se pasa,
 *   Guardar se desactiva y el resumen muestra `textoMaximo` (frase
 *   simple con la salida, p. ej. lo máximo que puede quedar).
 * - `textoValorInvalido`: frase si el valor está vacío, no es número
 *   o es negativo (en arqueo: «Escribe cuánto efectivo hay, 0 o más»).
 * - `resumen(valor, anulando, costoUnitario)`: frase simple y viva de
 *   qué va a pasar, la pone cada pieza («María volverá a deber $900 y
 *   la caja bajará $900»). Solo se llama con un valor válido y
 *   distinto del actual: si es el mismo valor, el diálogo muestra
 *   «Es el mismo valor: no hay nada que corregir» y desactiva Guardar.
 * - `bloqueo(valor, anulando, costoUnitario)` (opcional): devuelve
 *   una frase simple con la salida si esa corrección no se puede
 *   guardar (p. ej. quitar más existencia de la que hay), o null si
 *   se puede. Con bloqueo, el resumen muestra esa frase y Guardar se
 *   desactiva. Se evalúa en vivo mientras se teclea.
 * - `guardar(datos)`: acción de la pieza (su store). Recibe
 *   `DatosCorreccionRegistro` { valor (con signo en ajuste), motivo,
 *   anulando, costoUnitario }. Debe lanzar si no se pudo: el diálogo
 *   muestra el error en lenguaje claro y sigue abierto con lo
 *   tecleado. Si resuelve, el diálogo emite `guardado` y se cierra;
 *   el toast de éxito lo pone la pieza dentro de `guardar`.
 *
 * API — emits:
 * - `update:abierto(false)` y `cerrar`: al cancelar, con Escape,
 *   tocando fuera, con el botón atrás o tras guardar bien.
 * - `guardado(datos)`: tras guardar bien, antes de cerrarse.
 *
 * PIN: se pide al tocar Guardar y solo si está activo (`pedirPin` del
 * UI store, el patrón existente). Abrir y cancelar no pide nada. Si el
 * PIN falla, se cancela o está bloqueado, no se guarda y el diálogo
 * sigue abierto con lo tecleado.
 *
 * Doble toque: Guardar se desactiva mientras guarda y una segunda
 * llamada en curso se ignora; el store de cada pieza además hace
 * no-op si el valor ya es el destino.
 */
import { ref, computed, watch, nextTick, useId } from 'vue';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { m, parsearNumeroTexto } from '../utils/numero';
import { fmtCant } from '../utils/formato';
import { useUIStore } from '../stores/useUIStore';
import { useDialogoLocal } from '../composables/useDialogoLocal';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';
import {
  MOTIVO_CORRECCION_MAX,
  MOTIVO_CORRECCION_PRESELECCIONADO,
  motivoCorreccionFinal,
  type DatosCorreccionRegistro,
} from '../types/correcciones';

const props = withDefaults(
  defineProps<{
    abierto: boolean;
    clave?: string;
    titulo: string;
    contexto?: string;
    aviso?: string;
    etiquetaValor: string;
    valorActual: number;
    conSigno?: boolean;
    etiquetaQuitar?: string;
    etiquetaAnadir?: string;
    costoUnitarioActual?: number | null;
    etiquetaCosto?: string;
    motivoExtra?: string | undefined;
    textoAnular?: string;
    valorAnulado?: number;
    maximo?: number | null;
    textoMaximo?: string;
    textoValorInvalido?: string;
    resumen: (valor: number, anulando: boolean, costoUnitario: number | null) => string;
    bloqueo?: ((valor: number, anulando: boolean, costoUnitario: number | null) => string | null) | undefined;
    guardar: (datos: DatosCorreccionRegistro) => Promise<void>;
  }>(),
  {
    clave: '',
    contexto: '',
    aviso: '',
    conSigno: false,
    etiquetaQuitar: 'Quitar',
    etiquetaAnadir: 'Añadir',
    costoUnitarioActual: null,
    etiquetaCosto: 'Costo por unidad',
    motivoExtra: '',
    textoAnular: 'Anular este registro',
    valorAnulado: 0,
    maximo: null,
    textoMaximo: '',
    textoValorInvalido: 'Escribe un valor de 0 o más.',
    bloqueo: undefined,
  }
);

const emit = defineEmits<{
  'update:abierto': [abierto: boolean];
  cerrar: [];
  guardado: [datos: DatosCorreccionRegistro];
}>();

const ui = useUIStore();

const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
const idValor = 'corregir-valor-' + uid;
const idCosto = 'corregir-costo-' + uid;
const idMotivoLabel = 'corregir-motivo-' + uid;
const idMotivoTexto = 'corregir-motivo-texto-' + uid;

const inputValor = ref<HTMLInputElement | null>(null);
const inputMotivo = ref<HTMLInputElement | null>(null);

const valorTexto = ref('');
const costoTexto = ref('');
const signo = ref<'quitar' | 'anadir'>('quitar');
const chipElegido = ref(MOTIVO_CORRECCION_PRESELECCIONADO);
const motivoTexto = ref('');
const anulando = ref(false);
const guardando = ref(false);

const chips = computed(() => {
  const lista = [MOTIVO_CORRECCION_PRESELECCIONADO];
  if (props.motivoExtra && props.motivoExtra !== MOTIVO_CORRECCION_PRESELECCIONADO) lista.push(props.motivoExtra);
  lista.push('Otro');
  return lista;
});

/** Precarga completa: valor actual, signo, costo y chip preseleccionado. */
function precargar() {
  signo.value = props.valorActual > 0 ? 'anadir' : 'quitar';
  valorTexto.value = fmtCant(Math.abs(m(props.valorActual)));
  costoTexto.value =
    props.costoUnitarioActual === null || props.costoUnitarioActual === undefined
      ? ''
      : fmtCant(m(props.costoUnitarioActual));
  chipElegido.value = MOTIVO_CORRECCION_PRESELECCIONADO;
  motivoTexto.value = '';
  anulando.value = false;
  guardando.value = false;
}

// Al abrir (o al cambiar de registro con el diálogo abierto) se
// precarga y el valor queda seleccionado para teclear encima.
watch(
  () => [props.abierto, props.clave] as const,
  ([abierto]) => {
    if (!abierto) return;
    precargar();
    void nextTick(() => {
      inputValor.value?.focus();
      inputValor.value?.select();
    });
  },
  { immediate: true }
);

// Botón atrás de Android: cierra este diálogo antes de navegar.
useDialogoLocal(
  'corregir-registro-' + uid,
  computed(() => props.abierto),
  pedirCerrar
);

/**
 * Parseo estricto de lo tecleado con la misma función que n()/
 * nDinero() (utils/numero): vacío, texto o basura de separadores
 * («1..5», «1.000.50») no valen — un campo vacío no puede parecer
 * una anulación ni la basura inventar otro número. Acepta coma o
 * punto decimal y miles («1.000,50»); en dinero (abono/arqueo y el
 * costo) un separador con 3 dígitos detrás es miles («10,000» =
 * 10000, como lo pinta la app), en cantidad no («1,500» = 1.5).
 */
function parsear(texto: string, dinero: boolean): number {
  const x = parsearNumeroTexto(texto, dinero);
  return isFinite(x) ? m(x) : NaN;
}

const magnitud = computed(() => parsear(valorTexto.value, !props.conSigno));
const valor = computed(() => {
  if (!isFinite(magnitud.value)) return NaN;
  if (!props.conSigno) return magnitud.value;
  return magnitud.value === 0 ? 0 : signo.value === 'quitar' ? -magnitud.value : magnitud.value;
});
const muestraCosto = computed(
  () =>
    props.conSigno &&
    signo.value === 'anadir' &&
    props.costoUnitarioActual !== null &&
    props.costoUnitarioActual !== undefined
);
const costoUnitario = computed<number | null>(() => (muestraCosto.value ? parsear(costoTexto.value, true) : null));

const valorValido = computed(
  () =>
    isFinite(valor.value) &&
    magnitud.value >= 0 &&
    (!muestraCosto.value || (costoUnitario.value !== null && isFinite(costoUnitario.value) && costoUnitario.value >= 0))
);
const pasaMaximo = computed(
  () => props.maximo !== null && props.maximo !== undefined && isFinite(valor.value) && valor.value > m(props.maximo)
);
const sinCambio = computed(() => {
  if (!valorValido.value) return false;
  if (valor.value !== m(props.valorActual)) return false;
  if (!muestraCosto.value) return true;
  return costoUnitario.value === m(props.costoUnitarioActual as number);
});
const bloqueoVisible = computed(() => {
  if (!valorValido.value || sinCambio.value || pasaMaximo.value || !props.bloqueo) return null;
  return props.bloqueo(valor.value, anulando.value, costoUnitario.value);
});

const resumenVisible = computed(() => {
  if (!valorValido.value) return props.textoValorInvalido;
  if (pasaMaximo.value) return props.textoMaximo || props.textoValorInvalido;
  if (sinCambio.value) return 'Es el mismo valor: no hay nada que corregir';
  if (bloqueoVisible.value) return bloqueoVisible.value;
  return props.resumen(valor.value, anulando.value, costoUnitario.value);
});

const puedeGuardar = computed(
  () => !guardando.value && valorValido.value && !sinCambio.value && !pasaMaximo.value && !bloqueoVisible.value
);
const puedeAnular = computed(
  () => !guardando.value && !anulando.value && m(props.valorActual) !== m(props.valorAnulado)
);

function alTeclearValor() {
  // Teclear a mano deja de ser «Anular» aunque se escriba el mismo
  // valor: el store trata ese valor como anulación donde toca.
  anulando.value = false;
}

function setSigno(nuevo: 'quitar' | 'anadir') {
  signo.value = nuevo;
  anulando.value = false;
}

function elegirChip(chip: string) {
  chipElegido.value = chip;
  if (chip === 'Otro') void nextTick(() => inputMotivo.value?.focus());
}

function tocarAnular() {
  anulando.value = true;
  if (props.conSigno) signo.value = props.valorAnulado > 0 ? 'anadir' : 'quitar';
  valorTexto.value = fmtCant(Math.abs(m(props.valorAnulado)));
}

function pedirCerrar() {
  if (guardando.value) return;
  emit('update:abierto', false);
  emit('cerrar');
}

/** reka-ui cierra con Escape/click fuera -> mismo camino que Cancelar. */
function onOpenChange(open: boolean) {
  if (!open) pedirCerrar();
}

function tocarGuardar() {
  if (!puedeGuardar.value) return;
  const datos: DatosCorreccionRegistro = {
    valor: valor.value,
    motivo: motivoCorreccionFinal(chipElegido.value, motivoTexto.value),
    anulando: anulando.value,
    costoUnitario: costoUnitario.value,
  };
  // PIN solo si está activo y en este momento (pedirPin ejecuta
  // directo si no lo está). Si el PIN falla o se cancela, ejecutar
  // nunca corre: el diálogo sigue abierto con lo tecleado.
  ui.pedirPin(() => {
    void ejecutar(datos);
  });
}

async function ejecutar(datos: DatosCorreccionRegistro) {
  if (guardando.value) return; // doble toque: un solo guardado
  guardando.value = true;
  try {
    await props.guardar(datos);
    emit('guardado', datos);
    emit('update:abierto', false);
    emit('cerrar');
  } catch (e) {
    toastMsg(mensajeErrorClaro(e), TOAST.BAD);
  } finally {
    guardando.value = false;
  }
}
</script>

<style scoped>
.corregir-contexto {
  margin: 0 0 0.75rem;
}

.corregir-aviso {
  margin: 0 0 0.75rem;
  color: var(--mut);
}

.corregir-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-bottom: 0.5rem;
}

.corregir-chip {
  width: auto;
  flex: 1 1 auto;
  margin-bottom: 0;
  padding: 0.55rem 0.7rem;
}

.corregir-chip-activo {
  background: var(--pri);
  border-color: var(--pri);
  color: #fff;
}

.corregir-resumen {
  margin: 0.75rem 0;
  font-weight: 700;
}

.corregir-anular {
  color: var(--bad-txt);
}
</style>
