<template>
  <!-- R3 P1: diálogo reka-ui (trampa de foco, Escape y retorno de foco):
       antes era un div casero sin role ni teclado. -->
  <DialogRoot :open="abierto" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="modal no-print" />
      <DialogContent class="modal-box" style="max-width: 520px">
        <DialogTitle
          as="div"
          class="modal-title"
          style="display: flex; justify-content: space-between; align-items: center"
        >
          <span><icon name="package" :size="18" :color="mutColor"></icon> Respaldo automático</span>
          <button
            class="link-btn"
            aria-label="Cerrar"
            @click="$emit('close')"
            style="font-size: 1.2rem; padding: 0 0.5rem"
          >
            ×
          </button>
        </DialogTitle>
        <DialogDescription class="sr-only">
          Crea respaldos cifrados de los datos de la tienda y restaura uno anterior.
        </DialogDescription>

        <!-- Estado -->
        <div class="info-box" style="margin-bottom: 0.8rem">
          <div style="display: flex; justify-content: space-between; margin-bottom: 0.3rem">
            <span>Último backup</span>
            <b>{{ info.ultimo || 'Ninguno' }}</b>
          </div>
          <div style="display: flex; justify-content: space-between; margin-bottom: 0.3rem">
            <span>Archivos guardados</span>
            <b>{{ info.cantidad }}</b>
          </div>
          <div style="display: flex; justify-content: space-between; margin-bottom: 0.3rem">
            <span>Carpeta</span>
            <b style="font-size: 0.75rem">{{ esNativo ? 'Documents/backups/' : 'Este navegador' }}</b>
          </div>
          <div
            v-if="esNativo"
            style="
              display: flex;
              justify-content: space-between;
              font-size: 0.75rem;
              color: var(--mut);
              margin-top: 0.4rem;
              border-top: 1px solid var(--brd);
              padding-top: 0.4rem;
            "
          >
            <span>Los archivos van cifrados: sin la clave de este teléfono (o tu PIN) no se pueden leer</span>
          </div>
          <div
            v-else
            style="
              font-size: 0.75rem;
              color: var(--warn-txt);
              margin-top: 0.4rem;
              border-top: 1px solid var(--brd);
              padding-top: 0.4rem;
            "
          >
            ⚠ En web, los backups se guardan cifrados en este navegador (no se descargan solos). «Descargar» saca una
            copia en archivo para llevarla a otro teléfono.
          </div>
        </div>

        <!-- Botones -->
        <div class="grid2" style="margin-bottom: 0.8rem">
          <button class="btn pri" @click="hacerBackupAhora" :disabled="guardando">
            {{ guardando ? 'Guardando...' : 'Backup ahora' }}
          </button>
          <button class="btn ghost" @click="cargarLista" :disabled="cargando">
            {{ cargando ? 'Cargando...' : 'Refrescar lista' }}
          </button>
        </div>

        <!-- Lista -->
        <div
          style="
            max-height: 200px;
            overflow-y: auto;
            border: 1px solid var(--brd);
            border-radius: 8px;
            margin-bottom: 0.8rem;
          "
        >
          <div v-if="!archivos.length" class="texto-08" style="padding: 1rem; text-align: center; color: var(--mut)">
            Sin backups todavía
          </div>
          <div
            v-for="a in archivos"
            :key="a.name"
            style="
              display: flex;
              justify-content: space-between;
              align-items: center;
              padding: 0.5rem 0.7rem;
              border-bottom: 1px solid var(--brd);
              font-size: 0.78rem;
            "
          >
            <span>{{ a.name }}</span>
            <span style="display: flex; gap: 0.4rem">
              <button
                v-if="!esNativo"
                class="link-btn"
                @click="descargarRespaldo(a.name)"
                :disabled="restaurando"
                style="font-size: 0.75rem"
              >
                Descargar
              </button>
              <button class="link-btn" @click="restaurar(a.name)" :disabled="restaurando" style="font-size: 0.75rem">
                Restaurar
              </button>
            </span>
          </div>
        </div>

        <!-- Restaurar último -->
        <button
          class="btn warn"
          @click="restaurarUltimo"
          :disabled="!archivos.length || restaurando"
          style="width: 100%"
        >
          {{ restaurando ? 'Restaurando...' : 'Restaurar el más reciente' }}
        </button>

        <!-- Mensajes -->
        <div
          v-if="msg"
          :style="{
            color: msgTipo === 'error' ? 'var(--bad-txt)' : 'var(--ok-txt)',
            fontSize: '.78rem',
            marginTop: '.6rem',
            textAlign: 'center',
          }"
        >
          {{ msg }}
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { BackupFolder } from '../services/backupFolder';
import { ErrorClaveRespaldo } from '../services/claveRespaldo';
import { esNativo as esNativoFn } from '../services/platform';
import { descargar as descargarArchivo } from '../stores/backup/entregarArchivo';
import { datosDeStores } from '../stores/exportar';
import { useUIStore } from '../stores/useUIStore';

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
const archivos = ref<{ name: string }[]>([]);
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
  } catch (e) {
    msg.value = 'Error cargando lista: ' + (e instanceof Error ? e.message : String(e));
    msgTipo.value = 'error';
  } finally {
    cargando.value = false;
  }
}

async function hacerBackupAhora() {
  guardando.value = true;
  msg.value = '';
  try {
    const data = await datosDeStores();
    const nombre = await BackupFolder.guardar(data, null);
    await BackupFolder.rotar(30);
    msg.value = 'Backup creado: ' + nombre;
    msgTipo.value = 'ok';
    await cargarLista();
  } catch (e) {
    msg.value = 'Error: ' + (e instanceof Error ? e.message : String(e));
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
    msg.value = 'Respaldo descargado: ' + nombre.replace('.gz', '');
    msgTipo.value = 'ok';
  } catch (e) {
    msg.value = 'Error: ' + (e instanceof Error ? e.message : String(e));
    msgTipo.value = 'error';
  }
}

async function restaurar(nombre: string) {
  // confirm() nativo bloquea el hilo, no existe en WebView de Capacitor y
  // es incompatible con tests/E2E — usar el modal propio de la app
  ui.confirmar({
    titulo: 'Restaurar backup',
    msg: `¿Restaurar el backup "${nombre}"?\nSe reemplazarán TODOS los datos actuales.`,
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
              titulo: 'Respaldo cifrado con PIN',
              msg: 'Este backup se cifró con tu PIN. Ingrésalo para restaurarlo.',
              placeholder: 'PIN',
              type: 'password',
            });
            if (!pin) throw new Error('Cancelado');
            data = await BackupFolder.leer(nombre, { pin });
          } else {
            throw e;
          }
        }
        if (!data) throw new Error('No se pudo leer el archivo');
        emit('restore', data);
        msg.value = 'Backup restaurado correctamente';
        msgTipo.value = 'ok';
      } catch (e) {
        msg.value = 'Error: ' + (e instanceof Error ? e.message : String(e));
        msgTipo.value = 'error';
      } finally {
        restaurando.value = false;
      }
    },
  });
}
</script>
