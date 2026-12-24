<script setup lang="ts">
/**
 * Indicador de estado de la sincronización en la nube, junto al nombre
 * de la tienda en el header. Punto de color + texto corto; al tocarlo
 * abre la cuenta nube.
 *
 * Rojo SOLO ante un error real de sync (3.3). «Sin conexión» y «sin
 * sincronizar» son estados neutros (ámbar/gris, sin alarma): con internet
 * intermitente lo normal es pasar ratos sin sync y los datos viven en el
 * teléfono; el rojo permanente enseñaba a ignorarlo justo cuando apareciera
 * un error real.
 *
 * Estados:
 * - Sin conexión (ámbar): el navegador está offline.
 * - Al día (verde): sesión iniciada y última sync correcta reciente.
 * - Sync incompleta (ámbar): divergencia conocida (cuarentena,
 *   inválidos sin aplicar o última vuelta parcial): nunca «Al día».
 * - Sincronizando… (amarillo): hay una vuelta en curso.
 * - Error de sync (rojo): la última vuelta falló de verdad.
 * - Sin sincronizar (ámbar): sesión iniciada pero sin sync correcta
 *   reciente (más de un día) o aún ninguna.
 * - Reconectando… (ámbar): la sesión no se pudo comprobar (sin red al
 *   arrancar); se reintenta sola, sin cerrar la sesión.
 * - Comprobando sesión… (gris): hay sesión guardada sin correo legible
 *   y se está restaurando; nunca «Sin sesión» falso en ese rato. Con
 *   correo guardado y última sincronización guardada, el estado
 *   resuelve al instante en local («Al día · hoy HH:MM») sin esperar
 *   a la red; la restauración sigue corriendo detrás.
 * - Sin sesión (gris): comprobado que no hay cuenta conectada.
 * - N en cola (ámbar, Lote A5): hay ventas de este teléfono sin subir;
 *   manda sobre «Sin conexión» / «Al día» / «Sin sesión» porque el que
 *   vende sin internet tiene que ver que sus ventas están esperando
 *   («N ventas en cola, se pasarán solas»), no que todo está al día.
 *   Solo «Sincronizando…» y el error real mandan más. Solo cuando hay
 *   destino (sesión de nube, equipo o sesión de empleado): sin destino
 *   no hay nada que las pase y el estado es «Sin nube» (ver `solo-local`).
 * - Sin nube (gris): modo solo local, sin sesión de nube ni equipo:
 *   los cambios se guardan solo en este teléfono; no hay cola que se
 *   vacíe porque no hay a dónde mandar nada.
 */
import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import { useNubeStore } from '../stores/useNubeStore';
import { useRedTiendaStore } from '../stores/useRedTiendaStore';
import { cargarStoresEmpleados, useEmpleadoDormido } from '../stores/empleadosDormidos';
// C1: la conectividad real (plugin nativo en Android, useOnline en web).
// «Sin conexión» si CUALQUIERA de las dos fuentes dice que no hay:
// en Android manda el plugin nativo, en web ambas coinciden.
import { online as conectividadOnline } from '../services/conectividad';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { fmtUltimaSync } from '../utils/formato';

const props = defineProps({ online: { type: Boolean, default: true } });

const emit = defineEmits(['abrir-cuenta']);

const nube = useNubeStore();
const red = useRedTiendaStore();
// Dormir de verdad (ADR-0015): sin import estático del store de
// empleados; con la llave encendida llega por import() dinámico.
const empleado = useEmpleadoDormido();
if (CUENTAS_EMPLEADOS_ACTIVO)
  void cargarStoresEmpleados().catch((e) => console.warn('no cargó el chunk de empleados', e));

