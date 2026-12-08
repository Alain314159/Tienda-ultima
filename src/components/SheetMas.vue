<template>
  <!-- A-E3: dialogo reka-ui (trampa de foco, Escape y retorno de foco):
       antes eran dos divs caseros sin role ni teclado. -->
  <DialogRoot :open="abierto" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="overlay no-print" />
      <DialogContent class="sheet no-print">
        <DialogTitle class="sr-only">Más opciones</DialogTitle>
        <DialogDescription class="sr-only">
          Fiados, clientes, equipo, caja, resúmenes, turnos y empleados, la tienda ahora mismo, ventas en conflicto,
          compartir por WiFi, nube y cuenta y ajustes.
        </DialogDescription>
        <div class="handle"></div>

        <div class="sheet-group">Tienda</div>
        <div class="sheet-grid">
          <button class="sheet-btn" :class="{ activo: sec === 'fiados' }" @click="$emit('ir', 'fiados')">
            <icon name="credit-card" :size="22"></icon>Fiados
          </button>
          <!-- R3 M4: cada entrada con su icono: antes «users» se repetía
               en Clientes, Equipo y Turnos y «refresh» en Nube y cuenta. -->
          <button class="sheet-btn" :class="{ activo: sec === 'clientes' }" @click="$emit('ir', 'clientes')">
            <icon name="contact" :size="22"></icon>Clientes
          </button>
          <!-- Lote A4: Equipo, solo el jefe (el guard bloquea /equipo en modo empleado). -->
          <button class="sheet-btn" :class="{ activo: sec === 'equipo' }" @click="$emit('ir', 'equipo')">
            <icon name="user-cog" :size="22"></icon>Equipo
          </button>
          <!-- R8: «La tienda ahora mismo» y «Ventas en conflicto» fuera
               del menú Más no se encontraban: ahora tienen entrada visible
               (con indicador cuando hay conflictos). -->
          <button class="sheet-btn" :class="{ activo: sec === 'tienda-ahora' }" @click="$emit('ir', 'tienda-ahora')">
            <icon name="activity" :size="22"></icon>La tienda ahora mismo
          </button>
          <button
            class="sheet-btn"
            :class="{ activo: sec === 'ventas-conflicto' }"
            @click="$emit('ir', 'ventas-conflicto')"
          >
            <icon name="alert" :size="22"></icon>Ventas en conflicto
            <span v-if="conflictos > 0" class="badge out">{{ conflictos }}</span>
          </button>
        </div>

        <!-- HITO 3: Gastos ya no tiene entrada propia (vive en Caja) y
           Reportes desapareció (su contenido se repartió entre Resúmenes,
           Caja y Turnos y empleados). -->
        <div class="sheet-group">Finanzas</div>
        <div class="sheet-grid">
          <button class="sheet-btn" :class="{ activo: sec === 'caja' }" @click="$emit('ir', 'caja')">
            <icon name="wallet" :size="22"></icon>Caja
          </button>
          <button class="sheet-btn" :class="{ activo: sec === 'resumenes' }" @click="$emit('ir', 'resumenes')">
            <icon name="chart" :size="22"></icon>Resúmenes
          </button>
          <button
            class="sheet-btn"
            :class="{ activo: sec === 'turnos-empleados' }"
            @click="$emit('ir', 'turnos-empleados')"
          >
            <icon name="calendar-clock" :size="22"></icon>Turnos y empleados
          </button>
        </div>

        <div class="sheet-group">Sincronización y ajustes</div>
        <div class="sheet-grid">
          <button class="sheet-btn" style="grid-column: 1/-1" @click="$emit('abrir-sync')">
            <icon name="share" :size="22"></icon>Compartir por WiFi
          </button>
          <button class="sheet-btn" style="grid-column: 1/-1" @click="$emit('abrir-cuenta')">
            <icon name="cloud" :size="22"></icon>Nube y cuenta
          </button>
          <button class="sheet-btn" style="grid-column: 1/-1" @click="$emit('abrir-ajustes')">
            <icon name="settings" :size="22"></icon>Ajustes
          </button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';

defineOptions({ name: 'SheetMas' });

defineProps({
  abierto: { type: Boolean, default: false },
  sec: { type: String, required: true },
  /** R8: ventas en conflicto pendientes (para el indicador del sheet). */
  conflictos: { type: Number, default: 0 },
});

const emit = defineEmits(['cerrar', 'ir', 'abrir-ajustes', 'abrir-sync', 'abrir-cuenta']);

/** A-E3: reka-ui cierra con Escape/click fuera -> lo tratamos como cerrar. */
function onOpenChange(open: boolean) {
  if (!open) emit('cerrar');
}
</script>
