<template>
  <section v-if="sec === 'tienda-ahora'" class="fade-up">
    <h1 class="view-title">La tienda ahora mismo</h1>

    <!-- 2026-12-10: «Ventas en conflicto» (Lote A8) unida a esta
         sección: el bloque de arriba resuelve las ventas en conflicto
         sin salir de «La tienda ahora mismo». -->
    <BloqueConflictos />

    <!-- W5 (2026-12-09): sin nube no hay tiempo real ni presencia que
         mostrar: las ventas de otros teléfonos no llegan a este. En
         local, las cifras de abajo son solo de ESTE teléfono. -->
    <div v-if="sinNube" class="card">
      <div class="info-box" style="margin-bottom: 0">
        Modo local: sin cuenta en la nube no hay tiempo real. Aquí ves solo las ventas de este teléfono; las de tu
        equipo en sus teléfonos no llegan sin nube. Entra en Más → Nube y cuenta para verlas en vivo.
      </div>
    </div>

    <!-- Estado del tiempo real (Lote A9b) -->
    <div class="card">
      <h2 class="card-title">
        <span class="dot-vivo" :class="{ apagado: nube.estadoTiempoReal !== 'en-vivo' }"></span>
        {{ textoEstadoTiempoReal }}
      </h2>
      <div class="det">{{ detalleEstadoTiempoReal }}</div>
      <div v-if="nube.estadoTiempoReal === 'en-vivo' && nube.ultimoEventoTiempoReal" class="det">
        Último cambio recibido {{ formatearUltimoContacto(nube.ultimoEventoTiempoReal) }}
      </div>
      <button
        v-if="nube.estadoTiempoReal === 'error'"
        class="btn ghost"
        style="margin-top: 0.6rem"
        @click="nube.reintentarTiempoReal()"
      >
        Reintentar
      </button>
    </div>

    <!-- Sin equipo: la vista explica para qué sirve y lleva a Equipo -->
    <div v-if="equipo.empleadosActivos.length === 0" class="card">
      <div class="info-box" style="margin-bottom: 0.6rem">
        Aún no tienes empleados: aquí verás las ventas del día por empleado, quién está vendiendo y las alertas, en
        vivo, cuando tu equipo venda desde sus teléfonos. Crea tu primer empleado en Equipo.
      </div>
      <button class="btn ghost" @click="ir(router, 'equipo')">Ir a Equipo</button>
    </div>

    <template v-else>
      <!-- Ventas de hoy -->
      <div class="grid2">
        <div class="stat">
          <div class="lbl"><icon name="trend" :size="13" :color="'var(--mut)'"></icon> Ventas hoy</div>
          <div class="val" style="color: var(--pri-txt)">{{ fmt(resumen.ventasHoyTotal) }}</div>
          <div class="stat-sub">{{ resumen.ventasHoyCantidad }} {{ plural(resumen.ventasHoyCantidad, 'venta') }}</div>
        </div>
        <div class="stat">
          <div class="lbl">
            <icon name="wallet" :size="13" :color="'var(--mut)'"></icon> Efectivo desde el último arqueo
          </div>
          <div class="val" style="color: var(--pri-txt)">{{ fmt(resumen.efectivoDesdeArqueo) }}</div>
          <div v-if="resumen.ultimoArqueoFecha" class="stat-sub">
            Último arqueo {{ formatearUltimoContacto(resumen.ultimoArqueoFecha) }}
          </div>
          <div v-else class="stat-sub">Sin arqueos todavía</div>
        </div>
      </div>

      <!-- Ventas por empleado -->
      <div class="card">
        <h2 class="card-title"><icon name="users" :size="18"></icon> Ventas por empleado (hoy)</h2>
        <div v-for="f in resumen.porEmpleado" :key="f.empleadoId" class="item">
          <span class="lbl">{{ f.nombre }}</span>
          <span>
            <span class="muted">{{ f.cantidad }} {{ plural(f.cantidad, 'venta') }} · </span><b>{{ fmt(f.total) }}</b>
          </span>
        </div>
      </div>

      <!-- Presencia: solo con nube. Sin ella, cada empleado salía como
           «Sin conexión · Nunca» aunque estuviera vendiendo (W5). -->
      <div v-if="!sinNube" class="card">
        <h2 class="card-title"><icon name="zap" :size="18"></icon> Quién está vendiendo</h2>
        <div v-for="p in resumen.presencia" :key="p.empleadoId" class="item">
          <span class="lbl">
            {{ p.nombre }}
            <span class="muted"> · {{ textoCaminoTienda(p.camino) }}</span>
          </span>
          <span class="muted">{{ formatearUltimoContacto(p.ultimoContacto) }}</span>
        </div>
      </div>

      <!-- Alertas -->
      <div class="card">
        <h2 class="card-title"><icon name="alert" :size="18"></icon> Alertas</h2>
        <div v-if="resumen.alertas.length === 0" class="det">Sin alertas por ahora.</div>
        <div v-for="a in resumen.alertas" :key="a.tipo + (a.empleadoId ?? '')" class="item">
          <span class="lbl">
            <b>{{ a.titulo }}</b>
            <br />
            <span class="muted">{{ a.detalle }}</span>
            <span v-if="a.ultimoContacto" class="muted"> · {{ formatearUltimoContacto(a.ultimoContacto) }}</span>
          </span>
          <button class="btn ghost btn-inline" @click="ir(router, a.destino, a.refId)">Ver</button>
        </div>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
