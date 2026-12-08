<template>
  <!-- A-E3: dialogo reka-ui (trampa de foco, Escape y retorno de foco):
       antes era un div casero sin role ni teclado. -->
  <DialogRoot :open="abierto" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="modal no-print" />
      <DialogContent class="modal-box" style="max-width: 520px">
        <DialogTitle as="div" class="modal-title"><icon name="search" :size="20"></icon> Buscar</DialogTitle>
        <DialogDescription class="sr-only"
          >Busca productos, ventas, compras, fiados, socios y gastos en toda la app.</DialogDescription
        >
        <input
          ref="input"
          v-model="q"
          type="text"
          placeholder="Productos, ventas, compras, fiados, socios..."
          aria-label="Buscar en toda la app"
          autofocus
          autocorrect="on"
          autocapitalize="sentences"
          @keydown="teclaBusqueda"
        />
        <div v-if="avisoBusqueda" class="det" style="color: var(--bad-txt); font-size: 0.78rem; padding: 0.4rem">
          {{ avisoBusqueda }}
        </div>
        <div v-if="!q" class="det" style="text-align: center; color: var(--mut); font-size: 0.78rem; padding: 0.4rem">
          Escribe para buscar en toda la app · mínimo 2 caracteres
        </div>
        <!-- M10b (LOTE UX-1): con 1 carácter no se busca (el mínimo es 2);
           antes caía en "Sin resultados" y parecía que no había nada. -->
        <div
          v-else-if="q.trim().length < 2"
          class="det"
          style="text-align: center; color: var(--mut); font-size: 0.78rem; padding: 0.4rem"
        >
          Escribe al menos 2 caracteres para buscar
        </div>
        <div v-else-if="resultados.length === 0" class="empty" style="padding: 1rem">Sin resultados</div>
        <div v-else>
          <!-- M10b (LOTE UX-1): conteo de resultados + atajo a Inventario. -->
          <div class="det" style="font-size: 0.75rem; color: var(--mut); padding: 0.3rem 0">
            {{ resultados.length }} {{ plural(resultados.length, 'resultado') }}
          </div>
          <!-- A-P1: listbox con opciones operables por teclado (antes solo
               @click): la opción lleva aria-selected (obligatorio en
               role="option") y Enter/Espacio navegan igual que el clic.
               R3 P5: ↑/↓ mueven la selección desde el input (teclaBusqueda)
               y aria-selected refleja la opción activa, no false fijo. -->
          <div
            style="max-height: 50vh; overflow-y: auto; margin-top: 0.4rem"
            role="listbox"
            aria-label="Resultados de búsqueda"
          >
            <div
              v-for="(r, i) in resultados"
              :key="i"
              class="drop-item"
              :class="{ seleccionado: i === seleccionado }"
              role="option"
              tabindex="0"
              :aria-selected="i === seleccionado"
              :aria-label="r.titulo + ' · ' + r.tipo"
              @click="irResultado(r)"
              @keydown="teclaActiva($event, () => irResultado(r))"
            >
              <div style="flex: 1; min-width: 0">
                <div class="texto-09" style="font-weight: 700">{{ r.titulo }}</div>
                <div class="det" style="font-size: 0.75rem; color: var(--mut)">{{ r.detalle }}</div>
              </div>
              <span class="badge arch">{{ r.tipo }}</span>
            </div>
          </div>
          <button class="link-btn" style="margin-top: 0.4rem" @click="verTodosEnInventario">
            Ver todos en Inventario
          </button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue';
import { refDebounced } from '@vueuse/core';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { teclaActiva } from '../utils/teclado';
import { plural, plegarAcentos, contienePlegado } from '../utils/texto';

defineOptions({ name: 'GlobalSearch' });

