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
        <div class="lbl"><icon name="dollar" :size="13" :color="'var(--mut)'"></icon> Ganancia neta del período</div>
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
        <!-- #3: «puedes sacar» es efectivo real, nunca patrimonio con
             mercancía/fiados dentro; el resto se nombra aparte. -->
        <div class="stat-sub">
          Puedes sacar ahora: {{ fmt(puedesSacar) }}
          <template v-if="noEnEfectivo > 0">
            · No está en efectivo: {{ fmt(noEnEfectivo) }} (mercancía o por cobrar)</template
          >
          <template v-if="capitalStore.sacadoTotal > 0"> · Sacado: {{ fmt(capitalStore.sacadoTotal) }} </template>
        </div>
        <button class="link-btn" @click="irSeccion('caja')">Cuánto vale tu tienda →</button>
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

    <div class="card rec-card" v-if="recomendaciones.length || fiadosVencidosNum > 0">
      <h2 class="card-title">
        <icon name="zap" :size="18" :color="'var(--warn-txt)'"></icon>
        Avisos
        <span v-if="recomendacionesUrgentes > 0" class="badge out u-7fd7ef73"
          >{{ recomendacionesUrgentes }} {{ plural(recomendacionesUrgentes, 'urgente') }}</span
        >
      </h2>
      <div v-if="fiadosVencidosNum > 0" class="rec-row rec-urgente" @click="abrirAbonoVencido">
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
import { computed, onMounted, ref } from 'vue';
import { mostrarError } from '../utils/errorClaro';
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
import { useGastosStore } from '../stores/useGastosStore';
import { useFiadosStore, saldoPendienteDe } from '../stores/useFiadosStore';
import { useComprasStore } from '../stores/useComprasStore';
import { hoyLocal, fechaLocal } from '../utils/fecha';
import { n, m } from '../utils/numero';
import { TOAST } from '../constants';
import { teclaActiva } from '../utils/teclado';
import { plural } from '../utils/texto';
import { ir } from '../utils/navegacion';
import { toastMsg } from '../utils/toast';
import { puedesSacarAhora, noEstaEnEfectivo } from '../services/puedesSacar';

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
const puedesSacar = computed(() => puedesSacarAhora(capitalStore.disponibleDueno, cajaStore.saldoCaja));
const noEnEfectivo = computed(() => noEstaEnEfectivo(capitalStore.disponibleDueno, cajaStore.saldoCaja));
const cfg = configStore.cfg;
onMounted(() => {
  // Resumen de hoy y puerta del dinero inicial leen filas de hoy: se
  // aseguran las tablas (los agregados de arranque no traen el día).
  // Sin gráficos en Inicio (ADR-0017): Chart.js no carga aquí.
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
});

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
/**
 * La fila de vencidos lleva directo al abono del vencido más antiguo
 * con el monto puesto (mismo destino que el aviso, frente 20), no a
 * Fiados genérico a buscarlo.
 */
function abrirAbonoVencido() {
  const vencidos = [...fiadosStore.fiadosVencidos].sort((a, b) =>
    String(a.fechaVencimiento || '').localeCompare(String(b.fechaVencimiento || ''))
  );
  const primero = vencidos[0];
  if (primero) void router.push({ name: 'fiados', query: { abono: primero.id } });
  else irSeccion('fiados');
}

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
    mostrarError(e, { contexto: 'No se pudo registrar el dinero inicial' });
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
