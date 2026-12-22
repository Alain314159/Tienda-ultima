<template>
  <div>
    <div class="card">
      <h2 class="card-title"><icon name="alert" :size="18" color="var(--pri-txt)"></icon> Merma / Ajuste</h2>
      <!-- Buscador como en Compras (2026-12-22): escribir y tocar el
           producto, en vez de un desplegable con todo el catálogo. -->
      <div v-if="!ajusteForm.productoId">
        <div class="search">
          <label class="sr-only" for="busq-ajuste">Buscar producto para ajustar</label>
          <input
            id="busq-ajuste"
            v-model="busqAjuste"
            type="text"
            placeholder="Buscar producto..."
            autocorrect="on"
            autocapitalize="sentences"
            @focus="focusAjuste = true"
            @click="focusAjuste = true"
          />
        </div>
        <div v-if="focusAjuste" class="drop-static">
          <div class="drop-head">
            <span>{{ listaAjuste.length }} {{ plural(listaAjuste.length, 'resultado') }}</span>
            <button
              @click="
                focusAjuste = false;
                busqAjuste = '';
              "
              aria-label="Cerrar"
            >
              ×
            </button>
          </div>
          <div v-if="listaAjuste.length === 0" class="empty">Sin coincidencias</div>
          <div
            v-for="p in listaAjuste"
            :key="p.id"
            class="drop-item"
            role="button"
            tabindex="0"
            :aria-label="'Seleccionar ' + p.nombre + ' para ajustar'"
            @click="selAjuste(p)"
            @keydown="teclaActiva($event, () => selAjuste(p))"
          >
            <span>{{ p.nombre }}</span>
            <span class="u-42a53c7d">Stock {{ fmtCant(productosStore.stock(p.id)) }} {{ p.unidad || '' }}</span>
          </div>
        </div>
      </div>
      <div v-else class="row u-22b7b30e">
        <span>Producto</span>
        <b>{{ productoAjuste?.nombre }} (Stock: {{ fmtCant(productosStore.stock(ajusteForm.productoId)) }})</b>
        <button type="button" class="link-btn" @click="quitarProductoAjuste">Cambiar</button>
      </div>
      <div class="grid2">
        <button
          type="button"
          class="btn u-2a0ca835"
          :class="tipoAjuste === 'quitar' ? 'warn' : 'ghost'"
          :aria-pressed="tipoAjuste === 'quitar'"
          @click="setTipoAjuste('quitar')"
        >
          Quitar (merma)
        </button>
        <button
          type="button"
          class="btn u-2a0ca835"
          :class="tipoAjuste === 'anadir' ? 'ok' : 'ghost'"
          :aria-pressed="tipoAjuste === 'anadir'"
          @click="setTipoAjuste('anadir')"
        >
          Añadir (sobrante)
        </button>
      </div>
      <div class="grid2">
        <div>
          <label class="fld-label" for="ajuste-cantidad">Cantidad</label>
          <input
            id="ajuste-cantidad"
            v-model="ajusteForm.cantidad"
            type="number"
            inputmode="decimal"
            step="0.001"
            min="0"
            placeholder="Cantidad"
          />
        </div>
        <div>
          <label class="fld-label" for="ajuste-motivo">Motivo</label>
          <select id="ajuste-motivo" v-model="ajusteForm.motivo">
            <option value="merma">Merma / Daño</option>
            <option value="robo">Robo / Pérdida</option>
            <option value="error">Error de registro</option>
            <option value="sobrante">Sobrante en conteo</option>
          </select>
        </div>
      </div>
      <label v-if="tipoAjuste === 'anadir'" class="fld-label" for="ajuste-costo">Costo unitario del sobrante</label>
      <input
        v-if="tipoAjuste === 'anadir'"
        id="ajuste-costo"
        v-model="ajusteForm.costoSobrante"
        type="number"
        inputmode="decimal"
        step="0.01"
        placeholder="Costo unit. del sobrante"
      />
      <button class="btn warn" @click="registrarAjuste()" :disabled="guardandoAjuste">
        <icon name="package" :size="16" color="#fff"></icon>
        {{ guardandoAjuste ? 'Registrando…' : 'Registrar ajuste' }}
      </button>
    </div>

    <div class="card">
      <h2 class="card-title"><icon name="alert" :size="18" color="var(--pri-txt)"></icon> Últimos ajustes</h2>
      <div v-if="ajustesRecientes.length === 0" class="empty">Sin ajustes</div>
      <div v-for="a in ajustesRecientes" :key="a.id" class="item">
        <div class="info">
          <div class="nm">{{ a.productoNombre }}</div>
          <div class="det">{{ fmtFH(a.fecha) }} · {{ a.motivo }}</div>
        </div>
        <div class="act-btns">
          <b :class="a.cantidad > 0 ? 'pos' : 'neg'">{{ a.cantidad > 0 ? '+' : '' }}{{ fmtCant(a.cantidad) }}</b>
          <!-- M4a (HITO 3): el sobrante no muestra "- $0,00" (su
               costoPerdida es 0 por definición); la merma sí muestra su
               pérdida aunque sea $0, porque ahí el 0 es información. -->
          <b v-if="!(a.cantidad > 0 && n(a.costoPerdida) === 0)" class="neg">-{{ fmt(a.costoPerdida) }}</b>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Merma / Ajuste de inventario + historial "Últimos ajustes".
 *
 * DESTINO (HITO 3, 2026-12-06): vive en Caja (CajaView), junto al
 * botón "Registrar merma". La tarjeta salió de InventarioView en el
 * HITO 1 y su código quedó intacto hasta que Alain decidió el destino.
 * NO mover a Gastos.
 *
 * Código trasladado tal cual desde src/views/InventarioView.vue
 * (formulario, confirmación previa con vista FIFO, transacción y
 * resincronización de stores).
 */
