<template>
  <!-- TIENDAS (multi-tienda 2026-12-24): cada tienda tiene sus datos
       separados en este teléfono. Cambiar de tienda recarga la app. -->
  <div data-seccion="tiendas">
    <p class="tiendas-ayuda">
      Cada tienda guarda sus productos, ventas y caja por separado en este teléfono. Al cambiar de tienda, la aplicación
      se recarga con los datos de la tienda elegida.
    </p>

    <ul class="tiendas-lista">
      <li v-for="tienda in tiendas" :key="tienda.id" class="tiendas-fila" :class="{ activa: esActiva(tienda) }">
        <button
          type="button"
          class="tiendas-principal"
          :data-tienda="tienda.id"
          :aria-current="esActiva(tienda) ? 'true' : undefined"
          :aria-label="
            esActiva(tienda)
              ? 'Tienda activa: ' + nombreVisible(tienda)
              : 'Cambiar a la tienda ' + nombreVisible(tienda)
          "
          @click="cambiar(tienda)"
        >
          <icon name="store" :size="20"></icon>
          <span class="tiendas-txt">
            <b>{{ nombreVisible(tienda) }}</b>
            <small>{{ detalle(tienda) }}</small>
          </span>
          <span v-if="esActiva(tienda)" class="tiendas-marca"><icon name="check" :size="14"></icon> Activa</span>
          <span v-else class="tiendas-cambiar">Cambiar</span>
        </button>
        <span class="tiendas-acciones">
          <button
            type="button"
            class="tiendas-icono"
            :data-renombrar="tienda.id"
            :aria-label="'Renombrar la tienda ' + nombreVisible(tienda)"
            @click="renombrar(tienda)"
          >
            <icon name="edit" :size="17"></icon>
          </button>
          <button
            v-if="tienda.id !== 'principal'"
            type="button"
            class="tiendas-icono tiendas-icono--bad"
            :data-eliminar="tienda.id"
            :aria-label="'Eliminar la tienda ' + nombreVisible(tienda)"
            @click="eliminar(tienda)"
          >
            <icon name="trash" :size="17"></icon>
          </button>
        </span>
      </li>
    </ul>

    <button type="button" class="btn pri tiendas-crear" data-accion="crear-tienda" @click="crear">
      <icon name="plus" :size="16" color="#fff"></icon> Crear tienda
    </button>
    <p class="tiendas-ayuda">
      La tienda nueva empieza vacía: sin productos, sin ventas y sin caja. La tienda principal no se puede eliminar.
    </p>
  </div>
</template>

<script setup lang="ts">
/**
 * Sección «Tiendas» de Ajustes (multi-tienda): lista con la activa
 * marcada, cambio en un toque (recarga), crear con nombre en diálogo,
 * renombrar y eliminar (no principal) con confirmación fuerte y PIN
 * si está activo. Todo el registro vive en services/registroTiendas
 * (contrato de la pizarra); aquí solo se presenta y se pide.
 */
import { computed, ref } from 'vue';
import {
  leerRegistro,
  crearTienda,
  cambiarTienda,
  renombrarTienda,
  tiendaCargada,
} from '../../services/registroTiendas';
import { eliminarTienda } from '../../services/eliminarTienda';
import { useConfigStore } from '../../stores/useConfigStore';
import { useUIStore } from '../../stores/useUIStore';
import { toastMsg } from '../../utils/toast';
import { mensajeErrorClaro } from '../../utils/errorClaro';
import { TOAST } from '../../constants';

defineOptions({ name: 'AjustesTiendas' });
const emit = defineEmits<{ cambio: [] }>();

type Tienda = ReturnType<typeof leerRegistro>['tiendas'][number];

const ui = useUIStore();
const configStore = useConfigStore();
const registro = ref(leerRegistro());

const tiendas = computed(() => registro.value.tiendas);

function refrescar() {
  registro.value = leerRegistro();
  emit('cambio');
}

/**
 * «Activa» en esta lista es la tienda CARGADA en esta pestaña (la de
 * la base abierta), no la activa del registro: si otra pestaña
 * cambió de tienda, esta sigue trabajando en la suya hasta recargar
 * y la lista debe decir eso, no lo contrario.
 */
function esActiva(tienda: Tienda): boolean {
  return tienda.id === tiendaCargada().id;
}

/**
 * Nombre que se muestra: el del registro, salvo la principal activa
 * con nombre propio en la configuración («Mi tienda»), que es el que
 * el dueño ya conoce y el que sale en recibos y listas de precios.
 */
