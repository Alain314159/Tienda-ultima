<template>
  <div>
    <div class="card">
      <h2 class="card-title"><icon name="alert" :size="18" color="var(--pri-txt)"></icon> Merma</h2>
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
            <span>{{ textoContadorAjuste }}</span>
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
            autocomplete="off"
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
      <label v-if="tipoAjuste === 'anadir'" class="fld-label" for="ajuste-costo">Costo unidad</label>
      <input
        v-if="tipoAjuste === 'anadir'"
        id="ajuste-costo"
        v-model="ajusteForm.costoSobrante"
        type="number"
        inputmode="decimal"
        step="0.01"
        placeholder="Costo unidad"
        autocomplete="off"
      />
      <button class="btn warn" @click="registrarAjuste()" :disabled="guardandoAjuste">
        <icon name="package" :size="16" color="#fff"></icon>
        {{ guardandoAjuste ? 'Registrando…' : 'Registrar ajuste' }}
      </button>
    </div>

    <div class="card">
      <h2 class="card-title"><icon name="alert" :size="18" color="var(--pri-txt)"></icon> Últimos ajustes</h2>
      <div v-if="ajustesVisibles.length === 0" class="empty">Sin ajustes</div>
      <div v-for="a in ajustesVisibles" :key="a.id" class="item ajuste-item item-hist-envuelve">
        <div class="info">
          <div class="nm" :class="{ 'ajuste-anulado': efectivo(a).cantidad === 0 && a.anulado }">
            {{ a.productoNombre }}
            <span v-if="a.anulado && efectivo(a).cantidad === 0" class="ajuste-tag">Anulado</span>
          </div>
          <div class="det">{{ fmtFH(a.fecha) }} · {{ MOTIVOS_AJUSTE[a.motivo] || a.motivo }}</div>
          <div v-if="a.conteoId" class="det">
            Conteo: esperaba {{ fmtCant(a.esperado ?? 0) }} · contado {{ fmtCant(a.contado ?? 0) }}
          </div>
          <div v-for="c in a.correcciones || []" :key="c.id" class="det ajuste-rastro">
            Corregido el {{ fmtFecha(c.fecha) }}: era {{ describirCantidad(c.antesCantidad) }}, quedó
            {{ describirCantidad(c.despuesCantidad) }} · {{ c.motivo }}
          </div>
        </div>
        <div class="act-btns ajuste-acciones hist-acciones">
          <b :class="efectivo(a).cantidad > 0 ? 'pos' : 'neg'">
            {{ efectivo(a).cantidad > 0 ? '+' : '' }}{{ fmtCant(efectivo(a).cantidad) }}
          </b>
          <!-- M4a (HITO 3): el sobrante sin costo no muestra "- $0,00";
               la merma sí muestra su pérdida aunque sea $0, porque ahí
               el 0 es información. El sobrante con costo muestra el
               valor que entró. -->
          <b v-if="efectivo(a).cantidad < 0" class="neg">-{{ fmt(efectivo(a).valor) }}</b>
          <b v-else-if="efectivo(a).cantidad > 0 && efectivo(a).valor > 0" class="pos">
            +{{ fmt(efectivo(a).valor) }}
          </b>
          <button
            type="button"
            class="hist-icon-btn ajuste-corregir"
            title="Corregir"
            :aria-label="'Corregir ajuste de ' + a.productoNombre"
            @click="abrirCorregir(a)"
          >
            <icon name="edit" :size="18"></icon>
          </button>
        </div>
      </div>
      <button v-if="hayMasAjustes" type="button" class="btn ghost" @click="verMasAjustes">Ver más</button>
    </div>

    <CorregirRegistroModal
      v-model:abierto="modalCorregirAbierto"
      :clave="seleccionado?.id || ''"
      titulo="Corregir ajuste"
      :contexto="contextoCorregir"
      :aviso="avisoCorregir"
      etiqueta-valor="Cantidad correcta"
      :valor-actual="efectivoSeleccionado.cantidad"
      con-signo
      etiqueta-quitar="Quitar (merma)"
      etiqueta-anadir="Añadir (sobrante)"
      :costo-unitario-actual="costoSeleccionado"
      etiqueta-costo="Costo por unidad"
      motivo-extra="Conteo equivocado"
      texto-anular="Anular este ajuste"
      :valor-anulado="0"
      texto-valor-invalido="Escribe la cantidad correcta, 0 o más."
      :resumen="resumenCorregir"
      :bloqueo="bloqueoCorregir"
      :guardar="guardarCorregir"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * Merma de inventario + historial "Últimos ajustes".
 *
 * DESTINO (HITO 3, 2026-12-06): vive en Caja (CajaView), junto al
 * botón "Registrar merma". La tarjeta salió de InventarioView en el
 * HITO 1 y su código quedó intacto hasta que Alain decidió el destino.
 * NO mover a Gastos.
 *
 * Salida a errores (2026-12-23 §3.2): la escritura vive en
 * useAjustesStore (registrarAjuste/corregirAjuste); aquí quedan el
 * formulario con su confirmación en una frase y el historial con
 * botón visible «Corregir», rastro de correcciones y «Ver más».
 * Corregir abre el diálogo compartido con la cantidad con signo
 * precargada; el PIN, si está activo, lo pide el diálogo al guardar.
 */
