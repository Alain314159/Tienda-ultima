<template>
  <section v-if="sec === 'dashboard'" class="fade-up inicio">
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

    <!-- Diseño anterior (orden de Alain 2026-12-24): balance grande,
         tarjetas de color del PERÍODO y tabla de HOY abajo. Las
         cifras del período salen de los agregados de arranque (los
         getters de los stores), sin cargar historiales: el arranque
         no se resiente. -->
    <div class="balance azul">
      <div class="lbl"><icon name="wallet" :size="14" color="#fff"></icon> Efectivo en caja</div>
      <div class="val">{{ fmt(cajaStore.saldoCaja) }}</div>
      <div class="sub">Inventario: {{ fmt(lotesStore.valorInventario) }}</div>
      <div class="sacos linea-sacos">
        <button type="button" class="saco" @click="irSeccion('caja')">
          <span class="saco-lbl"><icon name="wallet" :size="13" color="#fff"></icon> Inversión:</span>
          <span class="saco-val">{{ fmt(capitalStore.inversionDisponible) }}</span>
        </button>
        <button type="button" class="saco" @click="irSeccion('caja')">
          <span class="saco-lbl"><icon name="dollar" :size="13" color="#fff"></icon> Ganancia disponible:</span>
          <span class="saco-val">{{ fmt(capitalStore.gananciaSinRetirar) }}</span>
        </button>
      </div>
    </div>

    <div
      v-if="productosStore.productosBajoStock.length || productosStore.productosAgotados.length"
      class="alert-box-stock"
    >
      <button
        v-if="productosStore.productosAgotados.length"
        type="button"
        class="alert-chip alert-out"
        :aria-label="'Ver productos agotados: ' + productosStore.productosAgotados.length"
        @click="irAStock('agotados')"
      >
        <icon name="alert" :size="14" color="#fff"></icon>
        <b>{{ productosStore.productosAgotados.length }}</b>
        {{ plural(productosStore.productosAgotados.length, 'agotado') }}
      </button>
      <button
        v-if="productosStore.productosBajoStock.length"
        type="button"
        class="alert-chip alert-low"
        :aria-label="'Ver productos con stock bajo: ' + productosStore.productosBajoStock.length"
        @click="irAStock('bajos')"
      >
        <icon name="alert" :size="14" color="#fff"></icon>
        <b>{{ productosStore.productosBajoStock.length }}</b>
        {{ plural(productosStore.productosBajoStock.length, 'bajo') }}
      </button>
    </div>

    <div class="det inicio-seccion u-0d0acbe7">Período actual desde {{ fmtFecha(configStore.periodoInicio) }}</div>
    <div class="grid2">
      <div class="stat azul">
        <div class="lbl"><icon name="trend" :size="13" color="#fff"></icon> Ventas</div>
        <div class="val">{{ fmt(cierresStore.ventasPeriodo) }}</div>
      </div>
      <div class="stat verde">
        <div class="lbl"><icon name="dollar" :size="13" color="#fff"></icon> Ganancia</div>
        <div class="val">{{ fmt(cierresStore.gananciaNetaPeriodo) }}</div>
      </div>
      <div class="stat rojo">
        <div class="lbl"><icon name="bag" :size="13" color="#fff"></icon> Compras</div>
        <div class="val">{{ fmt(cierresStore.comprasPeriodo) }}</div>
      </div>
      <div class="stat morado">
        <div class="lbl"><icon name="chart" :size="13" color="#fff"></icon> Margen</div>
        <div class="val">{{ cierresStore.margenPeriodo }}%</div>
      </div>
    </div>

    <div class="card">
      <h2 class="card-title"><icon name="calendar" :size="18" color="var(--pri-txt)"></icon> Hoy</h2>
      <div v-if="cargandoHoy && !hayDatosHoy" class="det" role="status">Cargando el resumen de hoy…</div>
      <div v-else-if="errorHoy && !hayDatosHoy" class="det" role="alert">
        No se pudo cargar el resumen de hoy.
        <button type="button" class="btn ghost btn-inline" @click="cargarHoy">Reintentar</button>
      </div>
      <template v-else>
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
      </template>
    </div>

    <!-- ACCESOS RÁPIDOS -->
    <div class="det inicio-seccion u-0d0acbe7">Accesos rápidos</div>
    <div class="quick-row u-d7ab3513">
      <button class="btn ok u-86da0a8c" @click="irSeccion('ventas')">
        <icon name="cart" :size="18" color="#fff"></icon> Nueva venta
      </button>
      <button class="btn pri u-86da0a8c" @click="irSeccion('compras')">
        <icon name="bag" :size="18" color="#fff"></icon> Nueva compra
      </button>
      <button class="btn warn u-86da0a8c" @click="router.push({ name: 'caja', query: { abrir: 'gasto' } })">
        <icon name="dollar" :size="18" color="#fff"></icon> Nuevo gasto
      </button>
      <button class="btn morado u-86da0a8c" @click="router.push({ name: 'caja', query: { abrir: 'arqueo' } })">
        <icon name="wallet" :size="18" color="#fff"></icon> Registrar arqueo
      </button>
      <!-- M10a (LOTE UX-1): quinto acceso rápido, cobrar fiados. -->
      <button class="btn ok u-86da0a8c" @click="irSeccion('fiados')">
        <icon name="credit-card" :size="18" color="#fff"></icon> Cobrar fiados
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
import { abonosDeFiado, diferenciaCobroDeVenta, estadoFiadoDe, sumaDevoluciones } from '../types';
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
import { useLotesStore } from '../stores/useLotesStore';
import { useCierresStore } from '../stores/useCierresStore';
import { hoyLocal, fechaLocal, inicioDiaDe, desplazarDias } from '../utils/fecha';
import { db } from '../db';
import { agregadosArranque } from '../stores/agregadosArranque';
import { errorCargaInicio } from '../stores/cargaInicio';
import type { Arqueo, Gasto, Venta } from '../types';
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
const lotesStore = useLotesStore();
const cierresStore = useCierresStore();

