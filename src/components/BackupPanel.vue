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
            <b>{{ ultimoArchivo ? fechaLegible(ultimoArchivo) : info.ultimo || 'Ninguno' }}</b>
          </div>
          <div class="u-a6afc524">
            <span>Archivos guardados</span>
            <b>{{ info.cantidad }}</b>
          </div>
          <div class="u-a6afc524" data-copia-fuera-panel>
            <span>Copia fuera del teléfono</span>
            <b :class="claseCopiaFuera">{{ textoCopiaFuera }}</b>
          </div>
          <div class="u-a6afc524">
            <span>Carpeta</span>
            <b class="u-de0c8012">{{ esNativo ? 'Documents/backups/' : 'Este navegador' }}</b>
          </div>
          <div class="u-4ddab819" v-if="esNativo">
            <span>
              Estas copias viven en este teléfono: te protegen de un error de datos, no de perder el teléfono. Para
              copia fuera, exporta un respaldo y compártelo (Ajustes → Datos) o sincroniza con la nube.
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
          <div
            class="u-9d019785 copia-item"
            :class="'copia-' + (tipos[a.name] || 'desconocida')"
            v-for="(a, indice) in archivos"
            :key="a.name"
          >
            <span class="copia-txt">
              <b>{{ fechaLegible(a) }}</b>
              <span v-if="indice === 0" class="copia-reciente">Más reciente</span><br />
              <small>{{ etiquetas[a.name] || 'Copia en este teléfono' }}</small>
            </span>
            <span class="u-8692c4a0 copia-acciones">
              <button
                class="copia-btn copia-compartir"
                data-accion="compartir-copia"
                @click="compartirRespaldo(a)"
                :disabled="restaurando || compartiendo !== ''"
              >
                {{ compartiendo === a.name ? 'Compartiendo…' : 'Compartir' }}
              </button>
              <button
                v-if="!esNativo"
                class="copia-btn"
                @click="descargarRespaldo(a.name)"
                :disabled="restaurando || compartiendo !== ''"
              >
                Descargar
              </button>
              <button class="copia-btn" @click="restaurar(a.name)" :disabled="restaurando || compartiendo !== ''">
                Restaurar
              </button>
            </span>
          </div>
        </div>

        <!-- Restaurar último -->
        <button class="btn warn u-16000cc0" @click="restaurarUltimo" :disabled="!archivos.length || restaurando">
          {{ restaurando ? 'Restaurando...' : 'Restaurar el más reciente' }}
        </button>

        <!-- Mensajes -->
        <div
          v-if="msg"
          :class="[
            'msg-backup',
            msgTipo === 'error' ? 'msg-backup-error' : msgTipo === 'aviso' ? 'msg-backup-aviso' : 'msg-backup-ok',
          ]"
        >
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
import { descargar as descargarArchivo, entregarArchivoRespaldo } from '../stores/backup/entregarArchivo';
import { datosDeStores } from '../stores/exportar';
import { useUIStore } from '../stores/useUIStore';
import { etiquetaCopiaEnTelefono, tipoSobreCopia, type TipoSobreCopia } from '../stores/backup/copiaFuera';
import { useBackupStore } from '../stores/useBackupStore';
import { fmtFH, fmtUltimaSync } from '../utils/formato';

defineOptions({ name: 'BackupPanel' });

// R3 P1: App.vue lo monta con v-if cuando está abierto; el prop deja
// controlarlo (y cerrarlo por Escape/click fuera) como los demás diálogos.
defineProps({
  abierto: { type: Boolean, default: true },
});

const emit = defineEmits(['close', 'restore']);
const ui = useUIStore();
const backup = useBackupStore();

/** R3 P1: reka-ui cierra con Escape/click fuera -> lo tratamos como cerrar. */
function onOpenChange(open: boolean) {
  if (!open) emit('close');
}

