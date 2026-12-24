<template>
  <section v-if="sec === 'fiados'" class="fade-up">
    <h1 class="view-title">{{ esVarianteEmpleado ? 'Cobrar abonos' : 'Fiados' }}</h1>
    <!-- Lote A10: en la variante empleado, un terminal bloqueado o
         revocado no cobra abonos: se muestra la pantalla y nada más. -->
    <div v-if="esVarianteEmpleado && empleadoStore.revocado" class="card u-53663b8b" role="alert">
      <h2 class="card-title">Tu acceso fue revocado</h2>
      <p class="muted u-ae1d0eae">
        El jefe te quitó el acceso a la tienda. Este teléfono ya no tiene los datos del negocio: se borraron al recibir
        la revocación. Si crees que es un error, habla con el jefe: tiene que crearte de nuevo.
      </p>
    </div>
    <div v-else-if="esVarianteEmpleado && empleadoStore.bloqueado" class="card u-41415797" role="alert">
      <h2 class="card-title">Terminal bloqueado por el jefe</h2>
      <p class="muted u-ae1d0eae">
        No puedes vender ni cobrar abonos hasta que el jefe te desbloquee. No se borró nada: al desbloquearlo sigues
        como estabas.
      </p>
    </div>
    <template v-if="!empleadoSinAcceso">
      <!-- Lote A6 (D6): en la variante empleado (sub-ruta `ventas/abonos`)
         NO se muestran totales de la tienda ni el enlace al directorio:
         solo cobrar abonos. -->
      <div v-if="!esVarianteEmpleado" class="balance">
        <div class="lbl"><icon name="credit-card" :size="14" color="#fff"></icon> Total por cobrar</div>
        <div class="val">{{ fmt(fiadosStore.totalPorCobrar) }}</div>
        <div class="sub">
          <!-- P17 (LOTE UX-1): "X pendientes (Y vencidos)": los vencidos SON
             parte de los pendientes (fiadosVencidos ⊆ fiadosPendientes), así
             que el encabezado los desglosa en vez de contarlos aparte. -->
          {{ fiadosStore.fiadosPendientes.length }}
          {{ plural(fiadosStore.fiadosPendientes.length, 'pendiente') }} ({{ fiadosStore.fiadosVencidos.length }}
          {{ plural(fiadosStore.fiadosVencidos.length, 'vencido') }})
          <span v-if="fiadosStore.fiadosVencidos.length"> · vencido por {{ fmt(fiadosStore.totalVencido) }}</span>
          · {{ fiadosStore.fiadosPagados.length }} {{ plural(fiadosStore.fiadosPagados.length, 'pagado') }}
        </div>
        <div v-if="sinVencimientoQueAvisan.length" class="sub" role="alert">
          {{ sinVencimientoQueAvisan.length }}
          {{ plural(sinVencimientoQueAvisan.length, 'fiado') }} sin vencimiento · {{ fmt(totalSinVencimiento) }}
        </div>
        <router-link class="link-btn u-80b5afd8" :to="{ name: 'clientes' }"
          ><icon name="users" :size="14"></icon> Clientes →</router-link
        >
      </div>

      <div class="card">
        <h2 class="card-title">
          <icon name="search" :size="18" :color="sec === 'fiados' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Buscar
          fiado
        </h2>
        <div class="search">
          <label class="sr-only" for="busq-fiado">Buscar fiado por cliente</label>
          <input
            id="busq-fiado"
            v-model="busq"
            type="text"
            placeholder="Buscar por cliente..."
            autocorrect="on"
            autocapitalize="words"
          />
        </div>
      </div>

      <!-- VENCIDOS -->
      <div v-if="vencidosFiltrados.length" class="card">
        <h2 class="card-title">
          <icon name="alert" :size="18" color="var(--bad-d)"></icon> Vencidos ({{ vencidosFiltrados.length }})
        </h2>
        <div v-for="f in vencidosMostrados" :key="f.id" class="item" :id="'ref-' + f.id">
          <div class="info u-634a28be">
            <div class="nm">
              <router-link
                class="u-e741ab62"
                v-if="f.clienteId"
                :to="{ name: 'clientes-detalle', params: { id: f.clienteId } }"
                >{{ f.cliente }}</router-link
              >
              <span v-else>{{ f.cliente }}</span>
            </div>
            <div class="det">
              Venta {{ fmtFH(f.fechaVenta) }} · Total {{ fmt(f.total) }} · Abonado {{ fmt(abonadoDe(f)) }} ·
              <b class="neg">Debe {{ fmt(saldoPendienteDe(f)) }}</b>
            </div>
            <div class="det">
              Venció el {{ fmtFechaCorta(f.fechaVencimiento) }}
              <span v-if="f.ventaId"> · Venta fiada</span>
            </div>
            <ListaAbonosFiado :fiado="f" :permitir-corregir="!esVarianteEmpleado" />
          </div>
          <div class="u-3c03a7ed">
            <button class="link-btn" :aria-label="'Abonar al fiado de ' + f.cliente" @click="abrirAbono(f)">
              <icon name="dollar" :size="14"></icon> Abonar
            </button>
            <button
              class="link-btn"
              :aria-label="'Saldar el fiado de ' + f.cliente + ' por ' + fmt(saldoPendienteDe(f))"
              :disabled="saldandoId === f.id"
              @click="saldar(f)"
            >
              <icon name="check" :size="14"></icon> Saldar {{ fmt(saldoPendienteDe(f)) }}
            </button>
            <button
              v-if="!esVarianteEmpleado"
              class="link-btn"
              :aria-label="'Prorrogar el vencimiento del fiado de ' + f.cliente"
              @click="fiadoProrroga = f"
            >
              <icon name="calendar-clock" :size="14"></icon> Prorrogar
            </button>
            <!-- Lote A6: el recordatorio por WhatsApp es del jefe: en la
               variante empleado no se ofrece. -->
            <button
              v-if="!esVarianteEmpleado"
              class="link-btn"
              :aria-label="'Recordar por WhatsApp a ' + f.cliente"
              :title="
                telefonoDe(f) ? 'Recordar por WhatsApp' : 'Sin teléfono en la ficha: elige el contacto al compartir'
              "
              @click="recordarPorWhatsApp(f)"
            >
              <icon name="message-circle" :size="14"></icon> Recordar por WhatsApp
            </button>
            <button
              v-if="!esVarianteEmpleado"
              class="link-btn"
              :aria-label="'Copiar recordatorio de cobro para ' + f.cliente"
              @click="copiarRecordatorio(f)"
            >
              <icon name="file" :size="14"></icon> Copiar recordatorio
            </button>
          </div>
        </div>
        <div v-if="vencidosHayMas" class="hist-mas">
          <button class="link-btn" @click="pagVencidos.mostrarMas()">
            {{ pagVencidos.etiquetaMostrarMas(vencidosRestantes) }}
          </button>
        </div>
      </div>

      <!-- PENDIENTES -->
      <div class="card">
        <h2 class="card-title">
          <icon name="list" :size="18" :color="sec === 'fiados' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Pendientes
          ({{ pendientesFiltrados.length }})
        </h2>
        <div v-if="pendientesFiltrados.length === 0" class="empty">
          Sin fiados pendientes. Los fiados se crean al cobrar una venta como fiado.
        </div>
        <div v-for="f in pendientesMostrados" :key="f.id" class="item" :id="'ref-' + f.id">
          <div class="info u-634a28be">
            <div class="nm">
              <router-link
                class="u-e741ab62"
                v-if="f.clienteId"
                :to="{ name: 'clientes-detalle', params: { id: f.clienteId } }"
                >{{ f.cliente }}</router-link
              >
              <span v-else>{{ f.cliente }}</span>
            </div>
            <div class="det">
              Venta {{ fmtFH(f.fechaVenta) }} · Total {{ fmt(f.total) }} · Abonado {{ fmt(abonadoDe(f)) }} ·
              <b class="u-39c5da7c">Debe {{ fmt(saldoPendienteDe(f)) }}</b>
            </div>
            <div v-if="f.fechaVencimiento" class="det">
              Vence el {{ fmtFechaCorta(f.fechaVencimiento) }}
              <b v-if="esFiadoVencido(f)" class="neg"> · VENCIDO</b>
            </div>
            <div v-else class="det">
              Sin fecha de vencimiento
              <b
                v-if="
                  diasSinVencimientoDe(f) >= configStore.cfg.diasAvisoFiadoSinVencimiento &&
                  configStore.cfg.diasAvisoFiadoSinVencimiento > 0
                "
                class="neg"
              >
                · desde hace {{ diasSinVencimientoDe(f) }} días</b
              >
            </div>
            <div v-if="f.prorrogas && f.prorrogas.length" class="det">
              Vencimiento prorrogado {{ f.prorrogas.length }}
              {{ plural(f.prorrogas.length, 'vez', 'veces') }}
            </div>
            <ListaAbonosFiado :fiado="f" :permitir-corregir="!esVarianteEmpleado" />
          </div>
          <div class="u-3c03a7ed">
            <button class="link-btn" :aria-label="'Abonar al fiado de ' + f.cliente" @click="abrirAbono(f)">
              <icon name="dollar" :size="14"></icon> Abonar
            </button>
            <button
              class="link-btn"
              :aria-label="'Saldar el fiado de ' + f.cliente + ' por ' + fmt(saldoPendienteDe(f))"
              :disabled="saldandoId === f.id"
              @click="saldar(f)"
            >
              <icon name="check" :size="14"></icon> Saldar {{ fmt(saldoPendienteDe(f)) }}
            </button>
            <button
              v-if="!esVarianteEmpleado"
              class="link-btn"
              :aria-label="
                (f.fechaVencimiento ? 'Prorrogar el vencimiento' : 'Poner fecha de vencimiento') +
                ' del fiado de ' +
                f.cliente
              "
              @click="fiadoProrroga = f"
            >
              <icon name="calendar-clock" :size="14"></icon> {{ f.fechaVencimiento ? 'Prorrogar' : 'Poner fecha' }}
            </button>
            <!-- Lote A6: el recordatorio por WhatsApp es del jefe: en la
               variante empleado no se ofrece. -->
            <button
              v-if="!esVarianteEmpleado"
              class="link-btn"
              :aria-label="'Recordar por WhatsApp a ' + f.cliente"
              :title="
                telefonoDe(f) ? 'Recordar por WhatsApp' : 'Sin teléfono en la ficha: elige el contacto al compartir'
              "
              @click="recordarPorWhatsApp(f)"
            >
              <icon name="message-circle" :size="14"></icon> Recordar por WhatsApp
            </button>
            <button
              v-if="!esVarianteEmpleado"
              class="link-btn"
              :aria-label="'Copiar recordatorio de cobro para ' + f.cliente"
              @click="copiarRecordatorio(f)"
            >
              <icon name="file" :size="14"></icon> Copiar recordatorio
            </button>
          </div>
        </div>
        <div v-if="pendientesHayMas" class="hist-mas">
          <button class="link-btn" @click="pagPendientes.mostrarMas()">
            {{ pagPendientes.etiquetaMostrarMas(pendientesRestantes) }}
          </button>
        </div>
      </div>

      <!-- PAGADOS (historial): solo el jefe. En la variante empleado no
         hay historial de pagados (ni totales). -->
      <div v-if="pagadosFiltrados.length && !esVarianteEmpleado" class="card">
        <h2 class="card-title">
          <icon name="check" :size="18" :color="sec === 'fiados' ? 'var(--pri-txt)' : 'var(--mut)'"></icon> Pagados ({{
            pagadosFiltrados.length
          }})
        </h2>
        <div v-for="f in pagadosMostrados" :key="f.id" class="item" :id="'ref-' + f.id">
          <div class="info u-634a28be">
            <div class="nm">
              <router-link
                class="u-e741ab62"
                v-if="f.clienteId"
                :to="{ name: 'clientes-detalle', params: { id: f.clienteId } }"
                >{{ f.cliente }}</router-link
              >
              <span v-else>{{ f.cliente }}</span>
            </div>
            <div class="det">
              Venta {{ fmtFH(f.fechaVenta) }} · Total {{ fmt(f.total) }} ·
              <span class="pos">Pagado</span>
            </div>
            <ListaAbonosFiado :fiado="f" :permitir-corregir="!esVarianteEmpleado" />
          </div>
          <span class="badge ok">PAGADO</span>
        </div>
        <div v-if="pagadosHayMas" class="hist-mas">
          <button class="link-btn" @click="pagPagados.mostrarMas()">
            {{ pagPagados.etiquetaMostrarMas(pagadosRestantes) }}
          </button>
        </div>
      </div>

      <AbonoFiadoModal :fiado="fiadoAbono" :monto-inicial="montoInicialAbono" @cerrar="cerrarAbono" />
      <ProrrogarFiadoModal :fiado="fiadoProrroga" @cerrar="fiadoProrroga = null" />
    </template>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { fmt, fmtFH } from '../utils/formato';
