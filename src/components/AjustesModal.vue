<template>
  <div v-if="ui.ajustesAbierto" class="modal no-print" @click.self="ui.ajustesAbierto = false">
    <div class="modal-box" @click.stop>
      <div class="modal-title"><icon name="settings" :size="20"></icon> Ajustes</div>

      <div class="set-group">Tienda</div>
      <div class="set-row">
        <span class="lbl"><icon name="store" :size="18"></icon> Nombre de tienda</span>
        <input
          v-model="cfg.nombre"
          type="text"
          autocorrect="on"
          autocapitalize="sentences"
          style="width: auto; flex: 1; margin: 0; padding: 0.4rem 0.6rem"
          @change="guardarCfg"
        />
      </div>
      <div class="set-row">
        <span class="lbl"><icon name="map-pin" :size="18"></icon> Dirección (lista de precios)</span>
        <input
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
        <span class="lbl"><icon name="phone" :size="18"></icon> Teléfonos</span>
        <input
          v-model="cfg.contactoTelefonos"
          type="text"
          placeholder="58154333 · 56763562"
          style="width: auto; flex: 1; margin: 0; padding: 0.4rem 0.6rem"
          @change="guardarCfg"
        />
      </div>
      <div class="set-row">
        <span class="lbl"><icon name="message-circle" :size="18"></icon> Grupo de WhatsApp</span>
        <input
          v-model="cfg.contactoGrupoWa"
          type="text"
          placeholder="https://chat.whatsapp.com/..."
          style="width: auto; flex: 1; margin: 0; padding: 0.4rem 0.6rem"
          @change="guardarCfg"
        />
      </div>

      <div class="set-group">Apariencia</div>
      <div class="set-row">
        <span class="lbl"><icon name="list" :size="18"></icon> Tamaño de letra</span>
        <div style="display: flex; align-items: center; gap: 0.4rem">
          <button class="font-scale-btn" :disabled="cfg.fontScale <= 1" @click="cambiarEscalaFont(-1)">A−</button>
          <span class="font-scale-val"
            >{{ Number(cfg.fontScale).toFixed(2).replace(/0+$/, '').replace(/\.$/, '') }}×</span
          >
          <button class="font-scale-btn" :disabled="cfg.fontScale >= 2" @click="cambiarEscalaFont(1)">A+</button>
        </div>
      </div>
      <div style="font-size: 0.72rem; color: var(--mut); margin-bottom: 0.6rem">
        Aumenta o reduce el tamaño de todas las letras de la app (1× a 2×).
      </div>

      <div class="set-row">
        <span class="lbl"><icon name="search" :size="18"></icon> Búsqueda global</span>
        <label class="switch">
          <input
            type="checkbox"
            :checked="configStore.busquedaGlobalActiva !== false"
            @change="
              cfg.busquedaGlobalActiva = ($event.target as HTMLInputElement).checked;
              guardarCfg();
            "
          />
          <span class="slider"></span>
        </label>
      </div>
      <div style="font-size: 0.72rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
        Muestra u oculta el buscador global en la barra superior.
      </div>
      <div class="set-group">Seguridad</div>
      <div class="set-row">
        <span class="lbl"><icon name="lock" :size="18"></icon> PIN operaciones sensibles</span>
        <label class="switch">
          <input type="checkbox" v-model="cfg.pinActivo" @change="guardarCfg" />
          <span class="slider"></span>
        </label>
      </div>
      <div v-if="cfg.pinActivo" style="margin-top: 0.3rem">
        <!-- Nunca bindear cfg.pin directo: ahí vive el HASH pbkdf2 (83 chars).
             El campo es solo para escribir un PIN NUEVO; vacío = conservar el
             actual. Antes: el hash colaba al input (maxlength=6 lo hacía
             ineditable y editarlo a medias corrompía el PIN guardado). -->
        <input
          v-model="pinNuevo"
          type="password"
          :placeholder="pinGuardado ? 'Nuevo PIN (vacío = sin cambio)' : 'PIN (4 a 6 dígitos)'"
          maxlength="6"
          inputmode="numeric"
          @change="guardarPinNuevo"
        />
        <div v-if="pinGuardado" style="font-size: 0.68rem; opacity: 0.65; margin-top: 0.15rem">PIN configurado ✓</div>
      </div>

      <div class="set-row">
        <span class="lbl"><icon name="users" :size="18"></icon> Modo empleado</span>
        <label class="switch">
          <input type="checkbox" :checked="cfg.modoEmpleado" @change="cambiarModoEmpleado" />
          <span class="slider"></span>
        </label>
      </div>
      <div style="font-size: 0.72rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
        Solo permite vender. Para salir hace falta el PIN del dueño. Necesitas tener el PIN activado para encenderlo.
      </div>

      <div class="set-group">Ventas</div>
      <div class="set-row">
        <span class="lbl"><icon name="dollar" :size="18"></icon> Calculadora de billetes al cobrar</span>
        <label class="switch">
          <input type="checkbox" v-model="cfg.calcBilletesActiva" @change="guardarCfg" />
          <span class="slider"></span>
        </label>
      </div>
      <div style="font-size: 0.72rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
        Muestra un panel de denominaciones (10, 20, 50...) para contar el efectivo al cobrar.
      </div>

      <div class="set-row">
        <span class="lbl"><icon name="calendar" :size="18"></icon> Cuadre por turno</span>
        <label class="switch">
          <input type="checkbox" v-model="cfg.turnosActivos" @change="guardarCfg" />
          <span class="slider"></span>
        </label>
      </div>
      <div style="font-size: 0.72rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
        Permite abrir y cerrar turnos de venta con su cuadre de caja (ventas, efectivo esperado y diferencia).
      </div>

      <div class="set-group">Notificaciones y alertas</div>
      <div
        v-if="!soportaNotif"
        class="info-box"
        style="background: rgb(220 38 38 / 10%); color: var(--bad); border-color: var(--bad); font-size: 0.75rem"
      >
        Este dispositivo no soporta notificaciones del sistema. En iPhone necesitas instalar la app como PWA (Compartir
        > Agregar a pantalla de inicio).
      </div>
      <div class="set-row" v-if="soportaNotif">
        <span class="lbl"><icon name="alert" :size="18"></icon> Activar notificaciones</span>
        <label class="switch">
          <input
            type="checkbox"
            :checked="cfg.notifActivo"
            @change="cfg.notifActivo ? desactivarNotif() : pedirPermisoNotif()"
          />
          <span class="slider"></span>
        </label>
      </div>
      <div class="set-row">
        <span class="lbl"><icon name="calendar" :size="18"></icon> Hora de arqueo</span>
        <input
          v-model="cfg.horaArqueo"
          type="time"
          style="width: auto; margin: 0; padding: 0.3rem 0.5rem"
          @change="guardarCfg"
        />
      </div>
      <button class="btn ghost" style="margin-top: 0.3rem; font-size: 0.78rem" @click="probarNotif">
        Probar notificación
      </button>

      <div
        class="set-row"
        style="cursor: pointer; padding-top: 0.6rem; border-top: 1px solid var(--brd); margin-top: 0.6rem"
        @click="ui.umbralesAbierto = !ui.umbralesAbierto"
      >
        <span class="lbl"><icon name="alert" :size="18"></icon> Alertas y umbrales avanzados</span>
        <icon
          name="chevron"
          :size="14"
          :color="mutColor"
          :style="ui.umbralesAbierto ? 'transform:rotate(180deg)' : ''"
        ></icon>
      </div>
      <div v-if="ui.umbralesAbierto">
        <div class="set-row">
          <span class="lbl">Cierre pendiente (días)</span>
          <input
            v-model.number="cfg.umbralDiasCierre"
            type="number"
            inputmode="numeric"
            min="1"
            style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
            @change="guardarCfg"
          />
        </div>
        <div class="set-row">
          <span class="lbl">Mermas por semana</span>
          <input
            v-model.number="cfg.umbralMermasSemana"
            type="number"
            inputmode="numeric"
            min="1"
            style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
            @change="guardarCfg"
          />
        </div>
        <div class="set-row">
          <span class="lbl">Faltantes por mes</span>
          <input
            v-model.number="cfg.umbralFaltantesMes"
            type="number"
            inputmode="numeric"
            min="1"
            style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
            @change="guardarCfg"
          />
        </div>
        <div class="set-row">
          <span class="lbl">Sobrantes por mes</span>
          <input
            v-model.number="cfg.umbralSobrantesMes"
            type="number"
            inputmode="numeric"
            min="1"
            style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
            @change="guardarCfg"
          />
        </div>
        <div class="set-row">
          <span class="lbl">Días sin backup</span>
          <input
            v-model.number="cfg.umbralBackupDias"
            type="number"
            inputmode="numeric"
            min="1"
            style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
            @change="guardarCfg"
          />
        </div>
        <div class="set-row">
          <span class="lbl">Días sin movimiento</span>
          <input
            v-model.number="cfg.umbralSinMovimientoDias"
            type="number"
            inputmode="numeric"
            min="7"
            style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
            @change="guardarCfg"
          />
        </div>
        <div class="set-row">
          <span class="lbl">Descuento máximo (%)</span>
          <input
            v-model.number="cfg.umbralDescuentoPct"
            type="number"
            inputmode="decimal"
            min="0"
            max="100"
            style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
            @change="guardarCfg"
          />
        </div>
        <div class="set-row">
          <span class="lbl">Stock mínimo default</span>
          <input
            v-model.number="cfg.stockMinDefault"
            type="number"
            inputmode="numeric"
            min="0"
            style="width: 5rem; margin: 0; padding: 0.3rem 0.5rem"
            @change="guardarCfg"
          />
        </div>
      </div>

      <div class="set-group">Datos y respaldos</div>
      <button class="btn pri" @click="backup.exportar" :disabled="backup.exportando || backup.importando">
        <icon name="download" :size="16" color="#fff"></icon>
        {{ backup.exportando ? 'Exportando…' : 'Exportar respaldo (JSON)' }}
      </button>
      <button
        class="btn pri"
        @click="backup.exportarCifrado"
        :disabled="backup.exportando || backup.importando"
        style="background: linear-gradient(135deg, #7c3aed 0%, #5b21b6 100%)"
      >
        <icon name="lock" :size="16" color="#fff"></icon>
        {{ backup.exportando ? 'Exportando…' : 'Exportar respaldo cifrado' }}
      </button>
      <button class="btn ghost" @click="backup.triggerImport" :disabled="backup.exportando || backup.importando">
        <icon name="upload" :size="16" :color="mutColor"></icon>
        {{ backup.importando ? 'Importando…' : 'Importar datos' }}
      </button>
      <!-- accept ampliado: los respaldos históricos incluyen .json.gz (carpeta
           de backups automáticos) y .json con gzip por dentro (pre-migración) -->
      <input
        type="file"
        id="impFile"
        accept=".json,.gz,application/json,application/gzip"
        style="display: none"
        @change="backup.onImportFile"
      />
      <div v-if="backup.ultimoBackup" style="font-size: 0.75rem; color: var(--mut); margin-top: 0.3rem">
        Último backup auto: {{ fmtFH(backup.ultimoBackup.fecha) }}
        <button class="link-btn" @click="backup.restaurarBackupAuto" :disabled="backup.importando">
          {{ backup.importando ? 'Importando…' : 'Restaurar backup automático' }}
        </button>
      </div>

      <div class="set-row">
        <span class="lbl"><icon name="package" :size="18"></icon> Respaldo automático</span>
        <button
          class="btn ghost"
          style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.72rem"
          @click="ui.backupPanelAbierto = true"
        >
          Abrir
        </button>
      </div>

      <div class="set-row" style="padding-top: 0.6rem; border-top: 1px solid var(--brd); margin-top: 0.6rem">
        <span class="lbl"><icon name="package" :size="18"></icon> Almacenamiento local</span>
      </div>
      <div
        style="
          background: var(--bg);
          border-radius: var(--r-sm);
          padding: 0.7rem;
          margin-bottom: 0.6rem;
          font-size: 0.78rem;
        "
      >
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.3rem">
          <span style="color: var(--mut); font-weight: 700">Uso de disco</span>
          <span :class="'storage-badge ' + storageClase">
            {{ fmtBytes(storageInfo.uso) }} / {{ fmtBytes(storageInfo.cuota) }}
          </span>
        </div>
        <div class="storage-bar">
          <div
            class="storage-bar-fill"
            :class="storageClase"
            :style="{ width: Math.min(storageInfo.porcentaje, 100) + '%' }"
          ></div>
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 0.35rem">
          <span style="color: var(--mut); font-size: 0.72rem"> {{ storageInfo.porcentaje }}% usado </span>
          <span :class="'storage-badge ' + (storagePersistente ? 'ok' : 'warn')">
            {{ storagePersistente ? '✓ Persistente' : '⚠ Best-effort' }}
          </span>
        </div>
        <div style="font-size: 0.7rem; color: var(--mut); margin-top: 0.5rem; line-height: 1.5">
          <span v-if="esNativoApp">
            Almacenamiento persistente por defecto. Android no borra los datos de apps instaladas.
          </span>
          <span v-else-if="storagePersistente">
            El navegador no borrara tus datos automaticamente. La sincronización en la nube y el backup local siguen
            siendo tu red de seguridad.
          </span>
          <span v-else>
            ⚠ El navegador puede borrar los datos si el dispositivo se queda sin espacio o no abres la app por mucho
            tiempo. <b>Activa la sincronización en la nube</b> para tener un respaldo fuera del dispositivo.
          </span>
        </div>
        <button
          v-if="!esNativoApp && !storagePersistente"
          class="btn ghost"
          style="width: auto; margin: 0.5rem 0 0; padding: 0.4rem 0.8rem; font-size: 0.72rem"
          @click="pedirPersistenciaStorage"
        >
          <icon name="lock" :size="12" :color="mutColor"></icon> Solicitar almacenamiento persistente
        </button>
      </div>

      <div class="set-group">Actualizaciones</div>
      <div class="set-row">
        <span class="lbl"><icon name="refresh" :size="18"></icon> Buscar actualizaciones</span>
        <button
          class="btn ghost"
          style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.72rem"
          :disabled="buscandoActualizacion"
          @click="buscarActualizacion"
        >
          {{ buscandoActualizacion ? 'Buscando…' : 'Buscar' }}
        </button>
      </div>
      <div style="font-size: 0.72rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
        Comprueba si hay una versión nueva en GitHub Pages y la descarga para aplicarla al reiniciar. En web las
        actualizaciones llegan al recargar.
      </div>
      <div class="set-group">Sistema</div>
      <div class="set-row">
        <span class="lbl"><icon name="alert" :size="18"></icon> Estado del sistema</span>
        <button
          class="btn ghost"
          style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.72rem"
          @click="ui.statusPanelAbierto = true"
        >
          Abrir
        </button>
      </div>
      <div class="set-row">
        <span class="lbl"><icon name="key" :size="18"></icon> Generador de claves Premium</span>
        <button
          class="btn ghost"
          style="width: auto; margin: 0; padding: 0.4rem 0.7rem; font-size: 0.72rem"
          @click="abrirGeneradorClaves"
        >
          Abrir
        </button>
      </div>
      <div style="font-size: 0.72rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
        Crea claves de licencia Premium (50 USD, de por vida) con tu secreto, sin internet y sin Muse. Si pierdes
        el archivo, siempre está aquí.
      </div>
      <div
        v-if="otraPestana"
        class="set-row"
        style="
          background: rgb(245 158 11 / 12%);
          border: 1px solid var(--warn);
          border-radius: 8px;
          padding: 0.6rem;
          margin: 0.5rem 0;
        "
      >
        <span class="lbl" style="color: var(--warn-d)"
          ><icon name="alert" :size="18"></icon> Otra pestaña de Tienda Pro esta abierta. Cierrala para evitar
          conflictos de datos.</span
        >
      </div>
      <div class="set-group" style="color: var(--bad)">Zona peligrosa</div>
      <button class="btn bad" @click="backup.borrarTodo()">
        <icon name="trash" :size="16" color="#fff"></icon> Borrar TODOS los datos
      </button>
      <div style="font-size: 0.72rem; color: var(--mut); margin-top: 0.2rem; margin-bottom: 0.5rem">
        Elimina permanentemente productos, ventas, compras, gastos, socios, asientos, pasivos, etc. No se puede
        deshacer.
      </div>

      <div class="set-group">Información</div>
      <div style="font-size: 0.78rem; color: var(--mut)">
        Versión 6.0 · Datos locales<br />
        {{ productosStore.productos.length }} productos · {{ ventasStore.ventas.length }} ventas ·
        {{ comprasStore.compras.length }} compras
      </div>

      <button class="btn ghost" style="margin-top: 0.8rem" @click="ui.ajustesAbierto = false">Cerrar</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue';
