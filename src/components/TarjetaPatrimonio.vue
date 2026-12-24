<template>
  <!-- Valor estimado de la tienda (oleada 2, frente 06): desde
       balanceGeneral de todo el historial, calculado en
       memoria al montar Caja. La mercancía cuenta a costo, nunca a
       precio de venta; lo fiado no es dinero en la mano. -->
  <div class="balance verde">
    <h2 class="lbl"><icon name="trend" :size="14" color="#fff"></icon> Valor estimado de la tienda</h2>
    <div v-if="cargando" class="det">Calculando…</div>
    <div v-else-if="error" class="det">
      No se pudo calcular.
      <button class="link-btn" @click="cargar">Toca para reintentar</button>
    </div>
    <div v-else-if="datos && datos.vacio" class="sub">Sin movimientos todavía.</div>
    <template v-else-if="datos">
      <div class="val" :class="{ neg: datos.bg.totalPatrimonio < 0 }">{{ fmt(datos.bg.totalPatrimonio) }}</div>
      <p v-if="datos.bg.totalPatrimonio < 0" class="sub">Debe más de lo que tiene.</p>
      <p v-else class="sub">Caja + costo del inventario + por cobrar.</p>
      <div class="sacos" style="grid-template-columns: 1fr">
        <button type="button" class="saco" :aria-expanded="abierto" @click="abierto = !abierto">
          <span class="saco-lbl">
            <icon name="chart" :size="13" color="#fff"></icon> {{ abierto ? 'Ocultar detalle' : 'Ver detalle' }}
          </span>
        </button>
      </div>
    </template>
  </div>
  <div v-if="datos && !datos.vacio && abierto" class="card">
    <template v-if="abierto">
      <h3 class="card-title">Composición</h3>
      <div class="row">
        <span>Efectivo en caja</span><b>{{ fmt(datos.bg.caja) }}</b>
      </div>
      <div class="row">
        <span>Costo del inventario</span><b>{{ fmt(datos.bg.inventario) }}</b>
      </div>
      <div class="row">
        <span>Por cobrar</span><b>{{ fmt(datos.bg.porCobrar) }}</b>
      </div>
      <div v-if="datos.bg.banco + datos.bg.tarjeta !== 0" class="row">
        <span>Banco/tarjeta (ventas anteriores)</span><b>{{ fmt(datos.bg.banco + datos.bg.tarjeta) }}</b>
      </div>
      <div v-if="datos.bg.fueraCaja !== 0" class="row">
        <span>Menos: cuentas por pagar y gastos pagados por fuera de caja</span
        ><b class="neg">-{{ fmt(datos.bg.fueraCaja) }}</b>
      </div>
      <div class="row total">
        <span>Total</span><b>{{ fmt(datos.bg.totalPatrimonio) }}</b>
      </div>

      <h3 class="card-title">Origen</h3>
      <div class="row">
        <span>
          Inversión aportada
          <span v-if="datos.pusisteSocios > 0" class="det">(incluye {{ fmt(datos.pusisteSocios) }} de socios)</span>
        </span>
        <b>{{ fmt(datos.pusiste) }}</b>
      </div>
      <div class="row">
        <span>
          {{ datos.ganado < 0 ? 'Pérdida acumulada' : 'Ganancia acumulada' }}
          <span v-if="datos.dejadoEnTienda > 0" class="det">
            (incluye {{ fmt(datos.dejadoEnTienda) }} de ganancias capitalizadas)
          </span>
        </span>
        <b :class="datos.ganado < 0 ? 'neg' : 'pos'">{{ fmt(datos.ganado) }}</b>
      </div>
      <div v-if="datos.sobrantes !== 0" class="row">
        <span>Sobrantes</span>
        <b>{{ fmt(datos.sobrantes) }}</b>
      </div>
      <div class="row">
        <span>Retiros realizados</span><b class="neg">-{{ fmt(datos.sacaste) }}</b>
      </div>
      <div class="row total">
        <span>Total</span><b>{{ fmt(datos.bg.totalPatrimonio) }}</b>
      </div>

      <p v-if="datos.dejadoAMedias > 0" class="det">
        Hay {{ fmt(datos.dejadoAMedias) }} de ganancias capitalizadas con registro incompleto tras la sincronización; no
        se incluye como capitalizada hasta resolverlo en Caja.
      </p>
      <p class="det">Inventario a costo, no a precio de venta.</p>
      <p v-if="datos.sinCosto.lotes > 0" class="det">
        Hay {{ datos.sinCosto.lotes }} producto(s) sin costo registrado; se valoran en $0. Registra su costo en
        Inventario para completar el cálculo.
      </p>
      <p v-if="datos.bg.fueraCaja !== 0" class="det">
        Incluye lo que aún se debe a proveedores y los gastos pagados con fondos personales; estos últimos ya fueron
        asumidos y no representan una deuda pendiente contigo.
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { fmt } from '../utils/formato';
import { calcularPatrimonioHoy, type PatrimonioHoy } from '../services/patrimonioHoy';
import { useCapitalStore } from '../stores/useCapitalStore';

const datos = ref<PatrimonioHoy | null>(null);
const cargando = ref(true);
const error = ref(false);
const abierto = ref(false);

async function cargar() {
  cargando.value = true;
  error.value = false;
  try {
    datos.value = await calcularPatrimonioHoy();
  } catch (e) {
    console.warn('patrimonio hoy', e);
    datos.value = null;
    error.value = true;
  } finally {
    cargando.value = false;
  }
}

onMounted(cargar);
// Tras añadir/retirar/capitalizar/corregir en esta vista, la foto se
// rehace (las filas de capital/retiros cambian de referencia al
// recargar). No se calcula en el arranque ni en Inicio.
const capitalStore = useCapitalStore();
watch([() => capitalStore.capital, () => capitalStore.retiros], () => void cargar());
defineExpose({ cargar });
</script>
