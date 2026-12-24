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
        <!-- Oleada 2 (frente 13): la precarga se anuncia con su
             procedencia; nada se escribe hasta Registrar. -->
        <p v-if="procedenciaCompra" class="texto-08">{{ procedenciaCompra }}</p>

        <!-- 2026-12-22: precio de venta visible y modificable sin salir
             de la compra; guardar el precio no toca cantidad ni costo. -->
        <div v-if="productoCompra" class="row u-22b7b30e">
          <span>Precio de venta</span><b>{{ fmt(productoCompra.precio) }}</b>
        </div>
        <p v-if="productoCompra && !(n(productoCompra.precio) > 0)" class="texto-08">
          Todavía no tiene precio de venta.
        </p>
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
            autocomplete="off"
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
            <input
              type="checkbox"
              :checked="compraForm.costoTotal"
              aria-label="Costo total"
              @change="alternarCostoTotal"
            />
            <span class="slider"></span>
          </label>
        </div>
        <!-- Frente 13: alternar con un valor tecleado no lo
             reinterpreta ni lo convierte a ciegas: se pregunta con
             los dos totales. -->
        <div v-if="preguntaInterruptor" class="info-box">
          <p class="texto-09">{{ preguntaInterruptor.texto }}</p>
          <button type="button" class="btn ok" @click="resolverInterruptor('cadaUno')">
            {{ preguntaInterruptor.textoCadaUno }}
          </button>
          <button type="button" class="btn ghost" @click="resolverInterruptor('elTotal')">
            {{ preguntaInterruptor.textoElTotal }}
          </button>
          <button type="button" class="link-btn" @click="preguntaInterruptor = null">Cancelar</button>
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
              @input="preguntaInterruptor = null"
              autocomplete="off"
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
              @input="preguntaInterruptor = null"
              autocomplete="off"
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
          <p v-if="lineaMargen" class="texto-09" :class="{ neg: lineaMargen.ojo }">{{ lineaMargen.texto }}</p>
          <p v-if="compraForm.costoTotal" class="texto-08">Si cambias la cantidad, el total se queda igual.</p>
        </div>

        <!-- Proveedor (oleada calma): opcional, alimenta el
             comparador de costo por proveedor. Se sugiere lo ya
             usado para no partir un proveedor en dos grafías. -->
        <label class="fld-label" for="compra-proveedor">Proveedor (opcional)</label>
        <input
          id="compra-proveedor"
          v-model="compraForm.proveedor"
          type="text"
          list="proveedores-conocidos"
          placeholder="Proveedor (opcional)"
          maxlength="80"
          autocorrect="on"
          autocapitalize="sentences"
        />
        <datalist id="proveedores-conocidos">
          <option v-for="prov in proveedoresSugeridos" :key="prov" :value="prov"></option>
        </datalist>

        <!-- Comparador de costo por proveedor (oleada calma):
             solo con compras registradas de este producto y al
             menos un proveedor anotado. -->
        <div v-if="comparadorProveedorVisible" class="info-box">
          <p class="texto-09"><b>Costo por proveedor</b></p>
          <p class="texto-08">
            Según las compras registradas de este producto, ordenado por el costo más reciente de cada proveedor.
          </p>
          <div v-for="f in comparadorProveedor" :key="f.proveedor" class="u-4d1411da">
            <div class="row u-22b7b30e">
              <span>{{ f.proveedor }}</span><b>{{ fmt(f.ultimoCosto) }} por unidad</b>
            </div>
            <p class="texto-08">
              Última compra el {{ fmtFecha(f.ultimaFecha) }} · {{ f.compras }}
              {{ f.compras === 1 ? 'compra registrada' : 'compras registradas' }} · promedio
              {{ fmt(f.costoPromedio) }} por unidad<template v-if="comparadorProveedor.length > 1">
                ·
                {{
                  f.diferenciaUltimo > 0
                    ? fmt(f.diferenciaUltimo) + ' más que el menor costo reciente'
                    : 'es el menor costo reciente'
                }}</template
              >
            </p>
          </div>
        </div>

        <!-- Fecha plegada (frente 48): hoy sin toques extra; «Fue
             otro día» despliega el selector. Al editar no se mueve
             la fecha: moverla reordenaría el FIFO y el período. -->
        <div v-if="!compraForm.editId" class="row u-22b7b30e">
          <span>Fecha: {{ textoFechaCompra }}</span>
          <button type="button" class="link-btn" @click="alternarFechaCompra">
            {{ fechaDesplegada ? 'Fue hoy' : 'Fue otro día' }}
          </button>
        </div>
        <div v-if="!compraForm.editId && fechaDesplegada">
          <label class="fld-label" for="compra-fecha">Día de la compra</label>
          <input id="compra-fecha" v-model="compraForm.fechaDia" type="date" :min="fechaMinCompra" :max="hoyDia" />
          <div v-if="avisoFechaCerrada" class="info-box">
            <p class="texto-09">{{ avisoFechaCerrada }}</p>
            <button type="button" class="btn ghost" @click="registrarConFechaDeHoy">Registrar con fecha de hoy</button>
          </div>
        </div>
        <button class="btn pri" @click="guardarCompra()" :disabled="guardandoCompra">
          <icon name="bag" :size="16" color="#fff"></icon>
          {{ guardandoCompra ? 'Guardando…' : compraForm.editId ? 'Actualizar' : 'Registrar compra' }}
        </button>
        <button class="btn ghost" @click="resetCompra(true)">Cancelar</button>
        <!-- Bloqueo por caja (2026-12-22): meter dinero aquí mismo, como
             movimiento del dueño (aporte sin socio), sin salir de la
             compra ni perder lo tecleado. -->
        <div v-if="bloqueoCaja" class="info-box u-4d1411da">
          Efectivo en caja insuficiente: la compra cuesta {{ fmt(bloqueoCaja.total) }} y hay
          {{ fmt(bloqueoCaja.disponible) }}.
          <label class="fld-label" for="meter-dinero-monto">Monto de inversión a añadir</label>
          <input
            id="meter-dinero-monto"
            v-model="meterDineroMonto"
            type="number"
            inputmode="decimal"
            step="0.01"
            placeholder="Monto"
            autocomplete="off"
          />
          <button type="button" class="btn ok" :disabled="metiendoDinero" @click="meterDineroAhora">
            {{ metiendoDinero ? 'Añadiendo…' : 'Añadir inversión ahora' }}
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
              }}<span v-if="textoRegistrada(c)"> · {{ textoRegistrada(c) }}</span
              ><span v-if="c.anulada && c.motivoAnulacion"> · Motivo: {{ c.motivoAnulacion }}</span
              ><span v-if="c.proveedor"> · Proveedor: {{ c.proveedor }}</span
              ><span v-if="textoCorreccion(c)"> · {{ textoCorreccion(c) }}</span>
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
            <!-- Oleada 2: la compra ya vendida no se edita ni se
                 anula, pero su costo total sí se corrige guiado. -->
            <button
              v-else-if="!c.anulada"
              class="link-btn"
              @click="abrirCorregirCompra(c)"
              :aria-label="'Corregir costo de la compra de ' + c.productoNombre"
            >
              Corregir costo
            </button>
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
                }}<span v-if="textoRegistrada(c)"> · {{ textoRegistrada(c) }}</span
                ><span v-if="c.anulada && c.motivoAnulacion"> · Motivo: {{ c.motivoAnulacion }}</span
                ><span v-if="c.proveedor"> · Proveedor: {{ c.proveedor }}</span
                ><span v-if="textoCorreccion(c)"> · {{ textoCorreccion(c) }}</span>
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

    <CorregirRegistroModal
      v-model:abierto="corregirAbierto"
      :clave="compraCorrigiendo?.id || ''"
      titulo="Corregir costo de la compra"
      :contexto="contextoCorregir"
      aviso="La cantidad no se corrige aquí: si falta o sobra mercancía, usa un ajuste de inventario."
      etiqueta-valor="Costo total correcto"
      :valor-actual="compraCorrigiendo?.total || 0"
      :motivo-extra="motivoExtraCompra"
      texto-anular="Anular esta compra"
      :valor-anulado="0"
      texto-valor-invalido="Escribe el costo total correcto, mayor que 0."
      :resumen="resumenCorregir"
      :bloqueo="bloqueoCorregir"
      :guardar="guardarCorregir"
    />
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, nextTick } from 'vue';
import { mostrarError, textoError } from '../utils/errorClaro';
import { useRouter } from 'vue-router';
import { n, m } from '../utils/numero';
import { fmt, fmtCant, fmtFecha, fmtFH } from '../utils/formato';
import { fechaLocal, fechaLocalHaceDias, hoyLocal } from '../utils/fecha';
import { P } from '../utils/persistencia';
import { db } from '../db';
import type { Compra, Producto } from '../types';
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
import {
  claveIntencion,
  huellaDe,
  leerIntencion,
  limpiarIntencion,
  prepararIntencion,
  idLoteDeCompra,
  verificarEspejo,
} from '../services/diarioIntencion';
import { ajustarAporteCompraOrigen, aporteDeCompraOrigen } from '../services/aporteOrigenGasto';
import { assertFechaEnPeriodoActual } from '../utils/periodo';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { teclaActiva } from '../utils/teclado';
import { plural } from '../utils/texto';
import { buscarEnIndice, idsRecientes } from '../utils/buscarProductos';
import CorregirRegistroModal from '../components/CorregirRegistroModal.vue';
import { motivosCorreccion, type DatosCorreccionRegistro } from '../types/correcciones';
import {
  avisoMargenCompra,
  comparadorCostoProveedor,
  normalizarProveedor,
  proveedoresConocidos,
} from '../services/precios';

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
  /** Proveedor anotado (opcional, oleada calma). */
  proveedor: string;
  /** Día elegido (YYYY-MM-DD); '' = hoy, plegada (frente 48). */
  fechaDia: string;
}>({
  editId: '',
  productoId: '',
  nombre: '',
  cantidad: '',
  costo: '',
  costoTotal: false,
  proveedor: '',
  fechaDia: '',
});
const fechaDesplegada = ref(false);
const procedenciaCompra = ref('');
const preguntaInterruptor = ref<{
  direccion: 'aTotal' | 'aUnitario';
  texto: string;
  textoCadaUno: string;
  textoElTotal: string;
} | null>(null);
const margenConfirmadoFirma = ref('');
const arqueoConfirmadoFirma = ref('');
const cajaRetroConfirmadaFirma = ref('');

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

