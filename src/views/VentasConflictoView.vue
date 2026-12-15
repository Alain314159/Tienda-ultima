<template>
  <!-- Oleada 1, punto 3: las ventas en conflicto tienen pantalla propia,
       alcanzable también con las cuentas/empleados desactivados
       (ADR-0015). Antes el bloque vivía solo en «La tienda ahora
       mismo», cuya ruta no se registra con la llave apagada, y las
       ventas marcadas sin-stock/fuera-periodo no se podían resolver. -->
  <section class="vista-conflictos">
    <h1 class="vista-titulo">Ventas en conflicto</h1>
    <BloqueConflictos />
  </section>
</template>

<script setup lang="ts">
import BloqueConflictos from '../components/BloqueConflictos.vue';

defineOptions({ name: 'VentasConflictoView' });
</script>

<style scoped>
.vista-conflictos {
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
}

.vista-titulo {
  font-size: 1.25rem;
  margin: 0;
}
</style>
