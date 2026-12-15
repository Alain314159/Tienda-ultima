<template>
  <section v-if="sec === 'inventario'" class="fade-up">
    <h1 class="view-title">Inventario</h1>
    <div class="balance verde">
      <div class="lbl"><icon name="package" :size="14" color="#fff"></icon> Valor del inventario</div>
      <div class="val">{{ fmt(valorInventario) }}</div>
      <div class="sub">{{ fmtCant(unidadesTotal) }} unidades · {{ lotesActivos.length }} lotes</div>
      <div style="margin-top: 0.75rem; display: flex; gap: 0.4rem; justify-content: center; flex-wrap: wrap">
        <button
          @click="ui.shareSheetAbierto = true"
          style="
            background: rgb(255 255 255 / 22%);
            border: none;
            color: #fff;
            border-radius: 99px;
            min-height: 2.75rem;
            padding: 0.65rem 1.1rem;
            font-size: 0.78rem;
            font-weight: 800;
            cursor: pointer;
            display: flex;
            align-items: center;
            gap: 0.35rem;
            letter-spacing: 0.02em;
          "
        >
          <icon name="share" :size="12" color="#fff"></icon> Compartir precios
        </button>
      </div>
    </div>

    <div style="display: flex; gap: 0.5rem; margin-bottom: 0.8rem; flex-wrap: wrap">
      <button class="btn pri" style="flex: 1 1 auto; margin: 0" @click="abrirCrearProducto()">
        <icon name="tag" :size="16" color="#fff"></icon> Crear producto
      </button>
      <!-- CSV (#7): exportar el catálogo e importar productos desde un archivo. -->
      <button class="btn ghost" style="flex: 1 1 auto; width: auto; margin: 0" @click="exportarCSV">
        Exportar CSV
      </button>
      <button class="btn ghost" style="flex: 1 1 auto; width: auto; margin: 0" @click="csvInputRef?.click()">
        Importar CSV
      </button>
      <input
        ref="csvInputRef"
        type="file"
        accept=".csv,text/csv"
        style="display: none"
        aria-label="Elegir archivo CSV para importar"
        @change="importarCSV"
      />
    </div>

    <!-- FORMULARIO DE PRODUCTO (antes en ProductosView): modal centrado
         como los cuadros de confirmar (orden de Alain 2026-12-07).
         R3 P1: diálogo reka-ui (trampa de foco, Escape y retorno de
         foco): antes era un div casero con role manual. -->
    <DialogRoot :open="formVisible" @update:open="onOpenChangeFormProducto">
      <DialogPortal>
        <DialogOverlay class="modal no-print" />
        <DialogContent class="modal-box">
          <DialogTitle as="div" class="modal-title">
            <icon name="tag" :size="20"></icon>
            {{ prodForm.editId ? 'Editar' : 'Agregar' }} producto
          </DialogTitle>
          <DialogDescription class="sr-only">
            Nombre, precio, stock mínimo, unidad y código del producto.
          </DialogDescription>
          <label class="fld-label" for="prod-nombre">Nombre del producto</label>
          <input
            id="prod-nombre"
            v-model="prodForm.nombre"
            type="text"
            placeholder="Nombre del producto"
            maxlength="120"
            autocorrect="on"
            autocapitalize="sentences"
            spellcheck="true"
          />
          <div v-if="sugerencias.length" class="sugerencias">
            <div class="sugerencias-titulo">¿Quisiste decir…?</div>
            <button v-for="s in sugerencias" :key="s" type="button" class="sugerencia" @click="prodForm.nombre = s">
              {{ s }}
            </button>
          </div>
          <div class="grid2">
            <div>
              <label class="fld-label" for="prod-precio">Precio de venta</label>
              <input
                id="prod-precio"
                v-model="prodForm.precio"
                type="number"
                inputmode="decimal"
                step="0.01"
                placeholder="Precio de venta"
              />
            </div>
            <div>
              <label class="fld-label" for="prod-stockmin">Stock mínimo</label>
              <input
                id="prod-stockmin"
                v-model="prodForm.stockMin"
                type="number"
                inputmode="decimal"
                step="0.1"
                placeholder="Stock mín."
              />
            </div>
          </div>
          <label class="fld-label" for="prod-unidad">Unidad (opcional)</label>
          <input
            id="prod-unidad"
            v-model="prodForm.unidad"
            type="text"
            placeholder="Unidad (opcional: und, kg, lt...)"
            maxlength="20"
            autocorrect="on"
            autocapitalize="sentences"
            style="margin-bottom: 0.5rem"
          />

          <!-- Venta por peso (#3, lote N1): cantidades fraccionarias (0.5 lb)
           a precio por unidad de peso. La unidad de arriba (lb/kg) es la
           unidad de peso y de stock. -->
          <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.85rem; margin-bottom: 0.5rem">
            <input id="prod-porpeso" v-model="prodForm.porPeso" type="checkbox" />
            Se vende por peso (cantidades con decimales, ej. 0.5 lb)
          </label>

          <!-- Favorito (#7, lote N1): aparece en la fila de favoritos de
           Ventas para venderlo con un toque. También se marca con la
           pulsación larga sobre el producto. -->
          <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.85rem; margin-bottom: 0.5rem">
            <input id="prod-favorito" v-model="prodForm.favorito" type="checkbox" />
            ★ Favorito (acceso rápido en Ventas)
          </label>

          <label class="fld-label" for="prod-codigo">Código de barras (opcional)</label>
          <input
            id="prod-codigo"
            v-model="prodForm.codigo"
            type="text"
            inputmode="text"
            placeholder="EAN-13, UPC o Code128 (opcional)"
            maxlength="50"
            autocorrect="off"
            autocapitalize="off"
            spellcheck="false"
            style="margin-bottom: 0.5rem"
          />

          <label class="fld-label" for="prod-nota">Nota interna (opcional)</label>
          <textarea
            id="prod-nota"
            v-model="prodForm.nota"
            placeholder="Nota interna (opcional)"
            rows="2"
            maxlength="500"
            autocorrect="on"
            autocapitalize="sentences"
            class="texto-09"
            style="resize: none; font-family: inherit"
          ></textarea>

          <button class="btn pri" @click="guardarProducto()" :disabled="guardandoProducto">
            {{ guardandoProducto ? 'Guardando…' : prodForm.editId ? 'Actualizar' : 'Guardar' }}
          </button>
          <button class="btn ghost" style="margin-bottom: 0" @click="pedirCerrarFormProducto()">Cancelar</button>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>

    <div class="card">
      <h2 class="card-title"><icon name="package" :size="18" color="var(--pri-txt)"></icon> Inventario por producto</h2>
      <!-- E18: pista visible de la pulsación larga (abre Editar/Archivar). -->
      <div class="det" style="margin-bottom: 0.5rem">
        Mantén pulsado un producto para editarlo o archivarlo, o pulsa ⋯ en su fila
      </div>
      <div class="search">
        <label class="sr-only" for="busq-prod">Buscar producto</label>
        <input
          id="busq-prod"
          v-model="busqProd"
          type="text"
          placeholder="Buscar..."
          autocorrect="on"
          autocapitalize="sentences"
        />
      </div>
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin: 0.6rem 0">
        <div class="chart-toggle" role="group" aria-label="Filtrar por stock" style="flex-wrap: wrap">
          <button :class="{ activo: filtroEfectivo === 'todos' }" @click="setFiltroStock('todos')">Todos</button>
          <button :class="{ activo: filtroEfectivo === 'con-existencia' }" @click="setFiltroStock('con-existencia')">
            Con existencia
          </button>
          <button :class="{ activo: filtroEfectivo === 'agotados' }" @click="setFiltroStock('agotados')">
            Agotados
          </button>
          <button :class="{ activo: filtroEfectivo === 'bajos' }" @click="setFiltroStock('bajos')">Stock bajo</button>
        </div>
        <button
          class="btn ghost"
          style="
            width: auto;
            display: inline-block;
            min-height: 2.75rem;
            padding: 0.6rem 0.9rem;
            font-size: 0.78rem;
            margin: 0;
          "
          @click="mostrarArchivados = !mostrarArchivados"
        >
          {{ mostrarArchivados ? 'Ocultar archivados' : 'Ver archivados' }}
        </button>
      </div>
      <div v-if="invAgrupado.length === 0" class="empty">
        {{
          busqProd || filtroEfectivo !== 'todos'
            ? 'Sin productos que coincidan con la búsqueda o el filtro.'
            : 'Aún no hay productos. Crea el primero con el botón de arriba.'
        }}
        <!-- W5 (2026-12-09): crear desde la búsqueda sin resultados,
             igual que en Ventas (E19): abre el formulario con el nombre
             ya escrito. Solo cuando hay texto buscado: con solo un
             filtro activo no hay nombre que prellenar. El producto nace
             sin stock (así se queda por orden de Alain) y se le da
             stock y coste en Compras. -->
        <div v-if="busqProd.trim()" style="margin-top: 0.6rem">
          <button class="btn ghost" style="width: auto; margin: 0; padding: 0.6rem 1rem" @click="crearDesdeBusqueda">
            Crear «{{ busqProd.trim().slice(0, 60) }}»
          </button>
        </div>
      </div>
      <div v-for="g in invMostrado" :key="g.id" class="inv-group" :id="'ref-' + g.id">
        <div class="inv-head-row">
          <div
            class="inv-head"
            role="button"
            tabindex="0"
            :aria-expanded="!!invExpandido[g.id]"
            @click="clickGrupo(g)"
            @keydown="teclaActiva($event, () => (invExpandido[g.id] = !invExpandido[g.id]))"
            @pointerdown="lpInicio($event, g)"
            @pointermove="lpMover"
            @pointerup="lpCancelar"
            @pointerleave="lpCancelar"
            @pointercancel="lpCancelar"
          >
            <div :style="g.archivado ? 'opacity:.5' : ''">
              <div class="nm">
                {{ g.nombre }}
                <span v-if="g.favorito" style="color: #f59e0b" aria-label="Favorito">★</span>
                <span
                  v-if="g.porPeso"
                  class="badge"
                  style="font-size: 0.75rem; margin-left: 0.25rem"
                  aria-label="Se vende por peso"
                  >por peso</span
                >
              </div>
              <div v-if="g.codigo" class="det" style="font-size: 0.75rem; color: var(--mut); margin-top: 0.15rem">
                Código: {{ g.codigo }}
              </div>
              <div
                v-if="g.nota"
                class="det"
                style="font-size: 0.75rem; font-style: italic; color: var(--mut); margin-top: 0.15rem"
              >
                📝 {{ g.nota }}
              </div>
              <div class="stock-line">
                <span class="badge" :class="badgeStock(g)">{{ txtBadge(g) }}</span>
                <span class="stock-num">Stock: {{ formatStock(g.id, g.stockTotal) }}</span>
                <span style="color: var(--mut); font-size: 0.75rem">{{ fmt(g.precio) }}</span>
              </div>
              <div class="det">Valor: {{ fmt(g.valorTotal) }}</div>
            </div>
            <icon
              name="chevron"
              :size="18"
              :color="'var(--mut)'"
              :style="invExpandido[g.id] ? 'transform:rotate(180deg)' : ''"
            ></icon>
          </div>
          <!-- A-E4: boton por fila para abrir el sheet Editar/Archivar por
               teclado (y con un toque, sin pulsacion larga). Hermano del
               inv-head, no dentro: un boton dentro de un role="button"
               seria un interactivo anidado. -->
          <button
            type="button"
            class="inv-mas-btn"
            :aria-label="'Opciones de ' + g.nombre + ': editar o archivar'"
            @click="lpProducto = g"
          >
            ⋯
          </button>
        </div>
        <div v-if="invExpandido[g.id]" class="inv-lotes">
          <div v-if="g.lotes.length === 0" class="empty" style="padding: 0.6rem; font-size: 0.78rem">
            Sin lotes activos (stock 0)
          </div>
          <div v-for="l in g.lotes" :key="l.id" class="inv-lote">
            <span
              >{{ fmtFH(l.fecha) }} · {{ fmtCant(n(l.cantidadInicial) - n(l.cantidadVendida)) }}/{{
                fmtCant(l.cantidadInicial)
              }}
              {{ g.unidad || '' }}</span
            >
            <span
              >@{{ fmt(l.costo) }} = <b>{{ fmt((n(l.cantidadInicial) - n(l.cantidadVendida)) * l.costo) }}</b></span
            >
          </div>
          <div
            v-if="g.lotes.length"
            class="det"
            style="font-size: 0.75rem; color: var(--mut); margin-top: 0.3rem; text-align: right"
          >
            Valor total: <b class="pos">{{ fmt(g.valorTotal) }}</b>
          </div>
        </div>
      </div>
    </div>
    <div v-if="invHayMas" class="hist-mas">
      <button class="link-btn" @click="pagInv.mostrarMas()">
        {{ pagInv.etiquetaMostrarMas(invRestantes) }}
      </button>
    </div>

    <!-- SHEET DE PULSACIÓN LARGA: Editar / Archivar.
         R3 P1: diálogo reka-ui (trampa de foco, Escape y retorno de
         foco): antes eran dos divs caseros sin role ni teclado. -->
    <DialogRoot :open="!!lpProducto" @update:open="onOpenChangeSheet">
      <DialogPortal>
        <DialogOverlay class="overlay no-print" />
        <DialogContent class="sheet no-print">
          <div class="handle"></div>
          <DialogTitle as="div" class="sheet-group">{{ lpProducto?.nombre }}</DialogTitle>
          <DialogDescription class="sr-only">
            Acciones del producto: editar, marcar favorito, archivar o restaurar.
          </DialogDescription>
          <div class="sheet-grid" style="grid-template-columns: 1fr 1fr">
            <button
              class="sheet-btn"
              :aria-label="'Editar ' + (lpProducto?.nombre || 'producto')"
              @click="editarDesdeSheet()"
            >
              <icon name="edit" :size="22"></icon>Editar
            </button>
            <button
              class="sheet-btn"
              :aria-label="
                (lpProducto?.favorito ? 'Quitar favorito: ' : 'Marcar favorito: ') + (lpProducto?.nombre || 'producto')
              "
              @click="favoritoDesdeSheet()"
            >
              <icon name="star" :size="22" color="#f59e0b"></icon
              >{{ lpProducto?.favorito ? 'Quitar favorito' : 'Favorito' }}
            </button>
            <button
              v-if="lpProducto && !lpProducto.archivado"
              class="sheet-btn"
              :aria-label="'Archivar ' + (lpProducto?.nombre || 'producto')"
              @click="archivarDesdeSheet()"
            >
              <icon name="trash" :size="22" color="var(--bad-d)"></icon>Archivar
            </button>
            <button
              v-else
              class="sheet-btn"
              :aria-label="'Restaurar ' + (lpProducto?.nombre || 'producto')"
              @click="restaurarDesdeSheet()"
            >
              <icon name="refresh" :size="22" color="var(--ok-txt)"></icon>Restaurar
            </button>
          </div>
          <button class="btn ghost" style="margin-top: 0.85rem" @click="cerrarSheet()">Cerrar</button>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>

    <!-- TRAS CREAR UN PRODUCTO (oleada 2): el producto nace SIN stock
         (orden de Alain, no se toca); se ofrece registrar su compra
         para darle stock y coste, y si se venía de Ventas (búsqueda
         sin resultados) volver a la venta con el carrito como estaba. -->
    <DialogRoot :open="!!productoCreado" @update:open="onOpenChangeProductoCreado">
      <DialogPortal>
        <DialogOverlay class="modal no-print" />
        <DialogContent class="modal-box">
          <DialogTitle as="div" class="modal-title">
            <icon name="check" :size="20"></icon> Producto guardado
          </DialogTitle>
          <DialogDescription as="p" class="texto-09" style="color: var(--mut)">
            «{{ productoCreado?.nombre }}» quedó creado sin stock. Registra una compra para darle stock y coste, o sigue
            en Inventario.
          </DialogDescription>
          <button class="btn pri" @click="registrarCompraCreado()">Registrar compra de este producto</button>
          <button v-if="origenCreacion === 'ventas'" class="btn ok" @click="volverAVentas()">Volver a la venta</button>
          <button class="btn ghost" style="margin-bottom: 0" @click="productoCreado = null">
            Seguir en Inventario
          </button>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>

    <!-- SHARE SHEET -->
    <!-- R3 P1: diálogo reka-ui (trampa de foco, Escape y retorno de
         foco): antes eran dos divs caseros sin role ni teclado. -->
    <DialogRoot :open="ui.shareSheetAbierto" @update:open="onOpenChangeShareSheet">
      <DialogPortal>
        <DialogOverlay class="overlay no-print" />
        <DialogContent class="sheet no-print">
          <div class="handle"></div>
          <DialogTitle as="div" class="sheet-group" style="margin-top: 0">Compartir precios</DialogTitle>
          <DialogDescription class="sr-only">
            Comparte la lista de precios por WhatsApp, cópiala al portapapeles o comparte solo la existencia.
          </DialogDescription>
          <div class="sheet-grid" style="grid-template-columns: 1fr 1fr 1fr">
            <button
              class="sheet-btn"
              style="flex-direction: column; text-align: center; gap: 0.3rem"
              @click="
                ui.shareSheetAbierto = false;
                compartirPrecios();
              "
            >
              <icon name="tag" :size="22"></icon>
              <span style="font-size: 0.75rem">Compartir lista de precios</span>
            </button>
            <button
              class="sheet-btn"
              style="flex-direction: column; text-align: center; gap: 0.3rem"
              @click="
                ui.shareSheetAbierto = false;
                copiarPrecios();
              "
            >
              <icon name="file" :size="22"></icon>
              <span style="font-size: 0.75rem">Copiar lista de precios</span>
            </button>
            <button
              class="sheet-btn"
              style="flex-direction: column; text-align: center; gap: 0.3rem"
              @click="
                ui.shareSheetAbierto = false;
                compartirExistencia();
              "
            >
              <icon name="package" :size="22"></icon>
              <span style="font-size: 0.75rem">Compartir existencia</span>
            </button>
          </div>
          <div
            style="
              font-size: 0.75rem;
              color: var(--mut);
              text-align: center;
              margin-top: 0.85rem;
              line-height: 1.6;
              padding: 0 0.5rem;
            "
          >
            <b>Compartir lista de precios:</b> lista con nombres y precios<br />
            <b>Copiar lista de precios:</b> lo mismo al portapapeles sin salir de la app<br />
            <b>Compartir existencia:</b> solo nombres y stock actual
          </div>
          <button class="btn ghost" style="margin-top: 0.85rem" @click="ui.shareSheetAbierto = false">Cerrar</button>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useDialogoLocal } from '../composables/useDialogoLocal';
import { useRoute, useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import { n, m } from '../utils/numero';
import { fmt, fmtCant, fmtFH } from '../utils/formato';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { useProductosStore } from '../stores/useProductosStore';
import { useLotesStore, loteConStock } from '../stores/useLotesStore';
import { usePaginacion } from '../composables/usePaginacion';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { useCompartir } from '../composables/useCompartir';
import { generarCSVProductos, importarProductosCSV } from '../services/csv';
import { entregarArchivoTexto } from '../stores/backup/entregarArchivo';
import { recargarStores } from '../stores/recarga';
import { sugerirNombres } from '../utils/nombre';
import { plural } from '../utils/texto';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { teclaActiva } from '../utils/teclado';

const configStore = useConfigStore();
// Router capturado en setup: useRouter() dentro de un handler de
// click pierde el contexto de inyección y no navega (oleada 2).
let router: ReturnType<typeof useRouter> | null = null;
try {
  router = useRouter();
} catch {
  router = null;
}
const ui = useUIStore();
const productosStore = useProductosStore();
const lotesStore = useLotesStore();

const { busqProd, mostrarArchivados, filtroStock } = storeToRefs(ui);
const { formatStock, badgeStock, txtBadge } = productosStore;
const { setFiltroStock } = ui;

const sec = 'inventario';
// Carga perezosa (4.8): estas tablas ya vienen del arranque, así que esto
// es un no-op; existe para que la vista no dependa del orden de carga.
onMounted(() => {
  void Promise.all([productosStore.asegurarProductos(), lotesStore.asegurarLotes()]);
});

// ===== RESUMEN =====
const valorInventario = computed(() => lotesStore.valorInventario);
const lotesActivos = computed(() => lotesStore.lotesActivos);
const unidadesTotal = computed(() => {
  let u = 0;
  for (const l of lotesStore.lotes) u += n(l.cantidadInicial) - n(l.cantidadVendida);
  return m(u);
});

// ===== COMPARTIR =====
const { compartirExistencia, compartirPrecios, copiarPrecios } = useCompartir();

// ===== FORMULARIO DE PRODUCTO (antes en ProductosView) =====
const formVisible = ref(false);
// Oleada 2: de dónde se venía al crear (Ventas/Compras) para ofrecer
// volver tras guardar; lo pone la apertura profunda ?crear=1&origen=…
const origenCreacion = ref<'' | 'ventas' | 'compras'>('');
const prodForm = ref<{
  editId: string;
  nombre: string;
  precio: string;
  stockMin: string;
  unidad: string;
  nota: string;
  codigo: string;
  porPeso: boolean;
  favorito: boolean;
}>({
  editId: '',
  nombre: '',
  precio: '',
  stockMin: '5',
  unidad: '',
  nota: '',
  codigo: '',
  porPeso: false,
  favorito: false,
});

function resetProd() {
  prodForm.value = {
    editId: '',
    nombre: '',
    precio: '',
    stockMin: String(configStore.cfg.stockMinDefault ?? 5),
    unidad: '',
    nota: '',
    codigo: '',
    porPeso: false,
    favorito: false,
  };
}

// Foto del formulario al abrirlo: si al cerrar (atrás/Cancelar/Escape)
// difiere, hay algo tecleado y se pide confirmación antes de perderlo.
const formInicial = ref('');
function marcarFormInicial() {
  formInicial.value = JSON.stringify(prodForm.value);
}

function abrirCrearProducto() {
  resetProd();
  marcarFormInicial();
  formVisible.value = true;
}

/**
 * Crear desde la búsqueda sin resultados (W5, 2026-12-09, igual que
 * E19 en Ventas): abre el formulario con el nombre buscado ya escrito.
 * NO pide stock ni coste: el producto nace sin stock, por orden de
 * Alain, y se le da stock y coste en Compras.
 */
function crearDesdeBusqueda() {
  abrirCrearProducto();
  const nombre = busqProd.value.trim();
  if (nombre) prodForm.value.nombre = nombre.slice(0, 120);
}

// E19: apertura profunda (?crear=1&nombre=…) desde el estado vacío de
// búsqueda de Ventas o Compras: abre el formulario de crear producto
// con el nombre ya escrito. En un onMounted aparte (tras prodForm):
// el de arriba corre antes de que el formulario exista. Sin router
// (tests que montan la vista suelta) no hay auto-apertura, como en
// CajaView (?abrir=).
onMounted(() => {
  try {
    const q = useRoute().query;
    if (q.crear) {
      abrirCrearProducto();
      const nombre = String(q.nombre || '').trim();
      if (nombre) prodForm.value.nombre = nombre.slice(0, 120);
      marcarFormInicial();
      // Oleada 2: de dónde se venía (Ventas/Compras, búsqueda sin
      // resultados) para ofrecer volver tras guardar.
      origenCreacion.value = q.origen === 'ventas' || q.origen === 'compras' ? q.origen : '';
      // La query ya se consumió: limpiarla evita que el formulario se
      // reabra si se vuelve a entrar por el historial del navegador.
      try {
        void router?.replace({ name: 'inventario', query: {} });
      } catch {
        // Sin router: nada que limpiar.
      }
    }
  } catch {
    // Sin router (tests): sin auto-apertura.
  }
});

// ===== CSV (#7): EXPORTAR / IMPORTAR PRODUCTOS =====
const csvInputRef = ref<HTMLInputElement | null>(null);

async function exportarCSV() {
  const csv = generarCSVProductos(productosStore.productos, lotesStore.lotes);
  const ruta = await entregarArchivoTexto(csv, 'productos-tienda-pro.csv', 'text/csv');
  toastMsg(ruta ? 'CSV guardado en ' + ruta : 'CSV descargado');
}

async function importarCSV(e: Event) {
  const input = e.target as HTMLInputElement;
  const archivo = input.files && input.files[0];
  input.value = '';
  if (!archivo) return;
  try {
    const texto = await archivo.text();
    const resultado = await importarProductosCSV(texto);
    await recargarStores('productos', 'lotes');
    const detalle = resultado.errores
      .slice(0, 2)
      .map((x) => 'línea ' + x.linea + ': ' + x.mensaje)
      .join('; ');
    const erroresTxt = resultado.errores.length
      ? ' · ' + resultado.errores.length + ' ' + plural(resultado.errores.length, 'fila') + ' con error: ' + detalle
      : '';
    toastMsg(
      resultado.creados > 0
        ? 'Importados ' + resultado.creados + ' ' + plural(resultado.creados, 'producto') + erroresTxt
        : 'No se importó nada' + erroresTxt,
      resultado.creados > 0 ? TOAST.OK : TOAST.BAD
    );
  } catch (err) {
    toastMsg(err instanceof Error ? err.message : String(err), TOAST.BAD);
  }
}

function cerrarFormProducto() {
  formVisible.value = false;
  resetProd();
  marcarFormInicial();
}

/**
 * Cerrar el formulario sin guardar (atrás de Android, Cancelar o
 * Escape): si hay algo tecleado distinto de como se abrió, pide
 * confirmación antes de descartarlo (oleada 2, punto 9; mismo
 * criterio que el cobro). Sin cambios cierra directo.
 */
function pedirCerrarFormProducto() {
  if (JSON.stringify(prodForm.value) !== formInicial.value) {
    ui.confirmar({
      titulo: 'Descartar producto',
      msg: 'Ya escribiste datos del producto. Si sales ahora, se pierde lo tecleado. ¿Descartar el formulario?',
      onOk: cerrarFormProducto,
    });
    return;
  }
  cerrarFormProducto();
}

/** R3 P1: reka-ui cierra con Escape/click fuera -> mismo camino que Cancelar. */
function onOpenChangeFormProducto(open: boolean) {
  if (!open) pedirCerrarFormProducto();
}

// Botón atrás de Android (oleada 2, punto 9): el formulario y la hoja
// Editar/Archivar se registran en el UI store mientras están abiertos.
useDialogoLocal('formulario-producto', formVisible, pedirCerrarFormProducto);

// ===== TRAS CREAR UN PRODUCTO (oleada 2) =====
const productoCreado = ref<{ id: string; nombre: string } | null>(null);
const ofertaProductoAbierta = computed(() => !!productoCreado.value);
useDialogoLocal('producto-creado', ofertaProductoAbierta, () => {
  productoCreado.value = null;
});

function onOpenChangeProductoCreado(open: boolean) {
  if (!open) productoCreado.value = null;
}

/** Ir a Compras con el producto recién creado ya seleccionado. */
function registrarCompraCreado() {
  const creado = productoCreado.value;
  productoCreado.value = null;
  if (!creado) return;
  try {
    void router?.push({
      name: 'compras',
      query: { producto: creado.id, ...(origenCreacion.value === 'ventas' ? { volver: 'ventas' } : {}) },
    });
  } catch {
    // Sin router (tests): no se navega.
  }
}

/** Volver a Ventas: el carrito sigue como estaba (vive en su store). */
function volverAVentas() {
  productoCreado.value = null;
  try {
    void router?.push({ name: 'ventas' });
  } catch {
    // Sin router (tests): no se navega.
  }
}

/** R3 P1: reka-ui cierra el sheet de pulsación larga con Escape/click fuera. */
function onOpenChangeSheet(open: boolean) {
  if (!open) cerrarSheet();
}

/** R3 P1: reka-ui cierra el sheet de compartir con Escape/click fuera. */
function onOpenChangeShareSheet(open: boolean) {
  if (!open) ui.shareSheetAbierto = false;
}

// Sugerencias en vivo de productos existentes mientras se escribe el
// nombre: no bloqueante, estilo «¿quisiste decir…?»; el rechazo de
// duplicado exacto sigue en guardarProducto.
const sugerencias = computed(() =>
  sugerirNombres(
    prodForm.value.nombre,
    productosStore.prodsActivos.map((p) => p.nombre)
  )
);

const guardandoProducto = ref(false);

async function guardarProducto() {
  if (guardandoProducto.value) return;
  guardandoProducto.value = true;
  try {
    const esAlta = !prodForm.value.editId;
    const nombreGuardado = prodForm.value.nombre;
    const idGuardado = await productosStore.guardarProducto(prodForm.value);
    toastMsg(esAlta ? 'Producto guardado' : 'Producto actualizado');
    cerrarFormProducto();
    // Oleada 2: tras crear (no al editar) se ofrece registrar la
    // compra del producto nuevo; nace sin stock y así se queda.
    if (esAlta && idGuardado) {
      const creado = productosStore.productos.find((x) => x.id === idGuardado);
      productoCreado.value = { id: idGuardado, nombre: creado?.nombre || nombreGuardado };
    }
  } catch (e) {
    toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
  } finally {
    guardandoProducto.value = false;
  }
}

function editarProducto(id: string) {
  const p = productosStore.productos.find((x) => x.id === id);
  if (!p) return;
  prodForm.value = {
    editId: id,
    nombre: p.nombre,
    precio: String(p.precio),
    stockMin: String(p.stockMinimo ?? 5),
    unidad: p.unidad || '',
    nota: p.nota || '',
    codigo: p.codigo || '',
    porPeso: p.porPeso === true,
    favorito: p.favorito === true,
  };
  marcarFormInicial();
  formVisible.value = true;
}

function archivarProducto(id: string) {
  const p = productosStore.productos.find((x) => x.id === id);
  if (!p) return;
  if (productosStore.stock(id) > 0) return toastMsg('No archivar con stock > 0', TOAST.BAD);
  ui.confirmar({
    titulo: 'Archivar producto',
    msg: '¿Archivar "' + p.nombre + '"?',
    onOk: async () => {
      await P(db.productos, { ...p, archivado: true });
      await recargarStores('productos');
      toastMsg('Archivado');
    },
  });
}

async function restaurarProducto(id: string) {
  const p = productosStore.productos.find((x) => x.id === id);
  if (!p) return;
  await P(db.productos, { ...p, archivado: false });
  await recargarStores('productos');
  toastMsg('Restaurado');
}

// ===== INVENTARIO AGRUPADO =====
// La lista es el catálogo filtrado (búsqueda + filtro de stock): los
// productos con stock 0 NO se ocultan por defecto (filtro 'todos'), así
// un recién creado no parece una creación fallida.
const invExpandido = ref<Record<string, boolean>>({});
const filtroEfectivo = computed(() => filtroStock.value ?? 'todos');
const invAgrupado = computed(() => {
  // REN-P3: N+1 eliminado. Antes, por producto, 3 escaneos completos de
  // todos los lotes (`lotesDeProducto` + `stock` + `valorLotesProducto`,
  // cada uno con su propio filter/sort): O(P·L) por evaluación. Ahora
  // los mapas ya indexados (`lotesPorProducto`, `stockMap`, `valorMap`,
  // una pasada cada uno en el store) se leen en O(1) por producto y los
  // lotes del producto solo se filtran por stock sobre SU propio array
  // (ya ordenado FIFO por `lotesPorProducto`), no sobre todos los lotes.
  // `loteConStock` mantiene el contrato viejo de `lotesDeProducto` (solo
  // lotes con stock aprovechable; el «Sin lotes activos» del template
  // depende de ello). `m(stockMap)` iguala el redondeo de `stock()`.
  const porProducto = lotesStore.lotesPorProducto;
  const stocks = lotesStore.stockMap;
  const valores = lotesStore.valorMap;
  return (
    productosStore.productosFiltrados
      .map((p) => {
        const lts = (porProducto[p.id] ?? []).filter(loteConStock);
        return {
          id: p.id,
          nombre: p.nombre,
          unidad: p.unidad,
          precio: p.precio,
          nota: p.nota,
          codigo: p.codigo,
          archivado: p.archivado,
          porPeso: p.porPeso === true,
          favorito: p.favorito === true,
          stockMinimo: p.stockMinimo,
          stockTotal: m(stocks[p.id] ?? 0),
          valorTotal: valores[p.id] ?? 0,
          lotes: lts,
        };
      })
      // (nombre || ''): producto inyectado sin nombre mataba el sort (y con el
      // errorHandler global de main.ts, pantalla en blanco SILENCIOSA)
      .sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''))
  );
});

// REN-P6: paginación 20/pág + "Mostrar más", mismo patrón que los
// historiales (`useHistorial`). Sin ella, cientos de productos
// renderizaban todos sus nodos a la vez.
const pagInv = usePaginacion();
const invMostrado = computed(() => pagInv.itemsMostrados(invAgrupado.value));
const invHayMas = computed(() => pagInv.hayMas(invAgrupado.value));
const invRestantes = computed(() => pagInv.restantes(invAgrupado.value));

// ===== PULSACIÓN LARGA (long-press) =====
// Sin patrón previo en la app: pointerdown con temporizador (~500 ms),
// se cancela al mover el dedo (>10 px) o al soltar. El click que sigue
// a la pulsación larga NO expande el grupo (lpDisparado lo suprime).
const LONG_PRESS_MS = 500;
let lpTimer: ReturnType<typeof setTimeout> | null = null;
let lpX = 0;
let lpY = 0;
let lpDisparado = false;
const lpProducto = ref<(typeof invAgrupado.value)[number] | null>(null);

function lpInicio(e: PointerEvent, g: (typeof invAgrupado.value)[number]) {
  lpDisparado = false;
  lpX = e.clientX;
  lpY = e.clientY;
  lpCancelar();
  lpTimer = setTimeout(() => {
    lpDisparado = true;
    lpProducto.value = g;
  }, LONG_PRESS_MS);
}

function lpMover(e: PointerEvent) {
  if (lpTimer && (Math.abs(e.clientX - lpX) > 10 || Math.abs(e.clientY - lpY) > 10)) lpCancelar();
}

function lpCancelar() {
  if (lpTimer) {
    clearTimeout(lpTimer);
    lpTimer = null;
  }
}

function clickGrupo(g: (typeof invAgrupado.value)[number]) {
  // La pulsación larga ya abrió el sheet: que el click no expanda.
  if (lpDisparado) {
    lpDisparado = false;
    return;
  }
  invExpandido.value[g.id] = !invExpandido.value[g.id];
}

// Al cerrar el sheet se resetea lpDisparado: si no, el siguiente toque
// en la fila (después de cerrar por el overlay) se tragaría como si
// fuera el click que sigue a la pulsación larga.
function cerrarSheet() {
  lpProducto.value = null;
  lpDisparado = false;
}

function editarDesdeSheet() {
  const p = lpProducto.value;
  cerrarSheet();
  if (p) editarProducto(p.id);
}

/** Favorito desde la pulsación larga (#7, lote N1). */
async function favoritoDesdeSheet() {
  const p = lpProducto.value;
  cerrarSheet();
  if (!p) return;
  try {
    await productosStore.toggleFavorito(p.id);
    toastMsg(p.favorito ? 'Quitado de favoritos' : 'Marcado como favorito');
  } catch (e) {
    toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
  }
}

function archivarDesdeSheet() {
  const p = lpProducto.value;
  cerrarSheet();
  if (p) archivarProducto(p.id);
}

function restaurarDesdeSheet() {
  const p = lpProducto.value;
  cerrarSheet();
  if (p) void restaurarProducto(p.id);
}

// Botón atrás de Android (oleada 2, punto 9): la hoja Editar/Archivar
// también se registra (aquí, tras declarar lpProducto/cerrarSheet).
const hojaProductoAbierta = computed(() => !!lpProducto.value);
useDialogoLocal('hoja-producto', hojaProductoAbierta, cerrarSheet);
</script>
