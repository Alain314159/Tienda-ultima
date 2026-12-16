<template>
  <!-- 1. MI TIENDA -->
  <div v-if="ui.ajustesSeccion === 'tienda'" data-seccion="tienda">
    <div class="set-row">
      <label class="lbl" for="aj-nombre"><icon name="store" :size="18"></icon> Nombre de tienda</label>
      <input
        id="aj-nombre"
        v-model="cfg.nombre"
        type="text"
        autocorrect="on"
        autocapitalize="sentences"
        style="width: auto; flex: 1; margin: 0; padding: 0.4rem 0.6rem"
        @change="guardarCfg"
      />
    </div>
    <div class="set-row">
      <label class="lbl" for="aj-direccion"><icon name="map-pin" :size="18"></icon> Dirección (lista de precios)</label>
      <input
        id="aj-direccion"
        v-model="cfg.contactoDireccion"
        type="text"
        placeholder="Calle y número"
        autocorrect="on"
        autocapitalize="sentences"
        style="width: auto; flex: 1; margin: 0; padding: 0.4rem 0.6rem"
        @change="guardarCfg"
      />
    </div>
    <div class="set-row">
      <label class="lbl" for="aj-telefonos"><icon name="phone" :size="18"></icon> Teléfonos</label>
      <input
        id="aj-telefonos"
        v-model="cfg.contactoTelefonos"
        type="text"
        placeholder="Ej.: 00000000 · 00000000"
        style="width: auto; flex: 1; margin: 0; padding: 0.4rem 0.6rem"
        @change="guardarCfg"
      />
    </div>
    <div class="set-row">
      <label class="lbl" for="aj-grupo-wa"><icon name="message-circle" :size="18"></icon> Grupo de WhatsApp</label>
      <input
        id="aj-grupo-wa"
        v-model="cfg.contactoGrupoWa"
        type="text"
        placeholder="https://chat.whatsapp.com/..."
        style="width: auto; flex: 1; margin: 0; padding: 0.4rem 0.6rem"
        @change="guardarCfg"
      />
    </div>
  </div>

  <!-- 2. PANTALLA -->
  <div v-if="ui.ajustesSeccion === 'pantalla'" data-seccion="pantalla">
    <div class="set-row">
      <span class="lbl"><icon name="list" :size="18"></icon> Tamaño de letra</span>
      <div style="display: flex; align-items: center; gap: 0.4rem">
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
    <div style="font-size: 0.75rem; color: var(--mut); margin-bottom: 0.6rem">
      Aumenta o reduce el tamaño de todas las letras de la app (1× a 2×).
    </div>

    <div class="set-row">
      <span class="lbl"><icon name="sun" :size="18"></icon> Tema</span>
      <div class="tema-seg">
        <button :class="{ activo: cfg.tema !== 'dark' }" @click="cambiarTema('light')">Claro</button>
        <button :class="{ activo: cfg.tema === 'dark' }" @click="cambiarTema('dark')">Oscuro</button>
      </div>
    </div>
    <div style="font-size: 0.75rem; color: var(--mut); margin-bottom: 0.6rem">
      El botón del encabezado cambia lo mismo.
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
    <div style="font-size: 0.75rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
      Muestra u oculta el buscador global en la barra superior.
    </div>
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

defineOptions({ name: 'AjustesTiendaPantalla' });
defineProps<{
  guardarCfg: () => void;
  cambiarTema: (t: 'light' | 'dark') => void;
  cambiarEscalaFont: (delta: number) => void;
  etiquetaEscala: string;
}>();

const configStore = useConfigStore();
const ui = useUIStore();
const cfg = configStore.cfg;
</script>
