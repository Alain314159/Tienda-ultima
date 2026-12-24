<template>
  <!-- LISTA DE ABONOS DE UN FIADO (salida a errores §3.1, defecto
       vecino §5.1): antes solo se veía el último abono y un abono mal
       tecleado no tenía salida. Aquí cada abono se ve (fecha, monto,
       nota, rastro de correcciones) con su icono de recibo y su icono
       de corregir. Compartido por Fiados y la ficha de cliente. -->
  <div v-if="fiado.abonos && fiado.abonos.length" class="lista-abonos">
    <button
      type="button"
      class="hist-icon-btn con-numero"
      :title="desplegado ? 'Ocultar abonos' : 'Ver abonos'"
      :aria-expanded="desplegado"
      :aria-label="(desplegado ? 'Ocultar' : 'Ver') + ' abonos de ' + fiado.cliente"
      @click="desplegado = !desplegado"
    >
      <icon name="eye" :size="18"></icon> {{ fiado.abonos.length }}
    </button>
    <div v-if="desplegado" class="lista-abonos-detalle">
      <div v-for="a in abonosMostrados" :key="a.id" class="abono-fila">
        <div class="abono-info">
          <span :class="{ 'abono-anulado': a.anulado }">
            {{ fmtFH(a.fecha) }} · <b>{{ fmt(a.monto) }}</b>
            <span v-if="a.anulado" class="badge out">ANULADO</span>
            <span v-if="a.nota"> · {{ a.nota }}</span>
          </span>
          <div v-if="registradoOtroDia(a)" class="det abono-rastro">registrado {{ etiquetaRegistrado(a) }}</div>
          <div v-for="c in a.correcciones || []" :key="c.id" class="det abono-rastro">
            Corregido el {{ fmtFH(c.fecha) }}: era {{ fmt(c.antesMonto) }}, quedó {{ fmt(c.despuesMonto) }} ·
            {{ c.motivo }}
          </div>
        </div>
        <div class="abono-acciones hist-acciones">
          <button
            v-if="!a.anulado && a.monto > 0"
            type="button"
            class="hist-icon-btn"
            title="Recibo"
            :aria-label="'Ver recibo del abono de ' + fmt(a.monto) + ' de ' + fiado.cliente"
            @click="recibo.mostrarReciboAbono(fiado, a)"
          >
            <icon name="receipt" :size="18"></icon>
          </button>
          <button
            v-if="permitirCorregir"
            type="button"
            class="hist-icon-btn abono-corregir"
            title="Corregir"
            :aria-label="'Corregir el abono de ' + fmt(a.monto) + ' de ' + fiado.cliente"
            @click="abrirCorregir(a)"
          >
            <icon name="edit" :size="18"></icon>
          </button>
        </div>
      </div>
    </div>

    <CorregirRegistroModal
      v-if="abonoCorrigiendo"
      v-model:abierto="dialogoAbierto"
      :clave="fiado.id + ':' + abonoCorrigiendo.id"
      titulo="Corregir abono"
      :contexto="contextoCorregir"
      etiqueta-valor="Monto correcto"
      :valor-actual="abonoCorrigiendo.monto"
      :motivo-extra="motivoExtra"
      texto-anular="Anular este abono"
      :valor-anulado="0"
      :maximo="maximoCorregir"
      :texto-maximo="textoMaximoCorregir"
      texto-valor-invalido="Escribe un monto de 0 o más."
      :resumen="resumenCorregir"
      :guardar="guardarCorreccion"
      @cerrar="abonoCorrigiendo = null"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * Lista desplegable de abonos de un fiado con corrección en el sitio
 * (salida a errores §3.1). Un solo diálogo `CorregirRegistroModal`:
 * monto precargado, chip «Error al teclear» preseleccionado, «Anular»
 * secundario, resumen en una frase simple y PIN solo si está activo
 * al guardar (lo pide el diálogo). En la variante empleado no se
 * muestra «Corregir» (`permitirCorregir: false`): corregir es del
 * dueño y las cuentas están dormidas, sin reactivar nada.
 */
import { ref, computed } from 'vue';
import type { AbonoFiado, Fiado } from '../types';
import { estadoFiadoDe } from '../types';
import type { DatosCorreccionRegistro } from '../types/correcciones';
import { motivosCorreccion } from '../types/correcciones';
import { fmt, fmtFH } from '../utils/formato';
import { fechaLocal, fechaMs, hoyLocal } from '../utils/fecha';
import { n } from '../utils/numero';
import { db } from '../db';
import { saldoCajaFresco } from '../services/saldoCaja';
import {
  useFiadosStore,
  saldoPendienteDe,
  maximoCorreccionAbono,
  resumenCorreccionAbono,
  deudaTotalCliente,
} from '../stores/useFiadosStore';
import { useCajaStore } from '../stores/useCajaStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useRecibo } from '../composables/useRecibo';
import { toastMsg } from '../utils/toast';
import CorregirRegistroModal from './CorregirRegistroModal.vue';

const props = withDefaults(defineProps<{ fiado: Fiado; permitirCorregir?: boolean }>(), {
  permitirCorregir: true,
});
const emit = defineEmits<{
  /** El abono quedó corregido/anulado/revivido (la ficha refresca). */
  corregido: [actualizado: Fiado];
}>();

const fiadosStore = useFiadosStore();
const cajaStore = useCajaStore();
const configStore = useConfigStore();
const recibo = useRecibo();

const desplegado = ref(false);
/**
 * El más reciente primero POR FECHA DEL HECHO (un abono retroactivo
 * registrado hoy va en su día, no arriba del todo); desempate por
 * registradaEn. Los anulados se quedan visibles con su rastro.
 */