/**
 * Última compra válida por producto (frente 13): comprasOrdenadas ya
 * va reciente→vieja; la primera no anulada de cada producto manda.
 * Una compra de período cerrado sirve como fuente de precarga: la
 * compra nueva nace hoy (o el día elegido), como Repetir.
 */
const ultimaCompraPorProducto = computed(() => {
  const mapa = new Map<string, Compra>();
  for (const c of comprasStore.comprasOrdenadas) {
    if (c.anulada || mapa.has(c.productoId)) continue;
    mapa.set(c.productoId, c);
  }
  return mapa;
});

/**
 * Formulario desde una compra guardada, en el modo correcto
 * (frente 13, hallazgo 87): un costo unitario tecleado a mano
 * siempre se guarda con m() (4 decimales); más precisión solo
 * puede venir del modo costo total (total ÷ cantidad sin
 * redondear). Esas compras se reabren en modo total con el total
 * exacto, así guardar sin tocar no pierde centavos (1000 entre 3,
 * 1,50 entre 10000). Nunca precisión cruda en el input.
 */
function formDesdeCompra(c: Compra, editId: string, nombre: string) {
  const eraTotal = m(n(c.costo)) !== n(c.costo);
  return {
    editId,
    productoId: c.productoId,
    nombre,
    cantidad: String(c.cantidad || ''),
    costo: eraTotal ? String(m(n(c.total))) : String(m(n(c.costo))),
    costoTotal: eraTotal,
    unidad: c.unidad || '',
    proveedor: c.proveedor || '',
    fechaDia: '',
  };
}