const sec = 'dashboard';
const cfg = configStore.cfg;
// Inicio sin historiales enteros (z16 frente 1): antes este
// onMounted aseguraba 8 tablas completas (ventas, gastos, fiados,
// compras, movCaja, arqueos, capital, retiros) solo para el resumen
// de hoy y la puerta del dinero inicial, materializando justo lo
// que los agregados de arranque evitaron. Ahora:
// - ventas/gastos/arqueo de hoy: ventana por índice `fecha` de unos
//   días al montar (fresca tras vender/anular/gastar sin cargar la
//   tabla entera), con el bloque «hoy» del agregado como primera
//   pintura y para las devoluciones de hoy sobre ventas viejas.
// - puerta del dinero inicial: conteos del agregado (o count()
//   baratos si Inicio monta sin agregado, p. ej. en tests).
// - fiados sí se asegura: ya viene cargado del arranque para el
//   badge de vencidos y la búsqueda global, así que en el arranque
//   real es un no-op sin lectura; solo carga si aquello falló.
// Sin gráficos en Inicio (ADR-0017): Chart.js no carga aquí.
interface VentanaHoy {
  fecha: string;
  ventas: Venta[];
  gastos: Gasto[];
  arqueoHecho: boolean;
  devolucionesViejas: { total: number; ganancia: number; diferenciaExtinguida: number };
  conteos: Record<string, number> | null;
}
const ventanaHoy = ref<VentanaHoy | null>(null);
// Z10-01: sin ventana ni agregado, las filas de Hoy pintarían ceros
// que parecen reales. Hasta que la ventana resuelve se dice
// «Cargando…» y si falla se avisa con reintento, nunca $0 falso.
const cargandoHoy = ref(true);
const errorHoy = ref(false);
// Revisión P2 (7.10.0): una sola tabla en memoria no basta para
// pintar Hoy: con ventas cargadas pero gastos/fiados/arqueo sin
// cargar, las demás filas salían en $0/«Sin hacer» falsos. Hace
// falta una fuente completa (ventana o agregado+arqueos, o las tres
// tablas cargadas) Y los fiados cargados (vencen hoy sale de ahí).
const hayDatosHoy = computed(
  () =>
    fiadosStore.fiadosCargado &&
    (ventanaHoy.value?.fecha === hoyLocal() ||
      (agregadosArranque.value?.hoy.fecha === hoyLocal() && cajaStore.arqueosCargado) ||
      (ventasStore.cargado && gastosStore.cargado && cajaStore.arqueosCargado))
);
async function cargarHoy(): Promise<void> {
  cargandoHoy.value = true;
  errorHoy.value = false;
  try {
    // Fiados también: sin ellos «vencen hoy» sería un 0 falso, y el
    // reintento tiene que poder recuperarlos igual que la ventana.
    await Promise.all([cargarVentanaHoy(), fiadosStore.asegurarFiados()]);
  } catch {
    errorHoy.value = true;
  } finally {
    cargandoHoy.value = false;
  }
}

