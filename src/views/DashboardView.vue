<template>
  <section v-if="sec === 'dashboard'" class="fade-up">
    <h1 class="view-title">Inicio</h1>

    <!-- Puerta del dinero inicial (2026-12-22): primer arranque o caja
         a 0 sin movimientos. Entra como movimiento del dueño (aporte
         sin socio, la vía existente); sin socios y sin mecánica nueva. -->
    <div v-if="mostrarPuertaDinero" class="card">
      <h2 class="card-title"><icon name="wallet" :size="18" color="var(--pri-txt)"></icon> Efectivo inicial en caja</h2>
      <label class="fld-label" for="dinero-inicial">Efectivo en caja al iniciar</label>
      <input
        id="dinero-inicial"
        v-model="dineroInicial"
        type="number"
        inputmode="decimal"
        step="0.01"
        placeholder="Monto"
        autocomplete="off"
      />
      <button class="btn pri" :disabled="guardandoDineroInicial" @click="guardarDineroInicial">
        {{ guardandoDineroInicial ? 'Guardando…' : 'Registrar efectivo inicial' }}
      </button>
      <button class="btn ghost" @click="puertaDineroDescartada = true">Iniciar sin efectivo</button>
    </div>

    <button type="button" class="balance azul linea-sacos" @click="irSeccion('caja')">
      Inversión: {{ fmt(capitalStore.inversionDisponible) }} · Ganancia disponible:
      {{ fmt(capitalStore.gananciaSinRetirar) }} →
    </button>

    <!-- Inicio solo HOY en filas compactas (Alain 2026-12-23, captura
         real 7.3.0): fuera las tarjetas enormes del período (ventas/
         ganancia/compras/margen viven en Resúmenes y Caja). -->
    <div class="card">
      <h2 class="card-title"><icon name="calendar" :size="18" color="var(--pri-txt)"></icon> Hoy</h2>
      <div class="row">
        <span>Ventas de hoy</span>
        <b>{{ fmt(resumenHoy.ventasMonto) }} ({{ resumenHoy.ventasNum }})</b>
      </div>
      <div class="row">
        <span>Ganancia de hoy</span>
        <b :class="resumenHoy.gananciaHoy < 0 ? 'neg' : 'pos'">{{ fmt(resumenHoy.gananciaHoy) }}</b>
      </div>
      <div class="row">
        <span>Efectivo en caja</span>
        <b>{{ fmt(cajaStore.saldoCaja) }}</b>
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
      class="fila-alerta-stock"
    >
      <button
        v-if="productosStore.productosAgotados.length"
        type="button"
        class="link-btn"
        :aria-label="'Ver productos agotados: ' + productosStore.productosAgotados.length"
        @click="irAStock('agotados')"
      >
        {{ productosStore.productosAgotados.length }}
        {{ plural(productosStore.productosAgotados.length, 'agotado') }} →
      </button>
      <button
        v-if="productosStore.productosBajoStock.length"
        type="button"
        class="link-btn"
        :aria-label="'Ver productos con stock bajo: ' + productosStore.productosBajoStock.length"
        @click="irAStock('bajos')"
      >
        {{ productosStore.productosBajoStock.length }}
        {{ plural(productosStore.productosBajoStock.length, 'bajo') }} →
      </button>
    </div>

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
import { fmt } from '../utils/formato';
import type { Recomendacion } from '../types';
import { abonosDeFiado, diferenciaCobroDeVenta, sumaDevoluciones } from '../types';
import { useConfigStore } from '../stores/useConfigStore';
import { useProductosStore } from '../stores/useProductosStore';
import { useVentasStore } from '../stores/useVentasStore';
import { useCajaStore } from '../stores/useCajaStore';
import { useCapitalStore } from '../stores/useCapitalStore';
import { useUIStore } from '../stores/useUIStore';
import { useInsightsStore } from '../stores/useInsightsStore';
import { useGastosStore } from '../stores/useGastosStore';
import { useFiadosStore, saldoPendienteDe } from '../stores/useFiadosStore';
import { useComprasStore } from '../stores/useComprasStore';
import { hoyLocal, fechaLocal } from '../utils/fecha';
import { n, m } from '../utils/numero';
import { TOAST } from '../constants';
import { plural } from '../utils/texto';
import { ir } from '../utils/navegacion';
import { toastMsg } from '../utils/toast';

const router = useRouter();
const configStore = useConfigStore();
const productosStore = useProductosStore();
const ventasStore = useVentasStore();
const cajaStore = useCajaStore();
const capitalStore = useCapitalStore();
const ui = useUIStore();
const insights = useInsightsStore();
const gastosStore = useGastosStore();
const fiadosStore = useFiadosStore();
const comprasStore = useComprasStore();

const sec = 'dashboard';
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
    ventasMonto: m(
      ventasHoy.reduce((sum, v) => sum + n(v.total), 0) - sumaDevoluciones(ventasStore.ventas, esHoy).total
    ),
    ventasNum: ventasHoy.length,
    // Ganancia de hoy de la fuente única: ganancia de las ventas de
    // hoy menos los gastos de hoy y menos las diferencias de cobro de
    // hoy (misma regla que la neta del período, recortada al día; sin
    // mermas/arqueo, que se ajustan en Caja y caen en el período). La
    // falta confirmada no entró: sin restarla, Inicio prometía hoy
    // una ganancia que la neta del período ya no reconoce.
    gananciaHoy: m(
      ventasHoy.reduce((sum, v) => sum + n(v.ganancia), 0) -
        sumaDevoluciones(ventasStore.ventas, esHoy).ganancia -
        (ventasHoy.reduce((sum, v) => sum + diferenciaCobroDeVenta(v), 0) -
          sumaDevoluciones(ventasStore.ventas, esHoy).diferenciaExtinguida) -
        gastosStore.gastos.filter((g) => esHoy(g.fecha)).reduce((sum, g) => sum + n(g.monto), 0)
    ),
    gastosMonto: m(gastosStore.gastos.filter((g) => esHoy(g.fecha)).reduce((sum, g) => sum + n(g.monto), 0)),
    abonosMonto: m(
      fiadosStore.fiados.reduce(
        (sum, f) =>
          sum +
          abonosDeFiado(f)
            .filter((a) => esHoy(a.fecha))
            .reduce((s2, a) => s2 + n(a.monto), 0),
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
  ui.setFiltroStock(filtro, true);
  ir(router, 'inventario');
}

function irSeccion(s?: string | null, refId?: string) {
  ir(router, s as string, refId);
}
</script>