import { generarTextoRecordatorioFiado } from '../utils/whatsapp';
import type { Fiado } from '../types';
import { abonadoDe, estadoFiadoDe } from '../types';
import {
  useFiadosStore,
  saldoPendienteDe,
  esFiadoVencido,
  deudaTotalCliente,
  diasSinVencimientoDe,
  fiadosSinVencimientoQueAvisan,
} from '../stores/useFiadosStore';
import { useClientesStore } from '../stores/useClientesStore';
import { cargarStoresEmpleados, useEmpleadoDormido } from '../stores/empleadosDormidos';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { useConfigStore } from '../stores/useConfigStore';
import { useCompartir } from '../composables/useCompartir';
import { useSaldarFiado } from '../composables/useSaldarFiado';
import { usePaginacion } from '../composables/usePaginacion';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';
import { plural } from '../utils/texto';
import AbonoFiadoModal from '../components/AbonoFiadoModal.vue';
import ProrrogarFiadoModal from '../components/ProrrogarFiadoModal.vue';
import ListaAbonosFiado from '../components/ListaAbonosFiado.vue';

const fiadosStore = useFiadosStore();
const clientesStore = useClientesStore();
const configStore = useConfigStore();
const { compartirRecordatorioCobro, copiarRecordatorioCobro } = useCompartir();
const { saldarConDeshacer } = useSaldarFiado();
const route = useRoute();
const router = useRouter();

