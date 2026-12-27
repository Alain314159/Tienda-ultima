<template>
  <section v-if="sec === 'clientes'" class="fade-up">
    <!-- FICHA DE UN CLIENTE -->
    <template v-if="seleccionado">
      <div class="card">
        <button class="link-btn" @click="volverLista">← Volver a clientes</button>
        <h2 class="card-title u-fc215b96">
          <icon name="users" :size="18" :color="'var(--mut)'"></icon> {{ seleccionado.nombre }}
        </h2>
        <div class="det u-4d1411da">
          Debe ahora:
          <b :class="clientesStore.saldoDe(seleccionado.id) > 0 ? 'neg' : 'pos'">{{
            fmt(clientesStore.saldoDe(seleccionado.id))
          }}</b>
          · {{ fiadosCliente.length }} {{ plural(fiadosCliente.length, 'fiado') }} en total
        </div>
        <div class="u-4d1411da">
          <label class="u-4f571e53" for="cliente-telefono">Teléfono (opcional)</label>
          <input
            class="u-16000cc0"
            id="cliente-telefono"
            v-model="edicion.telefono"
            type="tel"
            maxlength="30"
            placeholder="Teléfono"
            autocomplete="tel"
          />
        </div>
        <div class="u-4d1411da">
          <label class="u-4f571e53" for="cliente-notas">Notas (opcional)</label>
          <textarea
            class="u-16000cc0"
            id="cliente-notas"
            v-model="edicion.notas"
            maxlength="500"
            rows="3"
            placeholder="Notas internas: cómo paga, dónde vive, qué acordaron…"
            autocorrect="on"
            autocapitalize="sentences"
          ></textarea>
          <p class="u-3e0d30a7">Solo para ti: no sale en recibos ni en recordatorios.</p>
        </div>
        <div class="u-4d1411da">
          <label class="u-4f571e53" for="cliente-limite">Límite de crédito (opcional)</label>
          <input
            class="u-16000cc0"
            id="cliente-limite"
            v-model="edicion.limiteCredito"
            type="text"
            inputmode="decimal"
            maxlength="12"
            placeholder="Vacío = sin límite"
            autocomplete="off"
          />
          <p class="u-3e0d30a7">
            Tope de lo que puede deber en fiados. Si una venta fiada lo supera, la app avisa y
            {{ CUENTAS_EMPLEADOS_ACTIVO ? 'el jefe decide' : 'tú decides' }} si la permite: nunca bloquea sin salida
            (puedes permitirla, cobrarla en efectivo o fiar solo una parte).
          </p>
          <p v-if="seleccionado.limiteCredito" class="u-3e0d30a7" data-estado-limite>
            <template v-if="estadoLimiteSeleccionado.estado === 'excedido'">
              Ya supera su límite de {{ fmt(seleccionado.limiteCredito) }} por
              {{ fmt(Math.abs(estadoLimiteSeleccionado.margen)) }}. La próxima venta fiada pedirá tu confirmación.
            </template>
            <template v-else-if="estadoLimiteSeleccionado.estado === 'cerca'">
              Está cerca de su límite de {{ fmt(seleccionado.limiteCredito) }}: le quedan
              {{ fmt(estadoLimiteSeleccionado.margen) }} de margen.
            </template>
            <template v-else>
              Límite {{ fmt(seleccionado.limiteCredito) }} · margen disponible
              {{ fmt(estadoLimiteSeleccionado.margen) }}.
            </template>
          </p>
        </div>
        <button class="btn ok" :disabled="guardandoEdicion" @click="guardarEdicion">
          {{ guardandoEdicion ? 'Guardando…' : 'Guardar datos' }}
        </button>
        <HistorialCambiosRegistro tabla="clientes" :registro-id="seleccionado.id" />
        <button v-if="pendientesCliente >= 2" class="btn ok" @click="clienteAbonoTotal = seleccionado">
          Abonar a la deuda total ({{ fmt(clientesStore.saldoDe(seleccionado.id)) }})
        </button>
        <!-- Recordatorio de cobro compartible: con teléfono abre su
             chat; sin teléfono, el selector del sistema deja elegir el
             contacto. Nada se envía solo. -->
        <div class="grid2">
          <button
            class="btn ghost"
            :disabled="clientesStore.saldoDe(seleccionado.id) <= 0"
            :title="
              clientesStore.saldoDe(seleccionado.id) <= 0
                ? 'El cliente no debe nada ahora'
                : seleccionado.telefono
                  ? 'Recordar por WhatsApp'
                  : 'Sin teléfono en la ficha: elige el contacto al compartir'
            "
            @click="recordarClientePorWhatsApp"
          >
            <icon name="share" :size="16"></icon> Recordar por WhatsApp
          </button>
          <button
            class="btn ghost"
            :disabled="clientesStore.saldoDe(seleccionado.id) <= 0"
            @click="copiarRecordatorioCliente"
          >
            Copiar recordatorio
          </button>
        </div>
      </div>

      <div class="card">
        <h2 class="card-title"><icon name="list" :size="18" :color="'var(--mut)'"></icon> Historial de fiados</h2>
        <div v-if="fiadosCliente.length === 0" class="empty">Sin fiados registrados</div>
        <div v-for="f in fiadosClienteMostrados" :key="f.id" class="item item-fiado-hist">
          <div class="info u-634a28be">
            <div class="nm">
              Venta {{ fmtFH(f.fechaVenta) }} · Total {{ fmt(f.total) }} · Abonado {{ fmt(abonadoDe(f)) }} ·
              <b v-if="saldoPendienteDe(f) > 0" class="neg">Debe {{ fmt(saldoPendienteDe(f)) }}</b>
              <span v-else class="pos">Pagado</span>
            </div>
            <div v-if="f.fechaVencimiento" class="det">
              Vence el {{ fmtFechaCorta(f.fechaVencimiento) }}
              <b v-if="esFiadoVencido(f)" class="neg"> · VENCIDO</b>
            </div>
            <div v-else-if="saldoPendienteDe(f) > 0" class="det">
              Sin fecha de vencimiento
              <b
                v-if="
                  configStore.cfg.diasAvisoFiadoSinVencimiento > 0 &&
                  diasSinVencimientoDe(f) >= configStore.cfg.diasAvisoFiadoSinVencimiento
                "
                class="neg"
              >
                · desde hace {{ diasSinVencimientoDe(f) }} días</b
              >
            </div>
            <div v-if="f.prorrogas && f.prorrogas.length" class="det">
              Vencimiento prorrogado {{ f.prorrogas.length }} {{ plural(f.prorrogas.length, 'vez', 'veces') }}
            </div>
            <ListaAbonosFiado :fiado="f" :permitir-corregir="!esVarianteEmpleado" @corregido="trasAbono" />
          </div>
          <!-- Oleada 2: abonar/saldar desde la ficha, sin salir a Fiados. -->
          <div class="hist-acciones" v-if="saldoPendienteDe(f) > 0">
            <button
              class="hist-icon-btn"
              title="Abonar"
              :aria-label="'Abonar al fiado de ' + f.cliente"
              @click="fiadoAbono = f"
            >
              <icon name="dollar" :size="18"></icon>
            </button>
            <button
              class="hist-icon-btn"
              title="Saldar"
              :aria-label="'Saldar el fiado de ' + f.cliente + ' por ' + fmt(saldoPendienteDe(f))"
              :disabled="saldandoId === f.id"
              @click="saldar(f)"
            >
              <icon name="check" :size="18"></icon>
            </button>
            <button
              v-if="!esVarianteEmpleado"
              class="hist-icon-btn"
              :title="f.fechaVencimiento ? 'Prorrogar' : 'Poner fecha'"
              :aria-label="
                (f.fechaVencimiento ? 'Prorrogar el vencimiento' : 'Poner fecha de vencimiento') +
                ' del fiado de ' +
                f.cliente
              "
              @click="fiadoProrroga = f"
            >
              <icon name="calendar-clock" :size="18"></icon>
            </button>
          </div>
        </div>
        <div v-if="fiadosClienteHayMas" class="hist-mas">
          <button class="link-btn" @click="pagFiadosCliente.mostrarMas()">
            {{ pagFiadosCliente.etiquetaMostrarMas(fiadosClienteRestantes) }}
          </button>
        </div>
      </div>
      <AbonoFiadoModal :fiado="fiadoAbono" @cerrar="fiadoAbono = null" @registrado="trasAbono" />
      <AbonoDeudaTotalModal :cliente="clienteAbonoTotal" @cerrar="clienteAbonoTotal = null" @registrado="trasAbono" />
      <ProrrogarFiadoModal :fiado="fiadoProrroga" @cerrar="fiadoProrroga = null" @registrado="trasAbono" />
    </template>

    <!-- LISTA DE CLIENTES -->
    <template v-else>
      <div class="balance">
        <div class="lbl"><icon name="users" :size="14" color="#fff"></icon> Total por cobrar a clientes</div>
        <div class="val">{{ fmt(clientesStore.totalPorCobrarClientes) }}</div>
        <div class="sub">
          {{ clientesStore.deudores.length }} {{ plural(clientesStore.deudores.length, 'deudor', 'deudores') }} ·
          {{ clientesStore.clientes.length }} {{ plural(clientesStore.clientes.length, 'cliente') }} en total
        </div>
      </div>

      <div class="card">
        <h2 class="card-title"><icon name="search" :size="18" :color="'var(--mut)'"></icon> Buscar cliente</h2>
        <div class="search">
          <label class="sr-only" for="busq-cliente">Buscar cliente por nombre</label>
          <input
            id="busq-cliente"
            v-model="busq"
            type="text"
            placeholder="Buscar por nombre, teléfono o notas..."
            autocorrect="on"
            autocapitalize="words"
          />
        </div>
        <button type="button" class="btn pri" :aria-expanded="nuevoAbierto" @click="nuevoAbierto = !nuevoAbierto">
          <icon name="plus" :size="16" color="#fff"></icon> Nuevo cliente
        </button>
        <div v-if="nuevoAbierto">
          <label class="fld-label" for="nuevo-cliente-nombre">Nombre</label>
          <input
            id="nuevo-cliente-nombre"
            v-model="nuevo.nombre"
            type="text"
            maxlength="80"
            placeholder="Nombre"
            autocomplete="off"
            autocorrect="on"
            autocapitalize="words"
          />
          <label class="fld-label" for="nuevo-cliente-telefono">Teléfono (opcional)</label>
          <input
            id="nuevo-cliente-telefono"
            v-model="nuevo.telefono"
            type="tel"
            maxlength="30"
            placeholder="Teléfono"
            autocomplete="tel"
          />
          <label class="fld-label" for="nuevo-cliente-notas">Notas (opcional)</label>
          <input
            id="nuevo-cliente-notas"
            v-model="nuevo.notas"
            type="text"
            maxlength="500"
            placeholder="Notas"
            autocomplete="off"
            autocorrect="on"
            autocapitalize="sentences"
          />
          <button type="button" class="btn ok" :disabled="creando || !nuevo.nombre.trim()" @click="crearManual">
            {{ creando ? 'Guardando…' : 'Guardar cliente' }}
          </button>
        </div>
      </div>

      <!-- PROPUESTA DE UNIÓN (oleada 2): nombres que solo difieren en
           una tilde. No se unen solos (podrían ser dos personas): se
           muestran con sus deudas y Alain confirma. La unión se puede
           deshacer desde aquí mismo. -->
      <div v-if="clientesStore.propuestasFusion.length || clientesStore.ultimaFusionDeshacible" class="card">
        <h2 class="card-title"><icon name="users" :size="18" :color="'var(--mut)'"></icon> ¿Es la misma persona?</h2>
        <div v-for="p in clientesStore.propuestasFusion" :key="p.clave" class="item">
          <div class="info u-634a28be">
            <div class="nm">{{ p.clientes.map((c) => c.nombre).join(' · ') }}</div>
            <div class="det">
              <span v-for="(c, i) in p.clientes" :key="c.id">
                <span v-if="i > 0"> · </span>{{ c.nombre }} debe {{ fmt(clientesStore.saldoDe(c.id)) }}
              </span>
              · juntas deberían {{ fmt(p.clientes.reduce((s, c) => s + clientesStore.saldoDe(c.id), 0)) }}
            </div>
            <div class="det">Solo difieren en una tilde. Si es la misma persona, únelas; si son dos, déjalas así.</div>
          </div>
          <div class="u-3c03a7ed">
            <button class="link-btn" :disabled="uniendo" @click="confirmarUnion(p.clientes)">Unir</button>
          </div>
        </div>
        <button
          v-if="clientesStore.ultimaFusionDeshacible"
          class="btn ghost"
          :disabled="uniendo"
          @click="deshacerUnion"
        >
          Deshacer la última unión (cada cliente vuelve a ser aparte, con sus fiados)
        </button>
      </div>

      <!-- DEBEN AHORA -->
      <div class="card">
        <h2 class="card-title">
          <icon name="alert" :size="18" color="var(--bad-d)"></icon> Deben ahora ({{ deudoresFiltrados.length }})
        </h2>
        <div v-if="deudoresFiltrados.length === 0" class="empty">Nadie debe ahora</div>
        <!-- R3 E1: la fila es operable por teclado (role + tabindex +
             teclaActiva), como en Inventario/Ventas: antes solo @click. -->
        <div
          v-for="c in deudoresMostrados"
          :key="c.id"
          class="item u-74fa97c2"
          role="button"
          tabindex="0"
          :aria-label="'Ver ficha de ' + c.nombre"
          @click="abrirFicha(c.id)"
          @keydown="teclaActiva($event, () => abrirFicha(c.id))"
        >
          <div class="info u-634a28be">
            <div class="nm">{{ c.nombre }}</div>
            <div class="det">
              Debe <b class="neg">{{ fmt(clientesStore.saldoDe(c.id)) }}</b>
              <span v-if="c.telefono"> · {{ c.telefono }}</span>
            </div>
            <div v-if="c.notas" class="det">{{ c.notas }}</div>
            <div v-if="c.limiteCredito && estadoLimiteDe(c).estado !== 'con-margen'" class="det">
              <b class="neg" v-if="estadoLimiteDe(c).estado === 'excedido'">
                Supera su límite de {{ fmt(c.limiteCredito) }}
              </b>
              <span v-else
                >Cerca de su límite de {{ fmt(c.limiteCredito) }} (margen {{ fmt(estadoLimiteDe(c).margen) }})</span
              >
            </div>
          </div>
          <span class="link-btn">Ver ficha →</span>
        </div>
        <div v-if="deudoresHayMas" class="hist-mas">
          <button class="link-btn" @click="pagDeudores.mostrarMas()">
            {{ pagDeudores.etiquetaMostrarMas(deudoresRestantes) }}
          </button>
        </div>
      </div>

      <!-- YA NO DEBEN -->
      <div v-if="sinDeudaFiltrados.length" class="card">
        <h2 class="card-title">
          <icon name="check" :size="18" :color="'var(--mut)'"></icon> Ya no deben ({{ sinDeudaFiltrados.length }})
        </h2>
        <div
          v-for="c in sinDeudaMostrados"
          :key="c.id"
          class="item u-74fa97c2"
          role="button"
          tabindex="0"
          :aria-label="'Ver ficha de ' + c.nombre"
          @click="abrirFicha(c.id)"
          @keydown="teclaActiva($event, () => abrirFicha(c.id))"
        >
          <div class="info u-634a28be">
            <div class="nm">{{ c.nombre }}</div>
            <div class="det">
              <span class="pos">Al día</span>
              <span v-if="c.telefono"> · {{ c.telefono }}</span>
            </div>
            <div v-if="c.notas" class="det">{{ c.notas }}</div>
          </div>
          <span class="link-btn">Ver ficha →</span>
        </div>
        <div v-if="sinDeudaHayMas" class="hist-mas">
          <button class="link-btn" @click="pagSinDeuda.mostrarMas()">
            {{ pagSinDeuda.etiquetaMostrarMas(sinDeudaRestantes) }}
          </button>
        </div>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { useRoute, useRouter } from 'vue-router';