function textoProcedencia(c: Compra) {
  return (
    'Última compra: ' +
    fmtCant(c.cantidad) +
    ' × ' +
    fmt(c.costo) +
    ' el ' +
    fmtFecha(c.fecha) +
    '. Revisa cantidad y costo.'
  );
}

/** Foco en cantidad tras elegir; con selección se teclea encima. */
function enfocarCantidad(seleccionar: boolean) {
  void nextTick(() => {
    const el = document.getElementById('compra-cantidad') as HTMLInputElement | null;
    if (!el) return;
    el.focus();
    if (seleccionar) el.select();
  });
}

function selCompra(p: Producto) {
  const ultima = ultimaCompraPorProducto.value.get(p.id);
  // P3: cambiar de producto no resetea la fecha retroactiva ya
  // elegida (salvo que se viniera editando una compra: esa fecha era
  // de la compra editada, no de la nueva).
  const fechaPrevia = compraForm.value.editId ? '' : compraForm.value.fechaDia;
  const desplegadaPrevia = !compraForm.value.editId && fechaDesplegada.value;
  compraForm.value = ultima
    ? { ...formDesdeCompra(ultima, '', p.nombre), unidad: p.unidad || ultima.unidad || '', fechaDia: fechaPrevia }
    : {
        editId: '',
        productoId: p.id,
        nombre: p.nombre,
        cantidad: '',
        costo: '',
        costoTotal: false,
        proveedor: '',
        fechaDia: fechaPrevia,
      };
  procedenciaCompra.value = ultima ? textoProcedencia(ultima) : '';
  preguntaInterruptor.value = null;
  fechaDesplegada.value = desplegadaPrevia;
  editandoPrecioVenta.value = false;
  busqCompra.value = '';
  focusCompra.value = false;
  enfocarCantidad(true);
}

function resetCompra(conservarFecha = false) {
  // Cancelar para elegir otro producto conserva la fecha ya elegida
  // (P3, junto con selCompra); tras guardar no: la próxima compra es
  // de hoy salvo que se diga lo contrario.
  const fechaPrevia = conservarFecha && !compraForm.value.editId ? compraForm.value.fechaDia : '';
  const desplegadaPrevia = conservarFecha && !compraForm.value.editId && fechaDesplegada.value;
  compraForm.value = {
    editId: '',
    productoId: '',
    nombre: '',
    cantidad: '',
    costo: '',
    costoTotal: false,
    proveedor: '',
    fechaDia: fechaPrevia,
  };
  procedenciaCompra.value = '';
  preguntaInterruptor.value = null;
  fechaDesplegada.value = desplegadaPrevia;
  editandoPrecioVenta.value = false;
}

// ===== INTERRUPTOR COSTO TOTAL (frente 13, hallazgo 81) =====
// Alternar tras teclear no reinterpreta el valor ni lo convierte a
// ciegas: con cantidad y costo que admiten dos lecturas se pregunta
// con los dos totales. Sin ambigüedad (vacío, 0 o cantidad 1)
// alterna directo, como siempre.
function alternarCostoTotal(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const destino = input.checked;
  const cant = n(compraForm.value.cantidad);
  const costo = n(compraForm.value.costo);
  if (destino === compraForm.value.costoTotal) return;
  if (!(cant > 0 && costo > 0 && cant !== 1)) {
    compraForm.value.costoTotal = destino;
    preguntaInterruptor.value = null;
    return;
  }
  input.checked = compraForm.value.costoTotal;
  if (destino) {
    preguntaInterruptor.value = {
      direccion: 'aTotal',
      texto: 'Escribiste ' + fmt(costo) + '. ¿Es el costo de cada uno o el total de los ' + fmtCant(cant) + '?',
      textoCadaUno: 'Cada uno · total ' + fmt(m(cant * m(costo))),
      textoElTotal: 'El total · ' + fmt(m(costo)),
    };
  } else {
    preguntaInterruptor.value = {
      direccion: 'aUnitario',
      texto: 'Escribiste ' + fmt(costo) + ' de total. ¿Lo dejo como total o es el costo de cada uno?',
      textoCadaUno: 'Cada uno · total ' + fmt(m(cant * m(costo))),
      textoElTotal: 'El total · ' + fmt(m(costo)),
    };
  }
}

