<template>
  <!-- Ítem del historial de ventas (#15 auditoría: extraído de
       VentasView, donde el bloque estaba duplicado para período actual
       y períodos cerrados). Sin cambio de comportamiento. -->
  <div class="item" :class="{ anulada: venta.anulada }" :id="'ref-' + venta.id">
    <div
      class="info u-6bdccd96"
      role="button"
      tabindex="0"
      :aria-expanded="expandida"
      :aria-label="'Ver detalle de la venta del ' + fmtFH(venta.fecha)"
      @click="emit('toggle')"
      @keydown="teclaActiva($event, () => emit('toggle'))"
    >
      <div class="nm">
        {{ nombreResumen }}
      </div>
      <div class="det">
        {{ fmtFH(venta.fecha) }} · <b class="u-39c5da7c">{{ fmt(venta.total) }}</b> ·
        <!-- Ganancia neta de la diferencia de cobro (zona F 7.11): la
             falta confirmada no entró a caja; pintar la bruta aquí
             contradecía la neta de Resúmenes/Inicio. Al expandir se
             sigue viendo la diferencia que la explica. -->
        <span :class="venta.ganancia - diferenciaCobroDeVenta(venta) >= 0 ? 'pos' : 'neg'"
          >{{ venta.ganancia - diferenciaCobroDeVenta(venta) >= 0 ? '+' : ''
          }}{{ fmt(venta.ganancia - diferenciaCobroDeVenta(venta)) }}</span
        >
        <span v-if="metodoPagoDeVenta(venta) !== 'efectivo'">
          ·
          {{
            metodoPagoDeVenta(venta) === 'fiado' && venta.recibido != null && venta.recibido > 0
              ? 'Fiado ' + fmt(Math.max(venta.total - venta.recibido, 0)) + ' de ' + fmt(venta.total)
              : etiquetaMetodoPago(venta.metodoPago)
          }}</span
        >
        <span v-if="venta.anulada && venta.motivoAnulacion"> · Motivo: {{ venta.motivoAnulacion }}</span>
      </div>
      <div v-if="expandida && (venta.vuelto != null || venta.recibido != null)" class="det">
        <template v-if="venta.recibido != null">Recibido {{ fmt(venta.recibido) }}</template>
        <template v-if="venta.vuelto != null"> · Vuelto {{ fmt(venta.vuelto) }}</template>
        <template v-if="diferenciaCobroDeVenta(venta) > 0">
          · Diferencia {{ fmt(diferenciaCobroDeVenta(venta)) }} · fuera de caja
        </template>
      </div>
      <div v-if="expandida" class="venta-items-expand u-c8c2eb98">
        <div
          v-for="(it, idx) in itemsVenta(venta)"
          :key="(it as unknown as Record<string, unknown>).id as PropertyKey"
          class="hist-item-fila u-061309f4"
        >
          <span class="hist-item-nombre"
            >{{ it.nombre }} × {{ fmtCant(it.cantidad) }}{{ it.unidad ? ' ' + it.unidad : ''
            }}<span v-if="it.cantidadDevuelta">
              · devuelto {{ fmtCant(it.cantidadDevuelta) }}{{ it.unidad ? ' ' + it.unidad : '' }}</span
            ><span v-if="it.anulado && it.motivoAnulacion"> · Motivo: {{ it.motivoAnulacion }}</span></span
          >
          <div class="hist-item-acciones">
            <span>{{ fmt(it.precio * it.cantidad) }}</span>
            <button
              v-if="editable && !venta.anulada && !it.anulado && it.cantidad > 0"
              class="hist-icon-btn peligro"
              title="Quitar"
              @click.stop="emit('quitar', idx)"
              :aria-label="'Quitar ' + it.nombre + ' de esta venta'"
            >
              <icon name="x" :size="18" color="var(--bad-d)"></icon>
            </button>
            <button
              v-if="!venta.anulada && !it.anulado && it.cantidad > 0"
              class="hist-icon-btn"
              title="Devolver"
              @click.stop="emit('devolver', idx)"
              :aria-label="'Devolver ' + it.nombre + ' de esta venta'"
            >
              <icon name="undo" :size="18"></icon>
            </button>
            <button
              v-if="!venta.anulada && !it.anulado && it.cantidad > 0"
              class="hist-icon-btn"
              title="Cambiar"
              @click.stop="emit('cambiar', idx)"
              :aria-label="'Cambiar ' + it.nombre + ' por otro producto'"
            >
              <icon name="swap" :size="18"></icon>
            </button>
            <span v-if="it.anulado" class="badge arch u-de0c8012">ANULADO</span>
          </div>
        </div>
        <div v-for="d in devolucionesVenta(venta)" :key="d.id" class="det">
          {{ d.tipo === 'cambio' ? 'Cambio' : 'Devolución' }} {{ fmtFH(d.fecha) }}:
          {{ d.lineas.map((l) => l.nombre + ' ×' + fmtCant(l.cantidad)).join(', ') }} · {{ fmt(d.totalDevuelto) }} ·
          {{ d.motivo }}
        </div>
      </div>
    </div>
    <!-- W5 (2026-12-09, §9): UN solo botón «Anular» por venta, en la fila
         (la venta completa); anular un producto se llama «Quitar». Solo
         en el período actual (`mostrarAnular`).
         Repetir (oleada repetir): también en períodos cerrados — es
         una venta NUEVA de hoy precargada en el carrito, no toca el
         registro original. Una venta anulada no se repite.
         Devoluciones: con devoluciones ya no se anula entera (la
         corrección es la devolución misma). -->
    <div v-if="mostrarAnular || !venta.anulada" class="hist-venta-acciones hist-acciones">
      <button
        v-if="!venta.anulada"
        class="hist-icon-btn"
        title="Repetir"
        @click="emit('repetir')"
        :aria-label="'Repetir la venta del ' + fmtFH(venta.fecha)"
      >
        <icon name="refresh" :size="18"></icon>
      </button>
      <template v-if="mostrarAnular">
        <button
          v-if="editable && !venta.anulada && devolucionesVenta(venta).length === 0"
          class="hist-icon-btn bad"
          title="Anular"
          :aria-label="'Anular la venta del ' + fmtFH(venta.fecha)"
          @click="emit('anular')"
        >
          <icon name="trash" :size="18" color="#fff"></icon>
        </button>
        <span v-else-if="venta.anulada" class="badge arch">ANULADA</span>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { fmt, fmtCant, fmtFH } from '../utils/formato';
import { metodoPagoDeVenta, itemsVenta, etiquetaMetodoPago, diferenciaCobroDeVenta, devolucionesVenta } from '../types';
import type { Venta } from '../types';
import { teclaActiva } from '../utils/teclado';

const props = defineProps<{
  venta: Venta;
  expandida: boolean;
  editable: boolean;
  mostrarAnular?: boolean;
}>();

const emit = defineEmits<{
  toggle: [];
  anular: [];
  quitar: [idx: number];
  repetir: [];
  devolver: [idx: number];
  cambiar: [idx: number];
}>();
/** Nombre de la fila: primer ítem + «+N más», o todos si es uno. */
const nombreResumen = computed(() => {
  const items = itemsVenta(props.venta);
  const primero = items[0];
  if (primero && items.length > 1) return primero.nombre + ' +' + (items.length - 1) + ' más';
  return items.map((x) => x.nombre + ' ×' + fmtCant(x.cantidad) + (x.unidad ? ' ' + x.unidad : '')).join(', ');
});
</script>
