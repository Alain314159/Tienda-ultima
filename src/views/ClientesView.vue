<template>
  <section v-if="sec === 'clientes'" class="fade-up">
    <!-- FICHA DE UN CLIENTE -->
    <template v-if="seleccionado">
      <div class="card">
        <button class="link-btn" @click="volverLista">← Volver a clientes</button>
        <h2 class="card-title" style="margin-top: 0.5rem">
          <icon name="users" :size="18" :color="'var(--mut)'"></icon> {{ seleccionado.nombre }}
        </h2>
        <div class="det" style="margin-bottom: 0.5rem">
          Debe ahora:
          <b :class="clientesStore.saldoDe(seleccionado.id) > 0 ? 'neg' : 'pos'">{{
            fmt(clientesStore.saldoDe(seleccionado.id))
          }}</b>
          · {{ fiadosCliente.length }} {{ plural(fiadosCliente.length, 'fiado') }} en total
        </div>
        <div style="margin-bottom: 0.5rem">
          <label
            for="cliente-telefono"
            style="font-size: 0.75rem; color: var(--mut); font-weight: 700; display: block; margin-bottom: 0.25rem"
            >Teléfono (opcional)</label
          >
          <input
            id="cliente-telefono"
            v-model="edicion.telefono"
            type="tel"
            maxlength="30"
            placeholder="Teléfono"
            style="width: 100%"
          />
        </div>
        <div style="margin-bottom: 0.5rem">
          <label
            for="cliente-notas"
            style="font-size: 0.75rem; color: var(--mut); font-weight: 700; display: block; margin-bottom: 0.25rem"
            >Notas (opcional)</label
          >
          <input
            id="cliente-notas"
            v-model="edicion.notas"
            type="text"
            maxlength="120"
            placeholder="Notas"
            autocorrect="on"
            autocapitalize="sentences"
            style="width: 100%"
          />
        </div>
        <div style="margin-bottom: 0.5rem">
          <label
            for="cliente-limite"
            style="font-size: 0.75rem; color: var(--mut); font-weight: 700; display: block; margin-bottom: 0.25rem"
            >Límite de crédito (opcional)</label
          >
          <input
            id="cliente-limite"
            v-model="edicion.limiteCredito"
            type="text"
            inputmode="decimal"
            maxlength="12"
            placeholder="Vacío = sin límite"
            style="width: 100%"
          />
          <p style="font-size: 0.75rem; color: var(--mut); margin: 0.25rem 0 0">
            Tope de lo que puede deber en fiados. Si una venta fiada lo supera, la app avisa y
            {{ CUENTAS_EMPLEADOS_ACTIVO ? 'el jefe decide' : 'tú decides' }} si la permite.
          </p>
        </div>
        <button class="btn ok" :disabled="guardandoEdicion" @click="guardarEdicion">
          {{ guardandoEdicion ? 'Guardando…' : 'Guardar datos' }}
        </button>
        <button
          class="btn ghost"
          :disabled="!seleccionado.telefono || clientesStore.saldoDe(seleccionado.id) <= 0"
          :title="
            !seleccionado.telefono
              ? 'Añade el teléfono del cliente para recordarle por WhatsApp'
              : clientesStore.saldoDe(seleccionado.id) <= 0
                ? 'El cliente no debe nada ahora'
                : 'Recordar por WhatsApp'
          "
          @click="recordarClientePorWhatsApp"
        >
          Recordar por WhatsApp
        </button>
      </div>

      <div class="card">
        <h2 class="card-title"><icon name="list" :size="18" :color="'var(--mut)'"></icon> Historial de fiados</h2>
        <div v-if="fiadosCliente.length === 0" class="empty">Sin fiados registrados</div>
        <div v-for="f in fiadosCliente" :key="f.id" class="item">
          <div class="info" style="flex: 1">
            <div class="nm">
              Venta {{ fmtFH(f.fechaVenta) }} · Total {{ fmt(f.total) }} · Abonado {{ fmt(f.abonado) }} ·
              <b v-if="saldoPendienteDe(f) > 0" class="neg">Debe {{ fmt(saldoPendienteDe(f)) }}</b>
              <span v-else class="pos">Pagado</span>
            </div>
            <div v-if="f.fechaVencimiento" class="det">
              Vence el {{ fmtFechaCorta(f.fechaVencimiento) }}
              <b v-if="esFiadoVencido(f)" class="neg"> · VENCIDO</b>
            </div>
            <div v-if="f.abonos.length" class="det">
              {{ f.abonos.length }} {{ plural(f.abonos.length, 'abono') }} · Último
              {{ fmtFH(f.abonos[f.abonos.length - 1].fecha) }} ·
              {{ fmt(f.abonos[f.abonos.length - 1].monto) }}
            </div>
          </div>
          <!-- Oleada 2: abonar/saldar desde la ficha, sin salir a Fiados. -->
          <div v-if="saldoPendienteDe(f) > 0" style="display: flex; flex-direction: column; gap: 0.4rem">
            <button class="link-btn" :aria-label="'Abonar al fiado de ' + f.cliente" @click="fiadoAbono = f">
              Abonar
            </button>
            <button class="link-btn" :aria-label="'Saldar el fiado de ' + f.cliente" @click="saldar(f)">Saldar</button>
          </div>
        </div>
      </div>
      <AbonoFiadoModal :fiado="fiadoAbono" @cerrar="fiadoAbono = null" @registrado="trasAbono" />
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
        <p class="texto-08" style="color: var(--mut); margin: 0.5rem 0 0">
          Solo aparecen personas que deben algo o han debido: el directorio es solo para fiados, no para cada comprador
          en efectivo.
        </p>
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
          v-for="c in deudoresFiltrados"
          :key="c.id"
          class="item"
          role="button"
          tabindex="0"
          :aria-label="'Ver ficha de ' + c.nombre"
          @click="abrirFicha(c.id)"
          @keydown="teclaActiva($event, () => abrirFicha(c.id))"
          style="cursor: pointer"
        >
          <div class="info" style="flex: 1">
            <div class="nm">{{ c.nombre }}</div>
            <div class="det">
              Debe <b class="neg">{{ fmt(clientesStore.saldoDe(c.id)) }}</b>
              <span v-if="c.telefono"> · {{ c.telefono }}</span>
            </div>
            <div v-if="c.notas" class="det">{{ c.notas }}</div>
          </div>
          <span class="link-btn">Ver ficha →</span>
        </div>
      </div>

      <!-- YA NO DEBEN -->
      <div v-if="sinDeudaFiltrados.length" class="card">
        <h2 class="card-title">
          <icon name="check" :size="18" :color="'var(--mut)'"></icon> Ya no deben ({{ sinDeudaFiltrados.length }})
        </h2>
        <div
          v-for="c in sinDeudaFiltrados"
          :key="c.id"
          class="item"
          role="button"
          tabindex="0"
          :aria-label="'Ver ficha de ' + c.nombre"
          @click="abrirFicha(c.id)"
          @keydown="teclaActiva($event, () => abrirFicha(c.id))"
          style="cursor: pointer"
        >
          <div class="info" style="flex: 1">
            <div class="nm">{{ c.nombre }}</div>
            <div class="det">
              <span class="pos">Al día</span>
              <span v-if="c.telefono"> · {{ c.telefono }}</span>
            </div>
            <div v-if="c.notas" class="det">{{ c.notas }}</div>
          </div>
          <span class="link-btn">Ver ficha →</span>
        </div>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { useRoute, useRouter } from 'vue-router';