const abonosMostrados = computed(() =>
  (props.fiado.abonos || [])
    .map((a, i) => ({ a, i }))
    .sort(
      (x, y) =>
        fechaMs(y.a.fecha) - fechaMs(x.a.fecha) ||
        fechaMs(y.a.registradaEn || y.a.fecha) - fechaMs(x.a.registradaEn || x.a.fecha) ||
        y.i - x.i
    )
    .map(({ a }) => a)
);

/** Doble fecha: se registró otro día del que pagó. */
function registradoOtroDia(a: AbonoFiado): boolean {
  return !!a.registradaEn && fechaLocal(a.registradaEn) !== fechaLocal(a.fecha);
}
function etiquetaRegistrado(a: AbonoFiado): string {
  if (!a.registradaEn) return '';
  return fechaLocal(a.registradaEn) === hoyLocal() ? 'hoy' : 'el ' + fmtFH(a.registradaEn);
}

// ===== CORREGIR UN ABONO =====
const abonoCorrigiendo = ref<AbonoFiado | null>(null);
const dialogoAbierto = ref(false);
/** Saldo de caja y espejo frescos al abrir, para el resumen exacto. */
const saldoCajaAlAbrir = ref(0);
const montoEnCajaAntes = ref(0);

const motivoExtra = motivosCorreccion('abono')[1];

const contextoCorregir = computed(() => {
  const a = abonoCorrigiendo.value;
  if (!a) return '';
  return (
    'Abono de ' +
    props.fiado.cliente +
    ' · ' +
    fmtFH(a.fecha) +
    ' · registrado ' +
    fmt(a.monto) +
    (a.anulado ? ' · anulado' : '')
  );
});
const maximoCorregir = computed(() =>
  abonoCorrigiendo.value ? maximoCorreccionAbono(props.fiado, abonoCorrigiendo.value.id) : null
);
const textoMaximoCorregir = computed(
  () =>
    'Lo máximo que puede quedar este abono es ' +
    fmt(maximoCorregir.value ?? 0) +
    ', porque el resto ya está pagado. Escribe ese monto o menos.'
);

function resumenCorregir(valor: number): string {
  const a = abonoCorrigiendo.value;
  if (!a) return '';
  // Deuda en otros fiados (#21): el resumen no dice «ya no deberá
  // nada» si al cliente le queda otra deuda.
  const deudaOtros = deudaTotalCliente(fiadosStore.fiados, props.fiado, props.fiado.id);
  return resumenCorreccionAbono(props.fiado, a, valor, saldoCajaAlAbrir.value, montoEnCajaAntes.value, deudaOtros);
}

async function abrirCorregir(a: AbonoFiado) {
  // Caja fresca (no el snapshot de la vista) para avisar si la caja
  // quedaría negativa; si la lectura falla, el saldo del store.
  saldoCajaAlAbrir.value = cajaStore.saldoCaja;
  montoEnCajaAntes.value = n(a.monto);
  try {
    saldoCajaAlAbrir.value = await saldoCajaFresco(n(configStore.capitalInicial));
    if (a.movId) {
      const mov = await db.movCaja.get(a.movId);
      montoEnCajaAntes.value = mov && mov.tipo === 'ingreso' ? n(mov.monto) : 0;
    } else {
      montoEnCajaAntes.value = 0;
    }
  } catch (e) {
    console.warn('saldo de caja al corregir abono', e);
  }
  abonoCorrigiendo.value = a;
  dialogoAbierto.value = true;
}

async function guardarCorreccion(datos: DatosCorreccionRegistro): Promise<void> {
  const a = abonoCorrigiendo.value;
  if (!a) return;
  const res = await fiadosStore.corregirAbono(props.fiado.id, a.id, datos.valor, datos.motivo);
  const saldo = saldoPendienteDe(res.fiado);
  // Deuda total tras corregir (#21): nunca «ya no debe nada» debiendo
  // otro fiado, y el total manda sobre el saldo de este fiado solo.
  const deudaTotal = deudaTotalCliente(fiadosStore.fiados, res.fiado);
  if (datos.valor === 0) {
    toastMsg(
      'Abono anulado: ' +
        props.fiado.cliente +
        ' vuelve a deber ' +
        fmt(saldo) +
        (deudaTotal > saldo ? ' de este fiado (' + fmt(deudaTotal) + ' en total)' : '')
    );
  } else if (estadoFiadoDe(res.fiado) === 'pagado') {
    toastMsg(
      deudaTotal > 0
        ? 'Abono corregido: este fiado quedó pagado, pero ' +
            props.fiado.cliente +
            ' aún debe ' +
            fmt(deudaTotal) +
            ' en total'
        : 'Abono corregido: ' + props.fiado.cliente + ' ya no debe nada'
    );
  } else {
    toastMsg(
      'Abono corregido: ' +
        props.fiado.cliente +
        ' queda debiendo ' +
        fmt(saldo) +
        (deudaTotal > saldo ? ' de este fiado (' + fmt(deudaTotal) + ' en total)' : '')
    );
  }
  emit('corregido', res.fiado);
}
</script>

<style scoped>
.lista-abonos {
  margin-top: 0.25rem;
}

.lista-abonos-detalle {
  margin-top: 0.35rem;
  border-top: 1px solid var(--brd);
}

.abono-fila {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 0.45rem 0;
  border-bottom: 1px solid var(--brd);
}

.abono-fila:last-child {
  border-bottom: none;
}

.abono-info {
  min-width: 0;
}

.abono-anulado {
  text-decoration: line-through;
  opacity: 0.75;
}

.abono-rastro {
  margin-top: 0.15rem;
}

/* Recibo y Corregir como iconos uno al lado del otro (antes dos
   pastillas apiladas en columna). */
.abono-acciones {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
</style>
