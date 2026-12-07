<template>
  <div>
    <div v-if="abierto" class="overlay no-print" @click="$emit('cerrar')"></div>
    <div v-if="abierto" class="sheet no-print">
      <div class="handle"></div>

      <div class="sheet-group">Tienda</div>
      <div class="sheet-grid">
        <button class="sheet-btn" :class="{ activo: sec === 'fiados' }" @click="$emit('ir', 'fiados')">
          <icon name="credit-card" :size="22"></icon>Fiados
        </button>
        <button class="sheet-btn" :class="{ activo: sec === 'clientes' }" @click="$emit('ir', 'clientes')">
          <icon name="users" :size="22"></icon>Clientes
        </button>
        <button class="sheet-btn" :class="{ activo: sec === 'reposicion' }" @click="$emit('ir', 'reposicion')">
          <icon name="package" :size="22"></icon>Reposición
        </button>
        <button class="sheet-btn" :class="{ activo: sec === 'devoluciones' }" @click="$emit('ir', 'devoluciones')">
          <icon name="refresh" :size="22"></icon>Devoluciones
        </button>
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
          <icon name="users" :size="22"></icon>Turnos y empleados
        </button>
      </div>

      <div class="sheet-group">Sincronización y ajustes</div>
      <div class="sheet-grid">
        <button class="sheet-btn" style="grid-column: 1/-1" @click="$emit('abrir-sync')">
          <icon name="share" :size="22"></icon>Compartir por WiFi
        </button>
        <button class="sheet-btn" style="grid-column: 1/-1" @click="$emit('abrir-cuenta')">
          <icon name="refresh" :size="22"></icon>Nube y cuenta
        </button>
        <button class="sheet-btn" style="grid-column: 1/-1" @click="$emit('abrir-ajustes')">
          <icon name="settings" :size="22"></icon>Ajustes
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'SheetMas' });

defineProps({
  abierto: { type: Boolean, default: false },
  sec: { type: String, required: true },
});

defineEmits(['cerrar', 'ir', 'abrir-ajustes', 'abrir-sync', 'abrir-cuenta']);
</script>