interface ItemVenta {
  nombre: string;
}
interface Producto {
  id: string;
  nombre: string;
  archivado?: boolean;
}
interface Venta {
  id: string;
  anulada?: boolean;
  items: ItemVenta[];
  total: number;
}
interface Socio {
  id: string;
  nombre: string;
  porcentaje: number;
}
interface Gasto {
  id: string;
  concepto?: string;
  categoria?: string;
  monto: number;
}
interface Compra {
  id: string;
  productoNombre?: string;
  total: number;
  anulada?: boolean;
}
interface Fiado {
  id: string;
  cliente: string;
  total: number;
  abonado: number;
  saldoPendiente?: number;
  estado: string;
}
interface EstadoBusqueda {
  productos?: Producto[];
  ventas?: Venta[];
  socios?: Socio[];
  gastos?: Gasto[];
  compras?: Compra[];
  fiados?: Fiado[];
  stockDe?: (pid: string) => number;
  formatMoney?: (v: unknown) => string;
}

const props = defineProps({
  abierto: Boolean,
  state: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['cerrar', 'ir']);

/** A-E3: reka-ui cierra con Escape/click fuera -> lo tratamos como cerrar. */
function onOpenChange(open: boolean) {
  if (!open) emit('cerrar');
}

const q = ref('');
// R4 P12: la búsqueda corre sobre la consulta con debounce (200 ms):
// sin él, cada pulsación reconstruía 6 búsquedas + 6 escaneos.
const qDebounced = refDebounced(q, 200);
const input = ref<HTMLInputElement | null>(null);

/** R3 P5: opción activa del listbox (-1 = ninguna). ↑/↓ la mueven.
 *  `teclaBusqueda` vive tras `resultados` (lo usa y eslint no permite
 *  usarlo antes de definirlo). */
const seleccionado = ref(-1);

interface ResultadoBusqueda {
  tipo: string;
  titulo: string;
  detalle: string;
  sec: string;
  refId: string;
}

/** A-P1: ir al resultado (clic o Enter/Espacio sobre la opción). */
function irResultado(r: ResultadoBusqueda) {
  emit('ir', r.sec, r.refId);
  q.value = '';
}

/** M10b (LOTE UX-1): "Ver todos en Inventario" lleva la consulta a
 *  Inventario: App.vue la aplica como búsqueda de productos (refId
 *  "busq:<texto>") en vez de navegar a ciegas. */
function verTodosEnInventario() {
  const texto = q.value.trim();
  emit('ir', 'inventario', texto ? 'busq:' + texto : '');
  q.value = '';
}

// MiniSearch se carga bajo demanda (code-splitting): el chunk no forma parte
// del arranque. Mientras carga, la búsqueda funciona por subcadena (el
// comportamiento difuso/fuzzy se suma en cuanto el módulo está listo).
type MiniSearchCtor = new (opts: {
  fields: string[];
  // R4 P1: los términos del índice se pliegan («café» → «cafe»).
  processTerm?: (term: string) => string;
}) => {
  addAll: (docs: unknown[]) => void;
  search: (q: string, opts: unknown) => { id: string }[];
};
const MSCtor = ref<MiniSearchCtor | null>(null);
/** W-P4: MiniSearch no cargó (la primera vez necesita internet). */
const avisoBusqueda = ref('');

function crearIndice(fields: string[]) {
  if (!MSCtor.value) return null;
  const ms = new MSCtor.value({ fields, processTerm: (term: string) => plegarAcentos(term) });
  return ms as unknown as { addAll: (docs: unknown[]) => void; search: (q: string, opts: unknown) => { id: string }[] };
}

const st = computed<EstadoBusqueda>(() => (props.state as EstadoBusqueda) || {});

// Opciones de búsqueda: prefijo ("coc" → "coca") + fuzzy ("cocacola" → "coca cola")
// R4 M1: multipalabra con AND («cafe molido» exige las dos, no una u otra).
// R4 P12: el prefijo solo desde 3 caracteres (con 2, el índice devuelve
// casi todo el catálogo en cada pulsación).
const OPCIONES = {
  fuzzy: 0.2,
  prefix: (term: string) => term.length >= 3,
  combineWith: 'AND' as const,
};

// ===== Índices MiniSearch (se reconstruyen solo cuando cambia la data) =====
const idxProductos = computed(() => {
  const ms = crearIndice(['nombre']);
  if (!ms) return null;
  ms.addAll(
    (st.value.productos || []).filter((p) => !p.archivado).map((p) => ({ id: p.id, nombre: String(p.nombre || '') }))
  );
  return ms;
});

const idxVentas = computed(() => {
  const ms = crearIndice(['nombres']);
  if (!ms) return null;
  ms.addAll(
    (st.value.ventas || [])
      .filter((v) => !v.anulada)
      .map((v) => ({ id: v.id, nombres: v.items.map((it) => String(it.nombre || '')).join(' ') }))
  );
  return ms;
});

const idxSocios = computed(() => {
  const ms = crearIndice(['nombre']);
  if (!ms) return null;
  ms.addAll((st.value.socios || []).map((s) => ({ id: s.id, nombre: String(s.nombre || '') })));
  return ms;
});

const idxGastos = computed(() => {
  const ms = crearIndice(['concepto', 'categoria']);
  if (!ms) return null;
  ms.addAll(
    (st.value.gastos || []).map((g) => ({
      id: g.id,
      concepto: String(g.concepto || ''),
      categoria: String(g.categoria || ''),
    }))
  );
  return ms;
});

// E16 (LOTE UX-1): la búsqueda global también indexa compras y fiados
// (antes solo productos, ventas, socios y gastos).
const idxCompras = computed(() => {
  const ms = crearIndice(['productoNombre']);
  if (!ms) return null;
  ms.addAll(
    (st.value.compras || [])
      .filter((c) => !c.anulada)
      .map((c) => ({ id: c.id, productoNombre: String(c.productoNombre || '') }))
  );
  return ms;
});

const idxFiados = computed(() => {
  const ms = crearIndice(['cliente']);
  if (!ms) return null;
  ms.addAll(
    (st.value.fiados || [])
      .filter((f) => f.estado === 'pendiente')
      .map((f) => ({ id: f.id, cliente: String(f.cliente || '') }))
  );
  return ms;
});

/** IDs que matchean por índice difuso O por subcadena (comportamiento previo).
 *  Sin índice (MiniSearch aún cargando) queda solo la subcadena.
 *  R4 P1: la consulta y los textos se pliegan («cafe» encuentra «Café»). */
function idsEncontrados(
  ms: { search: (q: string, opts: unknown) => { id: string }[] } | null,
  docs: { id: string; texto: string }[],
  query: string
): string[] {
  const qFold = plegarAcentos(query);
  const ids: string[] = ms ? ms.search(qFold, OPCIONES).map((r) => String(r.id)) : [];
  for (const d of docs) {
    if (contienePlegado(d.texto, qFold) && !ids.includes(d.id)) ids.push(d.id);
  }
  return ids;
}

const resultados = computed(() => {
  const query = plegarAcentos(qDebounced.value).trim();
  if (!query || query.length < 2) return [];
  const s = st.value;
  const out: { tipo: string; titulo: string; detalle: string; sec: string; refId: string }[] = [];

  idsEncontrados(
    idxProductos.value,
    (s.productos || []).filter((p) => !p.archivado).map((p) => ({ id: p.id, texto: String(p.nombre || '') })),
    query
  )
    .slice(0, 5)
    .forEach((id) => {
      const p = (s.productos || []).find((x) => x.id === id);
      if (!p) return;
      out.push({
        tipo: 'producto',
        titulo: p.nombre,
        detalle: 'Stock ' + (s.stockDe ? s.stockDe(p.id) : 0),
        sec: 'inventario',
        refId: p.id,
      });
    });

  idsEncontrados(
    idxVentas.value,
    (s.ventas || [])
      .filter((v) => !v.anulada)
      .map((v) => ({ id: v.id, texto: v.items.map((x) => String(x.nombre || '')).join(' ') })),
    query
  )
    .slice(0, 5)
    .forEach((id) => {
      const v = (s.ventas || []).find((x) => x.id === id);
      if (!v) return;
      out.push({
        tipo: 'venta',
        titulo: v.items
          .map((x) => x.nombre)
          .join(', ')
          .slice(0, 50),
        detalle: s.formatMoney ? s.formatMoney(v.total) : String(v.total),
        sec: 'ventas',
        refId: v.id,
      });
    });

  idsEncontrados(
    idxSocios.value,
    (s.socios || []).map((x) => ({ id: x.id, texto: String(x.nombre || '') })),
    query
  )
    .slice(0, 3)
    .forEach((id) => {
      const socio = (s.socios || []).find((x) => x.id === id);
      if (!socio) return;
      out.push({
        tipo: 'socio',
        titulo: socio.nombre,
        detalle: socio.porcentaje + '%',
        sec: 'caja',
        refId: socio.id,
      });
    });

  idsEncontrados(
    idxGastos.value,
    (s.gastos || []).map((g) => ({
      id: g.id,
      texto: String(g.concepto || '') + ' ' + String(g.categoria || ''),
    })),
    query
  )
    .slice(0, 3)
    .forEach((id) => {
      const g = (s.gastos || []).find((x) => x.id === id);
      if (!g) return;
      out.push({
        tipo: 'gasto',
        titulo: (g.categoria || '') + ': ' + (g.concepto || ''),
        detalle: s.formatMoney ? s.formatMoney(g.monto) : String(g.monto),
        sec: 'caja',
        refId: g.id,
      });
    });

  idsEncontrados(
    idxCompras.value,
    (s.compras || []).filter((c) => !c.anulada).map((c) => ({ id: c.id, texto: String(c.productoNombre || '') })),
    query
  )
    .slice(0, 3)
    .forEach((id) => {
      const c = (s.compras || []).find((x) => x.id === id);
      if (!c) return;
      out.push({
        tipo: 'compra',
        titulo: c.productoNombre || 'Compra',
        detalle: s.formatMoney ? s.formatMoney(c.total) : String(c.total),
        sec: 'compras',
        refId: c.id,
      });
    });

  idsEncontrados(
    idxFiados.value,
    (s.fiados || []).filter((f) => f.estado === 'pendiente').map((f) => ({ id: f.id, texto: String(f.cliente || '') })),
    query
  )
    .slice(0, 3)
    .forEach((id) => {
      const f = (s.fiados || []).find((x) => x.id === id);
      if (!f) return;
      const debe = f.saldoPendiente ?? f.total - f.abonado;
      out.push({
        tipo: 'fiado',
        titulo: f.cliente,
        detalle: 'Debe ' + (s.formatMoney ? s.formatMoney(debe) : String(debe)),
        sec: 'fiados',
        refId: f.id,
      });
    });
  return out;
});

/** R3 P5: flechas y Enter sobre el input de búsqueda. */
function teclaBusqueda(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (resultados.value.length === 0) return;
    seleccionado.value = Math.min(seleccionado.value + 1, resultados.value.length - 1);
    return;
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (resultados.value.length === 0) return;
    seleccionado.value = Math.max(seleccionado.value - 1, 0);
    return;
  }
  if (e.key === 'Enter' && seleccionado.value >= 0 && resultados.value[seleccionado.value]) {
    e.preventDefault();
    irResultado(resultados.value[seleccionado.value]);
  }
}

// Al cambiar la consulta, la selección vuelve al principio (o a ninguna).
watch(q, () => {
  seleccionado.value = -1;
});

watch(
  () => props.abierto,
  (v) => {
    if (v) {
      nextTick(() => input.value?.focus());
      // Cargar MiniSearch la primera vez que se abre la búsqueda
      if (!MSCtor.value) {
        import('minisearch')
          .then((m) => {
            MSCtor.value = m.default as unknown as MiniSearchCtor;
            avisoBusqueda.value = '';
          })
          .catch((e) => {
            // W-P4: el vendor no está en el precache y sin internet la
            // importación falla. Antes solo quedaba un console.warn y la
            // búsqueda perdía lo difuso sin decir por qué (queda la
            // subcadena, ver idsEncontrados): ahora se avisa. Al reabrir
            // se reintenta (MSCtor sigue en null).
            console.warn('minisearch', e);
            avisoBusqueda.value =
              'La búsqueda rápida necesita internet la primera vez: mientras tanto busca solo por coincidencia exacta. Conéctate una vez y después funciona sin internet.';
          });
      }
    }
  },
  { immediate: true }
);
</script>