import { nDinero } from '../utils/numero';
import { fmt, fmtFH } from '../utils/formato';
import { generarTextoRecordatorioCliente } from '../utils/whatsapp';
import type { Cliente, Fiado } from '../types';
import { abonadoDe, estadoFiadoDe } from '../types';
import { useClientesStore, estadoLimiteCredito } from '../stores/useClientesStore';
import HistorialCambiosRegistro from '../components/HistorialCambiosRegistro.vue';
import { useUIStore } from '../stores/useUIStore';
import { useFiadosStore, saldoPendienteDe, esFiadoVencido, diasSinVencimientoDe } from '../stores/useFiadosStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useCompartir } from '../composables/useCompartir';
import AbonoFiadoModal from '../components/AbonoFiadoModal.vue';
import AbonoDeudaTotalModal from '../components/AbonoDeudaTotalModal.vue';
import ProrrogarFiadoModal from '../components/ProrrogarFiadoModal.vue';
import ListaAbonosFiado from '../components/ListaAbonosFiado.vue';
import { useSaldarFiado } from '../composables/useSaldarFiado';
import { usePaginacion } from '../composables/usePaginacion';
import { teclaActiva } from '../utils/teclado';
import { plural, contienePlegado, plegarAcentos } from '../utils/texto';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';
import { genId } from '../utils/id';