const sec = 'fiados';
/**
 * Variante empleado (Lote A6, D6): la misma vista bajo la sub-ruta
 * `ventas/abonos` — solo cobrar abonos (pendientes + vencidos), sin
 * totales de la tienda, sin directorio, sin WhatsApp y sin historial
 * de pagados. El guard ya garantiza que solo un empleado identificado
 * llega aquí; la vista completa (`fiados`) sigue bloqueada para él.
 * Es una prop (no `useRoute`): la vista se puede montar en tests sin
 * router y la ruta decide la variante.
 */
const props = defineProps({
  varianteEmpleado: { type: Boolean, default: false },
});
// ADR-0015: con las cuentas desactivadas la variante empleado no
// existe (la ruta /ventas/abonos ni se registra).
const esVarianteEmpleado = computed(() => CUENTAS_EMPLEADOS_ACTIVO && props.varianteEmpleado);
// Dormir de verdad (ADR-0015): sin import estático del store de
// empleados; con la llave encendida llega por import() dinámico.
const empleadoStore = useEmpleadoDormido();
if (CUENTAS_EMPLEADOS_ACTIVO)
  void cargarStoresEmpleados().catch((e) => console.warn('no cargó el chunk de empleados', e));
/**
 * ¿El empleado de esta variante no puede cobrar abonos? (Lote A10).
 * Solo aplica en la variante empleado: el jefe en `fiados` nunca está
 * bloqueado ni revocado.
 */