const info = ref<{ cantidad: number; ultimo: string | null }>({ cantidad: 0, ultimo: null });
const archivos = ref<{ name: string; fecha?: string }[]>([]);
/** La copia más reciente (la lista viene ordenada de nueva a vieja). */
const ultimoArchivo = computed(() => archivos.value[0]);
/** Etiqueta por archivo (tipo de clave): se rellena leyendo cada sobre sin descifrarlo. */
const etiquetas = ref<Record<string, string>>({});
/** Tipo de clave por copia: decide si compartirla fuera sirve de algo. */
const tipos = ref<Record<string, TipoSobreCopia>>({});
const compartiendo = ref('');
const cargando = ref(false);
const guardando = ref(false);
const restaurando = ref(false);
const msg = ref('');
const msgTipo = ref('ok');

const esNativo = computed(() => esNativoFn());
const mutColor = computed(
  () => getComputedStyle(document.documentElement).getPropertyValue('--mut').trim() || '#64748B'
);

const textoCopiaFuera = computed(() => {
  const e = backup.estadoCopiaFuera;
  if (!e) return 'Comprobando…';
  if (e.exportCompartidoPendiente) return 'Compartida, pendiente de confirmar que quedó fuera';
  if (e.ultimaCopiaFuera) {
    return fmtUltimaSync(e.ultimaCopiaFuera) + (e.via === 'sync' ? ' (nube)' : ' (respaldo compartido)');
  }
  return 'Ninguna todavía';
});
const claseCopiaFuera = computed(() => {
  const e = backup.estadoCopiaFuera;
  if (!e) return '';
  if (e.exportCompartidoPendiente) return 'copia-fuera-aviso';
  return e.ultimaCopiaFuera && !e.recordatorioVencido ? 'copia-fuera-ok' : 'copia-fuera-aviso';
});

onMounted(() => {
  void backup.actualizarEstadoCopiaFuera().catch(() => undefined);
  void cargarLista();
});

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
  const nuevosTipos: Record<string, TipoSobreCopia> = {};
  for (const a of archivos.value) {
    try {
      const crudo = await BackupFolder.leerCrudo(a.name);
      nuevas[a.name] = etiquetaCopiaEnTelefono(crudo);
      nuevosTipos[a.name] = tipoSobreCopia(crudo);
    } catch {
      nuevas[a.name] = 'Copia en este teléfono';
      nuevosTipos[a.name] = 'desconocida';
    }
  }
  etiquetas.value = nuevas;
  tipos.value = nuevosTipos;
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
  const ultimo = ultimoArchivo.value;
  if (!ultimo) return;
  await restaurar(ultimo.name);
}

/**
 * Descarga una copia en archivo del respaldo guardado (solo web: en
 * nativo el archivo ya vive en Documents/backups/). El sobre cifrado
 * es JSON texto y la propia app lo reimporta en este navegador.
 */
function descargarRespaldo(nombre: string) {
  // Sacar la copia en archivo es exportar: PIN si está activo, igual
  // que el export de Ajustes y que compartir.
  ui.pedirPin(() => void descargarRespaldoConPin(nombre));
}