import { ref, computed, onMounted, watch } from 'vue';
import { mostrarError } from '../utils/errorClaro';
import { n, nDinero, m, q } from '../utils/numero';
import { fmt, fmtCant, fmtFH, fmtFecha } from '../utils/formato';
import { useProductosStore } from '../stores/useProductosStore';
import { useLotesStore } from '../stores/useLotesStore';
import { useAjustesStore, efectivoAjuste, costoUnitarioAjuste } from '../stores/useAjustesStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { fechaEnPeriodoCerrado } from '../utils/periodo';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { plural } from '../utils/texto';
import { buscarEnIndice, idsRecientes } from '../utils/buscarProductos';
import { teclaActiva } from '../utils/teclado';
import CorregirRegistroModal from './CorregirRegistroModal.vue';
import type { Ajuste, DatosCorreccionRegistro, Producto } from '../types';

defineOptions({ name: 'MermaAjuste' });

/** Acceso desde Inventario (2026-12-22): la fila del producto abre este
 *  ajuste con el producto ya elegido. En Caja va sin prop. */
const props = defineProps<{ productoIdInicial?: string }>();

const ui = useUIStore();
const configStore = useConfigStore();
const productosStore = useProductosStore();
const lotesStore = useLotesStore();
const ajustesStore = useAjustesStore();

onMounted(() => {
  void Promise.all([productosStore.asegurarProductos(), lotesStore.asegurarLotes(), ajustesStore.asegurarAjustes()]);
});

// ===== MERMA / AJUSTE =====
const ajusteForm = ref({ productoId: '', cantidad: '', motivo: 'merma', costoSobrante: '' });
const tipoAjuste = ref<'quitar' | 'anadir'>('quitar');
const busqAjuste = ref('');
const focusAjuste = ref(false);

