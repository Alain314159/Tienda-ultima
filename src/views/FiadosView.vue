<template>
  <section v-if="sec === 'fiados'" class="fade-up">
    <h1 class="view-title">{{ esVarianteEmpleado ? 'Cobrar abonos' : 'Fiados' }}</h1>
    <!-- Lote A10: en la variante empleado, un terminal bloqueado o
         revocado no cobra abonos: se muestra la pantalla y nada más. -->
    <div
      v-if="esVarianteEmpleado && empleadoStore.revocado"
      class="card"
      role="alert"
      style="border-left: 4px solid var(--bad-d)"
    >
      <h2 class="card-title">Tu acceso fue revocado</h2>
      <p class="muted" style="font-size: 0.85rem">
        El jefe te quitó el acceso a la tienda. Este teléfono ya no tiene los datos del negocio: se borraron al recibir
        la revocación. Si crees que es un error, habla con el jefe: tiene que crearte de nuevo.
      </p>
    </div>
    <div
      v-else-if="esVarianteEmpleado && empleadoStore.bloqueado"
      class="card"
      role="alert"
      style="border-left: 4px solid var(--warn)"
    >
      <h2 class="card-title">Terminal bloqueado por el jefe</h2>
      <p class="muted" style="font-size: 0.85rem">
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
        <router-link class="link-btn" :to="{ name: 'clientes' }" style="margin-top: 0.5rem; display: inline-block">
          Ver directorio de clientes →
        </router-link>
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
        <div v-for="f in vencidosFiltrados" :key="f.id" class="item" :id="'ref-' + f.id">
          <div class="info" style="flex: 1">
            <div class="nm">
              <router-link
                v-if="f.clienteId"
                :to="{ name: 'clientes-detalle', params: { id: f.clienteId } }"
                style="color: inherit"
                >{{ f.cliente }}</router-link
              >
              <span v-else>{{ f.cliente }}</span>
            </div>
            <div class="det">
              Venta {{ fmtFH(f.fechaVenta) }} · Total {{ fmt(f.total) }} · Abonado {{ fmt(f.abonado) }} ·
              <b class="neg">Debe {{ fmt(saldoPendienteDe(f)) }}</b>
            </div>
            <div class="det">
              Venció el {{ fmtFechaCorta(f.fechaVencimiento) }}
              <span v-if="f.ventaId"> · Venta fiada</span>
            </div>
            <div v-if="f.abonos.length" class="det">
              Último abono: {{ fmtFH(f.abonos[f.abonos.length - 1].fecha) }} ·
              {{ fmt(f.abonos[f.abonos.length - 1].monto) }}
              <button class="link-btn" @click="verReciboUltimoAbono(f)">Recibo</button>
            </div>
          </div>
          <div style="display: flex; flex-direction: column; gap: 0.4rem">
            <button class="link-btn" @click="abrirAbono(f)">Abonar</button>
            <button class="link-btn" @click="saldar(f)">Saldar</button>
            <!-- Lote A6: el recordatorio por WhatsApp es del jefe: en la
               variante empleado no se ofrece. -->
            <button
              v-if="!esVarianteEmpleado"
              class="link-btn"
              :disabled="!telefonoDe(f)"
              :title="telefonoDe(f) ? 'Recordar por WhatsApp' : 'Añade el teléfono en la ficha del cliente'"
              @click="recordarPorWhatsApp(f)"
            >
              Recordar por WhatsApp
            </button>
          </div>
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
        <div v-for="f in pendientesFiltrados" :key="f.id" class="item" :id="'ref-' + f.id">
          <div class="info" style="flex: 1">
            <div class="nm">
              <router-link
                v-if="f.clienteId"
                :to="{ name: 'clientes-detalle', params: { id: f.clienteId } }"
                style="color: inherit"
                >{{ f.cliente }}</router-link
              >
              <span v-else>{{ f.cliente }}</span>
            </div>
            <div class="det">
              Venta {{ fmtFH(f.fechaVenta) }} · Total {{ fmt(f.total) }} · Abonado {{ fmt(f.abonado) }} ·
              <b style="color: var(--pri-txt)">Debe {{ fmt(saldoPendienteDe(f)) }}</b>
            </div>
            <div v-if="f.fechaVencimiento" class="det">
              Vence el {{ fmtFechaCorta(f.fechaVencimiento) }}
              <b v-if="esFiadoVencido(f)" class="neg"> · VENCIDO</b>
            </div>
            <div v-if="f.abonos.length" class="det">
              Último abono: {{ fmtFH(f.abonos[f.abonos.length - 1].fecha) }} ·
              {{ fmt(f.abonos[f.abonos.length - 1].monto) }}
              <button class="link-btn" @click="verReciboUltimoAbono(f)">Recibo</button>
            </div>
          </div>
          <div style="display: flex; flex-direction: column; gap: 0.4rem">
            <button class="link-btn" @click="abrirAbono(f)">Abonar</button>
            <button class="link-btn" @click="saldar(f)">Saldar</button>
            <!-- Lote A6: el recordatorio por WhatsApp es del jefe: en la
               variante empleado no se ofrece. -->
            <button
              v-if="!esVarianteEmpleado"
              class="link-btn"
              :disabled="!telefonoDe(f)"
              :title="telefonoDe(f) ? 'Recordar por WhatsApp' : 'Añade el teléfono en la ficha del cliente'"
              @click="recordarPorWhatsApp(f)"
            >
              Recordar por WhatsApp
            </button>
          </div>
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
          <div class="info" style="flex: 1">
            <div class="nm">
              <router-link
                v-if="f.clienteId"
                :to="{ name: 'clientes-detalle', params: { id: f.clienteId } }"
                style="color: inherit"
                >{{ f.cliente }}</router-link
              >
              <span v-else>{{ f.cliente }}</span>
            </div>
            <div class="det">
              Venta {{ fmtFH(f.fechaVenta) }} · Total {{ fmt(f.total) }} ·
              <span class="pos">Pagado</span>
            </div>
            <div v-if="f.abonos.length" class="det">
              {{ f.abonos.length }} {{ plural(f.abonos.length, 'abono') }} · Último
              {{ fmtFH(f.abonos[f.abonos.length - 1].fecha) }}
              <button class="link-btn" @click="verReciboUltimoAbono(f)">Recibo</button>
            </div>
          </div>
          <span class="badge ok">PAGADO</span>
        </div>
        <div v-if="pagadosHayMas" class="hist-mas">
          <button class="link-btn" @click="pagPagados.mostrarMas()">
            {{ pagPagados.etiquetaMostrarMas(pagadosRestantes) }}
          </button>
        </div>
      </div>

      <!-- ==================== ABONO MODAL ==================== -->
      <!-- R3 P1: diálogo reka-ui (trampa de foco, Escape y retorno de
           foco): antes era un div casero con role manual. -->
      <DialogRoot :open="abonoModal.abierto" @update:open="onOpenChangeAbono">
        <DialogPortal>
          <DialogOverlay class="modal no-print" />
          <DialogContent class="modal-box">
            <DialogTitle as="div" class="modal-title"><icon name="dollar" :size="20"></icon> Abonar fiado</DialogTitle>
            <DialogDescription as="p" class="texto-09" style="color: var(--mut)">
              {{ abonoModal.fiados?.cliente }} — debe
              <b style="color: var(--pri-txt)">{{
                abonoModal.fiados ? fmt(saldoPendienteDe(abonoModal.fiados)) : ''
              }}</b>
              de {{ abonoModal.fiados ? fmt(abonoModal.fiados.total) : '' }}
            </DialogDescription>
            <div style="margin-bottom: 0.5rem">
              <label
                for="abono-monto"
                style="font-size: 0.75rem; color: var(--mut); font-weight: 700; display: block; margin-bottom: 0.25rem"
                >Monto del abono</label
              >
              <input
                id="abono-monto"
                v-model="abonoModal.monto"
                type="text"
                inputmode="decimal"
                placeholder="Monto (≤ saldo pendiente)"
                autocomplete="off"
                style="width: 100%"
              />
            </div>
            <div style="margin-bottom: 0.5rem">
              <label
                for="abono-nota"
                style="font-size: 0.75rem; color: var(--mut); font-weight: 700; display: block; margin-bottom: 0.25rem"
                >Nota (opcional)</label
              >
              <input
                id="abono-nota"
                v-model="abonoModal.nota"
                type="text"
                maxlength="120"
                placeholder="Nota (opcional)"
                autocorrect="on"
                autocapitalize="sentences"
                style="width: 100%"
              />
            </div>
            <p class="texto-08" style="color: var(--mut)">
              El abono entra a caja como ingreso. Si abonas el saldo completo, el fiado queda pagado.
            </p>
            <button class="btn ok" @click="confirmarAbono" :disabled="guardandoAbono">
              {{ guardandoAbono ? 'Guardando…' : 'Registrar abono' }}
            </button>
            <button class="btn ghost" style="margin-bottom: 0" @click="cerrarAbono">Cancelar</button>
          </DialogContent>
        </DialogPortal>
      </DialogRoot>
    </template>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { n } from '../utils/numero';
