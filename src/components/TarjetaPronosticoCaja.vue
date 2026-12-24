<template>
  <!-- Pronóstico de caja a 7 días (oleada 7.11, zona D): tarjeta
       compacta en Caja, junto al balance. Es una estimación con
       rango, nunca una promesa: el extremo prudente no cobra
       ningún fiado y vende como un día flojo; el típico vende como
       un día típico y cobra los fiados que vencen. La cuenta vive
       en services/pronosticoCaja.ts sobre las fuentes únicas. -->
  <div class="card">
    <h2 class="card-title"><icon name="trend" :size="18" :color="'var(--pri-txt)'"></icon> Pronóstico · 7 días</h2>
    <div class="row total">
      <span><icon name="wallet" :size="14"></icon> Caja estimada</span>
      <b :class="{ neg: p.saldoPrudente < 0 }">{{ rango }}</b>
    </div>
    <div class="row">
      <span><icon name="trend" :size="14"></icon> Ventas</span>
      <b class="pos">{{ textoVentas }}</b>
    </div>
    <div class="row">
      <span><icon name="clock" :size="14"></icon> Fiados</span>
      <b class="pos">+{{ fmt(p.fiadosVencen) }}</b>
    </div>
    <div class="row">
      <span><icon name="bag" :size="14"></icon> Por pagar</span>
      <b class="neg">−{{ fmt(p.porPagar) }}</b>
    </div>
    <div class="row">
      <span><icon name="calendar-clock" :size="14"></icon> Fijos</span>
      <b class="neg">−{{ fmt(p.gastosFijos) }}</b>
    </div>
    <p class="det pronostico-nota">
      Estimación, no promesa: prudente sin cobrar fiados; típico cobrándolos.
      <template v-if="p.diasHistorial === 0"> Sin historial de ventas: no se estiman.</template>
      <template v-if="sinFecha > 0"> Sin fecha, fuera: {{ fmt(sinFecha) }}.</template>
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { fmt } from '../utils/formato';
import { m } from '../utils/numero';
import { pronosticoCaja } from '../services/pronosticoCaja';
import { useCajaStore } from '../stores/useCajaStore';
import { useVentasStore } from '../stores/useVentasStore';
import { useFiadosStore } from '../stores/useFiadosStore';
import { usePasivosStore } from '../stores/usePasivosStore';

// Caja ya asegura ventas, fiados y pasivos al entrar; la tarjeta
// solo lee esos stores y el saldo SSOT, sin cargar nada nuevo.
const cajaStore = useCajaStore();
const ventasStore = useVentasStore();
const fiadosStore = useFiadosStore();
const pasivosStore = usePasivosStore();

const p = computed(() =>
  pronosticoCaja({
    cajaHoy: cajaStore.saldoCaja,
    ventas: ventasStore.ventas,
    fiados: fiadosStore.fiados,
    pasivos: pasivosStore.pasivos,
  })
);

const rango = computed(() =>
  p.value.saldoPrudente === p.value.saldoTipico
    ? fmt(p.value.saldoTipico)
    : fmt(p.value.saldoPrudente) + ' – ' + fmt(p.value.saldoTipico)
);

const textoVentas = computed(() =>
  p.value.ventasPrudente === p.value.ventasTipicas
    ? '+' + fmt(p.value.ventasTipicas)
    : '+' + fmt(p.value.ventasPrudente) + ' – ' + fmt(p.value.ventasTipicas)
);

/** Fiados y cuentas sin fecha: existen, pero no se adivina cuándo. */
const sinFecha = computed(() => m(p.value.fiadosSinFecha + p.value.porPagarSinFecha));
</script>

<style scoped>
.pronostico-nota {
  margin-top: 0.45rem;
}
</style>
