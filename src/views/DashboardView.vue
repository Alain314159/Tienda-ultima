<template>
  <section v-if="sec === 'dashboard'" class="fade-up">
    <h1 class="view-title">Inicio</h1>
    <div class="balance azul">
      <div class="lbl"><icon name="wallet" :size="14" color="#fff"></icon> Efectivo en Caja</div>
      <div class="val">{{ fmt(cajaStore.saldoCaja) }}</div>
      <div class="sub">Inventario: {{ fmt(lotesStore.valorInventario) }}</div>
    </div>

    <!-- Lote A9b: entrada a «La tienda ahora mismo» (tiempo real). Solo el
         jefe llega al Dashboard: el guard no deja pasar al empleado.
         R3 E2: operable por teclado (role + tabindex + teclaActiva). -->
    <div
      class="card card-tienda-ahora"
      role="button"
      tabindex="0"
      aria-label="La tienda ahora mismo: ventas del día por empleado, en vivo"
      @click="ir(router, 'tienda-ahora')"
      @keydown="teclaActiva($event, () => ir(router, 'tienda-ahora'))"
    >
      <h2 class="card-title" style="margin-bottom: 0.35rem">
        <span class="dot-vivo" :class="{ apagado: nube.estadoTiempoReal !== 'en-vivo' }"></span>
        La tienda ahora mismo
        <span class="texto-tiempo-real">{{ textoTiempoReal }}</span>
      </h2>
      <div class="det">Ventas del día por empleado, quién está vendiendo y alertas, en vivo.</div>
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
        <div class="val" style="color: var(--pri-txt)">{{ fmt(ventasStore.ventasPeriodo) }}</div>
      </div>
      <div class="stat">
        <div class="lbl"><icon name="dollar" :size="13" :color="'var(--mut)'"></icon> Ganancia del período</div>
        <!-- UNA SOLA definición (2026-12-09, hallazgo 7 de la prueba en
             dos pestañas): la ganancia neta del período actual, la misma
             que «Contra el período anterior» y que el cuadre de
             Resúmenes. Antes era la disponible (acumulada − retirada, de
             toda la historia) y no coincidía con la comparación (−$70
             arriba frente a $60 abajo). Lo que le queda al dueño sigue
             visible como «Disponible», con lo retirado si lo hay. -->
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
        <div class="val" style="color: var(--pri-txt)">{{ cierresStore.margenPeriodo }}%</div>
      </div>
    </div>
    <!-- P19: la etiqueta del período vive en la fila de estadísticas del
         período (no como título suelto). -->
    <div class="det" style="text-align: center; margin-top: 0.35rem">
      Período actual desde {{ fmtFecha(configStore.periodoInicio) }}
    </div>

    <!-- COMPARACIÓN CON EL PERÍODO ANTERIOR (#16) -->
    <div v-if="comparacion" class="card" style="margin-top: 0.8rem">
      <h2 class="card-title">
        <icon name="trend" :size="18" :color="sec === 'dashboard' ? 'var(--pri-txt)' : 'var(--mut)'"></icon>
        Contra el período anterior
      </h2>
      <div class="det" style="margin-bottom: 0.4rem">{{ comparacion.periodoAnterior }}</div>
      <div class="row" style="border: none; padding: 0.2rem 0">
        <span>Ventas</span>
        <span>
          <b style="color: var(--pri-txt)">{{ fmt(comparacion.ventasActual) }}</b>
          <span style="color: var(--mut)"> (antes {{ fmt(comparacion.ventasAnterior) }})</span>
          <b :class="comparacion.ventasPct !== null && comparacion.ventasPct >= 0 ? 'pos' : 'neg'">{{
            fmtVariacion(comparacion.ventasPct)
          }}</b>
        </span>
      </div>
      <div class="row" style="border: none; padding: 0.2rem 0">
        <span>Ganancia (período actual)</span>
        <span>
          <b style="color: var(--pri-txt)">{{ fmt(comparacion.gananciaActual) }}</b>
          <span style="color: var(--mut)"> (antes {{ fmt(comparacion.gananciaAnterior) }})</span>
          <b :class="comparacion.gananciaPct !== null && comparacion.gananciaPct >= 0 ? 'pos' : 'neg'">{{
            fmtVariacion(comparacion.gananciaPct)
          }}</b>
        </span>
      </div>
    </div>

    <!-- ACCESOS RÁPIDOS -->
    <div class="det" style="margin-top: 0.8rem; margin-bottom: 0.35rem">Accesos rápidos</div>
    <div class="quick-row" style="display: flex; flex-wrap: wrap; gap: 0.5rem">
      <button
        class="btn ghost texto-08"
        style="
          flex: 1 1 auto;
          width: auto;
          margin: 0;
          min-height: 2.75rem;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 0.35rem;
          padding: 0.6rem 0.7rem;
        "
        @click="irSeccion('ventas')"
      >
        <icon name="cart" :size="16"></icon> Nueva venta
      </button>
      <button
        class="btn ghost texto-08"
        style="
          flex: 1 1 auto;
          width: auto;
          margin: 0;
          min-height: 2.75rem;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 0.35rem;
          padding: 0.6rem 0.7rem;
        "
        @click="irSeccion('compras')"
      >
        <icon name="bag" :size="16"></icon> Nueva compra
      </button>
      <button
        class="btn ghost texto-08"
        style="
          flex: 1 1 auto;
          width: auto;
          margin: 0;
          min-height: 2.75rem;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 0.35rem;
          padding: 0.6rem 0.7rem;
        "
        @click="router.push({ name: 'caja', query: { abrir: 'gasto' } })"
      >
        <icon name="dollar" :size="16"></icon> Nuevo gasto
      </button>
      <button
        class="btn ghost texto-08"
        style="
          flex: 1 1 auto;
          width: auto;
          margin: 0;
          min-height: 2.75rem;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 0.35rem;
          padding: 0.6rem 0.7rem;
        "
        @click="router.push({ name: 'caja', query: { abrir: 'arqueo' } })"
      >
        <icon name="wallet" :size="16"></icon> Registrar arqueo
      </button>
      <!-- M10a (LOTE UX-1): quinto acceso rápido, cobrar fiados. -->
      <button
        class="btn ghost texto-08"
        style="
          flex: 1 1 auto;
          width: auto;
          margin: 0;
          min-height: 2.75rem;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 0.35rem;
          padding: 0.6rem 0.7rem;
        "
        @click="irSeccion('fiados')"
      >
        <icon name="credit-card" :size="16"></icon> Cobrar fiados
      </button>
    </div>

    <!-- GRAFICO_CIRCULAR_V1 -->
    <div ref="seccionGraficoVentas" class="card" style="margin-top: 0.8rem">
      <h2
        class="card-title"
        style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.5rem"
      >
        <span style="display: flex; align-items: center; gap: 0.55rem">
          <icon name="chart" :size="18" :color="sec === 'dashboard' ? 'var(--pri-txt)' : 'var(--mut)'"></icon>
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
        <ChartVentas v-if="verGraficoVentas" :dark="isDark" />
        <GraficoAviso v-else />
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
    <div ref="seccionGraficoProductos" class="card">
      <h2
        class="card-title"
        style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.5rem"
      >
        <span style="display: flex; align-items: center; gap: 0.55rem">
          <icon name="package" :size="18" :color="sec === 'dashboard' ? 'var(--pri-txt)' : 'var(--mut)'"></icon>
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
      <div
        class="chart-toggle"
        role="group"
        aria-label="Criterio del top de productos"
        style="display: flex; justify-content: center; margin-bottom: 0.5rem; background: transparent"
      >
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
        <ChartProductos v-if="verGraficoProductos" :dark="isDark" />
        <GraficoAviso v-else />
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
        <p v-else class="det" style="margin: 0.4rem 0">Sin ventas en este periodo</p>
      </details>
    </div>

    <div class="card rec-card" v-if="recomendaciones.length">
      <h2 class="card-title">
        <icon name="zap" :size="18" :color="'var(--warn-txt)'"></icon>
        Recomendaciones
        <span v-if="recomendacionesUrgentes > 0" class="badge out" style="margin-left: auto"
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
      <div style="display: flex; justify-content: center; gap: 1rem; margin-top: 0.5rem; flex-wrap: wrap">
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
import { computed, defineAsyncComponent, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { fmt, fmtFecha, fmtCant } from '../utils/formato';
import { fmtVariacion } from '../services/comparacion';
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
import { useNubeStore } from '../stores/useNubeStore';
import { useGraficos } from '../composables/useGraficos';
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
const nube = useNubeStore();

/**
 * Texto del distintivo de tiempo real (A9b): qué tan al día está «La
 * tienda ahora mismo». Sin sesión no hay suscripción (la vista lo
 * explica); con error, la sync de fondo de 45 s sigue actualizando.
 */
const textoTiempoReal = computed(() => {
  switch (nube.estadoTiempoReal) {
    case 'en-vivo':
      return 'En vivo';
    case 'conectando':
      return 'Conectando…';
    case 'error':
      return 'Sin tiempo real · se actualiza cada 45 s';
    case 'sin-sesion':
      return 'Entra a la nube para verlo en vivo';
    default:
      return 'Se actualiza cada 45 s';
  }
});

const sec = 'dashboard';
const cfg = configStore.cfg;
const isDark = computed(() => configStore.tema === 'dark');

// ===== GRÁFICOS (vue-chartjs declarativo, chunks diferidos) =====
// W-P4: el vendor de gráficos no está en el precache y la primera vez sin
// internet la importación dinámica falla. Antes el gráfico quedaba en
// blanco sin mensaje (defineAsyncComponent sin errorComponent); ahora hay
// aviso claro, con el mismo patrón del PDF («la primera vez necesita
// internet»). Los componentes de aviso viven en charts/graficoAviso.ts.
import { GraficoAviso } from '../components/charts/graficoAviso';
const ChartVentas = defineAsyncComponent({
  loader: () => import('../components/charts/ChartVentas.vue'),
  loadingComponent: GraficoAviso,
  errorComponent: GraficoAviso,
  delay: 200,
  timeout: 30000,
});
const ChartProductos = defineAsyncComponent({
  loader: () => import('../components/charts/ChartProductos.vue'),
  loadingComponent: GraficoAviso,
  errorComponent: GraficoAviso,
  delay: 200,
  timeout: 30000,
});

// REND-96: los gráficos están debajo del pliegue en móvil y su vendor
// (chart.js, ~167 KB) competía con el primer pintado: se descargaba y
// evaluaba nada más montar el Dashboard aunque nadie lo viera todavía.
// Ahora cada gráfico solo se monta cuando su tarjeta se acerca al
// viewport (IntersectionObserver con 200 px de margen). Sin
// IntersectionObserver (WebView vieja) se muestran directo. El aviso
// «Cargando gráficos…» es el mismo que ya se veía mientras cargaba el
// chunk, y el .chart-wrap tiene altura fija (220 px), así que no hay
// salto de layout al aparecer el gráfico. La tabla de datos del
// <details> sigue disponible sin esperar al gráfico.
const verGraficoVentas = ref(false);
const verGraficoProductos = ref(false);
const seccionGraficoVentas = ref<HTMLElement | null>(null);
const seccionGraficoProductos = ref<HTMLElement | null>(null);
// REND-96: el observador solo arranca cuando los datos del Dashboard ya
// están cargados. La maquetación se mueve durante la carga inicial (las
// tarjetas de arriba crecen al llegar los datos): si el observador
// arranca al montar, la tarjeta del gráfico puede estar transitoriamente
// en vista y el vendor se descargaría en el arranque igualmente. El tope
// de 10 s cubre una carga fallida: el gráfico no puede quedarse sin
// cargar porque un store no marcó `cargado`.
const datosListos = computed(() => ventasStore.cargado && productosStore.cargado && cajaStore.movCajaCargado);
let observadorGraficosIniciado = false;
let estabilidadProgramada = false;
function esperarLayoutEstableYObservar(): void {
  if (estabilidadProgramada) return;
  estabilidadProgramada = true;
  // La tarjeta se mueve mientras Vue re-renderiza con los datos (las
  // tarjetas de arriba crecen): sondear su posición hasta que no se
  // mueva en 3 sondeos seguidos (1,5 s). Solo entonces el observador
  // evalúa la posición final y no una transitoria (antes de llegar los
  // datos la tarjeta está quieta pero arriba, en vista).
  let ultimaTop: number | null = null;
  let estables = 0;
  const sondeo = window.setInterval(() => {
    const el = seccionGraficoVentas.value;
    if (!el) {
      window.clearInterval(sondeo);
      iniciarObservadorGraficos();
      return;
    }
    const top = el.getBoundingClientRect().top;
    if (ultimaTop !== null && top === ultimaTop) {
      estables += 1;
      if (estables >= 3) {
        window.clearInterval(sondeo);
        iniciarObservadorGraficos();
      }
    } else {
      estables = 0;
    }
    ultimaTop = top;
  }, 500);
  // Tope: si la maquetación no se asienta en 8 s, observar igualmente
  // (el gráfico no puede quedarse sin cargar por una animación).
  window.setTimeout(() => {
    window.clearInterval(sondeo);
    iniciarObservadorGraficos();
  }, 8000);
}
function iniciarObservadorGraficos(): void {
  if (observadorGraficosIniciado) return;
  observadorGraficosIniciado = true;
  if (typeof IntersectionObserver === 'undefined') {
    verGraficoVentas.value = true;
    verGraficoProductos.value = true;
    return;
  }
  const io = new IntersectionObserver(
    (entradas) => {
      for (const e of entradas) {
        if (!e.isIntersecting) continue;
        const el = e.target as HTMLElement;
        const topAlEntrar = el.getBoundingClientRect().top;
        // La maquetación aún se mueve tras la carga inicial: la tarjeta
        // puede estar transitoriamente en vista mientras las de arriba
        // crecen. Confirmar 1,2 s después que sigue en vista y en la
        // misma posición antes de descargar el vendor; si se movió, se
        // sigue observando y se reintentará al entrar de verdad.
        window.setTimeout(() => {
          const rect = el.getBoundingClientRect();
          const sigueEnVista = rect.top < window.innerHeight && rect.bottom > 0;
          if (rect.top !== topAlEntrar || !sigueEnVista) return;
          if (el === seccionGraficoVentas.value) {
            verGraficoVentas.value = true;
            io.unobserve(el);
          }
          if (el === seccionGraficoProductos.value) {
            verGraficoProductos.value = true;
            io.unobserve(el);
          }
        }, 1200);
      }
    },
    // rootMargin 0 (sin pre-carga): con 200 px la primera tarjeta ya
    // entraba en el margen en móvil y el vendor se descargaba en el
    // arranque igualmente. El aviso «Cargando gráficos…» cubre el
    // instante entre entrar en vista y pintar el gráfico.
    { rootMargin: '0px' }
  );
  if (seccionGraficoVentas.value) io.observe(seccionGraficoVentas.value);
  if (seccionGraficoProductos.value) io.observe(seccionGraficoProductos.value);
}
onMounted(() => {
  window.setTimeout(() => esperarLayoutEstableYObservar(), 10000);
  watch(
    datosListos,
    (listo) => {
      if (listo) esperarLayoutEstableYObservar();
    },
    { immediate: true }
  );
});
const { datosVentas, topProductos, setGraficoVista, setGraficoProdTipo, setGraficoProdPeriodo } = useGraficos();

// A-P2: los mismos datos de los gráficos, para la tabla del <details>.
const bucketsVentas = computed(() => datosVentas());
const itemsTop = computed(() => topProductos());

// ===== COMPARACIÓN CON EL PERÍODO ANTERIOR (#16) =====
const comparacion = computed(() => cierresStore.comparacionPeriodoAnterior);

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

<style scoped>
/* Lote A9b: tarjeta de entrada a «La tienda ahora mismo». */
.card-tienda-ahora {
  margin-top: 0.85rem;
  cursor: pointer;
}

.card-tienda-ahora:active {
  transform: scale(0.98);
}

.dot-vivo {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #22c55e;
  flex-shrink: 0;
  animation: pulse 1.8s infinite;
}

.dot-vivo.apagado {
  background: var(--mut);
  animation: none;
}

.texto-tiempo-real {
  margin-left: auto;
  font-size: 0.8rem;
  font-weight: 700;
  color: var(--mut);
  text-align: right;
}
</style>
