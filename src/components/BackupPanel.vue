<template>
  <!-- R3 P1: diálogo reka-ui (trampa de foco, Escape y retorno de foco):
       antes era un div casero sin role ni teclado. -->
  <DialogRoot :open="abierto" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="modal no-print" />
      <DialogContent class="modal-box u-acb48b4e">
        <DialogTitle as="div" class="modal-title u-f120801a">
          <span><icon name="package" :size="18" :color="mutColor"></icon> Copia en este teléfono</span>
          <button class="link-btn u-69c97cb2" aria-label="Cerrar" @click="$emit('close')">×</button>
        </DialogTitle>
        <DialogDescription class="sr-only">
          Crea copias de seguridad en este teléfono y restaura una anterior.
        </DialogDescription>

        <!-- Estado -->
        <div class="info-box u-a91504ef">
          <div class="u-a6afc524">
            <span>Última copia en este teléfono</span>
            <b>{{ info.ultimo || 'Ninguno' }}</b>
          </div>
          <div class="u-a6afc524">
            <span>Archivos guardados</span>
            <b>{{ info.cantidad }}</b>
          </div>
          <div class="u-a6afc524">
            <span>Carpeta</span>
            <b class="u-de0c8012">{{ esNativo ? 'Documents/backups/' : 'Este navegador' }}</b>
          </div>
          <div class="u-4ddab819" v-if="esNativo">
            <span>
              Estas copias viven en este teléfono: te protegen de un error de datos, no de perder el teléfono. Para
              copia fuera, exporta un respaldo y compártelo (Ajustes → Datos y seguridad) o sincroniza con la nube.
            </span>
          </div>
          <div class="u-89c88adb" v-else>
            ⚠ En web, estas copias se guardan cifradas en este navegador (no se descargan solas): son copia en este
            teléfono, no copia fuera. «Descargar» saca una copia en archivo para llevarla a otro teléfono.
          </div>
        </div>

        <!-- Botones -->
        <div class="grid2 u-a91504ef">
          <button class="btn pri" @click="hacerBackupAhora" :disabled="guardando">
            {{ guardando ? 'Guardando...' : 'Guardar copia ahora' }}
          </button>
          <button class="btn ghost" @click="cargarLista" :disabled="cargando">
            {{ cargando ? 'Cargando...' : 'Refrescar lista' }}
          </button>
        </div>

        <!-- Lista -->
        <div class="u-70cd50e2">
          <div v-if="!archivos.length" class="texto-08 u-4a7e4aa2">Sin copias todavía</div>
          <div class="u-9d019785" v-for="a in archivos" :key="a.name">
            <span>
              {{ fechaLegible(a) }}<br />
              <small>{{ etiquetas[a.name] || 'Copia en este teléfono' }}</small>
            </span>
            <span class="u-8692c4a0">
              <button
                v-if="!esNativo"
                class="link-btn u-de0c8012"
                @click="descargarRespaldo(a.name)"
                :disabled="restaurando"
              >
                Descargar
              </button>
              <button class="link-btn u-de0c8012" @click="restaurar(a.name)" :disabled="restaurando">Restaurar</button>
            </span>
          </div>
        </div>

        <!-- Restaurar último -->
        <button class="btn warn u-16000cc0" @click="restaurarUltimo" :disabled="!archivos.length || restaurando">
          {{ restaurando ? 'Restaurando...' : 'Restaurar el más reciente' }}
        </button>

        <!-- Mensajes -->
        <div v-if="msg" :class="['msg-backup', msgTipo === 'error' ? 'msg-backup-error' : 'msg-backup-ok']">
          {{ msg }}
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { textoError } from '../utils/errorClaro';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { BackupFolder } from '../services/backupFolder';
import { ErrorClaveRespaldo } from '../services/claveRespaldo';
import { esNativo as esNativoFn } from '../services/platform';
import { descargar as descargarArchivo } from '../stores/backup/entregarArchivo';
import { datosDeStores } from '../stores/exportar';
import { useUIStore } from '../stores/useUIStore';
import { etiquetaCopiaEnTelefono } from '../stores/backup/copiaFuera';
import { fmtFH } from '../utils/formato';

defineOptions({ name: 'BackupPanel' });

// R3 P1: App.vue lo monta con v-if cuando está abierto; el prop deja
// controlarlo (y cerrarlo por Escape/click fuera) como los demás diálogos.
defineProps({
  abierto: { type: Boolean, default: true },
});

const emit = defineEmits(['close', 'restore']);
const ui = useUIStore();

/** R3 P1: reka-ui cierra con Escape/click fuera -> lo tratamos como cerrar. */
function onOpenChange(open: boolean) {
  if (!open) emit('close');
}

const info = ref<{ cantidad: number; ultimo: string | null }>({ cantidad: 0, ultimo: null });
const archivos = ref<{ name: string; fecha?: string }[]>([]);
/** Etiqueta por archivo (tipo de clave): se rellena leyendo cada sobre sin descifrarlo. */
const etiquetas = ref<Record<string, string>>({});
const cargando = ref(false);
const guardando = ref(false);
const restaurando = ref(false);
const msg = ref('');
const msgTipo = ref('ok');