// Badge persistente (Z4-10): filas en cuarentena o descartes sin
// revisar. Antes solo se veían abriendo el panel de sync; una fila que
// no sube puede llevar semanas invisible creyendo que la nube lo tiene
// todo. Se refresca al montar, cada 30 s y tras cada vuelta de sync
// (cambia el resumen); tocar el indicador abre «Nube y sincronización»,
// donde se revisan.
const pendientesRevision = computed(() => nube.pendientesRevision.totalParaBadge);
let temporizador: ReturnType<typeof setInterval> | null = null;
async function refrescarPendientes() {
  // Una sola vía de conteo: el motor (useNubeStore). Aquí solo se pide
  // el refresco; el número sale de `totalParaBadge`, sin doble conteo.
  await nube.actualizarPendientesRevision();
}
onMounted(() => {
  void refrescarPendientes();
  temporizador = setInterval(() => void refrescarPendientes(), 30000);
});
onBeforeUnmount(() => {
  if (temporizador) clearInterval(temporizador);
});
watch(
  () => nube.ultimoResumen,
  () => void refrescarPendientes()
);

/**
 * ¿Hay a dónde mandar los cambios? Nube (sesión iniciada), red local
 * (hay equipo emparejado) o sesión de empleado activa (su destino es
 * el jefe, aunque la red local aún no haya calculado `hayEquipo`).
 * Sin destino, la cola no se vacía nunca: no hay consumidor que la
 * drene (prueba 2026-12-09: «1 en cola» toda la sesión en modo local).
 * En ese caso el indicador NO promete «se pasarán solas»: dice el
 * estado honesto (ver `solo-local` abajo). El contador en sí
 * (`ventasEnCola`) se sigue calculando igual: si luego se entra a la
 * nube, la primera subida manda todo lo local.
 */
const hayDestinoSync = computed(
  () =>
    !!nube.sesionCorreo ||
    !!nube.sesionGuardadaCorreo ||
    red.hayEquipo ||
    (CUENTAS_EMPLEADOS_ACTIVO && empleado.value.haySesionEmpleado)
);

const estadoBase = computed(() => {
  // Camino local (Lote A7): con equipo emparejado y canal persistente
  // abierto, el indicador dice por dónde van los datos («En red local ·
  // 2 empleados»), no solo «Al día». La cola se vacía sola por local en
  // menos de 1 s, así que el texto de camino manda sobre «N en cola».
  // Sin canal local, la lógica de siempre sigue valiendo (cola, nube,
  // sin conexión): la nube es el respaldo.
  // Con divergencia conocida (cuarentena, inválidos sin aplicar o
  // última vuelta parcial) el camino local no pinta verde: «En red
  // local» con clase ok se leía como «todo al día» habiendo datos sin
  // subir o sin aplicar. Cae a la lógica de abajo (cola / parcial).
  if (red.hayEquipo && red.camino === 'local' && red.textoIndicador && !nube.diverge) {
    return {
      clave: 'camino-local',
      texto: red.textoIndicador,
      clase: 'ok',
      aria: red.textoIndicador,
    };
  }
  // Modo solo local, sin destino de sincronización (prueba 2026-12-09):
  // hay cambios guardados pero no hay nube ni equipo al que mandarlos,
  // así que la cola no se vaciará nunca. No mostrar «N en cola, se
  // pasarán solas» (falso: nadie los va a pasar) ni «Sin conexión»
  // (irrelevante sin destino): el estado honesto es «Sin nube».
  if (nube.ventasEnCola > 0 && !hayDestinoSync.value) {
    return {
      clave: 'solo-local',
      texto: 'Sin nube',
      clase: 'idle',
      aria: 'Sin nube: los cambios se guardan solo en este teléfono',
    };
  }
  // Cola de ventas (Lote A5, requisito de Alain 2026-12-07): si hay
  // ventas sin subir, el indicador lo dice claro («N en cola») en vez
  // de «Sin conexión» / «Al día» / «Sin sesión»: el que vende sin
  // internet tiene que ver que sus ventas están esperando, no que todo
  // está al día. Solo «Sincronizando…» y el error real mandan más.
  // Solo con destino: sin nube ni equipo no hay nada que las pase.
  if (
    hayDestinoSync.value &&
    nube.ventasEnCola > 0 &&
    nube.estado !== 'sincronizando' &&
    nube.estado !== 'error' &&
    nube.estado !== 'en-pausa'
  ) {
    const n = nube.ventasEnCola;
    return {
      clave: 'en-cola',
      texto: `${n} en cola`,
      clase: 'warn',
      aria: `${n === 1 ? '1 venta' : `${n} ventas`} en cola, se pasarán solas`,
    };
  }
  if (!props.online || !conectividadOnline.value)
    return { clave: 'sin-conexion', texto: 'Sin conexión', clase: 'warn', aria: 'Sin conexión' };
  switch (nube.estado) {
    case 'en-pausa':
      return {
        clave: 'en-pausa',
        texto: 'En pausa',
        clase: 'warn',
        aria: 'En pausa desde que restauraste una copia: nada se sube ni se baja',
      };
    case 'parcial':
      // Divergencia conocida: nunca «Al día» (ver `diverge` en el store).
      return {
        clave: 'parcial',
        texto: 'Sync incompleta',
        clase: 'warn',
        aria: 'Sincronización incompleta: hay datos sin subir o sin aplicar',
      };
    case 'al-dia':
      return { clave: 'al-dia', texto: 'Al día', clase: 'ok', aria: 'Al día' };
    case 'sincronizando':
      return { clave: 'sincronizando', texto: 'Sincronizando…', clase: 'sync', aria: 'Sincronizando' };
    case 'error':
      return { clave: 'error', texto: 'Error de sync', clase: 'off', aria: 'Error de sync' };
    case 'sin-sincronizar':
      return { clave: 'sin-sincronizar', texto: 'Sin sincronizar', clase: 'warn', aria: 'Sin sincronizar' };
    case 'comprobando-sesion':
      return {
        clave: 'comprobando-sesion',
        texto: 'Comprobando sesión…',
        clase: 'idle',
        aria: 'Comprobando sesión',
      };
    case 'sesion-pendiente':
      return { clave: 'sesion-pendiente', texto: 'Reconectando…', clase: 'warn', aria: 'Reconectando' };
    default:
      return { clave: 'sin-sesion', texto: 'Sin sesión', clase: 'idle', aria: 'Sin sesión' };
  }
});

