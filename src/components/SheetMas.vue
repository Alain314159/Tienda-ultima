<template>
  <div>
    <div v-if="abierto" class="overlay no-print" @click="$emit('cerrar')"></div>
    <div v-if="abierto" class="sheet no-print">
      <div class="handle"></div>

      <div class="sheet-group">Tienda</div>
      <div class="sheet-grid">
        <button class="sheet-btn" :class="{ activo: sec === 'gastos' }" @click="$emit('ir', 'gastos')">
          <icon name="dollar" :size="22"></icon>Gastos
        </button>
        <button class="sheet-btn" :class="{ activo: sec === 'fiados' }" @click="$emit('ir', 'fiados')">
          <icon name="credit-card" :size="22"></icon>Fiados
        </button>
      </div>

      <div class="sheet-group">Finanzas y reportes</div>
      <div class="sheet-grid">
        <button class="sheet-btn" :class="{ activo: sec === 'socios' }" @click="$emit('ir', 'socios')">
          <icon name="users" :size="22"></icon>Socios
        </button>
        <button class="sheet-btn" :class="{ activo: sec === 'resumenes' }" @click="$emit('ir', 'resumenes')">
          <icon name="chart" :size="22"></icon>Resúmenes
        </button>
        <button class="sheet-btn" :class="{ activo: sec === 'reportes' }" @click="$emit('ir', 'reportes')">
          <icon name="file" :size="22"></icon>Reportes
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