function resolverInterruptor(opcion: 'cadaUno' | 'elTotal') {
  const pregunta = preguntaInterruptor.value;
  if (!pregunta) return;
  const cant = n(compraForm.value.cantidad);
  const costo = n(compraForm.value.costo);
  preguntaInterruptor.value = null;
  if (pregunta.direccion === 'aTotal') {
    if (opcion === 'cadaUno') compraForm.value.costo = String(m(cant * m(costo)));
    compraForm.value.costoTotal = true;
    return;
  }
  if (opcion === 'cadaUno') {
    compraForm.value.costoTotal = false;
    return;
  }
  // «El total» pasando a por unidad: solo si el reparto es exacto a
  // 4 decimales; si no, se queda en modo total y se avisa (guardar
  // el unitario redondeado perdería centavos).
  const unitario = m(costo / cant);
  if (m(unitario * cant) !== m(costo)) {
    toastMsg('Ese total no se puede repartir exacto por unidad; se queda como costo total.', TOAST.BAD);
    return;
  }
  compraForm.value.costo = String(unitario);
  compraForm.value.costoTotal = false;
}

// ===== MARGEN EN VIVO (frente 13, hallazgo 89) =====
// Costo exacto por unidad para comparar: nunca el redondeado de la
// vista previa, que en el borde costo ≈ precio inventaría avisos.
const costoExactoUnidad = computed(() => {
  const cant = n(compraForm.value.cantidad);
  const costo = n(compraForm.value.costo);
  if (cant <= 0 || costo <= 0) return 0;
  return compraForm.value.costoTotal ? costo / cant : m(costo);
});
/**
 * Compra anterior del producto en el formulario (oleada calma):
 * la más reciente no anulada que no sea la que se está editando.
 * Sirve para avisar si el costo nuevo subió respecto a ella.
 */
const compraAnteriorProducto = computed(() => {
  const productoId = compraForm.value.productoId;
  if (!productoId) return undefined;
  return comprasStore.comprasOrdenadas.find(
    (c) => c.productoId === productoId && !c.anulada && c.id !== compraForm.value.editId
  );
});
const lineaMargen = computed(() =>
  avisoMargenCompra({
    precioVenta: n(productoCompra.value?.precio),
    costoUnitario: costoExactoUnidad.value,
    costoAnterior: compraAnteriorProducto.value ? n(compraAnteriorProducto.value.costo) : undefined,
    fechaAnterior: compraAnteriorProducto.value?.fecha,
  })
);

// Comparador de costo por proveedor del producto en el formulario
// (oleada calma): solo compras registradas, sin inventar precios.
const comparadorProveedor = computed(() =>
  compraForm.value.productoId ? comparadorCostoProveedor(comprasStore.compras, compraForm.value.productoId) : []
);
const comparadorProveedorVisible = computed(() => comparadorProveedor.value.some((f) => !f.sinProveedor));
const proveedoresSugeridos = computed(() => proveedoresConocidos(comprasStore.compras));

// ===== FECHA PLEGADA (frente 48) =====
const hoyDia = computed(() => hoyLocal());
const fechaMinCompra = computed(() => fechaLocal(configStore.periodoInicio));
const textoFechaCompra = computed(() => {
  const dia = compraForm.value.fechaDia;
  if (!dia || dia === hoyLocal()) return 'hoy';
  if (dia === fechaLocalHaceDias(1)) return 'ayer';
  return fmtFecha(dia + 'T12:00:00');
});
const avisoFechaCerrada = computed(() => {
  const dia = compraForm.value.fechaDia;
  if (!dia || dia >= hoyLocal()) return '';
  const ini = configStore.periodoInicio;
  if (!ini) return '';
  const mediodia = new Date(dia + 'T12:00:00').getTime();
  if (mediodia >= new Date(ini).getTime()) return '';
  if (dia === fechaLocal(ini)) return 'Ese día cerraste el período: contará en el período actual.';
  return 'Ese día ya está cerrado. Regístralo con fecha de hoy.';
});
function alternarFechaCompra() {
  if (fechaDesplegada.value) {
    fechaDesplegada.value = false;
    compraForm.value.fechaDia = '';
  } else {
    fechaDesplegada.value = true;
    compraForm.value.fechaDia = hoyLocal();
  }
}
function registrarConFechaDeHoy() {
  compraForm.value.fechaDia = '';
  fechaDesplegada.value = false;
}

/**
 * Fecha del hecho + fecha de registro para el alta. Hoy = hora
 * real; día pasado = mediodía local (plantilla del gasto), salvo
 * el día del cierre: si el mediodía cae antes del instante de
 * cierre, la hora se fija justo después (mismo día visible,
 * cuenta en el período actual). Día anterior al cierre o futuro:
 * error con salida, nunca se guarda a ciegas.
 */
