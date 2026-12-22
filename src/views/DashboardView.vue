<template>
  <section v-if="sec === 'dashboard'" class="fade-up">
    <h1 class="view-title">Inicio</h1>
    <div class="balance azul">
      <div class="lbl"><icon name="wallet" :size="14" color="#fff"></icon> Efectivo en Caja</div>
      <div class="val">{{ fmt(cajaStore.saldoCaja) }}</div>
      <div class="sub">Inventario: {{ fmt(lotesStore.valorInventario) }}</div>
    </div>

    <div
      v-if="productosStore.productosBajoStock.length || productosStore.productosAgotados.length"
      class="alert-box-stock"
    >
      <div
        v-if="productosStore.productosAgotados.length"
        class="alert-chip alert-out"
        role="button"
        tabindex="0"
        :aria-label="'Ver productos agotados: ' + productosStore.productosAgotados.length"
        @click="irAStock('agotados')"
        @keydown="teclaActiva($event, () => irAStock('agotados'))"
      >
        <icon name="alert" :size="14" color="#fff"></icon>
        <b>{{ productosStore.productosAgotados.length }}</b>
        {{ plural(productosStore.productosAgotados.length, 'agotado') }}
      </div>
      <div
        v-if="productosStore.productosBajoStock.length"
        class="alert-chip alert-low"
        role="button"
        tabindex="0"
        :aria-label="'Ver productos con stock bajo: ' + productosStore.productosBajoStock.length"
        @click="irAStock('bajos')"
        @keydown="teclaActiva($event, () => irAStock('bajos'))"
      >
        <icon name="alert" :size="14" color="#fff"></icon>
        <b>{{ productosStore.productosBajoStock.length }}</b>
        {{ plural(productosStore.productosBajoStock.length, 'bajo') }}
      </div>
    </div>

    <div class="grid2">
      <div class="stat">
        <div class="lbl"><icon name="trend" :size="13" :color="'var(--mut)'"></icon> Ventas</div>
        <div class="val u-39c5da7c">{{ fmt(ventasStore.ventasPeriodo) }}</div>
      </div>
      <div class="stat">
        <div class="lbl"><icon name="dollar" :size="13" :color="'var(--mut)'"></icon> Ganancia del período</div>
        <!-- UNA SOLA definición (2026-12-09, hallazgo 7 de la prueba en
             dos pestañas): la ganancia neta del período actual, la misma
             que la comparación de períodos de Resúmenes. Antes era la
             disponible (acumulada − retirada, de toda la historia) y no
             coincidía con la comparación (−$70 arriba frente a $60
             abajo). Lo que le queda al dueño sigue visible como
             «Disponible», con lo retirado si lo hay. -->
        <div class="val pos" :class="{ neg: cierresStore.gananciaNetaPeriodo < 0 }">
          {{ fmt(cierresStore.gananciaNetaPeriodo) }}
        </div>
        <div class="stat-sub">
          Disponible: {{ fmt(capitalStore.gananciaDisponible) }}
          <template v-if="capitalStore.retirosGananciaTotal > 0">
            · Retirada: {{ fmt(capitalStore.retirosGananciaTotal) }}
          </template>
        </div>
      </div>
      <div class="stat">
        <div class="lbl"><icon name="bag" :size="13" :color="'var(--mut)'"></icon> Compras</div>
        <div class="val neg">{{ fmt(cierresStore.comprasPeriodo) }}</div>
      </div>
      <div class="stat">
        <div class="lbl"><icon name="chart" :size="13" :color="'var(--mut)'"></icon> Margen (período)</div>
        <div class="val u-39c5da7c">{{ cierresStore.margenPeriodo }}%</div>
      </div>
    </div>
    <!-- P19: la etiqueta del período vive en la fila de estadísticas del
         período (no como título suelto). -->
    <div class="det u-2ceb2ba2">Período actual desde {{ fmtFecha(configStore.periodoInicio) }}</div>

    <!-- ACCESOS RÁPIDOS -->
    <div class="det u-0d0acbe7">Accesos rápidos</div>
    <div class="quick-row u-d7ab3513">
      <button class="btn ghost texto-08 u-86da0a8c" @click="irSeccion('ventas')">
        <icon name="cart" :size="16"></icon> Nueva venta
      </button>
      <button class="btn ghost texto-08 u-86da0a8c" @click="irSeccion('compras')">
        <icon name="bag" :size="16"></icon> Nueva compra
      </button>
      <button class="btn ghost texto-08 u-86da0a8c" @click="router.push({ name: 'caja', query: { abrir: 'gasto' } })">
        <icon name="dollar" :size="16"></icon> Nuevo gasto
      </button>
      <button class="btn ghost texto-08 u-86da0a8c" @click="router.push({ name: 'caja', query: { abrir: 'arqueo' } })">
        <icon name="wallet" :size="16"></icon> Registrar arqueo
      </button>
      <!-- M10a (LOTE UX-1): quinto acceso rápido, cobrar fiados. -->
      <button class="btn ghost texto-08 u-86da0a8c" @click="irSeccion('fiados')">
        <icon name="credit-card" :size="16"></icon> Cobrar fiados
      </button>
    </div>

    <!-- Sin gráficos en Inicio (decisión por delegación de Alain,
         2026-12-22): viven en Resúmenes, bajo demanda («Ver gráficos»),
         para que Chart.js no cargue en el arranque diario. Aquí solo
         quedan los avisos útiles: stock bajo/agotado (arriba),
         fiados vencidos y caja sin cerrar (recomendaciones, abajo).
         El resumen de HOY lo pone otra zona en este mismo archivo:
         este recorte no toca esa sección. -->

    <div class="card rec-card" v-if="recomendaciones.length">
      <h2 class="card-title">
        <icon name="zap" :size="18" :color="'var(--warn-txt)'"></icon>
        Recomendaciones
        <span v-if="recomendacionesUrgentes > 0" class="badge out u-7fd7ef73"
          >{{ recomendacionesUrgentes }} {{ plural(recomendacionesUrgentes, 'urgente') }}</span
        >
      </h2>
      <!-- E15: la recomendación sin destino (sec null) NO es un botón:
           sin cursor pointer, sin hover de botón y sin acción de clic. -->
      <div
        v-for="(rec, i) in recomendaciones"
        :key="i"
        class="rec-row"
        :class="['rec-' + rec.nivel, { 'rec-sin-destino': !rec.sec }]"
        @click="rec.sec && irSeccion(rec.sec, rec.refId)"
      >
        <div class="rec-icon">
          <icon :name="rec.icono" :size="16" :color="colorNivel(rec.nivel)"></icon>
        </div>
        <div class="rec-body">
          <div class="rec-title">{{ rec.titulo }}</div>
          <div class="rec-detail">{{ rec.detalle }}</div>
        </div>
        <button v-if="rec.clave" class="rec-x" @click.stop="descartarAnomalia(rec.clave)" aria-label="Descartar">
          <icon name="x" :size="12" :color="'var(--mut)'"></icon>
        </button>
      </div>
      <div class="u-6bd4ed01">
        <button
          v-if="cfg.anomaliasDescartadas && cfg.anomaliasDescartadas.length"
          class="link-btn"
          @click="restaurarAnomalias"
        >
          Restaurar {{ cfg.anomaliasDescartadas.length }}
          {{ plural(cfg.anomaliasDescartadas.length, 'descartada') }}
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { fmt, fmtFecha } from '../utils/formato';
import type { Recomendacion } from '../types';
import { useConfigStore } from '../stores/useConfigStore';
import { useProductosStore } from '../stores/useProductosStore';
import { useLotesStore } from '../stores/useLotesStore';
import { useVentasStore } from '../stores/useVentasStore';
import { useCajaStore } from '../stores/useCajaStore';
import { useCierresStore } from '../stores/useCierresStore';
import { useCapitalStore } from '../stores/useCapitalStore';
import { useUIStore } from '../stores/useUIStore';
import { useInsightsStore } from '../stores/useInsightsStore';
import { teclaActiva } from '../utils/teclado';
import { plural } from '../utils/texto';
import { ir } from '../utils/navegacion';
import { toastMsg } from '../utils/toast';