import { n } from '../utils/numero';
import { fmt, fmtFH } from '../utils/formato';
import { generarTextoRecordatorioCliente } from '../utils/whatsapp';
import type { Cliente, Fiado } from '../types';
import { useClientesStore } from '../stores/useClientesStore';
import { useFiadosStore, saldoPendienteDe, esFiadoVencido } from '../stores/useFiadosStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useCompartir } from '../composables/useCompartir';
import AbonoFiadoModal from '../components/AbonoFiadoModal.vue';
import { useUIStore } from '../stores/useUIStore';
import { useRecibo } from '../composables/useRecibo';
import { ultimoAbonoDe } from '../stores/useFiadosStore';
import { teclaActiva } from '../utils/teclado';
import { plural, contienePlegado, plegarAcentos } from '../utils/texto';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';

const clientesStore = useClientesStore();
const fiadosStore = useFiadosStore();
const configStore = useConfigStore();
const { compartirPorWhatsApp } = useCompartir();
const ui = useUIStore();
const recibo = useRecibo();
const route = useRoute();
const router = useRouter();

// R3 P13: la ruta /clientes/:id pasa el id como prop (props:true);
// si se monta sin router (tests), el prop manda y route.params es el respaldo.
const props = defineProps({
  id: { type: String, default: '' },
});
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
const deudoresFiltrados = computed(() => filtrar(clientesStore.deudores));
const sinDeudaFiltrados = computed(() => filtrar(clientesStore.sinDeuda));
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
const edicion = ref({ telefono: '', notas: '', limiteCredito: '' });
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

/** Tras abonar, la ficha se refresca en el sitio (sin salir de ella). */
async function trasAbono() {
  await clientesStore.actualizarSaldos();
  await cargarFichaDesdeRuta();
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
        const abono = ultimoAbonoDe(actualizado);
        if (abono) recibo.ofrecerReciboAbono(actualizado, abono);
        await trasAbono();
      } catch (e) {
        toastMsg(mensajeErrorClaro(e), TOAST.BAD);
      }
    },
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
    const valor = n(limiteTexto);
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
 * Recordar por WhatsApp (#2): abre el compartir con el mensaje ya
 * escrito (saldo total, desde cuándo debe y el vencimiento más
 * cercano). NADA de envío automático: el jefe ve el mensaje y lo
 * envía. Sin teléfono o sin deuda el botón está desactivado.
 */
async function recordarClientePorWhatsApp() {
  const c = seleccionado.value;
  if (!c) return;
  if (!c.telefono) {
    toastMsg('Añade el teléfono del cliente para recordarle por WhatsApp', TOAST.WARN);
    return;
  }
  const saldo = clientesStore.saldoDe(c.id);
  if (saldo <= 0) {
    toastMsg(c.nombre + ' no debe nada ahora', TOAST.WARN);
    return;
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
  const texto = generarTextoRecordatorioCliente({
    nombreTienda: configStore.cfg.nombre || 'Tienda Pro',
    cliente: c.nombre,
    saldoTotal: saldo,
    fechaMasAntigua: fechaMasAntigua || null,
    vencimientoMasCercano: vencimientoMasCercano || null,
  });
  await compartirPorWhatsApp(texto, c.telefono);
}
</script>