const empleadoSinAcceso = computed(
  () => esVarianteEmpleado.value && (empleadoStore.value.bloqueado || empleadoStore.value.revocado)
);
// Carga perezosa (4.8): `fiados` no se carga al arrancar; la vista la
// asegura al entrar. Los clientes también (el teléfono del recordatorio
// de WhatsApp sale de la ficha del cliente).
onMounted(async () => {
  await Promise.all([fiadosStore.asegurarFiados(), clientesStore.asegurarClientes()]).catch(() => undefined);
  abrirAbonoDesdeAviso();
});

// ===== BÚSQUEDA POR CLIENTE (local a la vista) =====
const busq = ref('');
const filtrar = (lista: Fiado[]) => {
  const q = busq.value.toLowerCase().trim();
  if (!q) return lista;
  return lista.filter((f) => (f.cliente || '').toLowerCase().includes(q));
};
const pendientesFiltrados = computed(() =>
  // Los vencidos tienen su propia sección arriba: aquí solo los
  // pendientes que aún no vencen, para no mostrar el mismo fiado dos veces.
  filtrar(fiadosStore.fiadosPendientes.filter((f) => !esFiadoVencido(f)))
);
const vencidosFiltrados = computed(() => filtrar(fiadosStore.fiadosVencidos));
const pagadosFiltrados = computed(() => filtrar(fiadosStore.fiadosPagados));