const router = useRouter();
const configStore = useConfigStore();
const productosStore = useProductosStore();
const lotesStore = useLotesStore();
const ventasStore = useVentasStore();
const cajaStore = useCajaStore();
const cierresStore = useCierresStore();
const capitalStore = useCapitalStore();
const ui = useUIStore();
const insights = useInsightsStore();

const sec = 'dashboard';
const cfg = configStore.cfg;

// ===== RECOMENDACIONES =====
const recomendaciones = computed(() => insights.recomendaciones);
const recomendacionesUrgentes = computed(() => insights.recomendacionesUrgentes);

function colorNivel(nivel: Recomendacion['nivel']) {
  if (nivel === 'urgente') return 'var(--bad-d)';
  if (nivel === 'atencion') return 'var(--warn-txt)';
  if (nivel === 'oportunidad') return 'var(--ok-txt)';
  return 'var(--pri-txt)';
}

function descartarAnomalia(clave: string) {
  if (!configStore.cfg.anomaliasDescartadas) configStore.cfg.anomaliasDescartadas = [];
  if (!configStore.cfg.anomaliasDescartadas.includes(clave)) {
    configStore.cfg.anomaliasDescartadas.push(clave);
    configStore.guardarCfg();
    toastMsg('Anomalía descartada');
  }
}

function restaurarAnomalias() {
  configStore.cfg.anomaliasDescartadas = [];
  configStore.guardarCfg();
  toastMsg('Anomalías restauradas');
}

function irAStock(filtro: string) {
  // C-P6 (lote r15): el filtro vive en useUIStore; Inventario lo lee de ahí.
  ui.setFiltroStock(filtro);
  ir(router, 'inventario');
}

function irSeccion(s?: string | null, refId?: string) {
  ir(router, s as string, refId);
}
</script>