function resolverFechaCompra(): { fecha: string; registradaEn: string; retro: boolean } | { error: string } {
  const registradaEn = new Date().toISOString();
  const dia = compraForm.value.fechaDia;
  if (!dia || dia === hoyLocal()) return { fecha: registradaEn, registradaEn, retro: false };
  if (dia > hoyLocal()) return { error: 'Esa fecha todavía no ha llegado. Revisa el día.' };
  const mediodia = new Date(dia + 'T12:00:00');
  if (isNaN(mediodia.getTime())) return { error: 'Esa fecha no se entiende. Revisa el día.' };
  const ini = configStore.periodoInicio;
  const iniMs = ini ? new Date(ini).getTime() : 0;
  if (iniMs && mediodia.getTime() < iniMs) {
    if (dia === fechaLocal(ini)) {
      return { fecha: new Date(iniMs + 1).toISOString(), registradaEn, retro: true };
    }
    return { error: 'Ese día ya está cerrado. Regístralo con fecha de hoy.' };
  }
  return { fecha: mediodia.toISOString(), registradaEn, retro: true };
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
    (c) =>
      (c.productoNombre || '').toLowerCase().includes(query) ||
      (c.proveedor || '').toLowerCase().includes(query) ||
      fmtFH(c.fecha).toLowerCase().includes(query)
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
  compraForm.value = { ...formDesdeCompra(c, '', prod.nombre), unidad: c.unidad || prod.unidad || '' };
  procedenciaCompra.value = textoProcedencia(c);
  preguntaInterruptor.value = null;
  fechaDesplegada.value = false;
  editandoPrecioVenta.value = false;
  bloqueoCaja.value = null;
  window.scrollTo(0, 0);
  enfocarCantidad(true);
}

/** «Añadir inversión ahora»: aporte del dueño sin socio (vía existente);
 *  la compra tecleada queda intacta para registrarla después. */
async function meterDineroAhora() {
  const monto = n(meterDineroMonto.value);
  if (!isFinite(monto) || monto <= 0) return toastMsg('Escribe el monto de inversión a añadir', TOAST.BAD);
  if (metiendoDinero.value) return;
  metiendoDinero.value = true;
  try {
    await capitalStore.registrarAporte({ monto, nota: 'Inversión añadida por el propietario' });
    bloqueoCaja.value = null;
    meterDineroMonto.value = '';
    toastMsg('Inversión añadida: ' + fmt(monto) + '. Ya puedes registrar la compra.');
  } catch (e) {
    mostrarError(e, { contexto: 'No se pudo añadir la inversión' });
  } finally {
    metiendoDinero.value = false;
  }
}

function editarCompra(id: string) {
  const c = comprasStore.compras.find((x) => x.id === id);
  if (!c || !loteSinVentas(id)) return;
  compraForm.value = formDesdeCompra(c, id, c.productoNombre || '');
  procedenciaCompra.value = '';
  preguntaInterruptor.value = null;
  fechaDesplegada.value = false;
  editandoPrecioVenta.value = false;
  window.scrollTo(0, 0);
  enfocarCantidad(false);
}

/** Doble fecha en el historial: «registrado hoy» si tecleó otro día. */
function textoRegistrada(c: Compra) {
  if (!c.registradaEn) return '';
  if (fechaLocal(c.registradaEn) === fechaLocal(c.fecha)) return '';
  return fechaLocal(c.registradaEn) === hoyLocal() ? 'registrado hoy' : 'registrado el ' + fmtFecha(c.registradaEn);
}

/** Rastro visible de la última corrección del costo. */
function textoCorreccion(c: Compra) {
  const lista = Array.isArray(c.correcciones) ? c.correcciones : [];
  const ultima = lista[lista.length - 1];
  if (!ultima) return '';
  return 'Corregida: total ' + fmt(ultima.antesTotal) + ' → ' + fmt(ultima.despuesTotal) + ' · ' + ultima.motivo;
}

// ===== CORREGIR COMPRA YA VENDIDA (oleada 2) =====
// Mismo diálogo que abono/ajuste/arqueo: valor precargado, motivo
// «Error al teclear» preseleccionado, frase de consecuencias y PIN
// solo si está activo (lo pide el modal al guardar). Solo se
// corrige el costo total; la cantidad no (ver store).
const corregirAbierto = ref(false);
const compraCorrigiendo = ref<Compra | null>(null);
const motivoExtraCompra = motivosCorreccion('compra')[1];

function loteDeCompra(cid: string) {
  return lotesStore.lotes.find((x) => x.compraId === cid);
}

function abrirCorregirCompra(c: Compra) {
  const ini = configStore.periodoInicio;
  if (ini && new Date(c.fecha).getTime() < new Date(ini).getTime()) {
    return toastMsg(
      'Esta compra es de un período ya cerrado y su ganancia ya se contó en el cierre: no se reescribe. ' +
        'Si el dinero de caja quedó mal, corrígelo con un movimiento de hoy en Caja.',
      TOAST.BAD
    );
  }
  compraCorrigiendo.value = c;
  corregirAbierto.value = true;
}

const contextoCorregir = computed(() => {
  const c = compraCorrigiendo.value;
  if (!c) return '';
  const lote = loteDeCompra(c.id);
  const vendida = lote ? n(lote.cantidadVendida) : 0;
  return (
    c.productoNombre +
    ' · ' +
    fmtFecha(c.fecha) +
    ' · ' +
    fmtCant(c.cantidad) +
    ' por ' +
    fmt(c.total) +
    ' en total · ya salieron ' +
    fmtCant(vendida) +
    ' y quedan ' +
    fmtCant(Math.max(0, n(c.cantidad) - vendida))
  );
});

