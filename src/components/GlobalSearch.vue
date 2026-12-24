<template>
  <!-- A-E3: dialogo reka-ui (trampa de foco, Escape y retorno de foco):
       antes era un div casero sin role ni teclado. -->
  <DialogRoot :open="abierto" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="modal no-print" />
      <DialogContent class="modal-box u-acb48b4e">
        <DialogTitle as="div" class="modal-title"><icon name="search" :size="20"></icon> Buscar</DialogTitle>
        <DialogDescription class="sr-only"
          >Busca productos, clientes, ventas, gastos, compras y fiados en toda la app.</DialogDescription
        >
        <input
          ref="input"
          v-model="q"
          type="text"
          placeholder="Producto, cliente, venta o gasto..."
          aria-label="Buscar en toda la app"
          autofocus
          autocorrect="on"
          autocapitalize="sentences"
          @keydown="teclaBusqueda"
        />
        <div v-if="avisoBusqueda" class="det u-67bc5cfe">
          {{ avisoBusqueda }}
        </div>
        <div v-if="!q" class="det u-edad9150">
          Escribe un producto, un cliente, una venta o un gasto. También busca en compras y fiados.
        </div>
        <!-- M10b (LOTE UX-1): con 1 carácter no se busca (el mínimo es 2);
           antes caía en "Sin resultados" y parecía que no había nada. -->
        <div v-else-if="q.trim().length < 2" class="det u-edad9150">Escribe al menos 2 caracteres para buscar</div>
        <div v-else-if="resultados.length === 0" class="empty u-499aa755">
          Sin resultados para «{{ q.trim() }}». Prueba con otra palabra o revisa la ortografía.
        </div>
        <div v-else>
          <!-- M10b (LOTE UX-1): conteo de resultados + atajo a Inventario. -->
          <div class="det u-bdd99069">{{ resultados.length }} {{ plural(resultados.length, 'resultado') }}</div>
          <!-- A-P1: listbox con opciones operables por teclado (antes solo
               @click): la opción lleva aria-selected (obligatorio en
               role="option") y Enter/Espacio navegan igual que el clic.
               R3 P5: ↑/↓ mueven la selección desde el input (teclaBusqueda)
               y aria-selected refleja la opción activa, no false fijo. -->
          <div class="u-93fb7553" role="listbox" aria-label="Resultados de búsqueda">
            <template v-for="grupo in grupos" :key="grupo.tipo">
              <div class="busqueda-grupo" role="presentation">{{ grupo.etiqueta }} · {{ grupo.items.length }}</div>
              <div
                v-for="{ r, i } in grupo.items"
                :key="r.tipo + '-' + r.refId"
                class="drop-item"
                :class="{ seleccionado: i === seleccionado }"
                role="option"
                tabindex="0"
                :aria-selected="i === seleccionado"
                :aria-label="r.titulo + ' · ' + etiquetaTipo(r.tipo) + ' · ' + r.detalle"
                @click="irResultado(r)"
                @keydown="teclaActiva($event, () => irResultado(r))"
              >
                <div class="u-8b4ab7f0">
                  <div class="texto-09 u-5db75d4d">{{ r.titulo }}</div>
                  <div class="det u-cad27741">{{ r.detalle }}</div>
                </div>
                <span class="badge arch">{{ etiquetaTipo(r.tipo) }}</span>
              </div>
            </template>
          </div>
          <button class="link-btn u-3860e58b" @click="verTodosEnInventario">Ver todos en Inventario</button>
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
import { prepararIndice, buscarEnIndice } from '../utils/buscarProductos';
import { estadoFiadoDe, saldoPendienteDe } from '../types';

defineOptions({ name: 'GlobalSearch' });

interface ItemVenta {
  nombre: string;
}
interface Producto {
  id: string;
  nombre: string;
  codigo?: string;
  precio?: number | string;
  unidad?: string;
  archivado?: boolean;
}
interface Cliente {
  id: string;
  nombre: string;
  telefono?: string;
  notas?: string;
}
interface Venta {
  id: string;
  fecha?: string;
  anulada?: boolean;
  metodoPago?: string;
  vendedor?: string;
  items: ItemVenta[];
  total: number;
}
interface Gasto {
  id: string;
  fecha?: string;
  concepto?: string;
  categoria?: string;
  nota?: string;
  monto: number;
}
interface Compra {
  id: string;
  fecha?: string;
  productoNombre?: string;
  total: number;
  anulada?: boolean;
}
interface Fiado {
  id: string;
  cliente: string;
  clienteId?: string | null;
  fechaVenta?: string;
  total: number;
  abonado: number;
  saldoPendiente?: number;
  estado: string;
  abonos?: { monto: number }[];
}
interface EstadoBusqueda {
  productos?: Producto[];
  clientes?: Cliente[];
  ventas?: Venta[];
  gastos?: Gasto[];
  compras?: Compra[];
  fiados?: Fiado[];
  stockDe?: (pid: string) => number;
  saldoClienteDe?: (id: string) => number;
  formatMoney?: (v: unknown) => string;
}