// Regla única de búsqueda (frente 14): misma que Ventas/Compras;
// los agotados siguen en la lista principal y sin escribir mandan
// los ajustes recientes.
const recientesAjuste = computed(() =>
  idsRecientes([ajustesStore.ajustesOrdenados.map((a) => a.productoId)]).slice(0, 50)
);
const busquedaAjuste = computed(() =>
  buscarEnIndice(productosStore.indiceBusqueda, busqAjuste.value, {
    limite: 20,
    recientesIds: recientesAjuste.value,
  })
);
const listaAjuste = computed(() => busquedaAjuste.value.resultados);
/** Contador real (frente 14): «20 de 37 resultados» si hay más de los que caben. */
const textoContadorAjuste = computed(() => {
  const total = busquedaAjuste.value.total;
  const mostrados = listaAjuste.value.length;
  return total > mostrados
    ? mostrados + ' de ' + total + ' ' + plural(total, 'resultado')
    : total + ' ' + plural(total, 'resultado');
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
  // Conteo guiado (frente 44): lectura humana, no mueve el dinero.
  'faltante-conteo': 'Faltó al contar',
  'sobrante-conteo': 'Sobró al contar',
};

/**
 * Registra el ajuste PREVIA confirmación (MEJORAS 2.4): muestra cantidad,
 * motivo y la pérdida/costo antes de escribir, porque una cantidad o
 * motivo equivocado borra stock y valor real sin barrera. La escritura
 * la hace el store revalidando fresco.
 */
async function registrarAjuste() {
  const f = ajusteForm.value;
  const cant = cantidadConSigno();
  // E3 (lote C2): el ajuste se fecha "ahora"; si "ahora" cae en un período
  // cerrado (período avanzado o reloj), no se ofrece ni la confirmación.
  try {
    ajustesStore.assertFechaEnPeriodo(new Date().toISOString());
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo registrar el ajuste' });
    return;
  }
  if (!f.productoId) return toastMsg('Selecciona producto', TOAST.BAD);
  // isFinite: "1e999" creaba un lote con cantidadInicial = ∞ crudo → stock
  // infinito vendible (merma negativa ya estaba protegida por el clamp)
  if (!isFinite(cant) || cant === 0) return toastMsg('Cantidad no puede ser 0 (ni infinita)', TOAST.BAD);
  if (!f.motivo) f.motivo = tipoAjuste.value === 'anadir' ? 'sobrante' : 'merma';
  const prod = productosStore.productos.find((p) => p.id === f.productoId);
  // La cantidad del ajuste va en la unidad del producto (lb/kg si se
  // vende por peso): el texto dice esa unidad, no «und» a secas.
  const unidadTxt = prod?.unidad ? ' ' + prod.unidad : ' und';
  if (cant < 0 && Math.abs(cant) > productosStore.stock(f.productoId))
    return toastMsg(
      'Solo quedan ' + fmtCant(productosStore.stock(f.productoId)) + unidadTxt + ' en stock de este producto',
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
      unidadTxt +
      ' de «' +
      (prod?.nombre || '') +
      '» (' +
      motivoTxt +
      ') con una pérdida de ' +
      fmt(res.costoTotal) +
      (costoCero ? ' porque los lotes consumidos no tenían costo' : '') +
      '; ¿registrar este ajuste?';
  } else {
    const cs = nDinero(f.costoSobrante);
    if (!isFinite(cs) || cs < 0) return toastMsg('Costo inválido', TOAST.BAD);
    costoCero = cs === 0;
    detalle =
      'Se agregarán ' +
      fmtCant(cant) +
      unidadTxt +
      ' de «' +
      (prod?.nombre || '') +
      '» (' +
      motivoTxt +
      ') con costo unitario ' +
      fmt(cs) +
      (costoCero
        ? ', sin costo, así que al venderlo todo contará como ganancia'
        : '; no contará como ganancia hasta venderlo') +
      '; ¿registrar este ajuste?';
  }

  // Título propio cuando hay costo 0: que el «sí» sea consciente, no
  // un OK rutinario. El sobrante con costo 0 NO se rechaza (n('') = 0 y
  // hay sobrantes reales sin costo): entra gratis y al venderlo todo
  // contará como ganancia.
  ui.confirmar({
    titulo: costoCero ? 'Confirmar ajuste con costo 0' : 'Confirmar ajuste de inventario',
    tono: 'warn',
    msg: detalle,
    onOk: () => void ejecutarAjuste(),
  });
}

async function ejecutarAjuste() {
  if (guardandoAjuste.value) return;
  guardandoAjuste.value = true;
  try {
    const f = ajusteForm.value;
    const cant = cantidadConSigno();
    const prod = productosStore.productos.find((p) => p.id === f.productoId);
    const r = await ajustesStore.registrarAjuste({
      productoId: f.productoId,
      productoNombre: prod?.nombre || '',
      productoUnidad: prod?.unidad || '',
      cantidad: cant,
      motivo: f.motivo,
      costoUnitario: cant > 0 ? nDinero(f.costoSobrante) : null,
    });
    toastMsg(cant < 0 ? 'Merma registrada · pérdida ' + fmt(r.costoPerdida) : 'Sobrante registrado');
    ajusteForm.value = { productoId: '', cantidad: '', motivo: 'merma', costoSobrante: '' };
    tipoAjuste.value = 'quitar';
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo registrar el ajuste' });
  } finally {
    guardandoAjuste.value = false;
  }
}

// ===== HISTORIAL + CORREGIR =====

/** Cantidad y valor efectivos de un ajuste (tras sus correcciones). */
function efectivo(a: Ajuste): { cantidad: number; valor: number } {
  return efectivoAjuste(a, ajustesStore.ajustes, lotesStore.lotes);
}

/** «quitar 10» / «añadir 4» / «anulado», para rastro y contexto. */
function describirCantidad(cantidad: number): string {
  if (cantidad < 0) return 'quitar ' + fmtCant(Math.abs(cantidad));
  if (cantidad > 0) return 'añadir ' + fmtCant(cantidad);
  return 'anulado';
}

const limiteAjustes = ref(20);
const ajustesVisibles = computed(() => ajustesStore.ajustesOrdenados.slice(0, limiteAjustes.value));
const hayMasAjustes = computed(() => ajustesStore.ajustesOrdenados.length > limiteAjustes.value);
function verMasAjustes() {
  limiteAjustes.value += 20;
}

const seleccionado = ref<Ajuste | null>(null);
const modalCorregirAbierto = ref(false);

function abrirCorregir(a: Ajuste) {
  seleccionado.value = a;
  modalCorregirAbierto.value = true;
}

const efectivoSeleccionado = computed(() =>
  seleccionado.value ? efectivo(seleccionado.value) : { cantidad: 0, valor: 0 }
);
const costoSeleccionado = computed(() =>
  seleccionado.value ? costoUnitarioAjuste(seleccionado.value, ajustesStore.ajustes, lotesStore.lotes) : null
);
const contextoCorregir = computed(() => {
  const a = seleccionado.value;
  if (!a) return '';
  return (
    a.productoNombre +
    ' · ' +
    fmtFH(a.fecha) +
    ' · registrado ' +
    describirCantidad(efectivoSeleccionado.value.cantidad)
  );
});
const avisoCorregir = computed(() => {
  const a = seleccionado.value;
  if (!a) return '';
  return fechaEnPeriodoCerrado(a.fecha, configStore.periodoInicio)
    ? 'Ese ajuste es de un período ya cerrado: la corrección se registra hoy.'
    : '';
});

/** Valor estimado tras corregir, para la frase de resumen. */
function valorEstimado(valor: number, costoUnitario: number | null): number | null {
  const a = seleccionado.value;
  const antes = efectivoSeleccionado.value;
  if (!a || valor === 0) return 0;
  if (valor > 0) return m(valor * n(costoUnitario));
  if (antes.cantidad < 0) {
    if (Math.abs(valor) > Math.abs(antes.cantidad)) {
      // Quitar más: pérdida de antes + FIFO real del extra.
      const res = lotesStore.calcFIFO(a.productoId, q(Math.abs(valor) - Math.abs(antes.cantidad)));
      return res.error ? null : m(antes.valor + res.costoTotal);
    }
    // Devolver parte: la pérdida que queda sale de la cola de los
    // lotes usados, no de un proporcional. El proporcional solo es
    // exacto si todos los lotes usados costaron lo mismo (o la
    // merma vieja no trae lotesUsados y el store valora a promedio);
    // si no, no se anuncia cifra: sería falsa.
    const usos = Array.isArray(a.lotesUsados) ? a.lotesUsados : [];
    const totalUsado = q(usos.reduce((s, u) => s + n(u.cantidad), 0));
    const costos = new Set(usos.map((u) => n(u.costo)));
    const hayCompensatorios = ajustesStore.ajustes.some((x) => x.corrigeA === a.id);
    if (!hayCompensatorios && (totalUsado === 0 || (totalUsado === Math.abs(antes.cantidad) && costos.size <= 1))) {
      return m((antes.valor * Math.abs(valor)) / Math.abs(antes.cantidad));
    }
    return null;
  }
  if (antes.cantidad === 0) {
    const res = lotesStore.calcFIFO(a.productoId, Math.abs(valor));
    return res.error ? null : res.costoTotal;
  }
  // Sobrante → merma: la pérdida real es la cola del consumo que
  // repone lo vendido; estimarla por FIFO entero sería cifra falsa.
  return null;
}

/** Resumen en una frase simple, vivo mientras teclea (diseño §3.2). */
function resumenCorregir(valor: number, anulando: boolean, costoUnitario: number | null): string {
  const a = seleccionado.value;
  if (!a) return '';
  const antes = efectivoSeleccionado.value;
  const stockAhora = productosStore.stock(a.productoId);
  const stockQuedara = q(stockAhora + (valor - antes.cantidad));
  const existencia =
    'la existencia de ' +
    a.productoNombre +
    ' quedará en ' +
    fmtCant(stockQuedara) +
    ' (ahora ' +
    fmtCant(stockAhora) +
    ')';
  if (anulando || valor === 0) {
    return 'El ajuste quedará anulado: ' + existencia + '.';
  }
  const valorNuevo = valorEstimado(valor, costoUnitario);
  let fraseValor: string;
  if (valor < 0 && valorNuevo === null) {
    // Sin cifra exacta no se inventa: solo la dirección segura.
    fraseValor =
      'la pérdida registrada ' +
      (antes.cantidad < 0 && Math.abs(valor) < Math.abs(antes.cantidad) ? 'bajará' : 'subirá');
  } else if (valor < 0) {
    const sube = (valorNuevo as number) > antes.valor;
    const baja = (valorNuevo as number) < antes.valor;
    fraseValor =
      'la pérdida registrada ' +
      (baja ? 'bajará' : sube ? 'subirá' : 'quedará') +
      ' de ' +
      fmt(antes.cantidad < 0 ? antes.valor : 0) +
      ' a ' +
      fmt(valorNuevo as number);
  } else {
    const sube = (valorNuevo as number) > antes.valor;
    const baja = (valorNuevo as number) < antes.valor;
    fraseValor =
      'el valor que entró ' +
      (baja ? 'bajará' : sube ? 'subirá' : 'quedará') +
      ' de ' +
      fmt(antes.cantidad > 0 ? antes.valor : 0) +
      ' a ' +
      fmt(valorNuevo as number) +
      (n(costoUnitario) === 0 ? ', sin costo: al venderlo todo contará como ganancia' : '');
  }
  return (
    'La existencia de ' +
    a.productoNombre +
    ' quedará en ' +
    fmtCant(stockQuedara) +
    ' (ahora ' +
    fmtCant(stockAhora) +
    ') y ' +
    fraseValor +
    '.'
  );
}

/** Bloqueo simple con salida si quitaría más existencia de la que hay. */
function bloqueoCorregir(valor: number): string | null {
  const a = seleccionado.value;
  if (!a) return null;
  const antes = efectivoSeleccionado.value;
  const delta = q(valor - antes.cantidad);
  const quedan = productosStore.stock(a.productoId);
  if (delta < 0 && Math.abs(delta) > quedan + 1e-9) {
    // Tope real de cantidad corregida: la de antes menos lo que
    // queda en existencia (no el delta ni lo que queda a secas).
    const tope = q(antes.cantidad - Math.max(0, quedan));
    const topeTexto =
      tope < 0 ? 'quitar ' + fmtCant(Math.abs(tope)) : tope > 0 ? 'añadir ' + fmtCant(tope) : 'anularlo';
    return (
      'Solo quedan ' +
      fmtCant(Math.max(0, quedan)) +
      ' en existencia de ' +
      a.productoNombre +
      ' y esta corrección quitaría ' +
      fmtCant(Math.abs(delta)) +
      '. Si parte ya se vendió, corrige solo hasta ' +
      topeTexto +
      ' o revisa la existencia primero.'
    );
  }
  return null;
}

async function guardarCorregir(datos: DatosCorreccionRegistro): Promise<void> {
  const a = seleccionado.value;
  if (!a) throw new Error('Ese ajuste ya no existe. Revisa el historial e inténtalo de nuevo.');
  const r = await ajustesStore.corregirAjuste(a.id, datos.valor, datos.costoUnitario, datos.motivo);
  if (r.sinCambio) {
    toastMsg('Es el mismo valor: no hay nada que corregir');
  } else if (r.despuesCantidad === 0) {
    toastMsg('Ajuste anulado: la existencia de ' + a.productoNombre + ' quedó en ' + fmtCant(r.stockDespues));
  } else {
    toastMsg('Ajuste corregido: la existencia de ' + a.productoNombre + ' quedó en ' + fmtCant(r.stockDespues));
  }
}
</script>

<style scoped>
.ajuste-item {
  align-items: flex-start;
}

.ajuste-anulado {
  text-decoration: line-through;
}

.ajuste-tag {
  font-size: 0.75rem;
  font-weight: 700;
  color: var(--bad-txt);
  text-decoration: none;
}

.ajuste-rastro {
  margin-top: 0.15rem;
}

/* Montos e icono Corregir en una fila (antes columna con la
   pastilla «Corregir» grande bajo los montos). */
.ajuste-acciones {
  flex-direction: row;
  align-items: center;
  gap: 0.35rem;
}
</style>
