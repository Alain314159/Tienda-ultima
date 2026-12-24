<template>
  <!-- Gráficos bajo demanda (decisión por delegación de Alain,
       2026-12-22): fuera de Inicio; aquí solo se montan cuando el
       usuario toca «Ver gráficos» en Resúmenes, así Chart.js no carga
       en el arranque ni al abrir Resúmenes. -->
  <!-- GRAFICO_CIRCULAR_V1 -->
  <div class="card u-f7513b63">
    <h2 class="card-title u-fb4faf7a">
      <span class="u-b410902c">
        <icon name="chart" :size="18" :color="'var(--pri-txt)'"></icon>
        Ventas vs Ganancia
      </span>
      <!-- A-P2: el toggle indica el activo solo con la clase .activo;
             el lector de pantalla necesita aria-pressed. -->
      <span class="chart-toggle" role="group" aria-label="Período del gráfico de ventas">
        <button
          :class="{ activo: cfg.graficoVista === 'dia' }"
          :aria-pressed="cfg.graficoVista === 'dia'"
          @click="setGraficoVista('dia')"
        >
          Días
        </button>
        <button
          :class="{ activo: cfg.graficoVista === 'semana' }"
          :aria-pressed="cfg.graficoVista === 'semana'"
          @click="setGraficoVista('semana')"
        >
          Semana
        </button>
        <button
          :class="{ activo: cfg.graficoVista === 'mes' }"
          :aria-pressed="cfg.graficoVista === 'mes'"
          @click="setGraficoVista('mes')"
        >
          Mes
        </button>
      </span>
    </h2>
    <div class="chart-wrap">
      <ChartVentas :dark="isDark" />
    </div>
    <!-- A-P2: alternativa textual completa del gráfico (el aria-label
           del canvas es solo el resumen). -->
    <details class="chart-datos">
      <summary>Ver datos en tabla</summary>
      <table>
        <caption class="sr-only">
          Ventas y ganancia por período
        </caption>
        <thead>
          <tr>
            <th scope="col">Período</th>
            <th scope="col">Ventas</th>
            <th scope="col">Ganancia</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="b in bucketsVentas" :key="b.label + b.ini.toISOString()">
            <th scope="row">{{ b.label }}</th>
            <td>{{ fmt(b.v) }}</td>
            <td>{{ fmt(b.g) }}</td>
          </tr>
        </tbody>
      </table>
    </details>
  </div>

  <!-- GRAFICO_PRODUCTOS_CIRCULAR -->
  <div class="card">
    <h2 class="card-title u-fb4faf7a">
      <span class="u-b410902c">
        <icon name="package" :size="18" :color="'var(--pri-txt)'"></icon>
        Top productos
      </span>
      <span class="chart-toggle" role="group" aria-label="Período del top de productos">
        <button
          :class="{ activo: cfg.graficoProdPeriodo === 'semana' }"
          :aria-pressed="cfg.graficoProdPeriodo === 'semana'"
          @click="setGraficoProdPeriodo('semana')"
        >
          7d
        </button>
        <button
          :class="{ activo: cfg.graficoProdPeriodo === 'mes' }"
          :aria-pressed="cfg.graficoProdPeriodo === 'mes'"
          @click="setGraficoProdPeriodo('mes')"
        >
          Mes
        </button>
      </span>
    </h2>
    <div class="chart-toggle u-c528bb1a" role="group" aria-label="Criterio del top de productos">
      <button
        :class="{ activo: cfg.graficoProdTipo === 'vendidos' }"
        :aria-pressed="cfg.graficoProdTipo === 'vendidos'"
        @click="setGraficoProdTipo('vendidos')"
      >
        Más vendidos
      </button>
      <button
        :class="{ activo: cfg.graficoProdTipo === 'margen' }"
        :aria-pressed="cfg.graficoProdTipo === 'margen'"
        @click="setGraficoProdTipo('margen')"
      >
        Más margen
      </button>
    </div>
    <div class="chart-wrap">
      <ChartProductos :dark="isDark" />
    </div>
    <!-- A-P2: alternativa textual completa del gráfico. -->
    <details class="chart-datos">
      <summary>Ver datos en tabla</summary>
      <table v-if="itemsTop.length">
        <caption class="sr-only">
          Top de productos
        </caption>
        <thead>
          <tr>
            <th scope="col">Producto</th>
            <th scope="col">Vendidos</th>
            <th scope="col">Ganancia</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="it in itemsTop" :key="it.id">
            <th scope="row">{{ it.nombre }}</th>
            <td>{{ fmtCant(it.cantidad) }} u</td>
            <td>{{ fmt(it.ganancia) }}</td>
          </tr>
        </tbody>
      </table>
      <p v-else class="det u-09a3f80d">Sin ventas en este periodo</p>
    </details>
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue';
import { fmt, fmtCant } from '../../utils/formato';
import { useConfigStore } from '../../stores/useConfigStore';
import { useGraficos } from '../../composables/useGraficos';
import { GraficoAviso } from '../../components/charts/graficoAviso';

defineOptions({ name: 'GraficosResumenes' });

const configStore = useConfigStore();
const cfg = configStore.cfg;
const isDark = computed(() => configStore.temaEfectivo === 'dark');

// El vendor de gráficos no está en el precache: la primera vez sin
// internet la importación dinámica falla y se muestra el aviso claro
// («la primera vez necesita internet»), no un hueco en blanco.
const ChartVentas = defineAsyncComponent({
  loader: () => import('../../components/charts/ChartVentas.vue'),
  loadingComponent: GraficoAviso,
  errorComponent: GraficoAviso,
  delay: 200,
  timeout: 30000,
});
const ChartProductos = defineAsyncComponent({
  loader: () => import('../../components/charts/ChartProductos.vue'),
  loadingComponent: GraficoAviso,
  errorComponent: GraficoAviso,
  delay: 200,
  timeout: 30000,
});
// Bajo demanda de verdad: este componente solo se monta al tocar
// «Ver gráficos», así que los gráficos se muestran directo (sin
// IntersectionObserver: ya no compiten con el primer pintado).

const { datosVentas, topProductos, setGraficoVista, setGraficoProdTipo, setGraficoProdPeriodo } = useGraficos();

// A-P2: los mismos datos de los gráficos, para la tabla del <details>.
const bucketsVentas = computed(() => datosVentas());
const itemsTop = computed(() => topProductos());
</script>