import { Capacitor } from '@capacitor/core';
import { fmtFH } from '../utils/formato';
import { useConfigStore } from '../stores/useConfigStore';
import { useProductosStore } from '../stores/useProductosStore';
import { useVentasStore } from '../stores/useVentasStore';
import { useComprasStore } from '../stores/useComprasStore';
import { useUIStore } from '../stores/useUIStore';
import { useBackupStore } from '../stores/useBackupStore';
import { useNotificacionesStore } from '../stores/useNotificacionesStore';
import { useStorageInfo } from '../composables/useStorageInfo';
import { validarPinNuevo } from '../services/pin';
import { puedeActivarModoEmpleado } from '../services/modoEmpleado';
import { comprobarActualizacion, reiniciarParaAplicar } from '../sync/ota';
import { toastMsg } from '../utils/toast';
import { TOAST } from '../constants';

defineOptions({ name: 'AjustesModal' });

defineProps({
  otraPestana: { type: Boolean, default: false },
});

const configStore = useConfigStore();
const ui = useUIStore();
const backup = useBackupStore();
const notificaciones = useNotificacionesStore();
const productosStore = useProductosStore();
const ventasStore = useVentasStore();
const comprasStore = useComprasStore();

const cfg = configStore.cfg;

// ===== PIN: el input escribe un PIN NUEVO, nunca el hash guardado =====
const pinNuevo = ref('');
const pinGuardado = computed(() => Boolean(cfg.pin));
async function guardarPinNuevo() {
  const v = pinNuevo.value.trim();
  // vacío = conservar el PIN actual (no tocar cfg.pin)
  if (!v) return;
  // Longitud mínima (4 dígitos, solo números): antes se aceptaba cualquier
  // cadena de hasta 6 caracteres aunque el placeholder dijera «4 dígitos».
  const valido = validarPinNuevo(v);
  if (!valido.ok) {
    pinNuevo.value = '';
    return toastMsg(valido.error, TOAST.BAD);
  }
  cfg.pin = v;
  pinNuevo.value = '';
  await configStore.guardarCfg(); // hashea antes de persistir
}

