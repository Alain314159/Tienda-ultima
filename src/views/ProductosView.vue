<template>
  <section v-if="sec === 'productos'" class="fade-up">
    <div class="card">
      <h2 class="card-title">
        <icon name="tag" :size="18" :color="sec === 'productos' ? '#2196F3' : mutColor"></icon>
        {{ prodForm.editId ? 'Editar' : 'Agregar' }} Producto
      </h2>
      <label class="fld-label" for="prod-nombre">Nombre del producto</label>
      <input id="prod-nombre" v-model="prodForm.nombre" type="text" placeholder="Nombre del producto" maxlength="120" autocorrect="on" autocapitalize="sentences" />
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

      <label class="fld-label" for="prod-nota">Nota interna (opcional)</label>
      <textarea
        id="prod-nota"
        v-model="prodForm.nota"
        placeholder="Nota interna (opcional)"
        rows="2"
        maxlength="500"
        autocorrect="on"
        autocapitalize="sentences"
        style="resize: none; font-family: inherit; font-size: 0.85rem"
      ></textarea>

      <button class="btn pri" @click="guardarProducto()" :disabled="guardandoProducto">
        {{ guardandoProducto ? 'Guardando…' : prodForm.editId ? 'Actualizar' : 'Guardar' }}
      </button>
      <button v-if="prodForm.editId" class="btn ghost" @click="resetProd()">Cancelar</button>
    </div>

    <div class="card">
      <h2 class="card-title">
        <icon name="tag" :size="18" :color="sec === 'productos' ? '#2196F3' : mutColor"></icon> Productos
      </h2>
      <div class="search">
        <label class="sr-only" for="busq-prod">Buscar producto</label>
        <input id="busq-prod" v-model="busqProd" type="text" placeholder="Buscar..." autocorrect="on" autocapitalize="sentences" />
      </div>
      <div style="text-align: right; margin-bottom: 0.4rem">
        <button
          class="btn ghost"
          style="width: auto; display: inline-block; min-height: 2.75rem; padding: 0.6rem 0.9rem; font-size: 0.78rem"
          @click="mostrarArchivados = !mostrarArchivados"
        >
          {{ mostrarArchivados ? 'Ocultar archivados' : 'Ver archivados' }}
        </button>
      </div>
      <div
        v-if="filtroStock"
        class="info-box"
        style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem"
      >
        <span
          >Filtro: <b>{{ filtroStock === 'agotados' ? 'Agotados' : 'Stock bajo' }}</b></span
        >
        <button class="link-btn" @click="limpiarFiltroStock">Quitar filtro</button>
      </div>
      <div v-if="prodsFiltrados.length === 0" class="empty">Sin productos</div>
      <div
        v-for="p in prodsFiltrados"
        :key="p.id"
        class="prod-wrap"
        :id="'ref-' + p.id"
        :class="'prod-' + (badgeMap[p.id] || 'ok')"
      >
        <div
          class="item"
          :style="p.archivado ? 'opacity:.5' : ''"
          style="cursor: pointer"
          role="button"
          tabindex="0"
          :aria-expanded="!!prodExpandido[p.id]"
          :aria-label="'Ver lotes de ' + p.nombre"
          @click="prodExpandido[p.id] = !prodExpandido[p.id]"
          @keydown="teclaActiva($event, () => (prodExpandido[p.id] = !prodExpandido[p.id]))"
        >
          <div class="info">
            <div class="nm">
              {{ p.nombre }}
            </div>
            <div
              v-if="p.nota"
              class="det"
              style="font-size: 0.72rem; font-style: italic; color: var(--mut); margin-top: 0.15rem"
            >
              📝 {{ p.nota }}
            </div>
            <div class="stock-line">
              <span class="badge" :class="badgeStock(p)">{{ txtBadge(p) }}</span>
              <span class="stock-num">Stock: {{ formatStock(p.id, stock(p.id)) }}</span>
              <span style="color: var(--mut); font-size: 0.72rem">{{ fmt(p.precio) }}</span>
              <span v-if="lotesDeProducto(p.id).length" class="chev" :class="{ open: prodExpandido[p.id] }">
                <icon name="chevron" :size="14" :color="mutColor"></icon>
              </span>
            </div>
          </div>
          <div class="act-btns" @click.stop>
            <button class="icon-btn" @click="editarProducto(p.id)" aria-label="Editar">
              <icon name="edit" :size="15" :color="txtColor"></icon>
            </button>
            <button v-if="!p.archivado" class="icon-btn bad" @click="archivarProducto(p.id)" aria-label="Archivar">
              <icon name="trash" :size="15" color="#dc2626"></icon>
            </button>
            <button v-else class="icon-btn ok" @click="restaurarProducto(p.id)" aria-label="Restaurar">
              <icon name="refresh" :size="15" color="#16a34a"></icon>
            </button>
          </div>
        </div>
        <div v-if="prodExpandido[p.id]" class="prod-lotes">
          <div v-if="lotesDeProducto(p.id).length === 0" class="empty" style="padding: 0.6rem; font-size: 0.78rem">
            Sin lotes activos (stock 0)
          </div>
          <div v-for="l in lotesDeProducto(p.id)" :key="l.id" class="inv-lote">
            <span
              >{{ fmtFH(l.fecha) }} · Quedan {{ fmtCant(n(l.cantidadInicial) - n(l.cantidadVendida)) }}/{{
                fmtCant(l.cantidadInicial)
              }}
              {{ p.unidad || '' }}</span
            >
            <span
              >@{{ fmt(l.costo) }} = <b>{{ fmt((n(l.cantidadInicial) - n(l.cantidadVendida)) * l.costo) }}</b></span
            >
          </div>
          <div
            v-if="lotesDeProducto(p.id).length"
            class="det"
            style="font-size: 0.7rem; color: var(--mut); margin-top: 0.3rem; text-align: right"
          >
            Valor total: <b class="pos">{{ fmt(valorLotesProducto(p.id)) }}</b>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { storeToRefs } from 'pinia';