function resumenCorregir(valor: number) {
  const c = compraCorrigiendo.value;
  if (!c) return '';
  const lote = loteDeCompra(c.id);
  const vendida = lote ? n(lote.cantidadVendida) : 0;
  const restante = Math.max(0, n(c.cantidad) - vendida);
  const deltaTotal = m(valor - n(c.total));
  const deltaCuentas = n(c.cantidad) > 0 ? m((deltaTotal / n(c.cantidad)) * vendida) : 0;
  const aporteBolsillo = c.origenGastoId ? capitalStore.capital.find((x) => x.gastoId === c.origenGastoId) : undefined;
  const caja = aporteBolsillo
    ? 'el efectivo en caja no cambia (la inversión aportada con fondos personales se ajusta al nuevo total)'
    : deltaTotal > 0
      ? 'la caja bajará ' + fmt(deltaTotal)
      : 'la caja subirá ' + fmt(-deltaTotal);
  const cuentas =
    deltaCuentas === 0
      ? 'las cuentas de lo ya vendido no cambian'
      : 'la ganancia de lo ya vendido ' +
        (deltaCuentas > 0 ? 'bajará ' + fmt(deltaCuentas) : 'subirá ' + fmt(-deltaCuentas));
  return (
    'Ya salieron ' +
    fmtCant(vendida) +
    ' de ' +
    fmtCant(c.cantidad) +
    ': el stock no cambia. ' +
    caja.charAt(0).toUpperCase() +
    caja.slice(1) +
    ' y ' +
    cuentas +
    '. Quedan ' +
    fmtCant(restante) +
    ' a ' +
    fmt(n(c.cantidad) > 0 ? valor / n(c.cantidad) : 0) +
    ' cada uno.'
  );
}

function bloqueoCorregir(valor: number) {
  if (valor <= 0)
    return 'Una compra ya vendida no se anula desde aquí, porque esa mercancía ya se vendió. Escribe el costo total correcto, mayor que 0.';
  return null;
}