// ===== MODO EMPLEADO: el interruptor no es un v-model directo porque
// encenderlo exige tener PIN configurado, y apagarlo exige el PIN.
// El checkbox va con :checked: si se rechaza el cambio, queda como estaba.
// Ojo: el navegador ya marcó el interruptor al hacer clic; si el cambio se
// rechaza (o el PIN se cancela) hay que devolverlo a mano a su estado real,
// porque al no cambiar nada reactivo Vue no lo re-renderiza y se quedaría
// encendido en pantalla aunque el modo siga apagado (o al revés).
function cambiarModoEmpleado(e: Event) {
  const input = e.target as HTMLInputElement;
  const encender = input.checked;
  if (encender) {
    if (!puedeActivarModoEmpleado(cfg)) {
      input.checked = false;
      return toastMsg(
        'Activa primero el PIN en Seguridad: sin PIN cualquiera podría salir del modo empleado.',
        TOAST.BAD
      );
    }
    cfg.modoEmpleado = true;
    guardarCfg();
    // La App cierra los paneles y lleva a Ventas al activarse (watch en App.vue).
    ui.ajustesAbierto = false;
    toastMsg('Modo empleado activado: solo se puede vender', TOAST.OK);
    return;
  }
  // Apagar desde Ajustes solo lo puede hacer el dueño con su PIN. En la
  // práctica Ajustes no se abre en modo empleado; la salida normal es el
  // botón "Salir" del aviso de App.vue, que también pide el PIN.
  // Mientras se pide el PIN el modo sigue encendido: el interruptor vuelve
  // a su estado real (si el PIN se cancela o falla, no se apaga nada).
  input.checked = true;
  ui.pedirPin(() => {
    cfg.modoEmpleado = false;
    guardarCfg();
    toastMsg('Modo empleado desactivado', TOAST.OK);
  });
}
const mutColor = computed(() => (configStore.tema === 'dark' ? '#94a3b8' : '#6b7280'));
const esNativoApp = computed(() => Capacitor.isNativePlatform());
const soportaNotif = computed(() => notificaciones.soportaNotif);

