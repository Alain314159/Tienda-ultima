<template>
  <!-- A-E3: dialogo reka-ui (trampa de foco, Escape y retorno de foco):
       antes eran dos divs caseros sin role ni teclado. -->
  <DialogRoot :open="abierto" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="overlay no-print" />
      <DialogContent class="sheet no-print">
        <DialogTitle class="sr-only">Más opciones</DialogTitle>
        <DialogDescription class="sr-only">
          {{
            CUENTAS_EMPLEADOS_ACTIVO
              ? 'Fiados, clientes, equipo, caja, resúmenes, turnos y empleados, la tienda ahora mismo, compartir por WiFi, nube y cuenta y ajustes.'
              : 'Fiados, clientes, caja, resúmenes, compartir por WiFi, nube y sincronización y ajustes.'
          }}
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
          <!-- Lote A4: Equipo, solo el jefe (el guard bloquea /equipo en modo empleado).
               ADR-0015: oculto con las cuentas desactivadas. -->
          <button
            v-if="CUENTAS_EMPLEADOS_ACTIVO"
            class="sheet-btn"
            :class="{ activo: sec === 'equipo' }"
            @click="$emit('ir', 'equipo')"
          >
            <icon name="user-cog" :size="22"></icon>Equipo
          </button>
          <!-- R8: «La tienda ahora mismo» fuera del menú Más no se
               encontraba: ahora tiene entrada visible (con indicador
               cuando hay conflictos). 2026-12-10: «Ventas en conflicto»
               se unió a esta sección: el botón lleva el indicador.
               ADR-0015: oculto con las cuentas desactivadas. -->
          <button
            v-if="CUENTAS_EMPLEADOS_ACTIVO"
            class="sheet-btn"
            :class="{ activo: sec === 'tienda-ahora' }"
            @click="$emit('ir', 'tienda-ahora')"
          >
            <icon name="activity" :size="22"></icon>La tienda ahora mismo
            <span v-if="conflictos > 0" class="badge out">{{ conflictos }}</span>
          </button>
          <!-- Oleada 1, punto 3: con las cuentas desactivadas los
               conflictos siguen existiendo (sync entre teléfonos del
               dueño) y necesitan puerta: aparece solo si hay alguno y la llave
               está apagada (encendida, el badge vive en «La tienda
               ahora mismo», sin botón duplicado). -->
          <button
            v-if="!CUENTAS_EMPLEADOS_ACTIVO && conflictos > 0"
            class="sheet-btn"
            :class="{ activo: sec === 'ventas-conflicto' }"
            @click="$emit('ir', 'ventas-conflicto')"
          >
            <icon name="alert" :size="22"></icon>Ventas en conflicto
            <span class="badge out">{{ conflictos }}</span>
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
          <!-- ADR-0015: oculto con las cuentas desactivadas. -->
          <button
            v-if="CUENTAS_EMPLEADOS_ACTIVO"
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
            <icon name="cloud" :size="22"></icon
            >{{ CUENTAS_EMPLEADOS_ACTIVO ? 'Nube y cuenta' : 'Nube y sincronización' }}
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
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';

defineOptions({ name: 'SheetMas' });

defineProps({
  abierto: { type: Boolean, default: false },
  sec: { type: String, required: true },
  /** 2026-12-10: ventas en conflicto pendientes (para el indicador del
   *  botón «La tienda ahora mismo», donde vive el bloque). */
  conflictos: { type: Number, default: 0 },
});

const emit = defineEmits(['cerrar', 'ir', 'abrir-ajustes', 'abrir-sync', 'abrir-cuenta']);

/** A-E3: reka-ui cierra con Escape/click fuera -> lo tratamos como cerrar. */
function onOpenChange(open: boolean) {
  if (!open) emit('cerrar');
}
</script>