const clientesStore = useClientesStore();
const ui = useUIStore();
const fiadosStore = useFiadosStore();
const configStore = useConfigStore();
const { compartirRecordatorioCobro, copiarRecordatorioCobro } = useCompartir();
const { saldarConDeshacer } = useSaldarFiado();
const route = useRoute();
const router = useRouter();

// R3 P13: la ruta /clientes/:id pasa el id como prop (props:true);
// si se monta sin router (tests), el prop manda y route.params es el respaldo.
const props = defineProps({
  id: { type: String, default: '' },
  // Variante empleado (como en Fiados): corregir abonos es del
  // dueño; en esa variante la lista no ofrece «Corregir».
  varianteEmpleado: { type: Boolean, default: false },
});
const esVarianteEmpleado = computed(
  () => CUENTAS_EMPLEADOS_ACTIVO && (props.varianteEmpleado || !!configStore.cfg.modoEmpleado)
);
const idActual = computed(() => props.id || (typeof route.params.id === 'string' ? route.params.id : ''));

const sec = 'clientes';
// Carga perezosa (4.8): `clientes` y `fiados` no se cargan al arrancar;
// la vista asegura las dos al entrar (los saldos se calculan de los fiados).
onMounted(async () => {
  await Promise.all([clientesStore.asegurarClientes(), fiadosStore.asegurarFiados()]);
  await clientesStore.actualizarSaldos();
  await cargarFichaDesdeRuta();
});