async function guardarCorregir(datos: DatosCorreccionRegistro) {
  const c = compraCorrigiendo.value;
  if (!c) return;
  const r = await comprasStore.corregirCompraVendida(c.id, datos.valor, datos.motivo);
  toastMsg(
    r.sinCambio
      ? 'Es el mismo costo: no había nada que corregir'
      : 'Costo corregido: total ' + fmt(r.antesTotal) + ' → ' + fmt(r.despuesTotal) + '. El stock no cambió.'
  );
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
        tono: 'bad',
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
  // Con la pregunta del interruptor abierta no se guarda a ciegas:
  // primero se resuelve si el valor es cada uno o el total.
  if (preguntaInterruptor.value)
    return toastMsg('Primero di si el costo escrito es de cada uno o el total.', TOAST.BAD);
  const fechaResuelta = f.editId ? null : resolverFechaCompra();
  if (fechaResuelta && 'error' in fechaResuelta) return toastMsg(fechaResuelta.error, TOAST.BAD);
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

  // Idempotencia fuerte (tanda 4, patrón del cobro): huella del alta
  // (producto/cantidad/costo/total/día). Si un intento anterior con
  // la misma huella ya guardó la compra (apagón tras confirmar), se
  // dice y no se registra otra — antes de los chequeos de margen y
  // caja, que tras el guardado darían un bloqueo engañoso. Aquí solo
  // se LEE el diario: la intención se persiste en ejecutar(), cuando
  // ya pasaron las confirmaciones.
  const diaCompra = fechaResuelta && !('error' in fechaResuelta) ? fechaLocal(fechaResuelta.fecha) : hoyLocal();
  const proveedorCompra = normalizarProveedor(f.proveedor);
  const huellaCompra = huellaDe([f.productoId, cant, costo, total, diaCompra, proveedorCompra]);
  // Huella de la versión anterior (sin proveedor): una intención
  // escrita antes de actualizar, tras un apagón, tiene que seguir
  // reconociéndose para no duplicar la compra al re-teclearla.
  const huellaAnterior = huellaDe([f.productoId, cant, costo, total, diaCompra]);
  if (!f.editId) {
    const previa = leerIntencion(claveIntencion('compra'));
    if (
      previa &&
      (previa.huella === huellaCompra || previa.huella === huellaAnterior) &&
      (await db.compras.get(previa.id))
    ) {
      limpiarIntencion(claveIntencion('compra'), previa.id);
      resetCompra();
      return toastMsg('Esa compra ya estaba registrada: no se duplicó');
    }
  }

  const ejecutar = async () => {
    if (guardandoCompra.value) return;
    guardandoCompra.value = true;
    // El id de la compra (nuevo o editado): lo necesita la regeneración
    // incremental del libro (P2-B, 4.4). En el alta nace de la
    // intención persistida (tanda 4): un reintento con la misma
    // huella reutiliza el id y no duplica compra ni stock.
    const intencionCompra = f.editId
      ? null
      : prepararIntencion({
          clave: claveIntencion('compra'),
          tipo: 'compra',
          huella: huellaCompra,
          resumen: 'la compra de ' + (f.nombre || 'mercancía') + ' por ' + fmt(total),
          prefijoId: 'c',
        });
    const compraId = f.editId || (intencionCompra as { id: string }).id;
    try {
      if (intencionCompra?.reutilizada && (await db.compras.get(compraId))) {
        limpiarIntencion(claveIntencion('compra'), compraId);
        resetCompra();
        toastMsg('Esa compra ya estaba registrada: no se duplicó');
        return;
      }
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
            // Compra de bolsillo (P1-3): el aporte se ajusta al nuevo
            // total en esta misma transacción, así que el efecto neto
            // en caja es el delta del aporte menos el delta de la
            // compra (0 si el aporte ya valía el total viejo). La
            // validación mira ese neto, no el total entero.
            const aporteVinculado = c.origenGastoId ? await aporteDeCompraOrigen(c.origenGastoId) : undefined;
            const disponibleTx = m(cajaFrescaTx + n(c.total));
            const cajaDespuesTx = aporteVinculado
              ? m(cajaFrescaTx + (total - n(aporteVinculado.monto)) - (total - n(c.total)))
              : null;
            if (cajaDespuesTx !== null ? cajaDespuesTx < -0.01 : !compraCabeEnCaja(total, disponibleTx))
              throw new Error(
                'Efectivo en caja insuficiente: cuesta ' +
                  fmt(total) +
                  ' y hay ' +
                  fmt(disponibleTx) +
                  '. Añade primero inversión en Caja y vuelve a intentarlo.'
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
              proveedor: proveedorCompra || undefined,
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
            // Aporte de bolsillo al mismo total, misma transacción (P1-3).
            await ajustarAporteCompraOrigen(c.origenGastoId, total);
          }
        );
      } else {
        const compra = {
          id: compraId,
          fecha: fechaResuelta && !('error' in fechaResuelta) ? fechaResuelta.fecha : new Date().toISOString(),
          registradaEn:
            fechaResuelta && !('error' in fechaResuelta) ? fechaResuelta.registradaEn : new Date().toISOString(),
          productoId: f.productoId,
          productoNombre: f.nombre,
          cantidad: cant,
          costo,
          total,
          anulada: false,
          ...(proveedorCompra ? { proveedor: proveedorCompra } : {}),
        };
        const lote = {
          // Derivado de la compra (tanda 4): re-ejecutar el alta
          // escribe el mismo lote, nunca stock gemelo.
          id: idLoteDeCompra(compra.id),
          compraId: compra.id,
          productoId: f.productoId,
          productoNombre: f.nombre,
          cantidadInicial: cant,
          cantidadVendida: 0,
          costo,
          fecha: compra.fecha,
          registradaEn: compra.registradaEn,
        };
        await db.transaction(
          'rw',
          [db.compras, db.lotes, db.cambios, db.ventas, db.capital, db.socios, db.movCaja, db.config, db.retiros],
          async () => {
            // Frente 48: el período pudo cerrarse entre el tecleo y
            // la transacción; una fecha que cayó en el cierre no
            // entra a ciegas en el historial cerrado.
            const cfgTx = (await db.config.get('cfg'))?.value as { periodoInicio?: string } | undefined;
            const iniTx = cfgTx?.periodoInicio || configStore.periodoInicio;
            if (iniTx && new Date(compra.fecha).getTime() < new Date(iniTx).getTime())
              throw new Error('Ese día ya está cerrado. Regístralo con fecha de hoy.');
            // (b) 2026-12-09: validación autoritativa DENTRO de la
            // transacción, con saldo fresco (mismo patrón que el retiro):
            // otra pestaña pudo gastar después del pre-chequeo. La
            // compra retroactiva no se bloquea por la caja de hoy
            // (frente 48): el hecho ya pasó; se avisó antes de guardar.
            const cajaFrescaTx = await saldoCajaFresco(n(configStore.capitalInicial));
            const esRetro = Boolean(fechaResuelta && !('error' in fechaResuelta) && fechaResuelta.retro);
            if (!esRetro && !compraCabeEnCaja(total, m(cajaFrescaTx)))
              throw new Error(
                'Efectivo en caja insuficiente: cuesta ' +
                  fmt(total) +
                  ' y hay ' +
                  fmt(m(cajaFrescaTx)) +
                  '. Añade primero inversión en Caja y vuelve a intentarlo.'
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
      await recargarStoresRefs([{ tabla: 'compras', id: compraId }], 'compras', 'lotes', 'capital', 'asientos').catch(
        (e) => console.warn('compra: no se pudieron regenerar los asientos (la compra ya está guardada)', e)
      );
      if (intencionCompra) {
        // Invariante barato, sin bloquear: el lote de la compra existe.
        void verificarEspejo('lotes', idLoteDeCompra(compraId));
        limpiarIntencion(claveIntencion('compra'), compraId);
      }
      const productoComprado = prodSel;
      const esAlta = !f.editId;
      const textoDia = textoFechaCompra.value;
      resetCompra();
      toastMsg(
        esAlta && fechaResuelta && !('error' in fechaResuelta) && fechaResuelta.retro
          ? 'Compra de ' + (textoDia === 'ayer' ? 'ayer' : 'l ' + textoDia) + ' guardada'
          : `Compra ${fmt(total)}`
      );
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
      // Si la compra no quedó guardada (la transacción revirtió o un
      // chequeo la rechazó), la intención no debe sobrevivir a avisar
      // al arrancar; si sí quedó, se conserva para que el reintento
      // caiga en «ya estaba registrada».
      if (intencionCompra && !(await db.compras.get(compraId).catch(() => undefined))) {
        limpiarIntencion(claveIntencion('compra'), compraId);
      }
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
  // Aviso de margen al registrar (frente 13 + oleada calma):
  // confirmar, nunca bloquear, cuando el costo nuevo no deja
  // ganancia o el producto no tiene precio de venta. El aviso
  // compara con el costo de la compra anterior si lo hay. En
  // edición no: el precio pudo bajar después de comprar. La firma
  // evita preguntar dos veces tras «Añadir inversión ahora» si
  // nada cambió.
  const precioVenta = n(prodSel?.precio);
  const costoExacto = f.costoTotal ? total / cant : costo;
  const avisoMargen = avisoMargenCompra({
    precioVenta,
    costoUnitario: costoExacto,
    costoAnterior: compraAnteriorProducto.value ? n(compraAnteriorProducto.value.costo) : undefined,
    fechaAnterior: compraAnteriorProducto.value?.fecha,
  });
  if (!f.editId && avisoMargen?.confirmar) {
    const firma = [f.productoId, cant, costo, f.costoTotal, precioVenta, avisoMargen.nivel].join('|');
    if (margenConfirmadoFirma.value !== firma) {
      ui.confirmar({
        titulo: avisoMargen.nivel === 'sin-precio' ? 'Sin precio de venta' : 'Comprar sin ganancia',
        tono: 'warn',
        msg:
          avisoMargen.texto +
          (avisoMargen.nivel === 'sin-precio'
            ? ' Toca Cancelar para ponerle precio de venta antes de registrar la compra.'
            : ' Si sigues, esta compra no deja ganancia. Toca Cancelar para cambiar el precio o el costo.'),
        textoOk: avisoMargen.nivel === 'sin-precio' ? 'Registrar igual' : 'Comprar igual',
        onOk: () => {
          margenConfirmadoFirma.value = firma;
          void guardarCompra();
        },
      });
      return;
    }
  }
  // Arqueo ya hecho (frente 48): si el hecho es anterior al último
  // arqueo, el ajuste de esa noche pudo quedar de más. Nunca se
  // ofrece «fecha de hoy» como arreglo: el saldo ignora la fecha.
  if (fechaResuelta && !('error' in fechaResuelta) && fechaResuelta.retro) {
    try {
      const arqueos = await db.arqueos.toArray();
      const ultimo = arqueos
        .filter((a) => new Date(a.fecha).getTime() > new Date(fechaResuelta.fecha).getTime())
        .sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime())[0];
      if (ultimo) {
        const firma = [f.productoId, cant, total, fechaResuelta.fecha, ultimo.id].join('|');
        if (arqueoConfirmadoFirma.value !== firma) {
          ui.confirmar({
            titulo: 'Arqueo ya hecho',
            tono: 'warn',
            msg:
              'Ya arqueaste la caja después de ese día. Si este dinero ya estaba en la caja al arquear, el ajuste ' +
              'de esa noche quedó de más y habrá que corregirlo en Caja. Registrar con fecha de hoy no lo arregla.',
            textoOk: 'Registrar sin tocar el arqueo',
            onOk: () => {
              arqueoConfirmadoFirma.value = firma;
              void guardarCompra();
            },
          });
          return;
        }
      }
    } catch {
      // Sin lectura de arqueos no se bloquea el registro del hecho.
    }
  }
  const totalAnterior = f.editId ? n(comprasStore.compras.find((x) => x.id === f.editId)?.total) : 0;
  let cajaFresca: number;
  try {
    cajaFresca = await saldoCajaFresco(n(configStore.capitalInicial));
  } catch {
    return toastMsg('No se pudo leer la caja: reinténtalo.', TOAST.BAD);
  }
  const disponible = m(cajaFresca + totalAnterior);
  // Compra retroactiva (frente 48): no se bloquea por la caja de
  // hoy; si el saldo queda negativo se avisa con la cifra y se
  // confirma. La compra de hoy conserva el bloqueo de siempre.
  if (fechaResuelta && !('error' in fechaResuelta) && fechaResuelta.retro && !compraCabeEnCaja(total, disponible)) {
    const firma = [f.productoId, cant, total, fechaResuelta.fecha].join('|');
    if (cajaRetroConfirmadaFirma.value !== firma) {
      ui.confirmar({
        titulo: 'La caja quedará en negativo',
        tono: 'warn',
        msg:
          'La caja quedará en ' +
          fmt(m(disponible - total)) +
          ': revisa si falta registrar una venta o un aporte. La compra ya pasó, así que se registra igual si confirmas.',
        textoOk: 'Registrar igual',
        onOk: () => {
          cajaRetroConfirmadaFirma.value = firma;
          void guardarCompra();
        },
      });
      return;
    }
  }
  if (!(fechaResuelta && !('error' in fechaResuelta) && fechaResuelta.retro) && !compraCabeEnCaja(total, disponible)) {
    bloqueoCaja.value = { total, disponible };
    meterDineroMonto.value = String(m(total - disponible));
    return toastMsg(
      'Efectivo en caja insuficiente: cuesta ' +
        fmt(total) +
        ' y hay ' +
        fmt(disponible) +
        '. Añade inversión con el botón siguiente y vuelve a intentarlo.',
      TOAST.BAD
    );
  }
  bloqueoCaja.value = null;
  await ejecutar();
}
</script>