function nombreVisible(tienda: Tienda): string {
  const cfgNombre = String(configStore.cfg.nombre ?? '').trim();
  if (tienda.id === 'principal' && esActiva(tienda) && cfgNombre && cfgNombre !== 'Tienda Pro') return cfgNombre;
  return tienda.nombre;
}

function detalle(tienda: Tienda): string {
  const partes: string[] = [];
  if (tienda.id === 'principal') partes.push('Tienda principal');
  else if (tienda.rol === 'matriz') partes.push('Matriz');
  else if (tienda.rol === 'sucursal') {
    const matriz = tiendas.value.find((t) => t.id === tienda.matrizId);
    partes.push(matriz ? 'Sucursal de ' + nombreVisible(matriz) : 'Sucursal');
  }
  partes.push(esActiva(tienda) ? 'Estás trabajando en esta tienda' : 'Toca para cambiar a esta tienda');
  return partes.join(' · ');
}

function mensajeError(e: unknown, defecto: string): string {
  return mensajeErrorClaro(e, defecto);
}

/**
 * Un toque en otra tienda cambia a ella (con recarga). Un toque en la
 * cargada no recarga; si otra pestaña dejó otra activa en el
 * registro, `cambiarTienda` restaura la cargada como activa.
 */
function cambiar(tienda: Tienda) {
  if (esActiva(tienda) && registro.value.activaId === tienda.id) return;
  try {
    cambiarTienda(tienda.id);
    refrescar();
  } catch (e) {
    toastMsg(mensajeError(e, 'No se pudo cambiar de tienda.'), TOAST.BAD);
    refrescar();
  }
}

async function crear() {
  const nombre = await ui.preguntar({
    titulo: 'Crear tienda',
    msg: 'Escribe el nombre de la tienda nueva. Empezará vacía, con sus datos separados de las demás.',
    placeholder: 'Nombre de la tienda',
    modo: 'nombre',
  });
  if (nombre === null) return;
  const limpio = nombre.trim();
  if (!limpio) {
    toastMsg('Escribe un nombre para la tienda.', TOAST.WARN);
    return;
  }
  try {
    await crearTienda(limpio);
  } catch (e) {
    toastMsg(mensajeError(e, 'No se pudo crear la tienda.'), TOAST.BAD);
    return;
  }
  refrescar();
  const creada = tiendas.value.find((t) => t.nombre === limpio);
  ui.confirmar({
    titulo: 'Tienda creada',
    msg:
      '«' +
      limpio +
      '» ya está en la lista. ¿Cambiar a ella ahora? La aplicación se recargará con sus datos (empieza vacía).',
    textoOk: 'Cambiar ahora',
    tono: 'pri',
    onOk: () => {
      if (creada) cambiar(creada);
    },
  });
}

async function renombrar(tienda: Tienda) {
  const nombre = await ui.preguntar({
    titulo: 'Renombrar tienda',
    msg: 'Escribe el nombre nuevo para «' + nombreVisible(tienda) + '».',
    placeholder: 'Nombre de la tienda',
    value: nombreVisible(tienda),
    modo: 'nombre',
  });
  if (nombre === null) return;
  const limpio = nombre.trim();
  if (!limpio) {
    toastMsg('Escribe un nombre para la tienda.', TOAST.WARN);
    return;
  }
  if (limpio === nombreVisible(tienda)) return;
  try {
    await renombrarTienda(tienda.id, limpio);
  } catch (e) {
    toastMsg(mensajeError(e, 'No se pudo renombrar la tienda.'), TOAST.BAD);
    return;
  }
  // Renombrar la activa también pone el nombre en su configuración,
  // para que barra, recibos y «Mi tienda» digan lo mismo que la lista.
  if (esActiva(tienda)) {
    configStore.cfg.nombre = limpio;
    void configStore.guardarCfg();
  }
  refrescar();
  toastMsg('Tienda renombrada', TOAST.OK);
}

/**
 * Eliminar: confirmación con el alcance, escribir el nombre exacto y
 * PIN si está activo (pedirPin no pide nada si el PIN no está activo).
 * La principal no ofrece el botón y el registro también la protege.
 *
 * La tienda ACTIVA no se puede eliminar (su base está abierta y el
 * registro lo rechaza): en vez de prometer un borrado que fallaría,
 * se avisa claro y se ofrece cambiar primero a la principal, que
 * recarga la app; desde allí, esta tienda ya se puede eliminar.
 */