/**
 * «La tienda ahora mismo» (Lote A9b, diseño §7.1): vista solo del jefe
 * (el guard de modo empleado solo deja 'ventas' y 'ventas-abonos', así
 * que el empleado nunca llega aquí ni por enlace profundo).
 *
 * No calcula nada: llama a `resumenTiendaAhora` con lo que ya tienen los
 * stores. Cuando llega un cambio por Realtime, el store hace un tirón
 * corto que recarga los stores y este resumen se actualiza solo; sin
 * tiempo real, la vuelta de fondo de 45 s hace lo mismo, solo más tarde.
 */
import { computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useVentasStore } from '../stores/useVentasStore';
import { useEquipoStore } from '../stores/useEquipoStore';
import { useProductosStore } from '../stores/useProductosStore';
import { useCajaStore } from '../stores/useCajaStore';
import { useFiadosStore } from '../stores/useFiadosStore';
import { useRedTiendaStore, type CaminoTienda } from '../stores/useRedTiendaStore';
import { useNubeStore } from '../stores/useNubeStore';
import { resumenTiendaAhora } from '../services/tiendaAhora';
import BloqueConflictos from '../components/BloqueConflictos.vue';
import { formatearUltimoContacto } from '../services/empleados';
import { fmt } from '../utils/formato';
import { plural } from '../utils/texto';
import { ir } from '../utils/navegacion';

const sec = 'tienda-ahora';
const router = useRouter();
const ventas = useVentasStore();
const equipo = useEquipoStore();
const productos = useProductosStore();
const caja = useCajaStore();
const fiados = useFiadosStore();
const red = useRedTiendaStore();
const nube = useNubeStore();

onMounted(() => {
  // Ventas y productos ya se cargan al arrancar; arqueos, fiados y
  // equipo son perezosos y cada vista los asegura al entrar.
  void equipo.cargaEquipo.asegurar();
  void caja.asegurarArqueos();
  void fiados.asegurarFiados();
});

const resumen = computed(() =>
  resumenTiendaAhora({
    ventas: ventas.ventas,
    empleados: equipo.empleados,
    presencia: red.presencia,
    dispositivos: equipo.dispositivos,
    productosAgotados: productos.productosAgotados,
    productosBajoStock: productos.productosBajoStock,
    arqueos: caja.arqueosOrdenados,
    fiados: fiados.fiados,
  })
);

/**
 * Sin nube no hay tiempo real (W5, 2026-12-09): `sesionCorreo` es null
 * cuando nunca se entró con cuenta. En ese caso la vista avisa que es
 * modo local y esconde la presencia (sin sync, todos salen como «Sin
 * conexión · Nunca» aunque estén vendiendo). Las ventas de hoy y las
 * alertas siguen siendo datos locales reales de este teléfono.
 */
const sinNube = computed(() => !nube.sesionCorreo);

function textoCaminoTienda(camino: CaminoTienda): string {
  return camino === 'local' ? 'Por WiFi' : camino === 'nube' ? 'Por nube' : 'Sin conexión';
}

const textoEstadoTiempoReal = computed(() => {
  switch (nube.estadoTiempoReal) {
    case 'en-vivo':
      return 'En vivo';
    case 'conectando':
      return 'Conectando al tiempo real…';
    case 'error':
      return 'Sin tiempo real';
    case 'sin-sesion':
      return 'Sin sesión en la nube';
    default:
      return 'Tiempo real apagado';
  }
});

const detalleEstadoTiempoReal = computed(() => {
  switch (nube.estadoTiempoReal) {
    case 'en-vivo':
      return 'Las ventas aparecen aquí en cuanto se cobran en otro teléfono.';
    case 'conectando':
      return 'Estableciendo la suscripción en vivo…';
    case 'error':
      return 'No se pudo mantener la suscripción en vivo. La tienda sigue actualizándose cada 45 s y con «Sincronizar ahora».';
    case 'sin-sesion':
      return 'Entra con tu cuenta en Más → Nube y cuenta para ver las ventas en vivo. Mientras tanto, aquí ves los datos de este teléfono.';
    default:
      return 'El tiempo real se activa al entrar con tu cuenta en la nube.';
  }
});
</script>

<style scoped>
/* Mismo punto verde que la tarjeta del Dashboard (Lote A9b). */
.dot-vivo {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #22c55e;
  flex-shrink: 0;
  animation: pulse 1.8s infinite;
}

.dot-vivo.apagado {
  background: var(--mut);
  animation: none;
}
</style>
