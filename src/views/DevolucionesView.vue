<!--
  Devoluciones de cliente (#1, segundo informe de mercado).

  El cliente trae un producto de vuelta días después de comprarlo: se
  elige la venta pasada y los artículos a devolver, el stock vuelve a
  los lotes, el dinero sale de la caja y queda el asiento en el Libro
  Diario. La venta queda marcada "devuelta total" o "devuelta parcial".

  NO es lo mismo que anular (eso está en VentasView): anular borra una
  venta que nunca debió cobrarse (con PIN, en el momento); devolver es
  un hecho posterior, con el producto físico de vuelta en el estante y
  el dinero de vuelta en la mano del cliente.

  SOLO EL JEFE puede hacer devoluciones (decisión 2026-12-07, lote N3):
  en modo empleado el guard del router ni siquiera deja entrar a esta
  ruta, y aquí además se pide el PIN si hay uno configurado (igual que
  al anular). Si Alain dice otra cosa, se cambia en un solo sitio
  (aquí + services/devoluciones.ts).
-->
<template>
  <section class="view">
    <h1 class="view-title"><icon name="refresh" :size="22"></icon> Devoluciones</h1>
    <p class="det" style="margin-bottom: 0.6rem">
      El cliente trae un producto de vuelta y se le devuelve el dinero. El stock vuelve a los lotes, el dinero sale de
      la caja y queda registrado con quién, qué, cuánto y por qué.
    </p>
    <div class="card" style="margin-bottom: 0.6rem">
      <div class="row"><span>Solo el jefe puede registrar devoluciones</span><b>🔒 Jefe</b></div>
      <div class="row">
        <span>Dinero devuelto a clientes (histórico)</span><b>{{ fmt(devolucionesStore.totalDevuelto) }}</b>
      </div>
    </div>

    <!-- ELEGIR LA VENTA -->
    <div class="card">
      <h2 class="card-title"><icon name="list" :size="18"></icon> Elige la venta</h2>
      <input
        v-model="busq"
        type="text"
        placeholder="Buscar por producto, fecha o total…"
        aria-label="Buscar venta para devolver"
        style="margin-bottom: 0.5rem"
      />
      <div v-if="ventasElegibles.length === 0" class="det">No hay ventas en efectivo para devolver.</div>
      <div v-for="v in ventasElegibles.slice(0, 30)" :key="v.id" class="item" @click="elegirVenta(v.id)">
        <div style="display: flex; justify-content: space-between; gap: 0.5rem; align-items: center">
          <div>
            <div class="det">{{ fmtFH(v.fecha) }}</div>
            <div style="font-size: 0.82rem">
              {{
                v.items
                  .filter((i) => !i.anulado)
                  .map((i) => i.nombre + ' ×' + fmtCant(i.cantidad))
                  .join(', ')
              }}
            </div>
            <div v-if="v.estadoDevolucion === 'parcial'" class="det" style="color: var(--warn, #b45309)">
              Devuelta parcial: ya volvió parte de esta venta
            </div>
          </div>
          <b>{{ fmt(v.total) }}</b>
        </div>
      </div>
      <div v-if="ventasElegibles.length > 30" class="det">Mostrando las 30 más recientes: usa la búsqueda.</div>
    </div>

    <!-- QUÉ SE DEVUELVE -->
    <div v-if="ventaSel" class="card" id="ref-devolver">
      <h2 class="card-title"><icon name="refresh" :size="18"></icon> Qué se devuelve</h2>
      <div class="row">
        <span>Venta del {{ fmtFH(ventaSel.fecha) }}</span
        ><b>{{ fmt(ventaSel.total) }}</b>
      </div>
      <div v-for="(it, idx) in ventaSel.items" :key="idx" class="item">
        <div style="display: flex; justify-content: space-between; gap: 0.5rem; align-items: center">
          <div>
            <div style="font-weight: 700; font-size: 0.88rem">
              {{ it.nombre }}
              <span v-if="it.anulado" class="det"> (anulado)</span>
            </div>
            <div class="det">
              Vendido {{ fmtCant(it.cantidad) }} × {{ fmt(it.precio) }}
              <span v-if="n(it.cantidadDevuelta || 0) > 0"> · ya devuelto {{ fmtCant(it.cantidadDevuelta) }}</span>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 0.4rem">
            <label :for="'dev-cant-' + idx" class="fld-label" style="margin: 0">Devolver</label>
            <input
              :id="'dev-cant-' + idx"
              type="number"
              inputmode="numeric"
              min="0"
              :max="devolvibleDe(it)"
              step="1"
              style="width: 4.5rem; margin: 0; text-align: center"
              :disabled="devolvibleDe(it) <= 0"
              :value="cantidades[idx] ?? ''"
              placeholder="0"
              @input="alCambiarCant(idx, ($event.target as HTMLInputElement).value)"
            />
          </div>
        </div>
      </div>

      <label class="fld-label" for="dev-motivo" style="margin-top: 0.6rem">Motivo de la devolución *</label>
      <input
        id="dev-motivo"
        v-model="motivo"
        type="text"
        placeholder="¿Por qué se devuelve?"
        maxlength="120"
        autocorrect="on"
        autocapitalize="sentences"
      />
      <div style="display: flex; flex-wrap: wrap; gap: 0.35rem; margin-top: 0.4rem">
        <button
          v-for="mot in MOTIVOS_DEVOLUCION"
          :key="mot"
          type="button"
          class="link-btn"
          style="font-size: 0.78rem"
          @click="motivo = mot === 'Otro' ? '' : mot"
        >
          {{ mot }}
        </button>
      </div>

      <div class="calc-total">
        <div class="row">
          <span>Dinero a devolver al cliente</span><b>{{ fmt(totalDevolver) }}</b>
        </div>
        <div class="row">
          <span>Costo que vuelve al inventario</span><b>{{ fmt(costoDevolver) }}</b>
        </div>
      </div>

      <button
        class="btn pri"
        style="margin-top: 0.5rem"
        :disabled="!puedeRegistrar || registrando"
        @click="pedirConfirmar"
      >
        {{ registrando ? 'Registrando…' : 'Registrar devolución (' + fmt(totalDevolver) + ')' }}
      </button>
      <button class="btn ghost" style="margin-top: 0.4rem" @click="limpiarSeleccion">Cancelar</button>
    </div>

    <!-- HISTORIAL -->
    <div v-if="devolucionesStore.devolucionesOrdenadas.length" class="card">
      <h2 class="card-title"><icon name="list" :size="18"></icon> Devoluciones registradas</h2>
      <div v-for="d in devolucionesStore.devolucionesOrdenadas.slice(0, 20)" :key="d.id" class="item">
        <div style="display: flex; justify-content: space-between; gap: 0.5rem; align-items: center">
          <div>
            <div class="det">{{ fmtFH(d.fecha) }} · {{ d.realizadoPor }}</div>
            <div style="font-size: 0.82rem">
              {{ d.items.map((i) => i.nombre + ' ×' + fmtCant(i.cantidad)).join(', ') }}
            </div>
            <div class="det" style="font-size: 0.72rem">Motivo: {{ d.motivo }}</div>
          </div>
          <b class="neg">−{{ fmt(d.monto) }}</b>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { n, m } from '../utils/numero';
import { fmt, fmtCant, fmtFH } from '../utils/formato';
import { ordenarPorFecha } from '../utils/fecha';
import { metodoPagoDeVenta, type ItemVenta, type Venta } from '../types';
import { useVentasStore } from '../stores/useVentasStore';
import { useDevolucionesStore } from '../stores/useDevolucionesStore';
import { useUIStore } from '../stores/useUIStore';
import { asegurarStores } from '../stores/recarga';
import { devolvibleDe, costoUnitarioItem, MOTIVOS_DEVOLUCION } from '../services/devoluciones';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';

const ventasStore = useVentasStore();
const devolucionesStore = useDevolucionesStore();
const ui = useUIStore();

const busq = ref('');
const ventaSelId = ref<string | null>(null);
const cantidades = ref<Record<number, number | string>>({});
const motivo = ref('');
const registrando = ref(false);

onMounted(() => {
  void asegurarStores('ventas', 'devoluciones');
});

/** Ventas a las que se les puede devolver algo: en efectivo, no anuladas y no devueltas del todo. */
const ventasElegibles = computed(() => {
  const q = busq.value.toLowerCase().trim();
  let list = ordenarPorFecha(
    ventasStore.ventas.filter(
      (v) => !v.anulada && metodoPagoDeVenta(v) === 'efectivo' && v.estadoDevolucion !== 'total'
    ),
    (v) => v.fecha
  );
  if (q) {
    list = list.filter(
      (v) =>
        v.items.some((i) => (i.nombre || '').toLowerCase().includes(q)) ||
        fmtFH(v.fecha).toLowerCase().includes(q) ||
        fmt(v.total).toLowerCase().includes(q) ||
        String(v.total).includes(q)
    );
  }
  return list;
});

const ventaSel = computed<Venta | undefined>(() => ventasStore.ventas.find((v) => v.id === ventaSelId.value));

/** Líneas con cantidad válida (0 < cant ≤ lo que queda por devolver). */
const lineasValidas = computed(() => {
  if (!ventaSel.value) return [];
  return ventaSel.value.items
    .map((it, idx) => ({ it, idx, cant: n(cantidades.value[idx]) || 0 }))
    .filter(({ it, cant }) => cant > 0 && cant <= devolvibleDe(it) + 1e-9);
});

const totalDevolver = computed(() => m(lineasValidas.value.reduce((s, { it, cant }) => s + n(it.precio) * cant, 0)));

const costoDevolver = computed(() =>
  m(lineasValidas.value.reduce((s, { it, cant }) => s + costoUnitarioItem(it) * cant, 0))
);

const puedeRegistrar = computed(
  () => lineasValidas.value.length > 0 && motivo.value.trim() !== '' && totalDevolver.value > 0
);

function elegirVenta(id: string) {
  ventaSelId.value = id;
  cantidades.value = {};
  motivo.value = '';
}

function limpiarSeleccion() {
  ventaSelId.value = null;
  cantidades.value = {};
  motivo.value = '';
}

function alCambiarCant(idx: number, valor: string) {
  const item = ventaSel.value?.items[idx] as ItemVenta | undefined;
  if (!item) return;
  const max = devolvibleDe(item);
  let cant = valor.trim() === '' ? 0 : n(valor);
  if (!Number.isFinite(cant) || cant < 0) cant = 0;
  if (cant > max) cant = max;
  cantidades.value = { ...cantidades.value, [idx]: Math.floor(cant) };
}

function pedirConfirmar() {
  if (!ventaSel.value || !puedeRegistrar.value) return;
  const lineas = lineasValidas.value
    .map(({ it, cant }) => '• ' + it.nombre + ' ×' + fmtCant(cant) + ' (' + fmt(n(it.precio) * cant) + ')')
    .join('\n');
  // PIN si hay uno configurado (igual que al anular): la devolución
  // mueve dinero y stock, y solo el jefe puede hacerla.
  ui.pedirPin(() => {
    ui.confirmar({
      titulo: 'Registrar devolución',
      msg:
        'Se devuelve al cliente ' +
        fmt(totalDevolver.value) +
        ' y el stock vuelve a los lotes.\n\n' +
        lineas +
        '\n\nMotivo: ' +
        motivo.value.trim() +
        '\n\n¿Confirmar?',
      onOk: () => void registrar(),
    });
  });
}

async function registrar() {
  if (!ventaSel.value || registrando.value) return;
  registrando.value = true;
  try {
    const dev = await devolucionesStore.registrar({
      ventaId: ventaSel.value.id,
      items: lineasValidas.value.map(({ idx, cant }) => ({ itemIndex: idx, cantidad: cant })),
      motivo: motivo.value.trim(),
    });
    toastMsg('Devolución registrada: ' + fmt(dev.monto) + ' devueltos al cliente');
    limpiarSeleccion();
  } catch (e) {
    toastMsg(mensajeErrorClaro(e), TOAST.BAD);
  } finally {
    registrando.value = false;
  }
}
</script>