const esNativo = computed(() => esNativoFn());
const mutColor = computed(
  () => getComputedStyle(document.documentElement).getPropertyValue('--mut').trim() || '#64748B'
);

onMounted(() => cargarLista());

async function cargarLista() {
  cargando.value = true;
  try {
    info.value = await BackupFolder.info();
    archivos.value = await BackupFolder.listar();
    void cargarEtiquetas();
  } catch (e) {
    msg.value = textoError(e, { contexto: 'No se pudo cargar la lista de copias de este teléfono' });
    msgTipo.value = 'error';
  } finally {
    cargando.value = false;
  }
}

/** Fecha legible: la guardada en web o la del nombre `backup-AAAA-MM-DD-HHMM`. */
function fechaLegible(a: { name: string; fecha?: string }): string {
  if (a.fecha) return fmtFH(a.fecha);
  const m = a.name.match(/(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})/);
  if (m) return fmtFH(`${m[1]}T${m[2]}:${m[3]}:00`);
  return a.name;
}

/**
 * Etiqueta honesta por copia (Z4-09): todas son copia en este
 * teléfono; lo que cambia es con qué se abren (PIN portable o clave
 * que muere con la instalación). Se lee el sobre sin descifrar; si un
 * archivo no se puede leer, queda la etiqueta genérica.
 */
async function cargarEtiquetas() {
  const nuevas: Record<string, string> = {};
  for (const a of archivos.value) {
    try {
      nuevas[a.name] = etiquetaCopiaEnTelefono(await BackupFolder.leerCrudo(a.name));
    } catch {
      nuevas[a.name] = 'Copia en este teléfono';
    }
  }
  etiquetas.value = nuevas;
}

async function hacerBackupAhora() {
  guardando.value = true;
  msg.value = '';
  try {
    const data = await datosDeStores();
    const nombre = await BackupFolder.guardar(data, null);
    await BackupFolder.rotar(30);
    msg.value = 'Copia guardada en este teléfono: ' + nombre;
    msgTipo.value = 'ok';
    await cargarLista();
  } catch (e) {
    msg.value = textoError(e, { contexto: 'No se pudo guardar la copia en este teléfono' });
    msgTipo.value = 'error';
  } finally {
    guardando.value = false;
  }
}

async function restaurarUltimo() {
  if (!archivos.value.length) return;
  await restaurar(archivos.value[0].name);
}

/**
 * Descarga una copia en archivo del respaldo guardado (solo web: en
 * nativo el archivo ya vive en Documents/backups/). El sobre cifrado
 * es JSON texto y la propia app lo reimporta en este navegador.
 */
async function descargarRespaldo(nombre: string) {
  msg.value = '';
  try {
    const crudo = await BackupFolder.leerCrudo(nombre);
    if (!crudo) throw new Error('No se pudo leer el archivo');
    descargarArchivo(new Blob([JSON.stringify(crudo)], { type: 'application/json' }), nombre.replace('.gz', ''));
    msg.value = 'Copia fuera del teléfono descargada: ' + nombre.replace('.gz', '');
    msgTipo.value = 'ok';
  } catch (e) {
    msg.value = textoError(e, { contexto: 'No se pudo descargar la copia' });
    msgTipo.value = 'error';
  }
}

async function restaurar(nombre: string) {
  // Restaurar reemplaza todos los datos: PIN si está activo (Z4-07),
  // antes de confirmar. Sin PIN, pedirPin ejecuta directo.
  ui.pedirPin(() => confirmarRestaurar(nombre));
}

function confirmarRestaurar(nombre: string) {
  // confirm() nativo bloquea el hilo, no existe en WebView de Capacitor y
  // es incompatible con tests/E2E — usar el modal propio de la app
  ui.confirmar({
    titulo: 'Restaurar copia de este teléfono',
    tono: 'bad',
    msg: `¿Restaurar la copia "${nombre}"?\nSe reemplazarán TODOS los datos actuales.`,
    onOk: async () => {
      restaurando.value = true;
      msg.value = '';
      try {
        let data: unknown;
        try {
          data = await BackupFolder.leer(nombre);
        } catch (e) {
          // Sobre cifrado con el PIN y sin clave de sesión en memoria
          // (p. ej. tras recargar, o PIN anterior): pedir el PIN y
          // reintentar. Un PIN incorrecto NO borra el archivo: leer
          // lanza y el archivo sigue en la lista.
          if (e instanceof ErrorClaveRespaldo && e.codigo === 'PIN_REQUERIDO') {
            const pin = await ui.preguntar({
              titulo: 'Copia protegida con PIN',
              msg: 'Esta copia se protegió con tu PIN. Ingrésalo para restaurarla.',
              placeholder: 'PIN',
              type: 'password',
              modo: 'pin',
            });
            if (!pin) throw new Error('Cancelado');
            data = await BackupFolder.leer(nombre, { pin });
          } else {
            throw e;
          }
        }
        if (!data) throw new Error('No se pudo leer el archivo');
        emit('restore', data);
        msg.value = 'Copia restaurada';
        msgTipo.value = 'ok';
      } catch (e) {
        msg.value = textoError(e, { contexto: 'No se pudo restaurar la copia' });
        msgTipo.value = 'error';
      } finally {
        restaurando.value = false;
      }
    },
  });
}
</script>
