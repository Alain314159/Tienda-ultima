<template>
  <section v-if="sec === 'clientes'" class="fade-up">
    <!-- FICHA DE UN CLIENTE -->
    <template v-if="seleccionado">
      <div class="card">
        <button class="link-btn" @click="volverLista">← Volver a clientes</button>
        <h2 class="card-title" style="margin-top: 0.5rem">
          <icon name="users" :size="18" :color="mutColor"></icon> {{ seleccionado.nombre }}
        </h2>
        <div class="det" style="margin-bottom: 0.5rem">
          Debe ahora:
          <b :class="clientesStore.saldoDe(seleccionado.id) > 0 ? 'neg' : 'pos'">{{
            fmt(clientesStore.saldoDe(seleccionado.id))
          }}</b>
          · {{ fiadosCliente.length }} fiado(s) en total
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
        <button class="btn ok" :disabled="guardandoEdicion" @click="guardarEdicion">
          {{ guardandoEdicion ? 'Guardando…' : 'Guardar datos' }}
        </button>
      </div>

      <div class="card">
        <h2 class="card-title"><icon name="list" :size="18" :color="mutColor"></icon> Historial de fiados</h2>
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
              {{ f.abonos.length }} abono(s) · Último {{ fmtFH(f.abonos[f.abonos.length - 1].fecha) }} ·
              {{ fmt(f.abonos[f.abonos.length - 1].monto) }}
            </div>
          </div>
          <router-link class="link-btn" :to="{ name: 'fiados' }">Ver fiados</router-link>
        </div>
      </div>
    </template>

    <!-- LISTA DE CLIENTES -->
    <template v-else>
      <div class="balance">
        <div class="lbl"><icon name="users" :size="14" color="#fff"></icon> Total por cobrar a clientes</div>
        <div class="val">{{ fmt(clientesStore.totalPorCobrarClientes) }}</div>
        <div class="sub">
          {{ clientesStore.deudores.length }} deudor(es) · {{ clientesStore.clientes.length }} cliente(s) en total
        </div>
      </div>

      <div class="card">
        <h2 class="card-title"><icon name="search" :size="18" :color="mutColor"></icon> Buscar cliente</h2>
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
        <p style="font-size: 0.8rem; color: var(--mut); margin: 0.5rem 0 0">
          Solo aparecen personas que deben algo o han debido: el directorio es solo para fiados, no para cada comprador
          en efectivo.
        </p>
      </div>

      <!-- DEBEN AHORA -->
      <div class="card">
        <h2 class="card-title">
          <icon name="alert" :size="18" color="#dc2626"></icon> Deben ahora ({{ deudoresFiltrados.length }})
        </h2>
        <div v-if="deudoresFiltrados.length === 0" class="empty">Nadie debe ahora</div>
        <div v-for="c in deudoresFiltrados" :key="c.id" class="item" @click="abrirFicha(c.id)" style="cursor: pointer">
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
          <icon name="check" :size="18" :color="mutColor"></icon> Ya no deben ({{ sinDeudaFiltrados.length }})
        </h2>
        <div v-for="c in sinDeudaFiltrados" :key="c.id" class="item" @click="abrirFicha(c.id)" style="cursor: pointer">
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
import { useRoute, useRouter } from 'vue-router';
import { fmt, fmtFH } from '../utils/formato';
import type { Cliente, Fiado } from '../types';
import { useClientesStore } from '../stores/useClientesStore';
import { useFiadosStore, saldoPendienteDe, esFiadoVencido } from '../stores/useFiadosStore';
import { useConfigStore } from '../stores/useConfigStore';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro } from '../utils/errorClaro';

const configStore = useConfigStore();
const clientesStore = useClientesStore();
const fiadosStore = useFiadosStore();
const route = useRoute();
const router = useRouter();

const sec = 'clientes';
// Carga perezosa (4.8): `clientes` y `fiados` no se cargan al arrancar;
// la vista asegura las dos al entrar (los saldos se calculan de los fiados).
onMounted(async () => {
  await Promise.all([clientesStore.asegurarClientes(), fiadosStore.asegurarFiados()]);
  await clientesStore.actualizarSaldos();
  await cargarFichaDesdeRuta();
});
const mutColor = computed(() => (configStore.tema === 'dark' ? '#94a3b8' : '#6b7280'));

// ===== BÚSQUEDA (local a la vista) =====
const busq = ref('');
const deudoresFiltrados = computed(() => filtrar(clientesStore.deudores));
const sinDeudaFiltrados = computed(() => filtrar(clientesStore.sinDeuda));
function filtrar(lista: Cliente[]): Cliente[] {
  const q = busq.value.trim().toLocaleLowerCase('es-ES');
  if (!q) return lista;
  return lista.filter(
    (c) =>
      c.nombre.toLocaleLowerCase('es-ES').includes(q) ||
      (c.telefono || '').toLocaleLowerCase('es-ES').includes(q) ||
      (c.notas || '').toLocaleLowerCase('es-ES').includes(q)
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
const edicion = ref({ telefono: '', notas: '' });
const guardandoEdicion = ref(false);

async function cargarFichaDesdeRuta() {
  const id = typeof route.params.id === 'string' ? route.params.id : '';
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
  edicion.value = { telefono: c.telefono || '', notas: c.notas || '' };
  fiadosCliente.value = await clientesStore.fiadosDeCliente(id);
}

watch(
  () => route.params.id,
  () => void cargarFichaDesdeRuta()
);

function abrirFicha(id: string) {
  void router.push({ name: 'clientes-detalle', params: { id } });
}

function volverLista() {
  void router.push({ name: 'clientes' });
}

async function guardarEdicion() {
  const c = seleccionado.value;
  if (!c) return;
  guardandoEdicion.value = true;
  try {
    const actualizado = await clientesStore.actualizarCliente(c.id, {
      telefono: edicion.value.telefono,
      notas: edicion.value.notas,
    });
    seleccionado.value = actualizado;
    toastMsg('Datos de ' + actualizado.nombre + ' guardados');
  } catch (e) {
    toastMsg(mensajeErrorClaro(e), TOAST.BAD);
  } finally {
    guardandoEdicion.value = false;
  }
}
</script>