// REN-P6: paginación 20/pág + "Mostrar más", mismo patrón que los
// historiales (`useHistorial`). Los pagados crecen siempre (nunca se
// borran) y antes renderizaban todos a la vez.
const pagPagados = usePaginacion();
const pagadosMostrados = computed(() => pagPagados.itemsMostrados(pagadosFiltrados.value));
const pagadosHayMas = computed(() => pagPagados.hayMas(pagadosFiltrados.value));
const pagadosRestantes = computed(() => pagPagados.restantes(pagadosFiltrados.value));

// SIMPLIFICAR 16 (2026-12-22): vencidos y pendientes con el mismo
// paginador que pagados (antes renderizaban la lista entera). Al
// buscar se vuelve a la primera página en las tres listas.
const pagVencidos = usePaginacion();
const vencidosMostrados = computed(() => pagVencidos.itemsMostrados(vencidosFiltrados.value));
const vencidosHayMas = computed(() => pagVencidos.hayMas(vencidosFiltrados.value));
const vencidosRestantes = computed(() => pagVencidos.restantes(vencidosFiltrados.value));
const pagPendientes = usePaginacion();
const pendientesMostrados = computed(() => pagPendientes.itemsMostrados(pendientesFiltrados.value));
const pendientesHayMas = computed(() => pagPendientes.hayMas(pendientesFiltrados.value));
const pendientesRestantes = computed(() => pagPendientes.restantes(pendientesFiltrados.value));
watch(busq, () => {
  pagVencidos.reset();
  pagPendientes.reset();
  pagPagados.reset();
});

