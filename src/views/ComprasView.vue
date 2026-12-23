<template>
  <section v-if="sec === 'compras'" class="fade-up">
    <h1 class="view-title">Compras</h1>
    <div class="card">
      <h2 class="card-title">
        <icon name="bag" :size="18" :color="sec === 'compras' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Registrar
        compra
      </h2>
      <!-- E8 cerrado (oleada 2): las compras son solo en efectivo,
           igual que ventas y gastos; toda compra resta de caja. -->
      <p class="texto-08 u-cc6a190f">Las compras se pagan solo en efectivo y restan de la caja.</p>
      <div v-if="!compraForm.productoId">
        <div class="search">
          <label class="sr-only" for="busq-compra">Buscar producto para comprar</label>
          <input
            id="busq-compra"
            v-model="busqCompra"
            type="text"
            placeholder="Buscar producto..."
            autocorrect="on"
            autocapitalize="sentences"
            @focus="focusCompra = true"
            @click="focusCompra = true"
          />
        </div>
        <div v-if="focusCompra" class="drop-static">
          <div class="drop-head">
            <span>{{ textoContadorCompra }}</span>
            <button
              @click="
                focusCompra = false;
                busqCompra = '';
              "
              aria-label="Cerrar"
            >
              ×
            </button>
          </div>
          <!-- E19 + 2026-12-22: el vacío de búsqueda lleva a crear el
               producto con el nombre buscado ya escrito; al guardarlo
               se vuelve solo a esta compra (origen=compras). -->
          <div v-if="listaCompra.length === 0" class="empty">
            Sin coincidencias
            <div class="u-7f03210f">
              <button class="btn ghost u-65dfb412" @click="irAInventarioCrear">
                {{ busqCompra.trim() ? 'Crear «' + busqCompra.trim().slice(0, 60) + '»' : 'Crear producto' }}
              </button>
            </div>
          </div>
          <!-- A-P1: mismo patrón que el selector de VentasView (role +
               teclaActiva): antes solo @click, inoperable por teclado. -->
          <div
            v-for="p in listaCompra"
            :key="p.id"
            class="drop-item"
            role="button"
            tabindex="0"
            :aria-label="'Seleccionar ' + p.nombre + ' para comprar'"
            @click="selCompra(p)"
            @keydown="teclaActiva($event, () => selCompra(p))"
          >
            <span>{{ p.nombre }}</span>
            <span class="u-42a53c7d">Stock {{ fmtCant(productosStore.stock(p.id)) }} {{ p.unidad || '' }}</span>
          </div>
        </div>
      </div>
      <div v-if="compraForm.productoId">
        <div class="row u-22b7b30e">
          <span>Producto</span><b>{{ compraForm.nombre }}</b>
        </div>

        <!-- 2026-12-22: precio de venta visible y modificable sin salir
             de la compra; guardar el precio no toca cantidad ni costo. -->
        <div v-if="productoCompra" class="row u-22b7b30e">
          <span>Precio de venta</span><b>{{ fmt(productoCompra.precio) }}</b>
        </div>
        <button
          v-if="productoCompra && !editandoPrecioVenta"
          type="button"
          class="link-btn"
          @click="abrirEditarPrecioVenta"
        >
          Modificar precio de venta
        </button>
        <div v-if="productoCompra && editandoPrecioVenta">
          <label class="fld-label" for="compra-precio-venta">Nuevo precio de venta</label>
          <input
            id="compra-precio-venta"
            v-model="precioVentaNuevo"
            type="number"
            inputmode="decimal"
            step="0.01"
            placeholder="Precio de venta"
            @keyup.enter="guardarPrecioVenta"
          />
          <button type="button" class="btn ok" :disabled="guardandoPrecioVenta" @click="guardarPrecioVenta">
            {{ guardandoPrecioVenta ? 'Guardando…' : 'Guardar precio' }}
          </button>
          <button type="button" class="link-btn" @click="editandoPrecioVenta = false">
            Cancelar edición de precio
          </button>
        </div>

        <div class="set-row">
          <span class="lbl">Costo total (no por unidad)</span>
          <label class="switch">
            <input type="checkbox" v-model="compraForm.costoTotal" aria-label="Costo total" />
            <span class="slider"></span>
          </label>
        </div>

        <div class="grid2">
          <div>
            <label class="fld-label" for="compra-cantidad">Cantidad</label>
            <input
              id="compra-cantidad"
              v-model="compraForm.cantidad"
              type="number"
              inputmode="decimal"
              step="0.001"
              placeholder="Cantidad"
            />
          </div>
          <div>
            <label class="fld-label" for="compra-costo">{{ compraForm.costoTotal ? 'Costo total' : 'Costo' }}</label>
            <input
              id="compra-costo"
              v-model="compraForm.costo"
              type="number"
              inputmode="decimal"
              step="0.01"
              :placeholder="compraForm.costoTotal ? 'Costo total' : 'Costo por unidad'"
            />
          </div>
        </div>

        <div v-if="n(compraForm.cantidad) > 0 && n(compraForm.costo) >= 0" class="compra-resumen">
          <div class="row u-22b7b30e">
            <span>Costo por unidad</span>
            <b>{{ fmt(compraCostoUnitarioFinal()) }}</b>
          </div>
          <div class="row total u-dbaa9a47">
            <span>TOTAL</span>
            <b>{{ fmt(compraTotalFinal()) }}</b>
          </div>
        </div>
        <button class="btn pri" @click="guardarCompra()" :disabled="guardandoCompra">
          <icon name="bag" :size="16" color="#fff"></icon>
          {{ guardandoCompra ? 'Guardando…' : compraForm.editId ? 'Actualizar' : 'Registrar compra' }}
        </button>
        <button class="btn ghost" @click="resetCompra()">Cancelar</button>
        <!-- Bloqueo por caja (2026-12-22): meter dinero aquí mismo, como
             movimiento del dueño (aporte sin socio), sin salir de la
             compra ni perder lo tecleado. -->
        <div v-if="bloqueoCaja" class="info-box u-4d1411da">
          No hay suficiente en caja: cuesta {{ fmt(bloqueoCaja.total) }} y hay {{ fmt(bloqueoCaja.disponible) }}.
          <label class="fld-label" for="meter-dinero-monto">Dinero a meter</label>
          <input
            id="meter-dinero-monto"
            v-model="meterDineroMonto"
            type="number"
            inputmode="decimal"
            step="0.01"
            placeholder="Monto"
          />
          <button type="button" class="btn ok" :disabled="metiendoDinero" @click="meterDineroAhora">
            {{ metiendoDinero ? 'Metiendo…' : 'Meter dinero ahora' }}
          </button>
        </div>
      </div>
    </div>

    <div class="card">
      <h2 class="card-title">
        <icon name="list" :size="18" :color="sec === 'compras' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Historial de
        compras
      </h2>
      <div class="search">
        <label class="sr-only" for="busq-hist-compras">Buscar en el historial de compras</label>
        <input
          id="busq-hist-compras"
          v-model="busqHist"
          type="text"
          placeholder="Buscar en historial..."
          autocorrect="on"
          autocapitalize="sentences"
        />
      </div>
      <div v-if="comprasFiltradas.length === 0" class="empty">
        {{
          busqHist.trim()
            ? 'Sin coincidencias en el historial.'
            : 'Aún no hay compras. Registra la primera desde el buscador de arriba.'
        }}
      </div>

      <div v-if="comprasPorPeriodo.actual.length" class="hist-grupo">
        <div class="hist-head">
          <span class="badge ok">ACTUAL</span>
          <span class="hist-titulo">Período actual</span>
          <span class="hist-count">{{ comprasPorPeriodo.actual.length }}</span>
        </div>
        <div
          v-for="c in histComprasMostrados"
          :key="c.id"
          class="item"
          :class="{ anulada: c.anulada }"
          :id="'ref-' + c.id"
        >
          <div class="info">
            <div class="nm"><icon name="bag" :size="14"></icon> {{ c.productoNombre }}</div>
            <div class="det">
              {{ fmtFH(c.fecha) }} · {{ fmtCant(c.cantidad) }} × {{ fmt(c.costo)
              }}<span v-if="c.anulada && c.motivoAnulacion"> · Motivo: {{ c.motivoAnulacion }}</span>
            </div>
          </div>
          <div class="act-btns">
            <b class="neg">{{ fmt(c.total) }}</b>
            <button
              v-if="!c.anulada"
              class="link-btn"
              @click="repetirCompra(c.id)"
              :aria-label="'Repetir compra de ' + c.productoNombre"
            >
              Repetir
            </button>
            <template v-if="loteSinVentas(c.id) && !c.anulada">
              <button class="icon-btn" @click="editarCompra(c.id)" :aria-label="'Editar compra de ' + c.productoNombre">
                <icon name="edit" :size="15" :color="'var(--txt)'"></icon>
              </button>
              <button
                class="icon-btn bad"
                @click="anularCompra(c.id)"
                :aria-label="'Anular compra de ' + c.productoNombre"
              >
                <icon name="x" :size="15" color="var(--bad-d)"></icon>
              </button>
            </template>
            <!-- P19: el lote con ventas lleva candado con el motivo
                 (title al pasar el cursor y toast al tocarlo). -->
            <span
              v-else-if="!c.anulada"
              class="lock u-74fa97c2"
              title="No se puede editar: esta compra ya tiene ventas"
              @click="toastMsg('No se puede editar: esta compra ya tiene ventas')"
              ><icon name="lock" :size="15" :color="'var(--mut)'"></icon
            ></span>
            <span v-else class="lock">ANULADA</span>
          </div>
        </div>
        <div v-if="histComprasHayMas" class="hist-mas">
          <button class="link-btn" @click="hist.mostrarMasGrupo('actual')">
            {{ hist.etiquetaMostrarMas(histComprasRestantes) }}
          </button>
        </div>
      </div>

      <div v-for="g in comprasPorPeriodo.cerrados" :key="g.cierre.id" class="hist-grupo hist-cerrado">
        <div
          class="hist-head hist-head-click"
          role="button"
          tabindex="0"
          :aria-expanded="hist.abierto(g.cierre.id)"
          :aria-label="'Ver registros del período ' + g.cierre.periodo"
          @click="hist.toggle(g.cierre.id)"
          @keydown="teclaActiva($event, () => hist.toggle(g.cierre.id))"
        >
          <!-- P17 (LOTE UX-1): el grupo de registros sin cierre lleva su
               propio badge "Sin cierre", no "CERRADO". -->
          <!-- H-M4: el grupo de fechas inválidas lleva su propio badge
               «⚠ Revisar», no «CERRADO»: no es un período cerrado, son
               registros cuya fecha no se pudo leer. -->
          <span class="badge arch">{{
            g.cierre.id === '__antiguos__'
              ? 'Sin cierre'
              : g.cierre.id === '__fecha-invalida__'
                ? '⚠ Revisar'
                : 'CERRADO'
          }}</span>
          <span class="hist-titulo">{{ g.cierre.periodo }}</span>
          <span class="hist-count">{{ g.items.length }}</span>
          <span class="chev" :class="{ open: hist.abierto(g.cierre.id) }">
            <icon name="chevron" :size="14" :color="'var(--mut)'"></icon>
          </span>
        </div>
        <div v-if="hist.abierto(g.cierre.id)">
          <div
            v-for="c in hist.itemsMostradosGrupo(g.items, g.cierre.id)"
            :key="c.id"
            class="item"
            :class="{ anulada: c.anulada }"
            :id="'ref-' + c.id"
          >
            <div class="info">
              <div class="nm"><icon name="bag" :size="14"></icon> {{ c.productoNombre }}</div>
              <div class="det">
                {{ fmtFH(c.fecha) }} · {{ fmtCant(c.cantidad) }} × {{ fmt(c.costo)
                }}<span v-if="c.anulada && c.motivoAnulacion"> · Motivo: {{ c.motivoAnulacion }}</span>
              </div>
            </div>
            <b class="neg">{{ fmt(c.total) }}</b>
            <button
              v-if="!c.anulada"
              class="link-btn"
              @click="repetirCompra(c.id)"
              :aria-label="'Repetir compra de ' + c.productoNombre"
            >
              Repetir
            </button>
          </div>
          <div v-if="hist.hayMasGrupo(g.items, g.cierre.id)" class="hist-mas">
            <button class="link-btn" @click="hist.mostrarMasGrupo(g.cierre.id)">
              {{ hist.etiquetaMostrarMas(hist.restantesGrupo(g.items, g.cierre.id)) }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { mostrarError, textoError } from '../utils/errorClaro';
import { useRouter } from 'vue-router';
import { n, m } from '../utils/numero';
import { fmt, fmtCant, fmtFH } from '../utils/formato';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { db } from '../db';
import type { Producto } from '../types';
import { useComprasStore } from '../stores/useComprasStore';
import { MOTIVOS_ANULACION } from '../stores/useVentasStore';
import { compraSchema, validar } from '../schemas/index';
import { useLotesStore } from '../stores/useLotesStore';
import { useProductosStore } from '../stores/useProductosStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useCajaStore } from '../stores/useCajaStore';
import { useUIStore } from '../stores/useUIStore';
import { useVentasStore } from '../stores/useVentasStore';
import { useCapitalStore } from '../stores/useCapitalStore';
import { useHistorial } from '../composables/useHistorial';
import { recargarStoresRefs } from '../stores/recarga';
import { compraCabeEnCaja, saldoCajaFresco } from '../services/saldoCaja';
import { assertFechaEnPeriodoActual } from '../utils/periodo';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { teclaActiva } from '../utils/teclado';
import { plural } from '../utils/texto';
import { buscarEnIndice, idsRecientes } from '../utils/buscarProductos';

const ui = useUIStore();
const comprasStore = useComprasStore();
const lotesStore = useLotesStore();
const productosStore = useProductosStore();
const cajaStore = useCajaStore();
const configStore = useConfigStore();
const ventasStore = useVentasStore();
const capitalStore = useCapitalStore();

const sec = 'compras';
// E19: sin router (tests que montan la vista suelta) el botón de crear
// no navega; el patrón es el mismo try/catch que CajaView (?abrir=).
let router: ReturnType<typeof useRouter> | null = null;
try {
  router = useRouter();
} catch {
  router = null;
}
// Oleada 2: se venía de Ventas (crear producto desde la búsqueda sin
// resultados → registrar su compra): al guardar se vuelve a la venta.
const volverAVentasTrasCompra = ref(false);
// Carga perezosa (4.8): estas tablas ya vienen del arranque, así que esto
// es un no-op; existe para que la vista no dependa del orden de carga.
onMounted(async () => {
  await Promise.all([
    comprasStore.asegurarCompras(),
    productosStore.asegurarProductos(),
    lotesStore.asegurarLotes(),
    cajaStore.asegurarMovCaja(),
  ]);
  // Oleada 2: «Registrar compra de este producto» tras crearlo en
  // Inventario llega con ?producto=<id> (y ?volver=ventas si se venía
  // de una venta): el producto queda seleccionado y, al guardar la
  // compra, se vuelve a Ventas con el producto en el carrito.
  try {
    // El router se captura en setup (abajo): useRoute() tras el await
    // de arriba perdería el contexto de inyección.
    const q = router?.currentRoute.value.query ?? {};
    if (q.volver === 'ventas') volverAVentasTrasCompra.value = true;
    const prod = typeof q.producto === 'string' ? productosStore.productos.find((x) => x.id === q.producto) : undefined;
    if (prod) selCompra(prod);
    if (q.producto || q.volver) {
      try {
        void router?.replace({ name: 'compras', query: {} });
      } catch {
        // Sin router: nada que limpiar.
      }
    }
  } catch {
    // Sin router (tests): sin preselección.
  }
});

// ===== FORMULARIO DE COMPRA (local a la vista) =====
const busqCompra = ref('');
const focusCompra = ref(false);

/** E19: el vacío de búsqueda lleva a Inventario con el formulario de
 *  crear producto y el nombre buscado ya escrito. */
function irAInventarioCrear() {
  if (!router) return;
  router.push({ name: 'inventario', query: { crear: '1', nombre: busqCompra.value || '', origen: 'compras' } });
}
const compraForm = ref<{
  editId: string;
  productoId: string;
  nombre: string;
  cantidad: string;
  costo: string;
  costoTotal: boolean;
  unidad?: string;
}>({
  editId: '',
  productoId: '',
  nombre: '',
  cantidad: '',
  costo: '',
  costoTotal: false,
});

// Regla única de búsqueda (frente 14): misma que Ventas; los
// agotados siguen en la lista principal (es lo que se viene a
// reponer) y sin escribir mandan las compras recientes.
const recientesCompra = computed(() =>
  idsRecientes([comprasStore.comprasOrdenadas.filter((c) => !c.anulada).map((c) => c.productoId)]).slice(0, 50)
);
const busquedaCompra = computed(() =>
  buscarEnIndice(productosStore.indiceBusqueda, busqCompra.value, {
    limite: 20,
    recientesIds: recientesCompra.value,
  })
);
const listaCompra = computed(() => busquedaCompra.value.resultados);
/** Contador real (frente 14): «20 de 37 resultados» si hay más de los que caben. */
const textoContadorCompra = computed(() => {
  const total = busquedaCompra.value.total;
  const mostrados = listaCompra.value.length;
  return total > mostrados
    ? mostrados + ' de ' + total + ' ' + plural(total, 'resultado')
    : total + ' ' + plural(total, 'resultado');
});

const productoCompra = computed(() => productosStore.productos.find((p) => p.id === compraForm.value.productoId));
const editandoPrecioVenta = ref(false);
const precioVentaNuevo = ref('');
const guardandoPrecioVenta = ref(false);

function selCompra(p: Producto) {
  compraForm.value = {
    editId: '',
    productoId: p.id,
    nombre: p.nombre,
    cantidad: '',
    costo: '',
    costoTotal: false,
  };
  editandoPrecioVenta.value = false;
  busqCompra.value = '';
  focusCompra.value = false;
}

function resetCompra() {
  compraForm.value = {
    editId: '',
    productoId: '',
    nombre: '',
    cantidad: '',
    costo: '',
    costoTotal: false,
  };
  editandoPrecioVenta.value = false;
}

// ===== PRECIO DE VENTA DESDE LA COMPRA (2026-12-22) =====
// El producto seleccionado, leído del store: tras guardar un precio
// nuevo la fila muestra el valor guardado sin recargar la vista.

function abrirEditarPrecioVenta() {
  if (!productoCompra.value) return;
  precioVentaNuevo.value = String(productoCompra.value.precio);
  editandoPrecioVenta.value = true;
}

/**
 * Guarda el precio por la MISMA vía que Inventario
 * (productosStore.guardarProducto con editId: valida con
 * productoSchema —precio finito y > 0— y escribe con P(), que
 * registra el cambio para sync). Se pasan todos los campos del
 * producto para no borrar ninguno; compraForm (cantidad y costo
 * tecleados) no se toca.
 */
async function guardarPrecioVenta() {
  const p = productoCompra.value;
  if (!p || guardandoPrecioVenta.value) return;
  guardandoPrecioVenta.value = true;
  try {
    await productosStore.guardarProducto({
      editId: p.id,
      nombre: p.nombre,
      precio: precioVentaNuevo.value,
      stockMin: p.stockMinimo ?? 5,
      unidad: p.unidad || '',
      nota: p.nota || '',
      codigo: p.codigo || '',
      porPeso: p.porPeso === true,
      favorito: p.favorito === true,
    });
    editandoPrecioVenta.value = false;
    toastMsg('Precio de venta actualizado');
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo actualizar el precio de venta' });
  } finally {
    guardandoPrecioVenta.value = false;
  }
}

// Cantidad y costo se registran directos en unidades base (sin empaques)
function compraCantidadFinal() {
  return n(compraForm.value.cantidad);
}

// Costo por unidad efectivo: en modo costo total se deriva del total
// (total ÷ cantidad, redondeado con m()); en modo normal es el costo
// que se escribió. Es lo que se guarda en la compra y en el lote, así
// el COGS y la ganancia siguen funcionando igual.
function compraCostoUnitarioFinal() {
  if (compraForm.value.costoTotal) {
    const cant = n(compraForm.value.cantidad);
    if (cant <= 0) return 0;
    return m(n(compraForm.value.costo) / cant);
  }
  // M2: el preview muestra el costo que se va a guardar (con m()).
  return m(n(compraForm.value.costo));
}

// Total efectivo: en modo costo total es el total que se escribió,
// exacto (nunca cantidad × costo unitario redondeado); en modo normal
// es cantidad × costo por unidad.
function compraTotalFinal() {
  if (compraForm.value.costoTotal) return m(n(compraForm.value.costo));
  return m(compraCantidadFinal() * compraCostoUnitarioFinal());
}

// ===== BÚSQUEDA DEL HISTORIAL (local a la vista) =====
const busqHist = ref('');
const comprasFiltradas = computed(() => {
  const query = (busqHist.value || '').toLowerCase().trim();
  const list = comprasStore.comprasOrdenadas;
  if (!query) return list;
  return list.filter(
    (c) => (c.productoNombre || '').toLowerCase().includes(query) || fmtFH(c.fecha).toLowerCase().includes(query)
  );
});

// ===== HISTORIAL =====
const hist = useHistorial(() => comprasFiltradas.value);
const comprasPorPeriodo = computed(() => hist.agruparActual());
// LOTE UX-1 (E17): paginación por grupo ('actual' es un grupo más).
const histComprasMostrados = computed(() => hist.itemsMostradosGrupo(comprasPorPeriodo.value.actual, 'actual'));
const histComprasHayMas = computed(() => hist.hayMasGrupo(comprasPorPeriodo.value.actual, 'actual'));
const histComprasRestantes = computed(() => hist.restantesGrupo(comprasPorPeriodo.value.actual, 'actual'));

function loteSinVentas(cid: string) {
  const l = lotesStore.lotes.find((x) => x.compraId === cid);
  return l ? n(l.cantidadVendida) === 0 : true;
}

const bloqueoCaja = ref<{ total: number; disponible: number } | null>(null);
const meterDineroMonto = ref('');
const metiendoDinero = ref(false);

/** Repetir compra (2026-12-22): precarga el formulario editable con
 *  producto, cantidad y costo de la compra elegida, sin editId: al
 *  registrar se crea una compra nueva con fecha de hoy. */
function repetirCompra(id: string) {
  const c = comprasStore.compras.find((x) => x.id === id);
  if (!c || c.anulada) return;
  const prod = productosStore.productos.find((x) => x.id === c.productoId);
  if (!prod || prod.archivado) return toastMsg('Ese producto ya no está activo', TOAST.BAD);
  compraForm.value = {
    editId: '',
    productoId: c.productoId,
    nombre: prod.nombre,
    cantidad: String(c.cantidad || ''),
    costo: String(c.costo || ''),
    costoTotal: false,
    unidad: c.unidad || prod.unidad || '',
  };
  editandoPrecioVenta.value = false;
  bloqueoCaja.value = null;
  window.scrollTo(0, 0);
}

/** «Meter dinero ahora»: aporte del dueño sin socio (vía existente);
 *  la compra tecleada queda intacta para registrarla después. */
async function meterDineroAhora() {
  const monto = n(meterDineroMonto.value);
  if (!isFinite(monto) || monto <= 0) return toastMsg('Escribe cuánto dinero vas a meter', TOAST.BAD);
  if (metiendoDinero.value) return;
  metiendoDinero.value = true;
  try {
    await capitalStore.registrarAporte({ monto, nota: 'Dinero metido por el dueño' });
    bloqueoCaja.value = null;
    meterDineroMonto.value = '';
    toastMsg('Dinero metido en caja: ' + fmt(monto) + '. Ya puedes registrar la compra.');
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo meter el dinero en caja' });
  } finally {
    metiendoDinero.value = false;
  }
}

function editarCompra(id: string) {
  const c = comprasStore.compras.find((x) => x.id === id);
  if (!c || !loteSinVentas(id)) return;
  compraForm.value = {
    editId: id,
    productoId: c?.productoId || '',
    nombre: c?.productoNombre || '',
    cantidad: String(c?.cantidad || ''),
    costo: String(c?.costo || ''),
    // Las compras viejas se guardaron en modo por unidad: al editar se
    // abre en ese modo (el interruptor queda apagado).
    costoTotal: false,
    unidad: c?.unidad || '',
  };
  editandoPrecioVenta.value = false;
  window.scrollTo(0, 0);
}

function anularCompra(id: string) {
  const c = comprasStore.compras.find((x) => x.id === id);
  if (!c || c.anulada || !loteSinVentas(id)) return;
  // Anulación (P6, lote C2b): la compra queda en el historial como
  // anulada, su lote se revierte y su asiento se regenera — igual que
  // anularVenta. Ya NO se borra en duro. Con PIN como el resto de
  // anulaciones (antes el borrado en duro también lo pedía).
  // FIX-A (R1 P-NUEVO): el MOTIVO es obligatorio, igual que al anular
  // una venta: se pide en una línea y se guarda en la compra.
  ui.pedirPin(() => {
    void (async () => {
      let motivo: string | null = null;
      while (motivo === null) {
        const r = await ui.preguntar({
          titulo: 'Motivo de la anulación',
          msg: '¿Por qué se anula esta compra? El motivo queda guardado en el historial. Toca un motivo o escribe otro.',
          placeholder: 'Ej. error de registro',
          opciones: [...MOTIVOS_ANULACION],
        });
        if (r === null) return;
        if (r.trim()) {
          motivo = r.trim();
        } else {
          toastMsg('El motivo es obligatorio para anular la compra', TOAST.BAD);
        }
      }
      ui.confirmar({
        titulo: 'Anular compra',
        msg:
          '¿Anular la compra de ' +
          (c?.productoNombre || '') +
          '? Motivo: «' +
          motivo +
          '». La mercancía de esta compra sale del inventario y las cuentas se ajustan.',
        onOk: async () => {
          try {
            await comprasStore.anularCompra(id, motivo);
            toastMsg('Compra anulada');
          } catch (e) {
            mostrarError(e, { contexto: 'No se pudo anular la compra' });
          }
        },
      });
    })();
  });
}

const guardandoCompra = ref(false);

async function guardarCompra() {
  const f = compraForm.value;
  // C-P4 (lote r15): la validación de campos vive en compraSchema
  // (números finitos incluidos, mismo contrato que productos): la vista
  // ya no valida a mano. El schema exige costo >= 0; el > 0 estricto
  // (E11) sigue aquí porque depende del modo y su mensaje también
  // (total o por unidad, según el interruptor).
  const v = validar(compraSchema, { productoId: f.productoId, cantidad: f.cantidad, costo: f.costo });
  if (!v.ok) return toastMsg(v.error, TOAST.BAD);
  const cantIngresada = v.data.cantidad;
  const costoIngresado = v.data.costo;
  if (costoIngresado <= 0)
    return toastMsg(
      f.costoTotal ? 'El costo total debe ser mayor que 0' : 'El costo por unidad debe ser mayor que 0',
      TOAST.BAD
    );

  // Cantidad y costo ya vienen en unidades base (sin conversión por empaque)
  const cant = m(cantIngresada);
  let costo: number;
  let total: number;
  if (f.costoTotal) {
    // Modo costo total: el total guardado es el que se escribió, exacto;
    // el costo por unidad se deriva (total ÷ cantidad, con m()) y es lo
    // que va a la compra y al lote. La diferencia de céntimos queda en el
    // costo unitario, nunca en el total (p. ej. 1000 ÷ 3 → unidad 333.3333
    // y total 1000).
    total = m(costoIngresado);
    // Auditoría 25: costo unitario con precisión completa (sin m()):
    // redondearlo a 4 decimales hacía que el COGS total difiriera del
    // total pagado (1,50/10000 → 0,0002 → COGS 2,00).
    costo = total / cant;
  } else {
    // M2 (lote C2b): el costo se guarda con m() (4 decimales) igual que
    // el resto de importes — antes iba crudo y un costo como 2.123456
    // quedaba sin redondear en la compra y en el lote.
    costo = m(costoIngresado);
    total = m(cant * costo);
  }
  const prodSel = productosStore.productos.find((p) => p.id === f.productoId);
  const unidadProd = prodSel ? prodSel.unidad || '' : '';

  const ejecutar = async () => {
    if (guardandoCompra.value) return;
    guardandoCompra.value = true;
    // El id de la compra (nuevo o editado): lo necesita la regeneración
    // incremental del libro (P2-B, 4.4).
    const compraId = f.editId || genId('c');
    try {
      if (f.editId) {
        await db.transaction(
          'rw',
          [db.compras, db.lotes, db.cambios, db.ventas, db.capital, db.socios, db.movCaja, db.config, db.retiros],
          async () => {
            // Lectura FRESCA de compra y lote: validar contra el store reactivo
            // FUERA de la transacción permitía editar un lote ya vendido en
            // otra pestaña, y el spread del lote obsoleto PISABA su
            // cantidadVendida (stock inflado en silencio)
            const c = await db.compras.get(f.editId);
            if (!c)
              throw new Error(
                'Esta compra ya no existe: pudo eliminarse en otro dispositivo. Vuelve a cargar la lista.'
              );
            // Auditoría 21: compra de período cerrado o anulada no se
            // edita (anularla ya estaba bloqueado; editarla no).
            if (c.anulada) throw new Error('Esta compra está anulada: no se puede editar');
            const cfgTx = (await db.config.get('cfg'))?.value as { periodoInicio?: string } | undefined;
            assertFechaEnPeriodoActual(c.fecha, cfgTx?.periodoInicio || configStore.periodoInicio);
            const l = await db.lotes.where('compraId').equals(f.editId).first();
            if (l && n(l.cantidadVendida) > 0)
              throw new Error('Esta compra ya tiene ventas registradas, por eso no se puede editar.');
            // (b) 2026-12-09: validación autoritativa DENTRO de la
            // transacción, con saldo fresco: otra pestaña pudo gastar
            // después del pre-chequeo. El total viejo se devuelve (la
            // compra que se edita ya está restada en el saldo fresco).
            const cajaFrescaTx = await saldoCajaFresco(n(configStore.capitalInicial));
            const disponibleTx = m(cajaFrescaTx + n(c.total));
            if (!compraCabeEnCaja(total, disponibleTx))
              throw new Error(
                'No hay suficiente en caja: cuesta ' +
                  fmt(total) +
                  ' y hay ' +
                  fmt(disponibleTx) +
                  '. Haz primero un aporte en Caja y vuelve a intentarlo.'
              );
            await P(db.compras, {
              ...c,
              productoId: f.productoId,
              productoNombre: f.nombre,
              productoUnidad: unidadProd,
              cantidad: cant,
              costo,
              total,
              unidad: unidadProd,
            });
            if (l)
              await P(db.lotes, {
                ...l,
                productoId: f.productoId,
                productoNombre: f.nombre,
                productoUnidad: unidadProd,
                cantidadInicial: cant,
                costo,
              });
          }
        );
      } else {
        const compra = {
          id: compraId,
          fecha: new Date().toISOString(),
          productoId: f.productoId,
          productoNombre: f.nombre,
          cantidad: cant,
          costo,
          total,
          anulada: false,
        };
        const lote = {
          id: genId('l'),
          compraId: compra.id,
          productoId: f.productoId,
          productoNombre: f.nombre,
          cantidadInicial: cant,
          cantidadVendida: 0,
          costo,
          fecha: compra.fecha,
        };
        await db.transaction(
          'rw',
          [db.compras, db.lotes, db.cambios, db.ventas, db.capital, db.socios, db.movCaja, db.config, db.retiros],
          async () => {
            // (b) 2026-12-09: validación autoritativa DENTRO de la
            // transacción, con saldo fresco (mismo patrón que el retiro):
            // otra pestaña pudo gastar después del pre-chequeo.
            const cajaFrescaTx = await saldoCajaFresco(n(configStore.capitalInicial));
            if (!compraCabeEnCaja(total, m(cajaFrescaTx)))
              throw new Error(
                'No hay suficiente en caja: cuesta ' +
                  fmt(total) +
                  ' y hay ' +
                  fmt(m(cajaFrescaTx)) +
                  '. Haz primero un aporte en Caja y vuelve a intentarlo.'
              );
            await P(db.compras, compra as import('../types').Compra);
            await P(db.lotes, lote);
          }
        );
      }
      // Solo el asiento de esta compra (P2-B, 4.4). H-E3 (lote r2):
      // best-effort: la compra YA está guardada; si la regeneración
      // falla, el reintento no debe duplicarla (antes el fallo caía en
      // el catch con el formulario intacto y el reintento creaba otra
      // compra con id nuevo). Mismo patrón que registrarAbono.
      await recargarStoresRefs([{ tabla: 'compras', id: compraId }], 'compras', 'lotes', 'asientos').catch((e) =>
        console.warn('compra: no se pudieron regenerar los asientos (la compra ya está guardada)', e)
      );
      const productoComprado = prodSel;
      const esAlta = !f.editId;
      resetCompra();
      toastMsg(`Compra ${fmt(total)}`);
      // Oleada 2: vuelta a la venta de la que se venía, con el
      // producto recién comprado ya en el carrito (ahora sí hay stock).
      if (esAlta && volverAVentasTrasCompra.value && productoComprado && router) {
        volverAVentasTrasCompra.value = false;
        try {
          ventasStore.agregarCarrito(productoComprado);
        } catch {
          // Sin stock suficiente no se agrega; la venta sigue como estaba.
        }
        void router.push({ name: 'ventas' });
      }
      try {
        if (window.Log) window.Log.evento('compra-guardada', { producto: f.nombre, cantidad: cant, costo, total });
      } catch {
        // Best-effort (P2-B, 4.6): el evento de log no puede romper el guardado.
      }
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudo registrar la compra' });
      try {
        if (window.Log) window.Log.evento('compra-error', { mensaje: textoError(e) });
      } catch {
        // Best-effort (P2-B, 4.6): el evento de log no puede romper el manejo del error.
      }
    } finally {
      guardandoCompra.value = false;
    }
  };

  // W5 (2026-12-09, §8) + (b) integración: la compra NO puede dejar la
  // caja en negativo — mismo criterio que el retiro (ver compraCabeEnCaja
  // en saldoCaja.ts): no hay compras a crédito en el diseño, así que no
  // hay «confirmar con aviso» que valga: si el total supera el saldo, se
  // BLOQUEA y se dice cuánto hay y que hay que aportar antes. El saldo es
  // FRESCO de la BD (saldoCajaFresco), no el del store: otra pestaña pudo
  // gastar después del snapshot y el pre-chequeo contra el store dejaba
  // pasar compras que la caja real no cubría. La autoritativa va dentro
  // de la transacción (ver ejecutar()). El capitalInicial se pasa desde
  // la cfg viva: es la misma fuente que muestra la pantalla (ver
  // saldoCajaFresco). Al editar, el total viejo se devuelve: esa compra
  // ya está restada en el saldo y se sustituye, no se suma.
  const totalAnterior = f.editId ? n(comprasStore.compras.find((x) => x.id === f.editId)?.total) : 0;
  let cajaFresca: number;
  try {
    cajaFresca = await saldoCajaFresco(n(configStore.capitalInicial));
  } catch {
    return toastMsg('No se pudo leer la caja: reinténtalo.', TOAST.BAD);
  }
  const disponible = m(cajaFresca + totalAnterior);
  if (!compraCabeEnCaja(total, disponible)) {
    bloqueoCaja.value = { total, disponible };
    meterDineroMonto.value = String(m(total - disponible));
    return toastMsg(
      'No hay suficiente en caja: cuesta ' +
        fmt(total) +
        ' y hay ' +
        fmt(disponible) +
        '. Mete dinero con el botón de abajo y vuelve a intentarlo.',
      TOAST.BAD
    );
  }
  bloqueoCaja.value = null;
  await ejecutar();
}
</script>