// ===== ALMACENAMIENTO =====
const { storagePersistente, storageInfo, pedirPersistenciaStorage, actualizarInfoStorage, fmtBytes, storageClase } =
  useStorageInfo();

onMounted(actualizarInfoStorage);
watch(
  () => ui.ajustesAbierto,
  (v) => {
    if (v) actualizarInfoStorage();
  }
);

// ===== CONFIG =====
function guardarCfg() {
  return configStore.guardarCfg();
}

/** Abre el generador de claves Premium (página estática en public/). */
function abrirGeneradorClaves() {
  window.open(`${import.meta.env.BASE_URL}generador-clave.html`, '_blank');
}

function cambiarEscalaFont(delta: number) {
  const opciones = [1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2];
  let idx = opciones.indexOf(Number(cfg.fontScale));
  if (idx < 0) {
    idx = opciones.reduce(
      (best, v, i) =>
        Math.abs(v - Number(cfg.fontScale)) < Math.abs(opciones[best] - Number(cfg.fontScale)) ? i : best,
      0
    );
  }
  idx += delta;
  if (idx < 0) idx = 0;
  if (idx >= opciones.length) idx = opciones.length - 1;
  cfg.fontScale = opciones[idx];
  aplicarEscalaFont();
  guardarCfg();
}