import { fmt, fmtFH } from '../utils/formato';
import { generarTextoRecordatorioFiado } from '../utils/whatsapp';
import type { Fiado } from '../types';
import { useFiadosStore, saldoPendienteDe, esFiadoVencido, ultimoAbonoDe } from '../stores/useFiadosStore';
import { useClientesStore } from '../stores/useClientesStore';
import { useEmpleadoStore } from '../stores/useEmpleadoStore';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { useCompartir } from '../composables/useCompartir';
import { useRecibo } from '../composables/useRecibo';
import { usePaginacion } from '../composables/usePaginacion';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';
import { plural } from '../utils/texto';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';

const ui = useUIStore();
const fiadosStore = useFiadosStore();
const clientesStore = useClientesStore();
const configStore = useConfigStore();
const { compartirPorWhatsApp } = useCompartir();
const recibo = useRecibo();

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
const empleadoStore = useEmpleadoStore();
/**
 * ¿El empleado de esta variante no puede cobrar abonos? (Lote A10).
 * Solo aplica en la variante empleado: el jefe en `fiados` nunca está
 * bloqueado ni revocado.
 */
const empleadoSinAcceso = computed(
  () => esVarianteEmpleado.value && (empleadoStore.bloqueado || empleadoStore.revocado)
);
// Carga perezosa (4.8): `fiados` no se carga al arrancar; la vista la
// asegura al entrar. Los clientes también (el teléfono del recordatorio
// de WhatsApp sale de la ficha del cliente).
onMounted(() => {
  void fiadosStore.asegurarFiados();
  void clientesStore.asegurarClientes();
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

/** Fecha corta dd/mm/aaaa a partir de ISO o YYYY-MM-DD. */
function fmtFechaCorta(fecha?: string | null): string {
  if (!fecha) return '';
  const d = new Date(fecha.length === 10 ? fecha + 'T00:00:00' : fecha);
  if (isNaN(d.getTime())) return fecha;
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// ===== ABONO =====
const abonoModal = ref<{ abierto: boolean; fiados: Fiado | null; monto: string; nota: string }>({
  abierto: false,
  fiados: null,
  monto: '',
  nota: '',
});
const guardandoAbono = ref(false);

function abrirAbono(f: Fiado) {
  abonoModal.value = { abierto: true, fiados: f, monto: '', nota: '' };
}

function cerrarAbono() {
  abonoModal.value = { abierto: false, fiados: null, monto: '', nota: '' };
}

/** R3 P1: reka-ui cierra con Escape/click fuera -> mismo camino que Cancelar. */
function onOpenChangeAbono(open: boolean) {
  if (!open) cerrarAbono();
}

async function confirmarAbono() {
  const f = abonoModal.value.fiados;
  if (!f) return;
  const monto = n(abonoModal.value.monto);
  if (!isFinite(monto) || monto <= 0) {
    toastMsg('Escribe un monto mayor que 0', TOAST.BAD);
    return;
  }
  guardandoAbono.value = true;
  try {
    const actualizado = await fiadosStore.registrarAbono(f.id, monto, abonoModal.value.nota);
    cerrarAbono();
    toastMsg(
      actualizado.estado === 'pagado'
        ? 'Fiado pagado: ' + f.cliente + ' ya no debe nada'
        : 'Abono registrado: ' + fmt(monto) + ' — quedan ' + fmt(saldoPendienteDe(actualizado))
    );
    // Recibo de abono (#8): con el ajuste de recibo activado se ofrece
    // el comprobante del abono recién registrado.
    const abono = ultimoAbonoDe(actualizado);
    if (abono) recibo.ofrecerReciboAbono(actualizado, abono);
  } catch (e) {
    toastMsg(mensajeErrorClaro(e), TOAST.BAD);
  } finally {
    guardandoAbono.value = false;
  }
}

/** Saldar pide confirmación (es un cobro por el saldo completo). */
function saldar(f: Fiado) {
  ui.confirmar({
    titulo: 'Saldar fiado',
    msg: `¿Registrar el pago completo de ${f.cliente} (${fmt(saldoPendienteDe(f))})? El fiado quedará pagado y el dinero entrará a caja.`,
    onOk: async () => {
      try {
        const actualizado = await fiadosStore.saldarFiado(f.id);
        toastMsg('Fiado pagado: ' + f.cliente + ' ya no debe nada');
        // Saldar es un abono por el saldo completo: también deja su
        // recibo de abono (mismo ajuste que el abono parcial).
        const abono = ultimoAbonoDe(actualizado);
        if (abono) recibo.ofrecerReciboAbono(actualizado, abono);
      } catch (e) {
        toastMsg(mensajeErrorClaro(e), TOAST.BAD);
      }
    },
  });
}

// ===== RECORDATORIO POR WHATSAPP (#2) =====

/** Teléfono del cliente del fiado (de su ficha; '' si no lo tiene). */
function telefonoDe(f: Fiado): string {
  if (!f.clienteId) return '';
  return clientesStore.clientePorId(f.clienteId)?.telefono || '';
}

/**
 * Recordar por WhatsApp: abre el compartir con el mensaje ya escrito
 * (nombre, lo que debe, desde cuándo y el vencimiento). NADA de envío
 * automático: el jefe ve el mensaje y lo envía. Sin teléfono el botón
 * está desactivado; si llega aquí sin teléfono, se pide añadirlo.
 */
async function recordarPorWhatsApp(f: Fiado) {
  const telefono = telefonoDe(f);
  if (!telefono) {
    toastMsg('Añade el teléfono en la ficha del cliente para recordarle por WhatsApp', TOAST.WARN);
    return;
  }
  const texto = generarTextoRecordatorioFiado({
    nombreTienda: configStore.cfg.nombre || 'Tienda Pro',
    cliente: f.cliente,
    saldo: saldoPendienteDe(f),
    fechaVenta: f.fechaVenta,
    fechaVencimiento: f.fechaVencimiento,
  });
  await compartirPorWhatsApp(texto, telefono);
}

// ===== RECIBO DE ABONO (#8) =====

/** Muestra el recibo del último abono de un fiado. */
function verReciboUltimoAbono(f: Fiado) {
  const abono = ultimoAbonoDe(f);
  if (!abono) {
    toastMsg('Este fiado aún no tiene abonos', TOAST.WARN);
    return;
  }
  recibo.mostrarReciboAbono(f, abono);
}
</script>