async function cargarVentanaHoy(): Promise<void> {
  const hoy = hoyLocal();
  const esHoy = (fecha?: string) => !!fecha && fechaLocal(fecha) === hoy;
  // Rango de claves que cubre cualquier formato guardado cuyo día
  // local sea hoy (ISO UTC, ingenuo local o solo fecha, en cualquier
  // huso): ±2 días de margen y filtro exacto después. Las fechas
  // numéricas (filas viejas) van en su propio rango de claves.
  const desde = fechaLocal(desplazarDias(new Date(), -2));
  const hasta = fechaLocal(desplazarDias(new Date(), 3));
  const iniMs = inicioDiaDe(new Date()).getTime();
  const finMs = inicioDiaDe(desplazarDias(new Date(), 1)).getTime();
  const ventana = async <T extends { id: string; fecha: string }>(
    tabla: import('dexie').Table<T, string>
  ): Promise<T[]> => {
    // Si alguna fila no tiene fecha indexable (corrupta/vieja), el
    // conteo del índice no cuadra con el de la tabla y la ventana
    // podría perder una fila de hoy que el agregado sí contó: en
    // ese caso raro se recorre en streaming sin retener más que hoy
    // (mismo guarda que buscarHistorialVentas). Conteos y ventana
    // van en paralelo: el guarda no retrasa la cifra en el caso
    // normal.
    const [total, indexadas, texto, numero] = await Promise.all([
      tabla.count(),
      tabla.orderBy('fecha').count(),
      tabla.where('fecha').between(desde, hasta, true, false).toArray(),
      tabla.where('fecha').between(iniMs, finMs, true, false).toArray(),
    ]);
    if (indexadas !== total) {
      const deHoy: T[] = [];
      await tabla.each((fila) => {
        if (esHoy(fila.fecha)) deHoy.push(fila);
      });
      return deHoy;
    }
    const porId = new Map<string, T>();
    for (const fila of [...texto, ...numero]) if (esHoy(fila.fecha)) porId.set(fila.id, fila);
    return [...porId.values()];
  };
  // Devoluciones de hoy sobre ventas viejas: del bloque «hoy» del
  // agregado si es de hoy; si la app cruzó la medianoche abierta y
  // el agregado es de ayer, se recorren las ventas en streaming
  // (sin retener filas) solo en ese montaje. Sin agregado aún
  // (montaje antes de que acabe el arranque) manda la ventana y el
  // agregado corrige al llegar, por reactividad.
  const agg = agregadosArranque.value;
  const devolucionesViejasPromise = (async () => {
    let devolucionesViejas = { total: 0, ganancia: 0, diferenciaExtinguida: 0 };
    if (agg && agg.hoy.fecha === hoy) {
      devolucionesViejas = {
        total: agg.hoy.devolucionesViejasTotal,
        ganancia: agg.hoy.devolucionesViejasGanancia,
        diferenciaExtinguida: agg.hoy.devolucionesViejasDiferencia,
      };
    } else if (agg) {
      await db.ventas.each((v) => {
        if (v.anulada || esHoy(v.fecha)) return;
        const dev = sumaDevoluciones([v], esHoy);
        devolucionesViejas.total += dev.total;
        devolucionesViejas.ganancia += dev.ganancia;
        devolucionesViejas.diferenciaExtinguida += dev.diferenciaExtinguida;
      });
      devolucionesViejas = {
        total: m(devolucionesViejas.total),
        ganancia: m(devolucionesViejas.ganancia),
        diferenciaExtinguida: m(devolucionesViejas.diferenciaExtinguida),
      };
    }
    return devolucionesViejas;
  })();
  const conteosPromise: Promise<Record<string, number> | null> = agg
    ? Promise.resolve(null)
    : Promise.all(
        ['ventas', 'compras', 'gastos', 'movCaja', 'capital', 'retiros'].map(
          async (t) => [t, await db.table(t).count()] as const
        )
      ).then((pares) => Object.fromEntries(pares));
  const [ventas, gastos, arqueos, devolucionesViejas, conteos] = await Promise.all([
    ventana<Venta>(db.ventas),
    ventana<Gasto>(db.gastos),
    ventana<Arqueo>(db.arqueos),
    devolucionesViejasPromise,
    conteosPromise,
  ]);
  // Un arqueo anulado no es un arqueo hecho (Z07-01, igual que Caja).
  ventanaHoy.value = {
    fecha: hoy,
    ventas,
    gastos,
    arqueoHecho: arqueos.some((a) => !a.anulado),
    devolucionesViejas,
    conteos,
  };
}

