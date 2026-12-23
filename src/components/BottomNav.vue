<template>
  <nav class="nav no-print">
    <!-- Modo empleado: solo se puede vender; el resto de secciones queda
         oculto. El guard del router es el respaldo si se llega por otra vía. -->
    <button
      class="u-a8a90353"
      v-if="!modoEmpleado"
      :class="{ activo: sec === 'dashboard' }"
      :aria-current="sec === 'dashboard' ? 'page' : undefined"
      @click="$emit('ir', 'dashboard')"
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
    <!-- Oleada 1 (frente 25, pieza D): Fiados entra en la barra (se usa
         con el cliente delante) y Compras pasa a ser la primera de la
         hoja Más. Badge con los vencidos (tope 9+); sin vencidos, la
         barra limpia es la señal de «todo bien». -->
    <button
      v-if="!modoEmpleado"
      :class="{ activo: sec === 'fiados' }"
      :aria-current="sec === 'fiados' ? 'page' : undefined"
      :aria-label="fiadosVencidos > 0 ? 'Fiados, ' + fiadosVencidos + ' vencidos' : 'Fiados'"
      @click="$emit('ir', 'fiados')"
    >
      <icon name="credit-card" :size="22" :color="sec === 'fiados' ? 'var(--pri-txt)' : 'var(--mut)'"></icon>
      <span>Fiados</span>
      <span v-if="fiadosVencidos > 0" class="nav-badge" aria-hidden="true">{{
        fiadosVencidos > 9 ? '9+' : fiadosVencidos
      }}</span>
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
      :aria-current="masSeccionActiva ? 'page' : undefined"
      :aria-expanded="masActivo"
      aria-haspopup="true"
      :aria-label="conflictos > 0 ? 'Más opciones, ' + conflictos + ' ventas en conflicto' : 'Más opciones'"
      @click="$emit('toggle-mas')"
    >
      <icon name="menu" :size="22" :color="masSeccionActiva ? 'var(--pri-txt)' : 'var(--mut)'"></icon>
      <span>Más</span>
      <span v-if="conflictos > 0" class="nav-badge" aria-hidden="true">{{ conflictos > 9 ? '9+' : conflictos }}</span>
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
  /** Fiados vencidos: badge numérico sobre Fiados (0 = sin badge). */
  fiadosVencidos: { type: Number, default: 0 },
  /** Ventas en conflicto: badge numérico sobre Más (0 = sin badge). */
  conflictos: { type: Number, default: 0 },
  /** Modo empleado: solo Ventas. */
  modoEmpleado: { type: Boolean, default: false },
});

/** E14 (LOTE UX-1): "Más" queda marcado también cuando la sección activa
 *  es una de las que viven en el menú Más (Compras, Clientes, Ventas
 *  en conflicto, Caja, Resúmenes), no solo mientras el sheet está abierto.
 *  Fiados ya no está aquí: vive en la barra (oleada 1).
 *  R3 P4: Clientes y Equipo también viven en el sheet (antes no se
 *  marcaba activo al estar en ellas); igual «La tienda ahora mismo»,
 *  que entró al sheet en la revisión final (2026-12-10: «Ventas en
 *  conflicto» se unió a esa sección y su botón desapareció). */
// ADR-0015: con las cuentas desactivadas, Equipo, «La tienda ahora
// mismo» y Turnos y empleados no existen como secciones.
const SECCIONES_MAS = CUENTAS_EMPLEADOS_ACTIVO
  ? [
      'compras',
      'clientes',
      'clientes-detalle',
      'ventas-conflicto',
      'caja',
      'resumenes',
      'turnos-empleados',
      'equipo',
      'tienda-ahora',
    ]
  : ['compras', 'clientes', 'clientes-detalle', 'ventas-conflicto', 'caja', 'resumenes'];
const masSeccionActiva = computed(() => props.masActivo || SECCIONES_MAS.includes(props.sec));

defineEmits(['ir', 'toggle-mas']);
</script>
