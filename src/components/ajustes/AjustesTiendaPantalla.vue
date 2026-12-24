<template>
  <!-- 1. MI TIENDA -->
  <div v-if="ui.ajustesSeccion === 'tienda'" data-seccion="tienda">
    <div class="set-row">
      <label class="lbl" for="aj-nombre"><icon name="store" :size="18"></icon> Nombre de tienda</label>
      <input
        class="u-95d0ec08"
        id="aj-nombre"
        v-model="cfg.nombre"
        type="text"
        autocorrect="on"
        autocapitalize="sentences"
        @change="guardarNombre"
      />
    </div>
    <div class="set-row">
      <label class="lbl" for="aj-direccion"><icon name="map-pin" :size="18"></icon> Dirección (lista de precios)</label>
      <input
        class="u-95d0ec08"
        id="aj-direccion"
        v-model="cfg.contactoDireccion"
        type="text"
        placeholder="Calle y número"
        autocorrect="on"
        autocapitalize="sentences"
        @change="guardarCfg"
      />
    </div>
    <div class="set-row">
      <label class="lbl" for="aj-telefonos"><icon name="phone" :size="18"></icon> Teléfonos</label>
      <input
        class="u-95d0ec08"
        id="aj-telefonos"
        v-model="cfg.contactoTelefonos"
        type="tel"
        placeholder="Ej.: 00000000 · 00000000"
        @change="guardarCfg"
        autocomplete="tel"
      />
    </div>
    <div class="set-row">
      <label class="lbl" for="aj-grupo-wa"><icon name="message-circle" :size="18"></icon> Grupo de WhatsApp</label>
      <input
        class="u-95d0ec08"
        id="aj-grupo-wa"
        v-model="cfg.contactoGrupoWa"
        type="url"
        placeholder="https://chat.whatsapp.com/..."
        @change="guardarCfg"
        inputmode="url"
        autocomplete="off"
        autocorrect="off"
        autocapitalize="off"
        spellcheck="false"
      />
    </div>
  </div>

  <!-- 2. PANTALLA -->
  <div v-if="ui.ajustesSeccion === 'pantalla'" data-seccion="pantalla">
    <div class="set-row">
      <span class="lbl"><icon name="list" :size="18"></icon> Tamaño de letra</span>
      <div class="u-4796ccb5">
        <button
          class="font-scale-btn"
          :disabled="cfg.fontScale <= 1"
          :aria-label="'Reducir tamaño de letra, actual ' + etiquetaEscala + '×'"
          @click="cambiarEscalaFont(-1)"
        >
          A−
        </button>
        <button
          class="font-scale-btn"
          :disabled="cfg.fontScale >= 2"
          :aria-label="'Aumentar tamaño de letra, actual ' + etiquetaEscala + '×'"
          @click="cambiarEscalaFont(1)"
        >
          A+
        </button>
      </div>
    </div>
    <div class="font-preview" :style="{ fontSize: 'calc(0.9rem * ' + Number(cfg.fontScale) + ')' }">
      Así se ve el texto con este tamaño
    </div>
    <div class="u-575a03b1">Aumenta o reduce el tamaño de todas las letras de la app (1× a 2×).</div>

    <div class="set-row">
      <span class="lbl"><icon name="sun" :size="18"></icon> Tema</span>
      <div class="tema-seg" role="group" aria-label="Tema de la aplicación">
        <button
          :class="{ activo: cfg.tema === 'light' }"
          :aria-pressed="cfg.tema === 'light'"
          @click="cambiarTema('light')"
        >
          Claro
        </button>
        <button
          :class="{ activo: cfg.tema === 'dark' }"
          :aria-pressed="cfg.tema === 'dark'"
          @click="cambiarTema('dark')"
        >
          Oscuro
        </button>
        <button
          :class="{ activo: cfg.tema === 'auto' }"
          :aria-pressed="cfg.tema === 'auto'"
          @click="cambiarTema('auto')"
        >
          Automático
        </button>
      </div>
    </div>
    <div class="u-575a03b1">
      <template v-if="cfg.tema === 'auto'">
        Automático sigue el tema del teléfono: ahora se ve en
        {{ configStore.temaEfectivo === 'dark' ? 'oscuro' : 'claro' }} y cambiará solo cuando cambie el sistema.
      </template>
      <template v-else>
        El tema queda fijo en {{ cfg.tema === 'dark' ? 'oscuro' : 'claro' }} aunque el teléfono cambie. Con Automático
        sigue al sistema.
      </template>
      El botón del encabezado fija el tema contrario al que se está viendo.
    </div>

    <div class="set-row">
      <span class="lbl"><icon name="search" :size="18"></icon> Búsqueda global</span>
      <label class="switch">
        <input
          type="checkbox"
          :checked="configStore.busquedaGlobalActiva !== false"
          aria-label="Búsqueda global"
          @change="
            cfg.busquedaGlobalActiva = ($event.target as HTMLInputElement).checked;
            guardarCfg();
          "
        />
        <span class="slider"></span>
      </label>
    </div>
    <div class="u-bdfb3808">Muestra u oculta el buscador global en la barra superior.</div>
  </div>
</template>

<script setup lang="ts">
/**
 * Secciones «Mi tienda» y «Pantalla» de Ajustes (oleada 4: extraídas
 * de AjustesModal, sin cambio visible). Lee/escribe la config por los
 * stores; las acciones de tema/escala/guardado llegan por props para
 * no duplicar su lógica.
 */
import { useConfigStore } from '../../stores/useConfigStore';
import { useUIStore } from '../../stores/useUIStore';
import { renombrarTienda, tiendaCargada } from '../../services/registroTiendas';
import { toastMsg } from '../../utils/toast';
import { mensajeErrorClaro } from '../../utils/errorClaro';
import { TOAST } from '../../constants';

defineOptions({ name: 'AjustesTiendaPantalla' });
const props = defineProps<{
  guardarCfg: () => void;
  cambiarTema: (t: 'light' | 'dark' | 'auto') => void;
  cambiarEscalaFont: (delta: number) => void;
  etiquetaEscala: string;
}>();

const configStore = useConfigStore();
const ui = useUIStore();
const cfg = configStore.cfg;

/**
 * Guardar el nombre también renombra la tienda cargada en el registro
 * multi-tienda: la lista de Ajustes → Tiendas y el selector de la
 * barra deben decir lo mismo que «Mi tienda». Si el nombre ya lo usa
 * otra tienda, la configuración se guarda igual y se avisa.
 */
function guardarNombre() {
  props.guardarCfg();
  const nombre = String(cfg.nombre ?? '').trim();
  if (!nombre) return;
  try {
    const activa = tiendaCargada();
    if (activa.nombre !== nombre) renombrarTienda(activa.id, nombre);
  } catch (e) {
    toastMsg(mensajeErrorClaro(e, 'No se pudo renombrar la tienda en la lista.'), TOAST.WARN);
  }
}
</script>