function aplicarEscalaFont() {
  const val = Number(cfg.fontScale) || 1;
  try {
    document.documentElement.style.setProperty('--font-scale', String(val));
  } catch {}
}

// ===== NOTIFICACIONES =====
const { pedirPermisoNotif, desactivarNotif, probarNotif } = notificaciones;

// ===== ACTUALIZACIONES OTA (manual, sin Capgo Cloud) =====
const buscandoActualizacion = ref(false);
async function buscarActualizacion() {
  if (buscandoActualizacion.value) return;
  buscandoActualizacion.value = true;
  try {
    if (!Capacitor.isNativePlatform()) {
      toastMsg('En web, las actualizaciones llegan al recargar', TOAST.WARN);
      return;
    }
    const resultado = await comprobarActualizacion({ silencioso: false });
    if (resultado.estado === 'actualizado') {
      toastMsg('Ya tienes la última versión', TOAST.OK);
    } else if (resultado.estado === 'disponible') {
      // Hoy comprobarActualizacion no devuelve este estado (descarga de
      // inmediato); se deja por si el módulo cambia en el futuro.
      toastMsg('Nueva versión disponible: ' + resultado.version, TOAST.OK);
    } else if (resultado.estado === 'lista') {
      toastMsg(
        `Actualización ${resultado.version} lista: se aplicará al reiniciar`,
        TOAST.OK,
        'Reiniciar ahora',
        () => {
          reiniciarParaAplicar().catch(() => {
            toastMsg('No se pudo reiniciar. Cierra y abre la app para aplicar la actualización.', TOAST.WARN);
          });
        }
      );
    } else if (resultado.estado === 'sin-internet') {
      toastMsg('Sin conexión: no se pudo comprobar', TOAST.WARN);
    } else {
      toastMsg(resultado.mensaje, TOAST.BAD);
    }
  } finally {
    buscandoActualizacion.value = false;
  }
}
</script>