import { ref, computed, onMounted, watch } from 'vue';
import { n } from '../utils/numero';
import { fmt, fmtCant, fmtFH } from '../utils/formato';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { aplicarLotesEnBD } from '../services/fifo';
import { useProductosStore } from '../stores/useProductosStore';
import { useLotesStore } from '../stores/useLotesStore';
import { useAjustesStore } from '../stores/useAjustesStore';
import { useUIStore } from '../stores/useUIStore';
import { recargarStores, recargarStoresRefs } from '../stores/recarga';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { Log } from '../services/logger';
import { plural, contienePlegado, plegarAcentos } from '../utils/texto';
import { teclaActiva } from '../utils/teclado';
import type { Producto } from '../types';

defineOptions({ name: 'MermaAjuste' });

/** Acceso desde Inventario (2026-12-22): la fila del producto abre este
 *  ajuste con el producto ya elegido. En Caja va sin prop. */
const props = defineProps<{ productoIdInicial?: string }>();

const ui = useUIStore();
const productosStore = useProductosStore();
const lotesStore = useLotesStore();
const ajustesStore = useAjustesStore();

onMounted(() => {
  void Promise.all([productosStore.asegurarProductos(), lotesStore.asegurarLotes(), ajustesStore.asegurarAjustes()]);
});

// ===== CATÁLOGO =====
const prodsActivos = computed(() => productosStore.prodsActivos);

// ===== MERMA / AJUSTE =====
const ajusteForm = ref({ productoId: '', cantidad: '', motivo: 'merma', costoSobrante: '' });
const tipoAjuste = ref<'quitar' | 'anadir'>('quitar');
const busqAjuste = ref('');
const focusAjuste = ref(false);

const listaAjuste = computed(() => {
  const q = plegarAcentos(busqAjuste.value).trim();
  const out: Producto[] = [];
  for (const p of prodsActivos.value) {
    if (q && !(contienePlegado(p.nombre || '', q) || contienePlegado(String(p.codigo ?? ''), q))) continue;
    out.push(p);
    if (out.length >= 20) break;
  }
  return out;
});
const productoAjuste = computed(() => productosStore.productos.find((p) => p.id === ajusteForm.value.productoId));

function selAjuste(p: Producto) {
  ajusteForm.value.productoId = p.id;
  busqAjuste.value = '';
  focusAjuste.value = false;
}
function quitarProductoAjuste() {
  ajusteForm.value.productoId = '';
}
/** Quitar/Añadir pone el signo y el motivo por defecto de cada lado;
 *  si el motivo era el por defecto del otro lado, se cambia con él. */