function eliminar(tienda: Tienda) {
  if (tienda.id === 'principal') return;
  const nombre = nombreVisible(tienda);
  if (esActiva(tienda)) {
    ui.confirmar({
      titulo: 'Es la tienda activa',
      tono: 'pri',
      textoOk: 'Cambiar a la principal',
      msg:
        '«' +
        nombre +
        '» es la tienda que estás usando y no se puede eliminar mientras está abierta. ' +
        'Cambia primero a la tienda principal (la aplicación se recargará) y después vuelve aquí para eliminarla. ' +
        'No se borrará nada todavía.',
      onOk: () => {
        const principal = tiendas.value.find((t) => t.id === 'principal');
        if (principal) cambiar(principal);
      },
    });
    return;
  }
  if (registro.value.activaId === tienda.id) {
    // No es la cargada aquí, pero el registro la marca activa: puede
    // estar abierta en otra pestaña y eliminarla dejaría esa pestaña
    // escribiendo en una base borrada.
    toastMsg(
      '«' + nombre + '» está activa en otra pestaña: ciérrala o cambia de tienda allí antes de eliminarla.',
      TOAST.WARN
    );
    refrescar();
    return;
  }
  ui.confirmar({
    titulo: 'Eliminar tienda',
    tono: 'bad',
    textoOk: 'Continuar',
    msg:
      'Se eliminará «' +
      nombre +
      '» de este teléfono con todos sus productos, ventas, fiados, caja y sus copias automáticas guardadas en este teléfono. Las demás tiendas y sus copias no se tocan. No se puede deshacer.',
    onOk: () => {
      void confirmarNombreYEliminar(tienda, nombre);
    },
  });
}

async function confirmarNombreYEliminar(tienda: Tienda, nombre: string) {
  const escrito = await ui.preguntar({
    titulo: 'Confirmar eliminación',
    msg: 'Para eliminar «' + nombre + '» y todos sus datos, escribe su nombre exacto:',
    placeholder: nombre,
    modo: 'confirmar',
  });
  if (escrito === null) return;
  if (escrito.trim() !== nombre) {
    toastMsg('El nombre no coincide. No se eliminó nada.', TOAST.WARN);
    return;
  }
  ui.pedirPin(() => {
    void (async () => {
      try {
        await eliminarTienda(tienda.id);
      } catch (e) {
        toastMsg(mensajeError(e, 'No se pudo eliminar la tienda.'), TOAST.BAD);
        refrescar();
        return;
      }
      refrescar();
      toastMsg('Tienda eliminada', TOAST.OK);
    })();
  });
}
</script>

<style scoped>
.tiendas-ayuda {
  font-size: 0.8rem;
  color: var(--mut);
  line-height: 1.45;
  margin: 0.4rem 0 0.7rem;
}

.tiendas-lista {
  list-style: none;
  margin: 0 0 0.8rem;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.tiendas-fila {
  display: flex;
  align-items: stretch;
  gap: 0.35rem;
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
  background: var(--card, var(--bg));
  padding: 0.35rem;
}

.tiendas-fila.activa {
  border-color: var(--pri);
  background: var(--bg);
}

.tiendas-principal {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0.65rem;
  text-align: left;
  background: none;
  border: none;
  padding: 0.45rem 0.4rem;
  cursor: pointer;
  color: var(--txt);
  font-size: 0.92rem;
  border-radius: var(--r-sm);
}

.tiendas-principal:active {
  background: var(--bg);
}

.tiendas-txt {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
}

.tiendas-txt b {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tiendas-txt small {
  font-size: 0.74rem;
  color: var(--mut);
  font-weight: 400;
}

.tiendas-marca {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  font-size: 0.72rem;
  font-weight: 700;
  color: #fff;
  background: var(--pri);
  border-radius: 999px;
  padding: 0.22rem 0.55rem;
}

.tiendas-cambiar {
  flex: none;
  font-size: 0.76rem;
  font-weight: 700;
  color: var(--pri-txt, var(--pri));
}

.tiendas-acciones {
  flex: none;
  display: flex;
  align-items: center;
  gap: 0.15rem;
}

.tiendas-icono {
  background: none;
  border: none;
  border-radius: var(--r-sm);
  padding: 0.55rem;
  cursor: pointer;
  color: var(--mut);
  display: inline-flex;
  align-items: center;
}

.tiendas-icono:active {
  background: var(--bg);
}

.tiendas-icono--bad {
  color: var(--bad, #c0392b);
}

.tiendas-crear {
  width: 100%;
}
</style>
