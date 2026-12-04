<script setup lang="ts">
/**
 * Versiones descartadas tras sincronizar (SyncWifi, fase 'listo'): las
 * versiones más antiguas que perdieron contra el otro teléfono, con la
 * opción de volver a ponerlas. Restaurar una versión es una escritura
 * local: su entrada en `cambios` nace en la misma transacción que la fila
 * (P1-1), para que viaje.
 */
import { db } from '../../db';
import { recargarTodoStores } from '../../stores/recarga';
import { toastMsg } from '../../utils/toast';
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
  const datos = d.datos as Record<string, unknown>;
  await db.transaction('rw', db.table(d.tabla), db.cambios, () =>
    db.table(d.tabla).put({ ...datos, id: d.registroId })
  );
  await db.descartes.delete(d.id as number);
  await recargarTodoStores();
  emit('restaurado');
  toastMsg('Versión restaurada');
}
</script>

<template>
  <template v-if="descartes.length">
    <p class="sync-paso">Versiones más antiguas que perdieron. Puedes volver a ponerlas:</p>
    <div v-for="d in descartes" :key="d.id" class="sync-descarte">
      <span>
        {{ NOMBRES_TABLAS[d.tabla] ?? d.tabla }} · {{ new Date(d.ts).toLocaleString() }} ·
        {{ d.motivo === 'borrado-remoto' ? 'se borró en el otro teléfono' : 'fue reemplazada por una más nueva' }}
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