async function descargarRespaldoConPin(nombre: string) {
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

/** Fecha ISO de una copia, para que su edad no se disfrace al recompartirla. */
function fechaArchivoISO(a: { name: string; fecha?: string }): string | null {
  if (a.fecha && !Number.isNaN(new Date(a.fecha).getTime())) return new Date(a.fecha).toISOString();
  const m = a.name.match(/(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})(\d{2})?/);
  if (!m) return null;
  const f = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4] ?? '00'}`);
  return Number.isNaN(f.getTime()) ? null : f.toISOString();
}

/**
 * Compartir otra vez una copia guardada, sin re-exportar ni volver a
 * teclear contraseña. PIN si está activo, como cualquier export. Una
 * copia de clave de dispositivo se puede compartir, pero se avisa
 * antes y no cuenta como copia fuera: no abrirá en otro teléfono.
 */
function compartirRespaldo(a: { name: string; fecha?: string }) {
  ui.pedirPin(() => confirmarCompartir(a));
}

function confirmarCompartir(a: { name: string; fecha?: string }) {
  const tipo = tipos.value[a.name] ?? 'desconocida';
  if (tipo === 'dispositivo') {
    ui.confirmar({
      titulo: 'Esta copia solo se abre en este teléfono',
      tono: 'warn',
      msg:
        'Compartirla fuera no te salva si pierdes el teléfono: en otro teléfono no se podrá abrir y no contará como copia fuera. ' +
        'Para una copia que sí abra fuera, usa «Copia fuera» en Ajustes → Datos, cifrada con contraseña.',
      textoOk: 'Compartir igual',
      onOk: () => void ejecutarCompartir(a),
    });
    return;
  }
  if (tipo === 'sin-cifrar') {
    ui.confirmar({
      titulo: 'Copia sin cifrar',
      tono: 'warn',
      msg: 'Es una copia vieja sin cifrar: cualquiera con el archivo puede leer los datos de la tienda. Compártela solo a un sitio tuyo.',
      textoOk: 'Compartir',
      onOk: () => void ejecutarCompartir(a),
    });
    return;
  }
  void ejecutarCompartir(a);
}

async function ejecutarCompartir(a: { name: string; fecha?: string }) {
  compartiendo.value = a.name;
  msg.value = '';
  try {
    const crudo = await BackupFolder.leerCrudo(a.name);
    if (!crudo) throw new Error('No se pudo leer el archivo');
    const nombreArchivo = a.name.replace(/\.gz$/, '');
    const resultado = await entregarArchivoRespaldo(JSON.stringify(crudo), nombreArchivo);
    const tipo = tipos.value[a.name] ?? tipoSobreCopia(crudo);
    if (tipo === 'dispositivo') {
      msg.value = resultado.compartido
        ? 'Copia compartida, pero solo se abre en este teléfono: no cuenta como copia fuera.'
        : 'La copia no se compartió; sigue solo en este teléfono y solo se abre aquí.';
      msgTipo.value = 'aviso';
      return;
    }
    await backup.registrarCopiaRecompartida(resultado, tipo !== 'sin-cifrar', fechaArchivoISO(a));
    if (resultado.compartido) {
      msg.value = 'Copia compartida, pendiente de confirmar que quedó guardada fuera del teléfono.';
      msgTipo.value = 'aviso';
    } else if (resultado.cancelado) {
      msg.value = 'No se compartió: la copia sigue solo en este teléfono.';
      msgTipo.value = 'aviso';
    } else {
      msg.value = 'Copia entregada en este equipo; muévela fuera para que cuente como copia fuera.';
      msgTipo.value = 'aviso';
    }
  } catch (e) {
    msg.value = textoError(e, { contexto: 'No se pudo compartir la copia' });
    msgTipo.value = 'error';
  } finally {
    compartiendo.value = '';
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

<style scoped>
/* Lista de copias: borde por significado de la clave (verde portable
   con PIN, ámbar si no abrirá fuera o va sin cifrar) y botones planos
   sin brillo. */
.copia-item {
  border-left: 4px solid var(--brd-2);
}

.copia-pin {
  border-left-color: var(--ok);
}

.copia-dispositivo,
.copia-sin-cifrar {
  border-left-color: var(--warn);
}

.copia-reciente {
  padding: 1px 7px;
  margin-left: 6px;
  font-size: 0.75rem;
  font-weight: 700;
  color: var(--ok-txt);
  border: 1px solid var(--ok);
  border-radius: 999px;
}

.copia-acciones {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: flex-end;
}

.copia-btn {
  padding: 6px 10px;
  font-weight: 600;
  color: var(--txt);
  cursor: pointer;
  background: transparent;
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
}

.copia-btn:disabled {
  cursor: default;
  opacity: 0.55;
}

.copia-compartir {
  color: var(--pri-txt);
  border-color: var(--pri);
}

.copia-fuera-ok {
  color: var(--ok-txt);
}

.copia-fuera-aviso {
  color: var(--warn-txt);
}

.msg-backup-aviso {
  color: var(--warn-txt);
}
</style>