// Pieza 11 (frente 29): la fecha de la última copia completa va en el
// chip, visible, en TODOS los estados («Al día · hoy 10:32», «3 en
// cola · ayer 21:05»): sin fecha, «Al día» de hace tres días se leía
// igual que el de ahora. Se acorta el estado si hace falta, nunca se
// quita la fecha. `ahoraMs` del store la envejece con la app abierta.
const fechaUltimaSync = computed(() => fmtUltimaSync(nube.ultimaSync, nube.ahoraMs));
const estado = computed(() => {
  const base = estadoBase.value;
  if (!fechaUltimaSync.value) return base;
  return {
    ...base,
    texto: `${base.texto} · ${fechaUltimaSync.value}`,
    aria: `${base.aria}. Última sincronización completa: ${fechaUltimaSync.value}`,
  };
});
</script>

<template>
  <button
    type="button"
    class="sync-ind"
    :class="'sync-' + estado.clase"
    :data-estado="estado.clave"
    :aria-label="
      'Sincronización: ' +
      estado.aria +
      (pendientesRevision > 0
        ? `. ${pendientesRevision} ${pendientesRevision === 1 ? 'fila pendiente' : 'filas pendientes'} de revisión sin subir o sin decidir.`
        : '') +
      (CUENTAS_EMPLEADOS_ACTIVO ? ' Abrir cuenta nube.' : ' Abrir nube y sincronización.')
    "
    @click="emit('abrir-cuenta')"
  >
    <span class="sync-dot" aria-hidden="true"></span>
    <span class="sync-txt">{{ estado.texto }}</span>
    <span v-if="pendientesRevision > 0" class="badge out sync-badge" data-pendientes-revision aria-hidden="true">
      {{ pendientesRevision }}
    </span>
  </button>
</template>

<style scoped>
.sync-badge {
  margin-left: 0.3rem;
}

/* Estado neutro de aviso (sin conexión / sin sync reciente / reconectando):
 * ámbar, sin la alarma del rojo (.sync-off de styles.css, solo para error).
 * El ámbar claro translúcido sobre el azul dejaba el texto blanco en
 * 3,98:1 (falla AA); ámbar oscuro translúcido da 6,8:1 y el punto
 * ámbar claro sigue diciendo «aviso» de un vistazo. */
.sync-warn {
  background: rgb(146 64 14 / 55%);
  border-color: rgb(251 191 36 / 65%);
}

.sync-warn .sync-dot {
  background: #fbbf24;
}
</style>