/** Etiqueta visible de cada tipo de resultado (insignia y grupo). */
const ETIQUETAS_TIPO: Record<string, string> = {
  producto: 'Producto',
  cliente: 'Cliente',
  venta: 'Venta',
  gasto: 'Gasto',
  compra: 'Compra',
  fiado: 'Fiado',
};
const ETIQUETAS_GRUPO: Record<string, string> = {
  producto: 'Productos',
  cliente: 'Clientes',
  venta: 'Ventas',
  gasto: 'Gastos',
  compra: 'Compras',
  fiado: 'Fiados pendientes',
};
function etiquetaTipo(tipo: string): string {
  return ETIQUETAS_TIPO[tipo] || tipo;
}

/** Fecha corta dd/mm/aaaa desde el ISO guardado, sin mover el día por zona horaria. */
function fechaCorta(iso?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
}

/** Texto de fecha buscable: «2026-12-24» y «24/12/2026» encuentran lo mismo. */
function textoFecha(iso?: string): string {
  const corta = fechaCorta(iso);
  return corta ? String(iso).slice(0, 10) + ' ' + corta : '';
}

const ETIQUETAS_PAGO: Record<string, string> = {
  efectivo: 'Efectivo',
  fiado: 'Fiado',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
};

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
// Frente 14: los productos se buscan con la regla única (nombre +
// código, número+unidad, orden por exactitud), igual que en Ventas;
// MiniSearch se queda para ventas/gastos/compras/fiados. Así
// «aceite 1l» da lo mismo aquí que en el diario y no depende de que
// el chunk de MiniSearch haya cargado.
const idxProductos = computed(() => prepararIndice(st.value.productos || []));

// Clientes del directorio (deben o han debido): por nombre, teléfono
// o notas. Antes solo salía el fiado pendiente con ese nombre: un
// cliente que ya pagó, o buscado por su teléfono, no aparecía.
const idxClientes = computed(() => {
  const ms = crearIndice(['nombre', 'telefono', 'notas']);
  if (!ms) return null;
  ms.addAll(
    (st.value.clientes || []).map((c) => ({
      id: c.id,
      nombre: String(c.nombre || ''),
      telefono: String(c.telefono || ''),
      notas: String(c.notas || ''),
    }))
  );
  return ms;
});

function textoVenta(v: Venta): string {
  return [
    v.items.map((it) => String(it.nombre || '')).join(' '),
    textoFecha(v.fecha),
    ETIQUETAS_PAGO[String(v.metodoPago || '')] || '',
    String(v.vendedor || ''),
  ]
    .filter(Boolean)
    .join(' ');
}

const idxVentas = computed(() => {
  const ms = crearIndice(['nombres']);
  if (!ms) return null;
  ms.addAll((st.value.ventas || []).filter((v) => !v.anulada).map((v) => ({ id: v.id, nombres: textoVenta(v) })));
  return ms;
});

function textoGasto(g: Gasto): string {
  return [String(g.concepto || ''), String(g.categoria || ''), String(g.nota || ''), textoFecha(g.fecha)]
    .filter(Boolean)
    .join(' ');
}

const idxGastos = computed(() => {
  const ms = crearIndice(['texto']);
  if (!ms) return null;
  ms.addAll((st.value.gastos || []).map((g) => ({ id: g.id, texto: textoGasto(g) })));
  return ms;
});

// E16 (LOTE UX-1): la búsqueda global también indexa compras y fiados.
const idxCompras = computed(() => {
  const ms = crearIndice(['productoNombre']);
  if (!ms) return null;
  ms.addAll(
    (st.value.compras || [])
      .filter((c) => !c.anulada)
      .map((c) => ({
        id: c.id,
        productoNombre: String(c.productoNombre || '') + ' ' + textoFecha(c.fecha),
      }))
  );
  return ms;
});