import { n } from '../utils/numero';
import { fmt, fmtCant, fmtFH } from '../utils/formato';
import { P } from '../utils/id';
import { db } from '../db';
import { useProductosStore } from '../stores/useProductosStore';
import { useLotesStore } from '../stores/useLotesStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { recargarStores } from '../stores/recarga';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { teclaActiva } from '../utils/teclado';

const configStore = useConfigStore();
const ui = useUIStore();
const productosStore = useProductosStore();
const lotesStore = useLotesStore();

const { busqProd, mostrarArchivados, filtroStock } = storeToRefs(productosStore);
const { stock, formatStock, badgeStock, txtBadge, limpiarFiltroStock } = productosStore;
const { lotesDeProducto, valorLotesProducto } = lotesStore;

const sec = 'productos';
// Carga perezosa (4.8): estas tablas ya vienen del arranque, así que esto
// es un no-op; existe para que la vista no dependa del orden de carga.
onMounted(() => {
  void Promise.all([productosStore.asegurarProductos(), lotesStore.asegurarLotes()]);
});
const mutColor = computed(() => (configStore.tema === 'dark' ? '#94a3b8' : '#6b7280'));
const txtColor = computed(() => (configStore.tema === 'dark' ? '#f1f5f9' : '#111827'));

const prodsFiltrados = computed(() => productosStore.productosFiltrados);

// Mapa de badges por producto
const badgeMap = computed(() => {
  const map: Record<string, string> = {};
  const sm = lotesStore.stockMap as Record<string, number>;
  for (const p of productosStore.productos) {
    const s = sm[p.id] || 0;
    let b;
    if (p.archivado) b = 'arch';
    else if (s === 0) b = 'out';
    else if (s <= Number(p.stockMinimo)) b = 'low';
    else b = 'ok';
    map[p.id] = b;
  }
  return map;
});

// ===== FORMULARIO DE PRODUCTO (local a la vista) =====
const prodExpandido = ref<Record<string, boolean>>({});
const prodForm = ref<{
  editId: string;
  nombre: string;
  precio: string;
  stockMin: string;
  unidad: string;
  nota: string;
}>({
  editId: '',
  nombre: '',
  precio: '',
  stockMin: '5',
  unidad: '',
  nota: '',
});

function resetProd() {
  prodForm.value = {
    editId: '',
    nombre: '',
    precio: '',
    stockMin: String(configStore.cfg.stockMinDefault ?? 5),
    unidad: '',
    nota: '',
  };
}

const guardandoProducto = ref(false);

async function guardarProducto() {
  if (guardandoProducto.value) return;
  guardandoProducto.value = true;
  try {
    await productosStore.guardarProducto(prodForm.value);
    toastMsg(prodForm.value.editId ? 'Producto actualizado' : 'Producto guardado');
    resetProd();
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
  };
  window.scrollTo(0, 0);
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
</script>
