<template>
  <!-- Valor estimado de la tienda (oleada 2, frente 06): desde
       balanceGeneral de todo el historial, calculado en
       memoria al montar Caja. La mercancía cuenta a costo, nunca a
       precio de venta; lo fiado no es dinero en la mano. -->
  <div class="card">
    <h2 class="card-title">Valor estimado de la tienda</h2>
    <div v-if="cargando" class="det">Calculando…</div>
    <div v-else-if="error" class="det">
      No se pudo calcular.
      <button class="link-btn" @click="cargar">Toca para reintentar</button>
    </div>
    <div v-else-if="datos && datos.vacio" class="det">
      Aún no hay movimientos registrados. El valor estimado aparecerá cuando registres inversión o ventas.
    </div>
    <template v-else-if="datos">
      <div class="val" :class="{ neg: datos.bg.totalPatrimonio < 0 }">{{ fmt(datos.bg.totalPatrimonio) }}</div>
      <p v-if="datos.bg.totalPatrimonio < 0" class="det">
        La tienda debe más de lo que tiene registrado. Este es el importe que falta para llegar a cero.
      </p>
      <p v-else class="det">
        Valor estimado si se cobran todas las cuentas por cobrar y la mercancía se valora a su costo. No equivale al
        efectivo disponible: el efectivo en caja es {{ fmt(datos.bg.caja) }}.
      </p>
      <button class="btn ghost" :aria-expanded="abierto" @click="abierto = !abierto">
        {{ abierto ? 'Ocultar detalle' : 'Ver detalle' }}
      </button>
      <template v-if="abierto">
        <h3 class="card-title">Composición</h3>
        <div class="row">
          <span>Efectivo en caja</span><b>{{ fmt(datos.bg.caja) }}</b>
        </div>
        <div class="row">
          <span>Mercancía (a costo)</span><b>{{ fmt(datos.bg.inventario) }}</b>
        </div>
        <div class="row">
          <span>Cuentas por cobrar a clientes</span><b>{{ fmt(datos.bg.porCobrar) }}</b>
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
            {{ datos.ganado < 0 ? 'Pérdida acumulada desde el inicio' : 'Ganancia acumulada desde el inicio' }}
            <span v-if="datos.dejadoEnTienda > 0" class="det">
              (incluye {{ fmt(datos.dejadoEnTienda) }} de ganancias capitalizadas)
            </span>
          </span>
          <b :class="datos.ganado < 0 ? 'neg' : 'pos'">{{ fmt(datos.ganado) }}</b>
        </div>
        <div v-if="datos.sobrantes !== 0" class="row">
          <span>Sobrantes (mercancía que apareció; no es ganancia hasta venderla)</span>
          <b>{{ fmt(datos.sobrantes) }}</b>
        </div>
        <div class="row">
          <span>Retiros realizados</span><b class="neg">-{{ fmt(datos.sacaste) }}</b>
        </div>
        <div class="row total">
          <span>Total</span><b>{{ fmt(datos.bg.totalPatrimonio) }}</b>
        </div>

        <p v-if="datos.dejadoAMedias > 0" class="det">
          Hay {{ fmt(datos.dejadoAMedias) }} de ganancias capitalizadas con registro incompleto tras la sincronización;
          no se incluye como capitalizada hasta resolverlo en Caja.
        </p>
        <p class="det">
          La mercancía se valora a costo, no a precio de venta; su venta podría generar un importe mayor, aún no
          realizado.
        </p>
        <p v-if="datos.sinCosto.lotes > 0" class="det">
          Hay {{ datos.sinCosto.lotes }} producto(s) sin costo registrado; se valoran en $0. Registra su costo en
          Inventario para completar el cálculo.
        </p>
        <p v-if="datos.bg.fueraCaja !== 0" class="det">
          Incluye lo que aún se debe a proveedores y los gastos pagados con fondos personales; estos últimos ya fueron
          asumidos y no representan una deuda pendiente contigo.
        </p>
      </template>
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
