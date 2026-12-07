<template>
  <section v-if="sec === 'reposicion'" class="fade-up">
    <h1 class="view-title">Reposición</h1>
    <p class="muted" style="margin: 0 0 0.75rem">
      Cuánto pedir de cada producto, según lo vendido en los últimos 30 días, el stock actual y los días que quieres
      cubrir. No es un aviso de stock bajo: es la cantidad concreta a pedir.
    </p>

    <!-- DÍAS A CUBRIR -->
    <div class="card">
      <h2 class="card-title"><icon name="calendar" :size="18"></icon> Días a cubrir</h2>
      <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.35rem">
        <button
          v-for="d in OPCIONES_DIAS_CUBRIR"
          :key="d"
          class="btn"
          :class="diasCubrir === d ? 'pri' : 'ghost'"
          style="margin: 0; min-height: 2.75rem"
          @click="diasCubrir = d"
        >
          {{ d }} días
        </button>
      </div>
      <p class="muted" style="margin: 0.5rem 0 0; font-size: 0.85rem">
        Ventas de los últimos 30 días: {{ ventasDiaTotal }} por día en total.
      </p>
    </div>

    <!-- RESUMEN -->
    <div v-if="lista.length > 0" class="card">
      <h2 class="card-title"><icon name="package" :size="18"></icon> Pedido sugerido</h2>
      <p style="margin: 0">
        <strong>{{ resumen.lineas }} productos</strong> · <strong>{{ resumen.unidades }} unidades</strong>
        <span v-if="resumen.agotados > 0"> · {{ resumen.agotados }} agotado(s)</span>
        <span v-if="resumen.urgentes > 0"> · {{ resumen.urgentes }} urgente(s)</span>
      </p>
    </div>

    <!-- LISTA ORDENADA POR URGENCIA -->
    <div v-if="lista.length > 0" class="card">
      <h2 class="card-title"><icon name="bag" :size="18"></icon> Qué pedir</h2>
      <div
        v-for="s in lista"
        :id="'ref-' + s.productoId"
        :key="s.productoId"
        class="rep-row"
        :class="'urg-' + s.urgencia"
      >
        <div class="rep-main">
          <div class="rep-nombre">{{ s.nombre }}</div>
          <div class="muted rep-detalle">
            Stock: {{ fmtCant(s.stockActual) }} · Vendidas 30d: {{ fmtCant(s.vendidas30) }} ·
            {{ s.ventasDia.toFixed(2) }}/día
            <span v-if="s.diasStock !== null"> · Stock para {{ diasStockTxt(s.diasStock) }}</span>
          </div>
          <span class="rep-badge">{{ etiquetaUrgencia(s.urgencia) }}</span>
        </div>
        <div class="rep-pedir">
          <span class="rep-pedir-num">{{ fmtCant(s.aPedir) }}</span>
          <span class="muted">{{ s.unidad || 'uds.' }}</span>
        </div>
      </div>
    </div>

    <!-- VACÍO -->
    <div v-else class="card">
      <p style="margin: 0">
        Sin productos para pedir: con las ventas de los últimos 30 días, el stock cubre los próximos
        {{ diasCubrir }} días.
      </p>
    </div>

    <!-- BORRADOR DE PEDIDO -->
    <div class="card">
      <h2 class="card-title"><icon name="file" :size="18"></icon> Borrador de pedido al proveedor</h2>
      <p class="muted" style="margin: 0 0 0.5rem; font-size: 0.85rem">
        Nota de texto con las cantidades. No es una orden de compra: el flujo completo de órdenes llega después.
      </p>
      <pre class="rep-borrador">{{ borrador }}</pre>
      <button class="btn pri" style="width: 100%" @click="copiarBorrador">
        <icon name="share" :size="18"></icon> Copiar pedido
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { fmtCant } from '../utils/formato';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { useProductosStore } from '../stores/useProductosStore';
import { useVentasStore } from '../stores/useVentasStore';
import {
  OPCIONES_DIAS_CUBRIR,
  calcularReposicion,
  generarBorradorPedido,
  resumirReposicion,
  type SugerenciaReposicion,
  type UrgenciaReposicion,
} from '../services/reposicion';

const sec = 'reposicion';

const productosStore = useProductosStore();
const ventasStore = useVentasStore();

/** Días que se quieren cubrir con el pedido (7/14/30). */
const diasCubrir = ref<number>(14);

const lista = computed<SugerenciaReposicion[]>(() =>
  calcularReposicion({
    ventas: ventasStore.ventas,
    productos: productosStore.productos,
    stockDe: (id: string) => productosStore.stock(id),
    diasCubrir: diasCubrir.value,
  })
);

const resumen = computed(() => resumirReposicion(lista.value));

const ventasDiaTotal = computed(() => lista.value.reduce((s, x) => s + x.ventasDia, 0).toFixed(1));

const borrador = computed(() => generarBorradorPedido(lista.value, { diasCubrir: diasCubrir.value }));

function diasStockTxt(dias: number): string {
  if (dias < 1) return 'menos de 1 día';
  if (dias < 2) return '1 día';
  return Math.floor(dias) + ' días';
}

function etiquetaUrgencia(u: UrgenciaReposicion): string {
  if (u === 'agotado') return 'Agotado';
  if (u === 'urgente') return 'Urgente';
  return 'Pronto';
}

async function copiarBorrador() {
  try {
    await navigator.clipboard.writeText(borrador.value);
    toastMsg('Pedido copiado al portapapeles');
  } catch {
    toastMsg('No se pudo copiar el pedido', TOAST.BAD);
  }
}
</script>

<style scoped>
.rep-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  padding: 0.6rem 0;
  border-top: 1px solid var(--border, #e5e7eb);
}
.rep-row:first-of-type {
  border-top: none;
}
.rep-main {
  min-width: 0;
}
.rep-nombre {
  font-weight: 600;
}
.rep-detalle {
  font-size: 0.85rem;
}
.rep-badge {
  display: inline-block;
  margin-top: 0.25rem;
  padding: 0.1rem 0.5rem;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  background: var(--chip-bg, #eef2ff);
  color: var(--chip-fg, #3730a3);
}
.urg-agotado .rep-badge {
  background: #fee2e2;
  color: #991b1b;
}
.urg-urgente .rep-badge {
  background: #fef3c7;
  color: #92400e;
}
.rep-pedir {
  text-align: right;
  flex-shrink: 0;
}
.rep-pedir-num {
  display: block;
  font-size: 1.35rem;
  font-weight: 700;
  line-height: 1.1;
}
.rep-borrador {
  white-space: pre-wrap;
  word-break: break-word;
  background: var(--chip-bg, #f3f4f6);
  border-radius: 0.5rem;
  padding: 0.75rem;
  font-size: 0.9rem;
  margin: 0 0 0.75rem;
}
</style>