function setTipoAjuste(tipo: 'quitar' | 'anadir') {
  tipoAjuste.value = tipo;
  if (tipo === 'anadir' && ajusteForm.value.motivo === 'merma') ajusteForm.value.motivo = 'sobrante';
  if (tipo === 'quitar' && ajusteForm.value.motivo === 'sobrante') ajusteForm.value.motivo = 'merma';
}
/** Cantidad con signo según Quitar/Añadir (la escritura no cambia). */
function cantidadConSigno(): number {
  const magnitud = Math.abs(n(ajusteForm.value.cantidad));
  return tipoAjuste.value === 'quitar' ? -magnitud : magnitud;
}
watch(
  () => props.productoIdInicial,
  (id) => {
    if (id) ajusteForm.value.productoId = id;
  },
  { immediate: true }
);
const guardandoAjuste = ref(false);

const MOTIVOS_AJUSTE: Record<string, string> = {
  merma: 'Merma / Daño',
  robo: 'Robo / Pérdida',
  error: 'Error de registro',
  sobrante: 'Sobrante en conteo',
};

/**
 * Registra el ajuste PREVIA confirmación (MEJORAS 2.4): muestra cantidad,
 * motivo y qué lotes se consumen antes de escribir en BD, porque una
 * cantidad o motivo equivocado borra stock y valor real sin barrera.
 */
async function registrarAjuste() {
  const f = ajusteForm.value;
  const cant = cantidadConSigno();
  // E3 (lote C2): el ajuste se fecha "ahora"; si "ahora" cae en un período
  // cerrado (período avanzado o reloj), no se ofrece ni la confirmación.
  try {
    ajustesStore.assertFechaEnPeriodo(new Date().toISOString());
  } catch (e) {
    return toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
  }
  if (!f.productoId) return toastMsg('Selecciona producto', TOAST.BAD);
  // isFinite: "1e999" creaba un lote con cantidadInicial = ∞ crudo → stock
  // infinito vendible (merma negativa ya estaba protegida por el clamp)
  if (!isFinite(cant) || cant === 0) return toastMsg('Cantidad no puede ser 0 (ni infinita)', TOAST.BAD);
  if (!f.motivo) f.motivo = tipoAjuste.value === 'anadir' ? 'sobrante' : 'merma';
  const prod = productosStore.productos.find((p) => p.id === f.productoId);
  if (cant < 0 && Math.abs(cant) > productosStore.stock(f.productoId))
    return toastMsg(
      'Solo quedan ' + fmtCant(productosStore.stock(f.productoId)) + ' unidades en stock de este producto',
      TOAST.BAD
    );

  const motivoTxt = MOTIVOS_AJUSTE[f.motivo] || f.motivo;
  // Confirmación en una frase (2026-12-22): sin el detalle FIFO lote a
  // lote; la pérdida/costo sigue en la frase, y el costo 0 también,
  // para que el «sí» siga siendo consciente.
  let detalle = '';
  let costoCero = false;
  if (cant < 0) {
    const res = lotesStore.calcFIFO(f.productoId, Math.abs(cant));
    if (res.error) return toastMsg(res.error, TOAST.BAD);
    costoCero = res.costoTotal === 0;
    detalle =
      'Se descontarán ' +
      fmtCant(Math.abs(cant)) +
      ' und de «' +
      (prod?.nombre || '') +
      '» (' +
      motivoTxt +
      ') con una pérdida de ' +
      fmt(res.costoTotal) +
      (costoCero ? ' porque los lotes consumidos no tenían costo' : '') +
      '; ¿registrar este ajuste?';
  } else {
    const cs = n(f.costoSobrante);
    if (!isFinite(cs) || cs < 0) return toastMsg('Costo inválido', TOAST.BAD);
    costoCero = cs === 0;
    detalle =
      'Se agregarán ' +
      fmtCant(cant) +
      ' und de «' +
      (prod?.nombre || '') +
      '» (' +
      motivoTxt +
      ') con costo unitario ' +
      fmt(cs) +
      (costoCero ? ', sin costo, así que al venderlo todo contará como ganancia' : '') +
      '; ¿registrar este ajuste?';
  }

  // Título propio cuando hay costo 0: que el «sí» sea consciente, no
  // un OK rutinario. El sobrante con costo 0 NO se rechaza (n('') = 0 y
  // hay sobrantes reales sin costo): entra gratis y al venderlo toda la
  // venta contará como ganancia.
  ui.confirmar({
    titulo: costoCero ? 'Confirmar ajuste con costo 0' : 'Confirmar ajuste de inventario',
    msg: detalle,
    onOk: () => void ejecutarAjuste(),
  });
}