// ===== BÚSQUEDA (local a la vista) =====
const busq = ref('');
const nuevoAbierto = ref(false);
const creando = ref(false);
const nuevo = ref({ nombre: '', telefono: '', notas: '' });
async function crearManual() {
  creando.value = true;
  try {
    const c = await clientesStore.crearCliente(nuevo.value.nombre, nuevo.value.telefono, nuevo.value.notas);
    nuevo.value = { nombre: '', telefono: '', notas: '' };
    nuevoAbierto.value = false;
    toastMsg('Cliente guardado: ' + c.nombre, TOAST.OK);
    abrirFicha(c.id);
  } catch (e) {
    toastMsg(mensajeErrorClaro(e, 'No se pudo guardar el cliente'), TOAST.BAD);
  } finally {
    creando.value = false;
  }
}
const deudoresFiltrados = computed(() => filtrar(clientesStore.deudores));
const sinDeudaFiltrados = computed(() => filtrar(clientesStore.sinDeuda));
// SIMPLIFICAR 16 (2026-12-22): paginación 20/pág + «Mostrar más»
// (usePaginacion, mismo patrón que Fiados/Inventario) en las listas
// que crecen sin tope. Al buscar se vuelve a la primera página.
const pagDeudores = usePaginacion();
const deudoresMostrados = computed(() => pagDeudores.itemsMostrados(deudoresFiltrados.value));
const deudoresHayMas = computed(() => pagDeudores.hayMas(deudoresFiltrados.value));
const deudoresRestantes = computed(() => pagDeudores.restantes(deudoresFiltrados.value));
const pagSinDeuda = usePaginacion();
const sinDeudaMostrados = computed(() => pagSinDeuda.itemsMostrados(sinDeudaFiltrados.value));
const sinDeudaHayMas = computed(() => pagSinDeuda.hayMas(sinDeudaFiltrados.value));
const sinDeudaRestantes = computed(() => pagSinDeuda.restantes(sinDeudaFiltrados.value));
watch(busq, () => {
  pagDeudores.reset();
  pagSinDeuda.reset();
});
function filtrar(lista: Cliente[]): Cliente[] {
  // R4 P1: la búsqueda pliega acentos («cafe» encuentra «Café»).
  const q = plegarAcentos(busq.value).trim();
  if (!q) return lista;
  return lista.filter(
    (c) => contienePlegado(c.nombre, q) || contienePlegado(c.telefono || '', q) || contienePlegado(c.notas || '', q)
  );
}

