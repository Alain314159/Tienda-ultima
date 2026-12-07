<script setup lang="ts">
/**
 * Versiones descartadas tras sincronizar (SyncWifi, fase 'listo'): las
 * versiones más antiguas que perdieron contra el otro teléfono, con la
 * opción de volver a ponerlas. Restaurar una versión es una escritura
 * local: su entrada en `cambios` nace en la misma transacción que la fila
 * (P1-1), para que viaje.
 */
import { recargarTodoStores } from '../../stores/recarga';
import { toastMsg } from '../../utils/toast';
import { restaurarDescarte } from '../../sync/descartes';
import type { Descarte } from '../../sync/tipos';

defineProps<{ descartes: Descarte[] }>();
const emit = defineEmits<{ (e: 'restaurado'): void }>();

const NOMBRES_TABLAS: Record<string, string> = {
  productos: 'Productos',
  lotes: 'Lotes',
  ventas: 'Ventas',
  compras: 'Compras',
  ajustes: 'Ajustes de stock',
  arqueos: 'Arqueos',
  movCaja: 'Movimientos de caja',
  cierres: 'Cierres de caja',
  capital: 'Aportes de capital',
  retiros: 'Retiros',
  socios: 'Socios',
  distribuciones: 'Distribuciones',
  gastos: 'Gastos',
  pasivos: 'Deudas',
  auditorias: 'Auditorías',
};

async function restaurar(d: Descarte): Promise<void> {
  // W-M4: restaurarDescarte conserva la versión reemplazada como
  // descarte nuevo, así que restaurar nunca pierde datos.
  const { conservado } = await restaurarDescarte(d);
  await recargarTodoStores();
  emit('restaurado');
  toastMsg(conservado ? 'Versión restaurada; la anterior quedó guardada como descarte' : 'Versión restaurada');
}
</script>

<template>
  <template v-if="descartes.length">
    <p class="sync-paso">Versiones más antiguas que perdieron. Puedes volver a ponerlas:</p>
    <div v-for="d in descartes" :key="d.id" class="sync-descarte">
      <span>
        {{ NOMBRES_TABLAS[d.tabla] ?? d.tabla }} · {{ new Date(d.ts).toLocaleString() }} ·
        {{
          d.motivo === 'borrado-remoto'
            ? 'se borró en el otro teléfono'
            : d.motivo === 'reemplazado-al-restaurar'
              ? 'versión que estaba puesta al restaurar un descarte'
              : 'fue reemplazada por una más nueva'
        }}
      </span>
      <button type="button" @click="restaurar(d)">Restaurar</button>
    </div>
  </template>
</template>

<style scoped>
.sync-paso {
  margin: 0;
  font-size: 0.95rem;
  line-height: 1.5;
}

.sync-descarte {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0;
  font-size: 0.9rem;
  border-top: 1px solid var(--brd);
}

.sync-descarte button {
  padding: 6px 10px;
  color: var(--txt);
  white-space: nowrap;
  cursor: pointer;
  background: transparent;
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
}
</style>
