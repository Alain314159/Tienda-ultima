<template>
  <section v-if="sec === 'dashboard'" class="fade-up">
    <h1 class="view-title">Inicio</h1>
    <div class="balance azul">
      <div class="lbl"><icon name="wallet" :size="14" color="#fff"></icon> Efectivo en Caja</div>
      <div class="val">{{ fmt(cajaStore.saldoCaja) }}</div>
      <div class="sub">Inventario: {{ fmt(lotesStore.valorInventario) }}</div>
    </div>

    <!-- Puerta del dinero inicial (2026-12-22): primer arranque o caja
         a 0 sin movimientos. Entra como movimiento del dueño (aporte
         sin socio, la vía existente); sin socios y sin mecánica nueva. -->
    <div v-if="mostrarPuertaDinero" class="card">
      <h2 class="card-title">
        <icon name="wallet" :size="18" color="var(--pri-txt)"></icon> ¿Con cuánto dinero empiezas?
      </h2>
      <label class="fld-label" for="dinero-inicial">Dinero en caja al empezar</label>
      <input
        id="dinero-inicial"
        v-model="dineroInicial"
        type="number"
        inputmode="decimal"
        step="0.01"
        placeholder="Monto"
      />
      <button class="btn pri" :disabled="guardandoDineroInicial" @click="guardarDineroInicial">
        {{ guardandoDineroInicial ? 'Guardando…' : 'Empezar con este dinero' }}
      </button>
      <button class="btn ghost" @click="puertaDineroDescartada = true">Empezar sin dinero</button>
    </div>

    <!-- Resumen de HOY (2026-12-22): el día sin cerrar nada. -->
    <div class="card">
      <h2 class="card-title"><icon name="calendar" :size="18" color="var(--pri-txt)"></icon> Hoy</h2>
      <div class="row">
        <span>Ventas de hoy</span>
        <b>{{ fmt(resumenHoy.ventasMonto) }} ({{ resumenHoy.ventasNum }})</b>
      </div>
      <div class="row">
        <span>Gastos de hoy</span>
        <b class="neg">{{ fmt(resumenHoy.gastosMonto) }}</b>
      </div>
      <div class="row">
        <span>Abonos cobrados hoy</span>
        <b class="pos">{{ fmt(resumenHoy.abonosMonto) }}</b>
      </div>
      <div class="row">
        <span>Fiados que vencen hoy</span>
        <b>{{ resumenHoy.fiadosVencenHoyNum }} ({{ fmt(resumenHoy.fiadosVencenHoyMonto) }})</b>
      </div>
      <div class="row">
        <span>Arqueo de hoy</span>
        <b>{{ resumenHoy.arqueoHecho ? 'Hecho' : 'Sin hacer' }}</b>
      </div>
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

    <!-- GRAFICO_CIRCULAR_V1 -->
    <div ref="seccionGraficoVentas" class="card u-f7513b63">
      <h2 class="card-title u-fb4faf7a">
        <span class="u-b410902c">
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
      <h2 class="card-title u-fb4faf7a">
        <span class="u-b410902c">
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
        <p v-else class="det u-09a3f80d">Sin ventas en este periodo</p>
      </details>
    </div>

    <div class="card rec-card" v-if="recomendaciones.length || fiadosVencidosNum > 0">
      <h2 class="card-title">
        <icon name="zap" :size="18" :color="'var(--warn-txt)'"></icon>
        Avisos
        <span v-if="recomendacionesUrgentes > 0" class="badge out u-7fd7ef73"
          >{{ recomendacionesUrgentes }} {{ plural(recomendacionesUrgentes, 'urgente') }}</span
        >
      </h2>
      <div v-if="fiadosVencidosNum > 0" class="rec-row rec-urgente" @click="irSeccion('fiados')">
        <div class="rec-body">
          <div class="rec-title">
            {{ fiadosVencidosNum }} {{ plural(fiadosVencidosNum, 'fiado') }} vencido{{
              fiadosVencidosNum === 1 ? '' : 's'
            }}
          </div>
          <div class="rec-detail">Por cobrar vencido: {{ fmt(fiadosStore.totalVencido) }}</div>
        </div>
      </div>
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
import { computed, defineAsyncComponent, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { fmt, fmtFecha, fmtCant } from '../utils/formato';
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
import { useGastosStore } from '../stores/useGastosStore';
import { useFiadosStore, saldoPendienteDe } from '../stores/useFiadosStore';
import { useComprasStore } from '../stores/useComprasStore';
import { hoyLocal, fechaLocal } from '../utils/fecha';
import { n, m } from '../utils/numero';
import { TOAST } from '../constants';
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
const gastosStore = useGastosStore();
const fiadosStore = useFiadosStore();
const comprasStore = useComprasStore();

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
  // Resumen de hoy y puerta del dinero inicial leen filas de hoy: se
  // aseguran las tablas (los agregados de arranque no traen el día).
  void Promise.all([
    ventasStore.asegurarVentas(),
    gastosStore.asegurarGastos(),
    fiadosStore.asegurarFiados(),
    comprasStore.asegurarCompras(),
    cajaStore.asegurarMovCaja(),
    cajaStore.asegurarArqueos(),
    capitalStore.cargas.capital.asegurar(),
    capitalStore.cargas.retiros.asegurar(),
  ]).catch(() => undefined);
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

// ===== AVISOS (2026-12-22) =====
// En Inicio solo avisan stock bajo/agotado, fiados vencidos (fila
// propia de arriba) y caja sin cerrar; el resto de recomendaciones
// no se muestra aquí.
const CLAVES_AVISO_INICIO = ['revisa-inventario', 'cierre-pendiente', 'caja-negativa'];
const recomendaciones = computed(() =>
  insights.recomendaciones.filter(
    (r) => CLAVES_AVISO_INICIO.includes(r.clave || '') || (r.clave || '').startsWith('stock-neg-')
  )
);
const recomendacionesUrgentes = computed(() => recomendaciones.value.filter((r) => r.nivel === 'urgente').length);
const fiadosVencidosNum = computed(() => fiadosStore.fiadosVencidos.length);

// ===== RESUMEN DE HOY =====
const resumenHoy = computed(() => {
  const hoy = hoyLocal();
  const esHoy = (fecha?: string) => !!fecha && fechaLocal(fecha) === hoy;
  const ventasHoy = ventasStore.ventas.filter((v) => !v.anulada && esHoy(v.fecha));
  const vencenHoy = fiadosStore.fiados.filter(
    (f) => f.estado === 'pendiente' && saldoPendienteDe(f) > 0 && (f.fechaVencimiento || '').slice(0, 10) === hoy
  );
  return {
    ventasMonto: m(ventasHoy.reduce((sum, v) => sum + n(v.total), 0)),
    ventasNum: ventasHoy.length,
    gastosMonto: m(gastosStore.gastos.filter((g) => esHoy(g.fecha)).reduce((sum, g) => sum + n(g.monto), 0)),
    abonosMonto: m(
      fiadosStore.fiados.reduce(
        (sum, f) => sum + (f.abonos || []).filter((a) => esHoy(a.fecha)).reduce((s2, a) => s2 + n(a.monto), 0),
        0
      )
    ),
    fiadosVencenHoyNum: vencenHoy.length,
    fiadosVencenHoyMonto: m(vencenHoy.reduce((sum, f) => sum + saldoPendienteDe(f), 0)),
    arqueoHecho: cajaStore.arqueos.some((a) => esHoy(a.fecha)),
  };
});

// ===== PUERTA DEL DINERO INICIAL =====
const puertaDineroDescartada = ref(false);
const dineroInicial = ref('');
const guardandoDineroInicial = ref(false);
const sinMovimientos = computed(
  () =>
    ventasStore.cargado &&
    comprasStore.cargado &&
    gastosStore.cargado &&
    cajaStore.movCajaCargado &&
    capitalStore.cargas.capital.cargado &&
    capitalStore.cargas.retiros.cargado &&
    ventasStore.ventas.length === 0 &&
    comprasStore.compras.length === 0 &&
    gastosStore.gastos.length === 0 &&
    cajaStore.movCaja.length === 0 &&
    capitalStore.capital.length === 0 &&
    capitalStore.retiros.length === 0 &&
    n(configStore.capitalInicial) === 0
);
const mostrarPuertaDinero = computed(
  () => !puertaDineroDescartada.value && sinMovimientos.value && Math.abs(cajaStore.saldoCaja) < 0.01
);
async function guardarDineroInicial() {
  const monto = n(dineroInicial.value);
  if (!isFinite(monto) || monto <= 0) return toastMsg('Escribe cuánto dinero tienes en caja', TOAST.BAD);
  if (guardandoDineroInicial.value) return;
  guardandoDineroInicial.value = true;
  try {
    await capitalStore.registrarAporte({ monto, nota: 'Dinero inicial' });
    puertaDineroDescartada.value = true;
    toastMsg('Dinero inicial registrado: ' + fmt(monto));
  } catch (e) {
    toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
  } finally {
    guardandoDineroInicial.value = false;
  }
}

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