/** Fecha corta dd/mm/aaaa a partir de ISO o YYYY-MM-DD. */
function fmtFechaCorta(fecha?: string | null): string {
  if (!fecha) return '';
  const d = new Date(fecha.length === 10 ? fecha + 'T00:00:00' : fecha);
  if (isNaN(d.getTime())) return fecha;
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// ===== FICHA DE CLIENTE =====
const seleccionado = ref<Cliente | null>(null);
const fiadosCliente = ref<Fiado[]>([]);
// SIMPLIFICAR 16: historial de fiados de la ficha paginado igual;
// al cambiar de cliente se vuelve a la primera página.
const pagFiadosCliente = usePaginacion();
const fiadosClienteMostrados = computed(() => pagFiadosCliente.itemsMostrados(fiadosCliente.value));
const fiadosClienteHayMas = computed(() => pagFiadosCliente.hayMas(fiadosCliente.value));
const fiadosClienteRestantes = computed(() => pagFiadosCliente.restantes(fiadosCliente.value));
watch(idActual, () => pagFiadosCliente.reset());
const edicion = ref({ telefono: '', notas: '', limiteCredito: '' });
const estadoLimiteSeleccionado = computed(() =>
  seleccionado.value
    ? estadoLimiteCredito(clientesStore.saldoDe(seleccionado.value.id), seleccionado.value.limiteCredito)
    : { estado: 'sin-limite' as const, margen: 0 }
);
function estadoLimiteDe(c: Cliente) {
  return estadoLimiteCredito(clientesStore.saldoDe(c.id), c.limiteCredito);
}
const guardandoEdicion = ref(false);

async function cargarFichaDesdeRuta() {
  const id = idActual.value;
  if (!id) {
    seleccionado.value = null;
    fiadosCliente.value = [];
    return;
  }
  const c = clientesStore.clientePorId(id);
  if (!c) {
    // El cliente puede no estar cargado aún (o no existir): no inventar
    // ficha, volver a la lista.
    seleccionado.value = null;
    fiadosCliente.value = [];
    return;
  }
  seleccionado.value = c;
  edicion.value = {
    telefono: c.telefono || '',
    notas: c.notas || '',
    limiteCredito: c.limiteCredito ? String(c.limiteCredito) : '',
  };
  fiadosCliente.value = await clientesStore.fiadosDeCliente(id);
}

watch(idActual, () => void cargarFichaDesdeRuta());

function abrirFicha(id: string) {
  void router.push({ name: 'clientes-detalle', params: { id } });
}

function volverLista() {
  void router.push({ name: 'clientes' });
}

// ===== ABONAR / SALDAR DESDE LA FICHA (oleada 2) =====
const fiadoAbono = ref<Fiado | null>(null);
const clienteAbonoTotal = ref<Cliente | null>(null);
const fiadoProrroga = ref<Fiado | null>(null);
/** Fiados pendientes del cliente: con 2 o más, abonar a la deuda total reparte. */
const pendientesCliente = computed(
  () => fiadosCliente.value.filter((f) => estadoFiadoDe(f) === 'pendiente' && saldoPendienteDe(f) > 0).length
);

/** Tras abonar, la ficha se refresca en el sitio (sin salir de ella). */
async function trasAbono() {
  await clientesStore.actualizarSaldos();
  await cargarFichaDesdeRuta();
}

/**
 * Saldar en 1 toque, sin diálogo (oleada 1): el botón dice el monto
 * y la vuelta atrás es la barra Deshacer durable global. Doble toque
 * no duplica (botón deshabilitado + guarda en el store).
 */
const saldandoId = ref<string | null>(null);
async function saldar(f: Fiado) {
  if (saldandoId.value) return;
  saldandoId.value = f.id;
  try {
    await saldarConDeshacer(f.id);
    await trasAbono();
  } catch (e) {
    toastMsg(mensajeErrorClaro(e), TOAST.BAD);
  } finally {
    saldandoId.value = null;
  }
}

// ===== UNIR CLIENTES QUE SOLO DIFIEREN EN TILDE (oleada 2) =====
const uniendo = ref(false);

/** Confirmación con cifras + PIN si está activo; nunca a ciegas. */
function confirmarUnion(grupo: Cliente[]) {
  if (grupo.length < 2 || uniendo.value) return;
  const detalle = grupo.map((c) => c.nombre + ' debe ' + fmt(clientesStore.saldoDe(c.id))).join(' · ');
  const juntas = grupo.reduce((s, c) => s + clientesStore.saldoDe(c.id), 0);
  ui.confirmar({
    titulo: '¿Es la misma persona?',
    msg:
      detalle +
      '. Juntas deberían ' +
      fmt(juntas) +
      '.\n\nSi las unes, todos sus fiados quedan en un solo cliente. Se puede deshacer desde Clientes. Si son dos personas distintas, cancela.',
    onOk: () =>
      ui.pedirPin(() => {
        void (async () => {
          uniendo.value = true;
          try {
            const superviviente = grupo[0] as Cliente;
            // Un solo grupo (P2-2): deshacer devuelve a todos, no
            // solo al último unido.
            const grupoFusionId = genId('fusion');
            for (const perdedor of grupo.slice(1)) {
              await clientesStore.unirClientes(superviviente.id, perdedor.id, grupoFusionId);
            }
            toastMsg('Clientes unidos: ahora es un solo cliente y debe ' + fmt(juntas) + ' en total.');
          } catch (e) {
            toastMsg(mensajeErrorClaro(e), TOAST.BAD);
          } finally {
            uniendo.value = false;
          }
        })();
      }),
  });
}

function deshacerUnion() {
  if (uniendo.value) return;
  ui.pedirPin(() => {
    void (async () => {
      uniendo.value = true;
      try {
        await clientesStore.deshacerUnionClientes();
        toastMsg('Unión deshecha: cada cliente vuelve a tener sus fiados.');
      } catch (e) {
        toastMsg(mensajeErrorClaro(e), TOAST.BAD);
      } finally {
        uniendo.value = false;
      }
    })();
  });
}

async function guardarEdicion() {
  const c = seleccionado.value;
  if (!c) return;
  // Límite de crédito: vacío = sin límite; si se escribe, debe ser un
  // número válido mayor que 0 (0 también es sin límite).
  const limiteTexto = edicion.value.limiteCredito.trim();
  let limite: number | null = null;
  if (limiteTexto !== '') {
    const valor = nDinero(limiteTexto);
    if (!isFinite(valor) || valor < 0) {
      toastMsg('El límite de crédito debe ser un número mayor que 0 (o vacío = sin límite)', TOAST.BAD);
      return;
    }
    limite = valor > 0 ? valor : null;
  }
  guardandoEdicion.value = true;
  try {
    const actualizado = await clientesStore.actualizarCliente(c.id, {
      telefono: edicion.value.telefono,
      notas: edicion.value.notas,
      limiteCredito: limite,
    });
    seleccionado.value = actualizado;
    toastMsg('Datos de ' + actualizado.nombre + ' guardados');
  } catch (e) {
    toastMsg(mensajeErrorClaro(e), TOAST.BAD);
  } finally {
    guardandoEdicion.value = false;
  }
}

/**
 * Texto del recordatorio de cobro del cliente (saldo total, cuántas
 * compras, desde cuándo y el vencimiento más cercano). null si no debe
 * nada: no se comparte un recordatorio de $0.
 */
function textoRecordatorioCliente(): string | null {
  const c = seleccionado.value;
  if (!c) return null;
  const saldo = clientesStore.saldoDe(c.id);
  if (saldo <= 0) {
    toastMsg(c.nombre + ' no debe nada ahora', TOAST.WARN);
    return null;
  }
  const pendientes = fiadosCliente.value.filter((f) => saldoPendienteDe(f) > 0);
  const fechaMasAntigua = pendientes
    .map((f) => f.fechaVenta)
    .filter(Boolean)
    .sort()[0];
  const vencimientoMasCercano = pendientes
    .map((f) => f.fechaVencimiento)
    .filter((v): v is string => !!v)
    .sort()[0];
  return generarTextoRecordatorioCliente({
    nombreTienda: configStore.cfg.nombre || 'Tienda Pro',
    cliente: c.nombre,
    saldoTotal: saldo,
    fechaMasAntigua: fechaMasAntigua || null,
    vencimientoMasCercano: vencimientoMasCercano || null,
    cantidadFiados: pendientes.length,
    vencido: pendientes.some((f) => esFiadoVencido(f)),
  });
}

/**
 * Recordar por WhatsApp (#2): abre el compartir con el mensaje ya
 * escrito. Con teléfono en la ficha va a su chat; sin teléfono, el
 * selector del sistema (o WhatsApp) deja elegir el contacto. NADA de
 * envío automático: el jefe ve el mensaje y lo envía.
 */
async function recordarClientePorWhatsApp() {
  const texto = textoRecordatorioCliente();
  if (!texto || !seleccionado.value) return;
  await compartirRecordatorioCobro(texto, seleccionado.value.telefono || undefined);
}

/** El mismo recordatorio al portapapeles, para pegarlo donde sea. */
async function copiarRecordatorioCliente() {
  const texto = textoRecordatorioCliente();
  if (!texto) return;
  await copiarRecordatorioCobro(texto);
}
</script>