/** Fecha corta dd/mm/aaaa a partir de ISO o YYYY-MM-DD. */
function fmtFechaCorta(fecha?: string | null): string {
  if (!fecha) return '';
  const d = new Date(fecha.length === 10 ? fecha + 'T00:00:00' : fecha);
  if (isNaN(d.getTime())) return fecha;
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// ===== ABONO =====
// El modal vive en AbonoFiadoModal (compartido con la ficha de
// cliente, oleada 2): aquí solo se guarda qué fiado se está abonando.
const fiadoAbono = ref<Fiado | null>(null);
const fiadoProrroga = ref<Fiado | null>(null);

/** Deuda sin vencimiento que ya avisa (umbral configurable en Ajustes). */
const sinVencimientoQueAvisan = computed(() =>
  fiadosSinVencimientoQueAvisan(fiadosStore.fiados, configStore.cfg.diasAvisoFiadoSinVencimiento)
);
const totalSinVencimiento = computed(() => sinVencimientoQueAvisan.value.reduce((s, f) => s + saldoPendienteDe(f), 0));
const montoInicialAbono = ref<number | null>(null);

function abrirAbono(f: Fiado, montoInicial: number | null = null) {
  montoInicialAbono.value = montoInicial;
  fiadoAbono.value = f;
}

function cerrarAbono() {
  fiadoAbono.value = null;
  montoInicialAbono.value = null;
}

/**
 * Aviso de fiado vencido (notificación o fila de Inicio): llega como
 * `fiados?abono=<id>` y abre directo el abono de ese fiado con el
 * saldo ya puesto (frente 20: del aviso al cobro sin navegar ni
 * teclear). Si ese fiado ya se saldó entretanto, no abre nada.
 */
function abrirAbonoDesdeAviso() {
  // Sin router (montaje en tests) no hay aviso que abrir.
  const id = route?.query?.abono;
  if (typeof id !== 'string' || !id) return;
  const f = fiadosStore.fiados.find((x) => x.id === id);
  // La query se limpia al abrir: recargar no reabre el modal solo.
  void router?.replace({ name: 'fiados', query: {} });
  if (f && estadoFiadoDe(f) === 'pendiente' && saldoPendienteDe(f) > 0) {
    abrirAbono(f, saldoPendienteDe(f));
  }
}
watch(
  () => route?.query?.abono,
  () => abrirAbonoDesdeAviso()
);

/**
 * Saldar en 1 toque, sin diálogo (oleada 1): el botón dice el monto
 * («Saldar $X») y la vuelta atrás es la barra Deshacer durable
 * (10 min, sobrevive a navegar y a un apagón corto). Doble toque no
 * duplica: botón deshabilitado en curso + guarda en el store.
 */
const saldandoId = ref<string | null>(null);
async function saldar(f: Fiado) {
  if (saldandoId.value) return;
  saldandoId.value = f.id;
  try {
    await saldarConDeshacer(f.id);
  } catch (e) {
    toastMsg(mensajeErrorClaro(e), TOAST.BAD);
  } finally {
    saldandoId.value = null;
  }
}

// ===== RECORDATORIO POR WHATSAPP (#2) =====

/** Teléfono del cliente del fiado (de su ficha; '' si no lo tiene). */
function telefonoDe(f: Fiado): string {
  if (!f.clienteId) return '';
  return clientesStore.clientePorId(f.clienteId)?.telefono || '';
}

/**
 * Texto del recordatorio de cobro de este fiado: la deuda TOTAL del
 * cliente (#21: recordarle solo este fiado infravaloraba lo que debe
 * si tiene varias deudas), cuántas compras son, la compra de
 * referencia y el vencimiento más cercano de sus pendientes.
 */
function textoRecordatorioFiado(f: Fiado): string {
  const pendientes = fiadosStore.fiadosPendientes.filter((x) =>
    f.clienteId ? x.clienteId === f.clienteId : x.cliente === f.cliente
  );
  const vencimientoMasCercano = pendientes
    .map((x) => x.fechaVencimiento)
    .filter((v): v is string => !!v)
    .sort()[0];
  return generarTextoRecordatorioFiado({
    nombreTienda: configStore.cfg.nombre || 'Tienda Pro',
    cliente: f.cliente,
    saldo: deudaTotalCliente(fiadosStore.fiados, f) || saldoPendienteDe(f),
    fechaVenta: f.fechaVenta,
    fechaVencimiento: vencimientoMasCercano || f.fechaVencimiento,
    cantidadFiados: pendientes.length,
    vencido: pendientes.some((x) => esFiadoVencido(x)),
  });
}

/**
 * Recordar por WhatsApp: abre el compartir con el mensaje ya escrito.
 * Con teléfono en la ficha va a su chat; sin teléfono, el selector del
 * sistema (o WhatsApp) deja elegir el contacto. NADA de envío
 * automático: el jefe ve el mensaje y lo envía.
 */
async function recordarPorWhatsApp(f: Fiado) {
  await compartirRecordatorioCobro(textoRecordatorioFiado(f), telefonoDe(f) || undefined);
}

/** El mismo recordatorio al portapapeles, para pegarlo donde sea. */
async function copiarRecordatorio(f: Fiado) {
  await copiarRecordatorioCobro(textoRecordatorioFiado(f));
}
</script>
