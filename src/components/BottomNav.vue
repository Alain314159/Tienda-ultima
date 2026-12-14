<template>
  <nav class="nav no-print">
    <!-- Modo empleado: solo se puede vender; el resto de secciones queda
         oculto. El guard del router es el respaldo si se llega por otra vía. -->
    <button
      v-if="!modoEmpleado"
      :class="{ activo: sec === 'dashboard' }"
      :aria-current="sec === 'dashboard' ? 'page' : undefined"
      @click="$emit('ir', 'dashboard')"
      style="position: relative"
    >
      <icon name="home" :size="22" :color="sec === 'dashboard' ? 'var(--pri-txt)' : 'var(--mut)'"></icon>
      <span>Inicio</span>
      <span v-if="anomaliasCriticas > 0" class="nav-dot"></span>
    </button>
    <button
      :class="{ activo: sec === 'ventas' }"
      :aria-current="sec === 'ventas' ? 'page' : undefined"
      @click="$emit('ir', 'ventas')"
    >
      <icon name="cart" :size="22" :color="sec === 'ventas' ? 'var(--pri-txt)' : 'var(--mut)'"></icon>
      <span>Ventas</span>
    </button>
    <button
      v-if="!modoEmpleado"
      :class="{ activo: sec === 'compras' }"
      :aria-current="sec === 'compras' ? 'page' : undefined"
      @click="$emit('ir', 'compras')"
    >
      <icon name="bag" :size="22" :color="sec === 'compras' ? 'var(--pri-txt)' : 'var(--mut)'"></icon>
      <span>Compras</span>
    </button>
    <button
      v-if="!modoEmpleado"
      :class="{ activo: sec === 'inventario' }"
      :aria-current="sec === 'inventario' ? 'page' : undefined"
      @click="$emit('ir', 'inventario')"
    >
      <icon name="package" :size="22" :color="sec === 'inventario' ? 'var(--pri-txt)' : 'var(--mut)'"></icon>
      <span>Inventario</span>
    </button>
    <!-- R3 P4: el botón «Más» anuncia que abre un menú (aria-haspopup +
         aria-expanded) y queda activo también en Clientes, Equipo y
         «La tienda ahora mismo». -->
    <button
      v-if="!modoEmpleado"
      :class="{ activo: masSeccionActiva }"
      :aria-expanded="masActivo"
      aria-haspopup="true"
      aria-label="Más opciones"
      @click="$emit('toggle-mas')"
    >
      <icon name="menu" :size="22" :color="masSeccionActiva ? 'var(--pri-txt)' : 'var(--mut)'"></icon>
      <span>Más</span>
    </button>
  </nav>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';

defineOptions({ name: 'BottomNav' });

const props = defineProps({
  sec: { type: String, required: true },
  masActivo: { type: Boolean, default: false },
  anomaliasCriticas: { type: Number, default: 0 },
  /** Modo empleado: solo Ventas. */
  modoEmpleado: { type: Boolean, default: false },
});

/** E14 (LOTE UX-1): "Más" queda marcado también cuando la sección activa
 *  es una de las que viven en el menú Más (Caja, Resúmenes, Turnos y
 *  empleados, Fiados), no solo mientras el sheet está abierto.
 *  R3 P4: Clientes y Equipo también viven en el sheet (antes no se
 *  marcaba activo al estar en ellas); igual «La tienda ahora mismo»,
 *  que entró al sheet en la revisión final (2026-12-10: «Ventas en
 *  conflicto» se unió a esa sección y su botón desapareció). */
// ADR-0015: con las cuentas desactivadas, Equipo, «La tienda ahora
// mismo» y Turnos y empleados no existen como secciones.
const SECCIONES_MAS = CUENTAS_EMPLEADOS_ACTIVO
  ? ['caja', 'resumenes', 'turnos-empleados', 'fiados', 'clientes', 'equipo', 'tienda-ahora']
  : ['caja', 'resumenes', 'fiados', 'clientes'];
const masSeccionActiva = computed(() => props.masActivo || SECCIONES_MAS.includes(props.sec));

defineEmits(['ir', 'toggle-mas']);
</script>