const idxFiados = computed(() => {
  const ms = crearIndice(['cliente']);
  if (!ms) return null;
  ms.addAll(
    (st.value.fiados || [])
      .filter((f) => estadoFiadoDe(f) === 'pendiente')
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
  const dinero = (v: unknown) => (s.formatMoney ? s.formatMoney(v) : String(v));
  const out: ResultadoBusqueda[] = [];

  buscarEnIndice(idxProductos.value, qDebounced.value, { limite: 5 }).resultados.forEach((p) => {
    const stock = s.stockDe ? s.stockDe(p.id) : 0;
    const partes = [
      p.precio !== undefined && p.precio !== '' ? dinero(p.precio) + (p.unidad ? ' / ' + p.unidad : '') : '',
      stock > 0 ? 'Stock ' + stock : 'Sin stock',
      p.codigo ? 'Código ' + p.codigo : '',
    ].filter(Boolean);
    out.push({
      tipo: 'producto',
      titulo: p.nombre,
      detalle: partes.join(' · '),
      sec: 'inventario',
      refId: p.id,
    });
  });

  idsEncontrados(
    idxClientes.value,
    (s.clientes || []).map((c) => ({
      id: c.id,
      // El teléfono también sin espacios: «58154333» lo encuentra
      // aunque se guardó «5815 4333».
      texto:
        String(c.nombre || '') +
        ' ' +
        String(c.telefono || '') +
        ' ' +
        String(c.telefono || '').replace(/\D/g, '') +
        ' ' +
        String(c.notas || ''),
    })),
    query
  )
    .slice(0, 5)
    .forEach((id) => {
      const c = (s.clientes || []).find((x) => x.id === id);
      if (!c) return;
      const debe = s.saldoClienteDe ? s.saldoClienteDe(c.id) : 0;
      const partes = [debe > 0 ? 'Debe ' + dinero(debe) : 'Sin deuda', c.telefono ? String(c.telefono) : ''].filter(
        Boolean
      );
      out.push({
        tipo: 'cliente',
        titulo: c.nombre,
        detalle: partes.join(' · '),
        sec: 'clientes',
        // App.vue lo traduce a la ficha /clientes/:id.
        refId: 'cliente:' + c.id,
      });
    });

  idsEncontrados(
    idxVentas.value,
    (s.ventas || []).filter((v) => !v.anulada).map((v) => ({ id: v.id, texto: textoVenta(v) })),
    query
  )
    .slice(0, 5)
    .forEach((id) => {
      const v = (s.ventas || []).find((x) => x.id === id);
      if (!v) return;
      const partes = [dinero(v.total), fechaCorta(v.fecha), ETIQUETAS_PAGO[String(v.metodoPago || '')] || ''].filter(
        Boolean
      );
      out.push({
        tipo: 'venta',
        titulo: v.items
          .map((x) => x.nombre)
          .join(', ')
          .slice(0, 50),
        detalle: partes.join(' · '),
        sec: 'ventas',
        refId: v.id,
      });
    });

  idsEncontrados(
    idxGastos.value,
    (s.gastos || []).map((g) => ({ id: g.id, texto: textoGasto(g) })),
    query
  )
    .slice(0, 3)
    .forEach((id) => {
      const g = (s.gastos || []).find((x) => x.id === id);
      if (!g) return;
      const titulo = [g.categoria, g.concepto].filter(Boolean).join(': ') || 'Gasto';
      out.push({
        tipo: 'gasto',
        titulo,
        detalle: [dinero(g.monto), fechaCorta(g.fecha)].filter(Boolean).join(' · '),
        sec: 'caja',
        refId: g.id,
      });
    });

  idsEncontrados(
    idxCompras.value,
    (s.compras || [])
      .filter((c) => !c.anulada)
      .map((c) => ({ id: c.id, texto: String(c.productoNombre || '') + ' ' + textoFecha(c.fecha) })),
    query
  )
    .slice(0, 3)
    .forEach((id) => {
      const c = (s.compras || []).find((x) => x.id === id);
      if (!c) return;
      out.push({
        tipo: 'compra',
        titulo: c.productoNombre || 'Compra',
        detalle: [dinero(c.total), fechaCorta(c.fecha)].filter(Boolean).join(' · '),
        sec: 'compras',
        refId: c.id,
      });
    });

  idsEncontrados(
    idxFiados.value,
    (s.fiados || [])
      .filter((f) => estadoFiadoDe(f) === 'pendiente')
      .map((f) => ({ id: f.id, texto: String(f.cliente || '') })),
    query
  )
    .slice(0, 3)
    .forEach((id) => {
      const f = (s.fiados || []).find((x) => x.id === id);
      if (!f) return;
      const debe = saldoPendienteDe(f);
      const fecha = fechaCorta(f.fechaVenta);
      out.push({
        tipo: 'fiado',
        titulo: f.cliente,
        detalle: 'Debe ' + dinero(debe) + (fecha ? ' · Venta del ' + fecha : ''),
        sec: 'fiados',
        refId: f.id,
      });
    });
  return out;
});

/**
 * Resultados agrupados por tipo para pintar los encabezados de grupo.
 * El índice plano `i` se conserva: es el que mandan ↑/↓ y Enter.
 */
const grupos = computed(() => {
  const orden = ['producto', 'cliente', 'venta', 'gasto', 'compra', 'fiado'];
  return orden
    .map((tipo) => ({
      tipo,
      etiqueta: ETIQUETAS_GRUPO[tipo] || tipo,
      items: resultados.value.map((r, i) => ({ r, i })).filter(({ r }) => r.tipo === tipo),
    }))
    .filter((g) => g.items.length > 0);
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
  const elegido = seleccionado.value >= 0 ? resultados.value[seleccionado.value] : undefined;
  if (e.key === 'Enter' && elegido) {
    e.preventDefault();
    irResultado(elegido);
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

<style scoped>
/* Encabezado de grupo de resultados: separa productos, clientes,
   ventas y gastos sin robar altura a las filas tocables. */
.busqueda-grupo {
  padding: 0.65rem 0.95rem 0.3rem;
  font-size: 0.75rem;
  font-weight: 800;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--mut);
  background: var(--card-2);
  border-bottom: 1px solid var(--brd);
}
</style>