async function ejecutarAjuste() {
  if (guardandoAjuste.value) return;
  guardandoAjuste.value = true;
  try {
    await registrarAjusteEnBD();
    ajusteForm.value = { productoId: '', cantidad: '', motivo: 'merma', costoSobrante: '' };
    tipoAjuste.value = 'quitar';
  } catch (e) {
    toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
  } finally {
    guardandoAjuste.value = false;
  }
}

async function registrarAjusteEnBD() {
  // E3 (lote C2): barrera en la escritura — el período pudo avanzar entre
  // la confirmación y la transacción; ejecutarAjuste muestra el error.
  ajustesStore.assertFechaEnPeriodo(new Date().toISOString());
  const f = ajusteForm.value;
  const cant = cantidadConSigno();
  const prod = productosStore.productos.find((p) => p.id === f.productoId);
  if (cant < 0) {
    // Recalcular FIFO aquí (el stock pudo cambiar mientras el usuario
    // leía la confirmación); la transacción valida la sobreventa.
    const res = lotesStore.calcFIFO(f.productoId, Math.abs(cant));
    if (res.error) throw new Error(res.error);
    const aj = {
      id: genId('a'),
      fecha: new Date().toISOString(),
      productoId: f.productoId,
      productoNombre: prod?.nombre || '',
      cantidad: cant,
      motivo: f.motivo,
      costoPerdida: res.costoTotal,
      lotesUsados: res.lotesUsados,
    };
    await db
      .transaction('rw', db.ajustes, db.lotes, db.cambios, async () => {
        await P(db.ajustes, aj);
        // Consumo con lectura FRESCA de la BD + validación de sobreventa
        // (antes: lote reactivo obsoleto → bulkPut pisaba ventas de otra
        // pestaña; una venta entre el check y la transacción pasaba de largo)
        await aplicarLotesEnBD(res.lotesUsados, 1);
      })
      .catch(async (e) => {
        // La BD revirtió: resincronizar por si el store quedó desfasado.
        // H-P5: el `.catch(() => {})` mudo no dejaba rastro en el log
        // persistido si la resincronización fallaba tras un ajuste fallido.
        await recargarStores('lotes').catch((err) => Log.warn('merma: resync de lotes tras fallo', err));
        throw e;
      });
    // H-E3 (lote r2): best-effort — la merma YA está guardada y el stock
    // YA se consumió; si la regeneración falla, el reintento no debe
    // consumir el FIFO otra vez. Mismo patrón que registrarAbono.
    await recargarStoresRefs([{ tabla: 'ajustes', id: aj.id }], 'ajustes', 'lotes', 'asientos').catch((e) =>
      console.warn('merma: no se pudieron regenerar los asientos (la merma ya está guardada)', e)
    );
    toastMsg('Merma registrada · pérdida ' + fmt(res.costoTotal));
  } else {
    const cs = n(f.costoSobrante);
    if (!isFinite(cs) || cs < 0) throw new Error('Costo inválido: debe ser 0 o mayor');
    const aj = {
      id: genId('a'),
      fecha: new Date().toISOString(),
      productoId: f.productoId,
      productoNombre: prod?.nombre || '',
      cantidad: cant,
      motivo: f.motivo,
      costoPerdida: 0,
    };
    const lote = {
      id: genId('l'),
      compraId: 'aj-' + aj.id,
      productoId: f.productoId,
      productoNombre: prod?.nombre || '',
      productoUnidad: prod?.unidad || '',
      cantidadInicial: cant,
      cantidadVendida: 0,
      costo: cs,
      fecha: aj.fecha,
    };
    await db.transaction('rw', db.ajustes, db.lotes, db.cambios, async () => {
      await P(db.ajustes, aj);
      await P(db.lotes, lote);
    });
    // H-E3 (lote r2): best-effort, ídem la merma de arriba.
    await recargarStoresRefs(
      [
        { tabla: 'ajustes', id: aj.id },
        { tabla: 'lotes', id: lote.id },
      ],
      'ajustes',
      'lotes',
      'asientos'
    ).catch((e) => console.warn('sobrante: no se pudieron regenerar los asientos (el sobrante ya está guardado)', e));
    toastMsg('Sobrante registrado');
  }
}

const ajustesRecientes = computed(() => ajustesStore.ajustesRecientes);
</script>