onMounted(() => {
  void cargarHoy();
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
// Fuente por cifra, en orden: la tabla en memoria si ya está cargada
// (otra vista la aseguró: es la foto más fresca), si no la ventana
// por índice fecha de este montaje + las devoluciones viejas del
// agregado, y mientras la ventana llega el bloque «hoy» del
// agregado de arranque. Las tres dan las mismas cifras (lo verifica
// tests/arranque-inicio-ventana); ninguna asegura el historial.
const resumenHoy = computed(() => {
  const hoy = hoyLocal();
  const esHoy = (fecha?: string) => !!fecha && fechaLocal(fecha) === hoy;
  const vencenHoy = fiadosStore.fiados.filter(
    (f) =>
      estadoFiadoDe(f) === 'pendiente' && saldoPendienteDe(f) > 0 && (f.fechaVencimiento || '').slice(0, 10) === hoy
  );
  const ventana = ventanaHoy.value?.fecha === hoy ? ventanaHoy.value : null;
  const aggHoy = agregadosArranque.value?.hoy.fecha === hoy ? agregadosArranque.value.hoy : null;

  let ventasMontoBruto = 0;
  let ventasNum = 0;
  let gananciaVentas = 0;
  let diferenciasCobro = 0;
  let devoluciones = { total: 0, ganancia: 0, diferenciaExtinguida: 0 };
  if (ventasStore.cargado) {
    const ventasHoy = ventasStore.ventas.filter((v) => !v.anulada && esHoy(v.fecha));
    ventasMontoBruto = ventasHoy.reduce((sum, v) => sum + n(v.total), 0);
    ventasNum = ventasHoy.length;
    gananciaVentas = ventasHoy.reduce((sum, v) => sum + n(v.ganancia), 0);
    diferenciasCobro = ventasHoy.reduce((sum, v) => sum + diferenciaCobroDeVenta(v), 0);
    devoluciones = sumaDevoluciones(ventasStore.ventas, esHoy);
  } else if (ventana) {
    const ventasHoy = ventana.ventas.filter((v) => !v.anulada);
    ventasMontoBruto = ventasHoy.reduce((sum, v) => sum + n(v.total), 0);
    ventasNum = ventasHoy.length;
    gananciaVentas = ventasHoy.reduce((sum, v) => sum + n(v.ganancia), 0);
    diferenciasCobro = ventasHoy.reduce((sum, v) => sum + diferenciaCobroDeVenta(v), 0);
    const devVentana = sumaDevoluciones(ventana.ventas, esHoy);
    devoluciones = {
      total: m(devVentana.total + ventana.devolucionesViejas.total),
      ganancia: m(devVentana.ganancia + ventana.devolucionesViejas.ganancia),
      diferenciaExtinguida: m(devVentana.diferenciaExtinguida + ventana.devolucionesViejas.diferenciaExtinguida),
    };
  } else if (aggHoy) {
    ventasMontoBruto = aggHoy.ventasMonto;
    ventasNum = aggHoy.ventasNum;
    gananciaVentas = aggHoy.gananciaVentas;
    diferenciasCobro = aggHoy.diferenciasCobro;
    devoluciones = {
      total: aggHoy.devolucionesTotal,
      ganancia: aggHoy.devolucionesGanancia,
      diferenciaExtinguida: aggHoy.devolucionesDiferencia,
    };
  }

  let gastosMonto = 0;
  if (gastosStore.cargado) {
    gastosMonto = gastosStore.gastos.filter((g) => esHoy(g.fecha)).reduce((sum, g) => sum + n(g.monto), 0);
  } else if (ventana) {
    gastosMonto = ventana.gastos.reduce((sum, g) => sum + n(g.monto), 0);
  } else if (aggHoy) {
    gastosMonto = aggHoy.gastosMonto;
  }

  return {
    ventasMonto: m(ventasMontoBruto - devoluciones.total),
    ventasNum,
    // Ganancia de hoy de la fuente única: ganancia de las ventas de
    // hoy menos los gastos de hoy y menos las diferencias de cobro de
    // hoy (misma regla que la neta del período, recortada al día; sin
    // mermas/arqueo, que se ajustan en Caja y caen en el período). La
    // falta confirmada no entró: sin restarla, Inicio prometía hoy
    // una ganancia que la neta del período ya no reconoce.
    gananciaHoy: m(
      gananciaVentas - devoluciones.ganancia - (diferenciasCobro - devoluciones.diferenciaExtinguida) - gastosMonto
    ),
    gastosMonto: m(gastosMonto),
    // Abonos de hoy con la fuente única (incluye el exceso de la
    // fusión de dos teléfonos): fiados ya viene del arranque, así
    // que no asegura ningún historial nuevo en Inicio.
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
    arqueoHecho: cajaStore.arqueosCargado
      ? cajaStore.arqueos.some((a) => !a.anulado && esHoy(a.fecha))
      : (ventana?.arqueoHecho ?? false),
  };
});

// ===== PUERTA DEL DINERO INICIAL =====
const puertaDineroDescartada = ref(false);
const dineroInicial = ref('');
const guardandoDineroInicial = ref(false);
// Sin movimientos = las 6 tablas de dinero a cero. El conteo sale
// de la tabla en memoria si está cargada, si no del agregado de
// arranque o de los count() de la ventana; si aún no se sabe
// (arranque en curso), no se afirma: la puerta espera a saberlo en
// vez de asegurar las 6 tablas enteras para contarlas.
const sinMovimientos = computed(() => {
  const conteo = (tabla: string, cargado: boolean, filas: number): number | null => {
    if (cargado || filas > 0) return filas;
    // Con la carga de inicio fallida el conteo del agregado puede
    // ser parcial: no se afirma un vacío que no se pudo leer (H-E2).
    if (errorCargaInicio.value.includes(tabla)) return null;
    const agg = agregadosArranque.value?.conteos[tabla];
    if (agg !== undefined) return agg;
    return ventanaHoy.value?.conteos?.[tabla] ?? null;
  };
  const conteos = [
    conteo('ventas', ventasStore.cargado, ventasStore.ventas.length),
    conteo('compras', comprasStore.cargado, comprasStore.compras.length),
    conteo('gastos', gastosStore.cargado, gastosStore.gastos.length),
    conteo('movCaja', cajaStore.movCajaCargado, cajaStore.movCaja.length),
    conteo('capital', capitalStore.cargas.capital.cargado, capitalStore.capital.length),
    conteo('retiros', capitalStore.cargas.retiros.cargado, capitalStore.retiros.length),
  ];
  return conteos.every((c) => c === 0) && n(configStore.capitalInicial) === 0;
});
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
