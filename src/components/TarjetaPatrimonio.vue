<template>
  <!-- «Tu tienda hoy» (oleada 2, frente 06): patrimonio en lenguaje
       llano desde balanceGeneral de todo el historial, calculado en
       memoria al montar Caja. La mercancía cuenta a costo, nunca a
       precio de venta; lo fiado no es dinero en la mano. -->
  <div class="card">
    <h2 class="card-title">Tu tienda hoy</h2>
    <div v-if="cargando" class="det">Calculando…</div>
    <div v-else-if="error" class="det">
      No se pudo calcular.
      <button class="link-btn" @click="cargar">Toca para reintentar</button>
    </div>
    <div v-else-if="datos && datos.vacio" class="det">
      Todavía no hay nada que contar. Cuando metas dinero o vendas, aquí verás cuánto vale tu tienda.
    </div>
    <template v-else-if="datos">
      <div class="val" :class="{ neg: datos.bg.totalPatrimonio < 0 }">{{ fmt(datos.bg.totalPatrimonio) }}</div>
      <p v-if="datos.bg.totalPatrimonio < 0" class="det">
        La tienda debe más de lo que tiene. Esto es lo que falta para quedar en cero.
      </p>
      <p v-else class="det">
        Esto vale tu tienda si te pagan todo lo fiado y la mercancía vale lo que te costó. No es dinero en la mano: en
        caja hay {{ fmt(datos.bg.caja) }}.
      </p>
      <button class="btn ghost" :aria-expanded="abierto" @click="abierto = !abierto">
        {{ abierto ? 'Ocultar de dónde sale' : 'Ver de dónde sale' }}
      </button>
      <template v-if="abierto">
        <h3 class="card-title">Dónde está</h3>
        <div class="row">
          <span>En caja</span><b>{{ fmt(datos.bg.caja) }}</b>
        </div>
        <div class="row">
          <span>En mercancía, a lo que te costó</span><b>{{ fmt(datos.bg.inventario) }}</b>
        </div>
        <div class="row">
          <span>Te deben los clientes</span><b>{{ fmt(datos.bg.porCobrar) }}</b>
        </div>
        <div v-if="datos.bg.banco + datos.bg.tarjeta !== 0" class="row">
          <span>En banco/tarjeta, de ventas viejas</span><b>{{ fmt(datos.bg.banco + datos.bg.tarjeta) }}</b>
        </div>
        <div v-if="datos.bg.fueraCaja !== 0" class="row">
          <span>Menos: gastos que pagaste de tu bolsillo</span><b class="neg">-{{ fmt(datos.bg.fueraCaja) }}</b>
        </div>
        <div class="row total">
          <span>Total</span><b>{{ fmt(datos.bg.totalPatrimonio) }}</b>
        </div>

        <h3 class="card-title">De dónde salió</h3>
        <div class="row">
          <span>
            Pusiste tú
            <span v-if="datos.pusisteSocios > 0" class="det">(incluye {{ fmt(datos.pusisteSocios) }} de socios)</span>
          </span>
          <b>{{ fmt(datos.pusiste) }}</b>
        </div>
        <div class="row">
          <span>
            {{
              datos.ganado < 0
                ? 'Lo que ha perdido la tienda desde que empezaste'
                : 'Lo que ha ganado la tienda desde que empezaste'
            }}
            <span v-if="datos.dejadoEnTienda > 0" class="det">
              (de esa ganancia, {{ fmt(datos.dejadoEnTienda) }} dejaste en la tienda)
            </span>
          </span>
          <b :class="datos.ganado < 0 ? 'neg' : 'pos'">{{ fmt(datos.ganado) }}</b>
        </div>
        <div class="row">
          <span>Sacaste tú</span><b class="neg">-{{ fmt(datos.sacaste) }}</b>
        </div>
        <div class="row total">
          <span>Total</span><b>{{ fmt(datos.bg.totalPatrimonio) }}</b>
        </div>

        <p v-if="datos.dejadoAMedias > 0" class="det">
          Hay {{ fmt(datos.dejadoAMedias) }} de ganancia dejada en la tienda que quedó a medias al sincronizar: no
          cuenta como dejada hasta arreglarlo en Caja.
        </p>
        <p class="det">
          La mercancía cuenta a lo que te costó, no a precio de venta: venderla toda daría más, pero eso todavía no es
          dinero.
        </p>
        <p v-if="datos.sinCosto.lotes > 0" class="det">
          Hay {{ datos.sinCosto.lotes }} producto(s) sin costo registrado: cuentan como $0 aquí. Ponles costo en
          Inventario para que la cifra sea completa.
        </p>
        <p v-if="datos.bg.fueraCaja !== 0" class="det">
          Lo de tu bolsillo ya salió de ti: no es una deuda que tengas que pagarte otra vez.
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
// Tras meter/sacar/dejar/corregir en esta misma vista, la foto se
// rehace (las filas de capital/retiros cambian de referencia al
// recargar). No se calcula en el arranque ni en Inicio.
const capitalStore = useCapitalStore();
watch([() => capitalStore.capital, () => capitalStore.retiros], () => void cargar());
defineExpose({ cargar });
</script>
