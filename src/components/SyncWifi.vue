<script setup lang="ts">
/**
 * Compartir datos entre dos teléfonos por la WiFi, sin internet ni cuenta.
 *
 * Un teléfono crea el enlace y muestra un código de 6 dígitos; el otro lo
 * escribe y el intercambio de oferta/respuesta WebRTC viaja por Supabase
 * Realtime Broadcast (solo la señalización; los datos siguen yendo directos
 * entre los teléfonos por WebRTC). Sin internet, el intercambio se hace con
 * el código QR, como antes. El código de texto (SDP) solo queda como último
 * recurso para copiar y pegar, nunca para dictar.
 *
 * Variante «emparejar como empleado» (Lote A5, D9 nuevo; ver ADR-0013):
 * el teléfono del empleado se une con «Me uno como empleado» y recibe su
 * acceso —el registro del empleado, que viaja por la sync como cualquier
 * fila— para poder entrar después con su usuario y contraseña. El
 * emparejamiento YA NO entrega ningún QR para crear la cuenta: la cuenta
 * se crea sola al entrar, con internet. El flujo de sync es el mismo;
 * solo cambian los textos y lo que se muestra al terminar.
 *
 * Oleada 1, punto 4: el código de 6 dígitos ya no nombra la sala (la
 * sala tiene un id largo y aleatorio que viaja cifrado por el canal de
 * encuentro, ver `salaWifi.ts`). Aun así el código es el secreto de
 * emparejamiento: si se compartió por un canal inseguro hay que
 * preferir el QR. La app lo avisa en las fases 'sala' y 'unirse'.
 */
import { ref, watch, onBeforeUnmount } from 'vue';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui';
import { db, seguimiento } from '../db';
import { recargarTodoStores } from '../stores/recarga';
import { useNubeStore } from '../stores/useNubeStore';
import { useRedTiendaStore } from '../stores/useRedTiendaStore';
import { toastMsg } from '../utils/toast';
import { TOAST } from '../constants';
import { esCodigoEnlace, limpiarCodigo } from '../sync/codigo';
import { sincronizarPorCanal } from '../sync/enlace';
import { canalEncuentroWifi, canalSenalWifi } from '../sync/nube';
import { fallosAuth, fijarFallosAuth, limpiarFallosAuth, vidaSalaMs } from '../sync/fallosAuth';
import {
  aceptarOferta,
  aceptarRespuesta,
  anunciarSala,
  buscarIdSala,
  cerrarEnlace,
  crearOferta,
  esperarUnionPorSenal,
  unirseASala,
} from '../sync/webrtc';
import type { Enlace, SenalWifi } from '../sync/webrtc';
import type { ProgresoSync } from '../sync/enlace';
import SyncQrCodigo from './syncWifi/SyncQrCodigo.vue';
import SyncProgreso from './syncWifi/SyncProgreso.vue';
import SyncDescartes from './syncWifi/SyncDescartes.vue';
import { useEscanerQr } from './syncWifi/useEscanerQr';
import { useDescartesSync } from './syncWifi/useDescartesSync';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';

defineOptions({ name: 'SyncWifi' });

const props = defineProps({ abierto: Boolean });
const emit = defineEmits(['cerrar']);

type Fase =
  | 'inicio'
  | 'creando'
  | 'sala'
  | 'codigo'
  | 'escaneando'
  | 'pegar'
  | 'emparejar'
  | 'unirse'
  | 'sincronizando'
  | 'listo'
  | 'error';

const fase = ref<Fase>('inicio');
const rol = ref<'creador' | 'union'>('creador');
/**
 * Variante «emparejar como empleado» (Lote A5): el teléfono que se une
 * es el del empleado y viene a recibir su acceso. No cambia el flujo
 * de sync, solo los textos y el final: al terminar se le dice que entre
 * con su usuario y su contraseña en «Nube y cuenta».
 */
const modoEmpleado = ref(false);
const codigoPropio = ref('');
const textoVisible = ref(false);
/** R8: «pegar / ver como texto» escondidos tras «¿Problemas para
 *  conectar?»: el último recurso no tiene que ocupar la pantalla
 *  siempre (antes eran 5 acciones a la vista en la fase 'sala'). */
const problemasAbierto = ref(false);
const pegado = ref('');
const error = ref('');
/** Código de emparejamiento (6 dígitos) que muestra el creador del enlace. */
const codigoCreador = ref('');
/** Código de emparejamiento que escribe quien se une. */
const codigoEmparejamiento = ref('');
/** Código (6 dígitos) que escribe quien se une: abre el encuentro y es el de emparejamiento. */
const codigoSala = ref('');
/** Quien se une por código: ya se unió por la sala, no hay QR que mostrar. */
const unionPorCodigo = ref(false);
/** Aviso no fatal en la sala del creador (p. ej. sin señalización: queda el QR). */
const avisoSala = ref('');
/** En la pantalla de error, además de empezar de nuevo se ofrece escanear el QR. */
const accionError = ref<'' | 'escanear'>('');
/** Código de oferta escaneado por quien se une, a la espera del emparejamiento. */
const codigoOfertaEscaneado = ref('');
/** La cámara no se pudo abrir: se ofrece pegar el código en su lugar. */
const camaraFallida = ref(false);
const progreso = ref<ProgresoSync>({ fase: 'conectando', enviadas: 0, porEnviar: 0, recibidas: 0, porRecibir: 0 });
const resultado = ref({ enviado: 0, aplicados: 0, descartes: 0, avisos: [] as string[] });
// C-M3 (lote r16): los descartes y su paginación viven en
// useDescartesSync; el padre conserva fases y enlace WebRTC.
/** La pausa de sync tras restaurar un respaldo también vale para WiFi (W-P2): se lee del store compartido. */
const nube = useNubeStore();
const {
  descartes,
  hayMasDescartes,
  invalidosDescartes,
  rechazadosServidorDescartes,
  fusionadosDescartes,
  cargarDescartes,
  cargarMasDescartes,
} = useDescartesSync();
const red = useRedTiendaStore();
const video = ref<HTMLVideoElement | null>(null);
const lienzo = ref<HTMLCanvasElement | null>(null);
/** Instancia del QR visible (fases 'sala'/'codigo'): expone si se dibujó. */
const qrCodigo = ref<{ codigoDibujado: boolean } | null>(null);

let enlace: Enlace | null = null;
/** Número de intento: lo que llegue de una sincronización ya abandonada se ignora. */
let intento = 0;
/** Cancela la espera de la sala (creador) o la unión por código. */
let abortSala: AbortController | null = null;

const { linterna, linternaDisponible, abrirCamara, detenerCamara, alternarLinterna } = useEscanerQr({
  video,
  lienzo,
  estaEscaneando: () => fase.value === 'escaneando',
  tipoEsperado: () => (rol.value === 'creador' ? 'respuesta' : 'oferta'),
  alDetectar: (codigo) => void alDetectar(codigo),
  alFalloCamara: (mensaje, e) => fallo(mensaje, e, true),
  // W-P4: el lector QR no cargó (primera vez sin internet): avisar y no
  // reintentar en silencio para siempre.
  alLectorNoDisponible: (mensaje) => fallo(mensaje, null),
});

/** Al abrir el panel se refresca si la sync está en pausa (W-P2). */
watch(
  () => props.abierto,
  (abierto) => {
    if (abierto) void nube.cargarUltimaSync();
  }
);

/** R8: al cambiar de fase se pliega el «¿problemas?» (cada fase tiene sus propios recursos). */
watch(fase, () => {
  problemasAbierto.value = false;
  textoVisible.value = false;
});

function reiniciar(): void {
  intento++;
  abortSala?.abort();
  abortSala = null;
  detenerCamara();
  cerrarEnlace(enlace);
  enlace = null;
  modoEmpleado.value = false;
  codigoPropio.value = '';
  textoVisible.value = false;
  pegado.value = '';
  codigoCreador.value = '';
  codigoEmparejamiento.value = '';
  codigoSala.value = '';
  unionPorCodigo.value = false;
  avisoSala.value = '';
  accionError.value = '';
  codigoOfertaEscaneado.value = '';
  error.value = '';
  progreso.value = { fase: 'conectando', enviadas: 0, porEnviar: 0, recibidas: 0, porRecibir: 0 };
  fase.value = 'inicio';
}

function cerrar(): void {
  reiniciar();
  emit('cerrar');
}

/** A-E3: reka-ui cierra con Escape/click fuera -> lo tratamos como cerrar. */
function onOpenChange(open: boolean): void {
  if (!open) cerrar();
}

function fallo(mensaje: string, e: unknown, sinCamara = false, accion: '' | 'escanear' = ''): void {
  if (e) console.error('[sync-wifi]', e);
  detenerCamara();
  camaraFallida.value = sinCamara;
  accionError.value = accion;
  error.value = mensaje;
  fase.value = 'error';
}

async function iniciarCreador(): Promise<void> {
  reiniciar();
  rol.value = 'creador';
  fase.value = 'creando';
  try {
    enlace = await crearOferta();
    codigoCreador.value = enlace.codigoEmparejamiento;
    await mostrarCodigo(enlace.codigo, 'sala');
    void esperarSala();
  } catch (e) {
    fallo('No se pudo crear el enlace en este teléfono.', e);
  }
}

/**
 * El creador espera a que otro teléfono se una a la sala con el código.
 * Si la señalización falla (sin internet, Realtime no disponible…), no es
 * un error fatal: la sala sigue ahí y el otro teléfono puede unirse con el
 * QR. Si ya se conectó por QR mientras tanto, no se inicia otra sync.
 */
async function esperarSala(): Promise<void> {
  const actual = intento;
  const enlaceActual = enlace;
  if (!enlaceActual) return;
  let senal: SenalWifi | null = null;
  let dejarDeAnunciar: (() => void) | null = null;
  try {
    // Oleada 1 punto 4: la sala se abre con su id largo y el código
    // solo anuncia ese id cifrado en el canal de encuentro.
    senal = await canalSenalWifi(enlaceActual.idSala);
    const encuentro = await canalEncuentroWifi(codigoCreador.value);
    dejarDeAnunciar = await anunciarSala(encuentro, codigoCreador.value, enlaceActual.idSala);
    if (actual !== intento) {
      dejarDeAnunciar();
      senal.cerrar();
      return;
    }
    abortSala = new AbortController();
    // W-P9: tras varios fallos la sala vive menos (2 min en vez de 5).
    await esperarUnionPorSenal(enlaceActual, senal, {
      abortar: abortSala.signal,
      esperaMs: vidaSalaMs(codigoCreador.value),
    }).finally(() => dejarDeAnunciar?.());
    if (actual !== intento || !enlace) return;
    if (fase.value === 'sincronizando' || fase.value === 'listo') return;
    await conectar();
  } catch (e) {
    if (actual !== intento) return;
    const mensaje = e instanceof Error ? e.message : '';
    if (mensaje === 'cancelado') return;
    if (fase.value !== 'sala') return;
    if (mensaje === 'sala-tiempo-agotado') {
      const minutos = Math.round(vidaSalaMs(codigoCreador.value) / 60000);
      avisoSala.value =
        'Pasaron ' +
        minutos +
        ' minutos sin que nadie se uniera con el código. El código QR de abajo sigue funcionando, o crea el enlace de nuevo para obtener otro código.';
      return;
    }
    avisoSala.value =
      'Sin conexión al servicio de señalización: el otro teléfono puede unirse escaneando el código QR de abajo.';
    console.warn('[sync-wifi] señalización no disponible', e);
  }
}

function iniciarUnion(): void {
  reiniciar();
  rol.value = 'union';
  codigoSala.value = '';
  fase.value = 'unirse';
}

/**
 * Variante «emparejar como empleado» (Lote A5): el mismo flujo de
 * unión, pero el teléfono viene a recibir su acceso. Al terminar, la
 * pantalla de «listo» le dice que entre con su usuario y contraseña.
 */
function iniciarUnionEmpleado(): void {
  iniciarUnion();
  modoEmpleado.value = true;
}

/**
 * Quien se une con el código de 6 dígitos que muestra el creador. El
 * código abre el canal de encuentro (donde el id de sala viaja cifrado)
 * y es también el del handshake del canal: no hay que escribir otro.
 */
async function conectarPorCodigo(): Promise<void> {
  const codigo = codigoSala.value.trim();
  if (!/^\d{6}$/.test(codigo)) {
    error.value = 'Escribe el código de 6 dígitos que muestra el otro teléfono.';
    fase.value = 'error';
    return;
  }
  const actual = intento;
  rol.value = 'union';
  unionPorCodigo.value = true;
  codigoEmparejamiento.value = codigo;
  fase.value = 'sincronizando';
  progreso.value = { fase: 'conectando', enviadas: 0, porEnviar: 0, recibidas: 0, porRecibir: 0 };
  let unido = false;
  try {
    // Oleada 1 punto 4: con el código se pide el anuncio cifrado del
    // id de sala en el canal de encuentro; la sala se abre con ese id.
    abortSala = new AbortController();
    const encuentro = await canalEncuentroWifi(codigo);
    const idSala = await buscarIdSala(encuentro, codigo, { abortar: abortSala.signal });
    const senal = await canalSenalWifi(idSala);
    if (actual !== intento) {
      senal.cerrar();
      return;
    }
    enlace = await unirseASala(senal, { abortar: abortSala.signal });
    unido = true;
    await conectar();
  } catch (e) {
    if (actual !== intento) return;
    // Si ya se había unido, el error viene de conectar(): ya mostró su
    // propio mensaje y no se pisa con uno genérico.
    if (unido) return;
    const mensaje = e instanceof Error ? e.message : '';
    if (mensaje === 'cancelado') return;
    fallo(
      mensaje === 'sala-no-encontrada'
        ? 'No hay ninguna sala con ese código. Revisa que el código esté bien escrito y que el otro teléfono ya haya creado el enlace. Si no tienes internet, escanea el código QR en su lugar.'
        : mensaje === 'senal-no-disponible'
          ? 'No se pudo conectar con el servicio de señalización. Revisa el internet y vuelve a intentarlo, o escanea el código QR.'
          : mensaje === 'codigo-invalido'
            ? 'La respuesta del otro teléfono no se pudo leer. Pídele que cree el enlace de nuevo.'
            : 'No se pudo conectar. Revisa que los dos teléfonos tengan internet y estén en la misma WiFi, y vuelve a intentarlo.',
      e,
      false,
      mensaje === 'sala-no-encontrada' || mensaje === 'senal-no-disponible' ? 'escanear' : ''
    );
  }
}

async function mostrarCodigo(codigo: string, destino: 'codigo' | 'sala' = 'codigo'): Promise<void> {
  codigoPropio.value = codigo;
  fase.value = destino;
  // El QR lo dibuja SyncQrCodigo al montar / al cambiar el código.
}

function iniciarCamara(): void {
  fase.value = 'escaneando';
  void abrirCamara();
}

async function alDetectar(codigo: string): Promise<void> {
  try {
    if (rol.value === 'creador') {
      if (!enlace) throw new Error('sin-enlace');
      await aceptarRespuesta(enlace, codigo);
      await conectar();
    } else {
      // Quien se une primero escribe el código de emparejamiento que
      // muestra el creador: sin él no se acepta el enlace (1.7).
      codigoOfertaEscaneado.value = codigo;
      codigoEmparejamiento.value = '';
      fase.value = 'emparejar';
    }
  } catch (e) {
    fallo(
      rol.value === 'creador'
        ? 'Ese no es el código de respuesta del otro teléfono.'
        : 'Ese código no es válido. Pide al otro teléfono que lo genere de nuevo.',
      e
    );
  }
}

/** Quien se une, tras escribir el código de emparejamiento del creador. */
async function conectarUnion(): Promise<void> {
  const codigo = codigoEmparejamiento.value.trim();
  if (!/^\d{6}$/.test(codigo)) {
    error.value = 'Escribe el código de 6 dígitos que muestra el otro teléfono.';
    fase.value = 'error';
    return;
  }
  try {
    enlace = await aceptarOferta(codigoOfertaEscaneado.value);
    await mostrarCodigo(enlace.codigo);
    // La sincronización ya queda esperando: empieza cuando el otro teléfono
    // escanee este código, mientras aquí se sigue mostrando.
    void conectar();
  } catch (e) {
    fallo('Ese código no es válido. Pide al otro teléfono que lo genere de nuevo.', e);
  }
}

function abrirPegar(): void {
  detenerCamara();
  pegado.value = '';
  fase.value = 'pegar';
}

async function conectarPegado(): Promise<void> {
  const codigo = limpiarCodigo(pegado.value);
  if (!esCodigoEnlace(codigo)) {
    fallo('Ese código no está completo. Cópialo entero desde el otro teléfono.', null);
    return;
  }
  await alDetectar(codigo);
}

/** Reanuda la sync tras la pausa por restaurar un respaldo (W-P2: mismo botón que en nube). */
async function reanudarSyncWifi(): Promise<void> {
  try {
    await nube.reanudarSyncFondo();
    toastMsg('Sincronización reanudada');
  } catch (e) {
    fallo('No se pudo reanudar la sincronización.', e);
  }
}

/**
 * Canal persistente (Lote A7): mantener el canal abierto con el otro
 * teléfono para que los cambios se pasen solos por WiFi, sin abrir este
 * panel en cada venta. Si no hay emparejamiento recordado (solo QR),
 * lo dice: hace falta volver a conectar con el código o el QR.
 */
async function activarCanalPersistente(): Promise<void> {
  const r = await red.iniciar();
  if (r === 'sin-equipo')
    toastMsg(
      CUENTAS_EMPLEADOS_ACTIVO ? 'Aún no hay empleados emparejados.' : 'Aún no hay otro teléfono emparejado.',
      TOAST.WARN
    );
  else if (r === 'sin-emparejar') toastMsg('Falta emparejar con el otro teléfono (código o QR).', TOAST.WARN);
  else toastMsg('Canal persistente activo: los cambios se pasarán solos por WiFi.');
}

async function conectar(): Promise<void> {
  if (!enlace) return;
  // W-P2: la pausa tras restaurar un respaldo vale también para WiFi. Sin
  // este guarda, un sync WiFi justo después borraba los datos nuevos del
  // otro teléfono: lo restaurado gana los conflictos con `ts` fresco.
  if (nube.syncPausada) {
    toastMsg(
      'La sincronización está en pausa desde que restauraste un respaldo. Reanúdala antes de sincronizar por WiFi.',
      TOAST.WARN
    );
    return;
  }
  const actual = ++intento;
  // Quien se unió por QR sigue mostrando su código hasta que el otro lo
  // escanee; quien se unió por código y el creador ven el progreso.
  const creador = rol.value === 'creador';
  if (creador || unionPorCodigo.value) fase.value = 'sincronizando';
  try {
    const r = await sincronizarPorCanal({ db, seg: seguimiento }, enlace.canal, {
      // El que se unió se queda esperando a que el otro teléfono escanee su código.
      esperaConexionMs: 300_000,
      // Autenticación de emparejamiento (1.7): el creador verifica el código
      // que muestra; quien se une envía el que escribió. Sin código no hay sync.
      // W-P9: el creador trae los fallos acumulados de sesiones anteriores
      // de esta sala y persiste cada fallo nuevo: abrir otra sesión no
      // resetea el freno.
      auth:
        rol.value === 'creador'
          ? {
              esperado: codigoCreador.value,
              fallosPrevios: fallosAuth(codigoCreador.value),
              alFalloAuth: (n) => fijarFallosAuth(codigoCreador.value, n),
            }
          : { enviar: codigoEmparejamiento.value.trim() },
      enProgreso: (p) => {
        if (actual !== intento) return;
        progreso.value = p;
        if (p.fase !== 'conectando') fase.value = 'sincronizando';
      },
    });
    if (actual !== intento) return;
    resultado.value = { enviado: r.enviado, aplicados: r.aplicados, descartes: r.descartes, avisos: r.avisos ?? [] };
    // Emparejamiento correcto: los fallos acumulados de este código ya no cuentan.
    if (creador) limpiarFallosAuth(codigoCreador.value);
    await cargarDescartes();
    await recargarTodoStores();
    // Canal persistente (Lote A7): recordar al otro teléfono para que el
    // canal se reabra solo al arrancar, sin volver a escanear el QR. El
    // código de sala es el de este enlace (creador) o al que se unió
    // (unión por código); por QR no hay sala y la reapertura es manual
    // («Volver a conectar» en este mismo panel). El creador es el jefe;
    // quien se une, el empleado. Se arranca ya: de puntual a persistente.
    // Best-effort: que nunca rompa el resultado de la sync.
    try {
      const codigoSalaRecordado = creador ? codigoCreador.value : codigoSala.value.trim();
      red.recordarTrasSync({
        remotoDispositivo: r.dispositivoRemoto,
        rolRemoto: creador ? 'empleado' : 'jefe',
        rolLocal: creador ? 'jefe' : 'empleado',
        ...(codigoSalaRecordado ? { codigoSala: codigoSalaRecordado } : {}),
      });
      void red.iniciar();
    } catch {
      // Best-effort.
    }
    toastMsg(`Teléfonos sincronizados: ${r.aplicados} cambios recibidos`);
    // W-E2/W-E3: los avisos del motor se muestran además con un toast y
    // en la lista de resultado: si no, la media operación pasaba
    // desapercibida tras cerrar el panel.
    if (resultado.value.avisos.length) {
      toastMsg(
        resultado.value.avisos[0] +
          (resultado.value.avisos.length > 1 ? ` (y ${resultado.value.avisos.length - 1} más)` : ''),
        TOAST.WARN
      );
    }
    fase.value = 'listo';
  } catch (e) {
    if (actual !== intento) return;
    const mensaje = e instanceof Error ? e.message : '';
    const codigoMal = mensaje === 'codigo-emparejamiento-incorrecto';
    const bloqueado = mensaje === 'codigo-emparejamiento-bloqueado';
    const webrtcFallo = mensaje === 'conexion-webrtc-fallida';
    const sinRespuesta = mensaje === 'tiempo-agotado';
    if (bloqueado && rol.value === 'creador') {
      // Tras 3 códigos incorrectos la sesión se cortó y el código viejo
      // queda muerto (P1-B): se crea un enlace nuevo, que trae un código
      // nuevo, y se avisa. El otro teléfono debe empezar de nuevo con
      // el código de arriba; el viejo ya no abre nada.
      await iniciarCreador();
      avisoSala.value =
        'Demasiados intentos con un código incorrecto: se generó un código nuevo. El otro teléfono debe empezar de nuevo con el código de arriba.';
      return;
    }
    fallo(
      codigoMal
        ? 'El código de emparejamiento no coincide. Revisa el código que muestra el teléfono que creó el enlace y vuelve a intentarlo.'
        : bloqueado
          ? 'El otro teléfono bloqueó los intentos tras varios códigos incorrectos. Pídele el código nuevo y empieza de nuevo.'
          : webrtcFallo
            ? 'Los teléfonos no lograron verse en la red WiFi. Revisa que los dos estén en la misma red WiFi (mismo router) y que el router no tenga activado el «aislamiento de clientes» o «AP isolation». Acércalos al router y vuelve a intentarlo.'
            : sinRespuesta
              ? 'El otro teléfono tardó demasiado en conectarse. Revisa que los dos estén en la misma red WiFi y vuelve a intentarlo.'
              : 'El enlace se perdió. Acerca los teléfonos, revisa que estén en la misma WiFi y vuelve a intentarlo.',
      e
    );
  }
}

async function copiar(): Promise<void> {
  try {
    await navigator.clipboard.writeText(codigoPropio.value);
    toastMsg('Código copiado');
  } catch {
    textoVisible.value = true;
    toastMsg('No se pudo copiar solo: selecciónalo desde el texto');
  }
}

function seleccionar(e: Event): void {
  (e.target as HTMLTextAreaElement | null)?.select();
}

onBeforeUnmount(() => {
  abortSala?.abort();
  detenerCamara();
  cerrarEnlace(enlace);
});
</script>

<template>
  <!-- A-E3: dialogo reka-ui (trampa de foco, Escape y retorno de foco):
       antes tenia role="dialog" pero sin trampa ni Escape. -->
  <DialogRoot :open="abierto" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="sync-mascara" />
      <DialogContent class="sync-panel">
        <header class="sync-cab">
          <DialogTitle>Compartir por WiFi</DialogTitle>
          <button class="sync-cerrar" type="button" aria-label="Cerrar" @click="cerrar">×</button>
        </header>
        <!-- R3 M1: descripción del diálogo. -->
        <DialogDescription class="sr-only">
          Une este teléfono con otro que tenga la misma app en la misma red WiFi.
        </DialogDescription>

        <p v-if="fase !== 'listo'" class="sync-ayuda">
          Une este teléfono con otro que tenga la misma app en la misma red WiFi. El teléfono que crea el enlace muestra
          un código de 6 dígitos y el otro solo tiene que escribirlo; sin internet, se usa el código QR.
        </p>
        <p v-if="CUENTAS_EMPLEADOS_ACTIVO && fase !== 'listo' && modoEmpleado" class="sync-ayuda">
          Te unes como empleado: este teléfono recibe tu acceso del jefe. Al terminar, entra con tu usuario y tu
          contraseña en «Nube y cuenta» → «Entrar como empleado». Con internet, tu cuenta se crea sola al entrar.
        </p>

        <!-- W-P2: la pausa tras restaurar un respaldo vale también para WiFi
           (mismo aviso + botón de reanudar que en nube). -->
        <template v-if="nube.syncPausada">
          <p class="sync-aviso">
            La sincronización está en pausa desde que restauraste un respaldo: nada se sube ni se baja. Revisa los datos
            y reanúdala cuando estés seguro.
          </p>
          <button class="sync-boton" type="button" @click="reanudarSyncWifi">Reanudar sincronización</button>
        </template>

        <template v-if="fase === 'inicio'">
          <button class="sync-boton" type="button" @click="iniciarCreador">Este teléfono crea el enlace</button>
          <button class="sync-boton sync-secundario" type="button" @click="iniciarUnion">
            Este teléfono se une (escribe un código)
          </button>
          <!-- ADR-0015: oculto con las cuentas desactivadas; unir dos
               teléfonos del dueño sigue en los dos botones de arriba. -->
          <button
            v-if="CUENTAS_EMPLEADOS_ACTIVO"
            class="sync-boton sync-secundario"
            type="button"
            @click="iniciarUnionEmpleado"
          >
            Me uno como empleado (recibir mi acceso)
          </button>
        </template>

        <p v-else-if="fase === 'creando'" class="sync-estado">Creando el enlace…</p>

        <template v-else-if="fase === 'sala'">
          <p class="sync-paso">
            En el otro teléfono elige «Este teléfono se une» y escribe este código. No hace falta escanear nada.
          </p>
          <!-- SEG-P1: el código es también el nombre de la sala pública; si
             se compartió por un canal inseguro (chat, mensaje), cualquiera
             que lo conozca puede interceptar la conexión. El QR es la vía
             segura: no pasa por el canal público. -->
          <p class="sync-aviso">
            Comparte este código solo en persona o por un canal de confianza. Si lo enviaste por chat o mensaje, mejor
            usa el código QR de abajo: es la vía segura.
          </p>
          <div class="sync-codigo">
            <span class="sync-codigo-titulo">Código de la sala</span>
            <span class="sync-codigo-numero">{{ codigoCreador }}</span>
            <span class="sync-codigo-ayuda">
              El otro teléfono debe escribir este código para conectar. Sin él, el enlace no se acepta.
            </span>
          </div>
          <p class="sync-estado">Esperando a que el otro teléfono se una…</p>
          <p v-if="avisoSala" class="sync-aviso">{{ avisoSala }}</p>
          <p class="sync-paso">Sin internet, el otro teléfono puede escanear este código en su lugar:</p>
          <SyncQrCodigo :codigo="codigoPropio" />
          <button class="sync-boton" type="button" @click="iniciarCamara">Escanear la respuesta</button>
          <button class="sync-boton sync-secundario" type="button" @click="copiar">Copiar código</button>
          <!-- R8: el último recurso (ver el código como texto / pegar la
               respuesta) vive tras «¿Problemas para conectar?». -->
          <button
            class="sync-boton sync-secundario"
            type="button"
            :aria-expanded="problemasAbierto"
            @click="problemasAbierto = !problemasAbierto"
          >
            ¿Problemas para conectar?
          </button>
          <template v-if="problemasAbierto">
            <button class="sync-boton sync-secundario" type="button" @click="textoVisible = !textoVisible">
              {{ textoVisible ? 'Ocultar texto' : 'Ver código como texto (último recurso)' }}
            </button>
            <textarea
              v-if="textoVisible"
              class="sync-texto"
              :value="codigoPropio"
              rows="4"
              readonly
              aria-label="Código de este teléfono para compartir por WiFi"
              @focus="seleccionar"
            />
            <button class="sync-boton sync-secundario" type="button" @click="abrirPegar">Pegar la respuesta</button>
          </template>
        </template>

        <template v-else-if="fase === 'codigo'">
          <p class="sync-paso">
            En el teléfono que creó el enlace elige «Escanear la respuesta» y escanea este código.
          </p>
          <SyncQrCodigo ref="qrCodigo" :codigo="codigoPropio" />
          <p v-if="qrCodigo?.codigoDibujado" class="sync-estado">
            Esperando a que el otro teléfono escanee este código…
          </p>
          <button class="sync-boton sync-secundario" type="button" @click="copiar">Copiar código</button>
          <!-- R8: ver el código como texto, tras «¿Problemas para conectar?» (igual que en 'sala'). -->
          <button
            class="sync-boton sync-secundario"
            type="button"
            :aria-expanded="problemasAbierto"
            @click="problemasAbierto = !problemasAbierto"
          >
            ¿Problemas para conectar?
          </button>
          <template v-if="problemasAbierto">
            <button class="sync-boton sync-secundario" type="button" @click="textoVisible = !textoVisible">
              {{ textoVisible ? 'Ocultar texto' : 'Ver código como texto (último recurso)' }}
            </button>
            <textarea
              v-if="textoVisible"
              class="sync-texto"
              :value="codigoPropio"
              rows="4"
              readonly
              aria-label="Código de este teléfono para compartir por WiFi"
              @focus="seleccionar"
            />
          </template>
        </template>

        <template v-else-if="fase === 'escaneando'">
          <div class="sync-escaner">
            <video ref="video" class="sync-escaner-video" autoplay playsinline muted />
            <div class="sync-escaner-marco" aria-hidden="true"><i /><i /><i /><i /></div>
            <p class="sync-escaner-texto">
              {{
                rol === 'creador'
                  ? 'Apunta al código que muestra el otro teléfono después de unirse.'
                  : 'Apunta al código que creó el otro teléfono.'
              }}
            </p>
            <div class="sync-escaner-acciones">
              <button v-if="linternaDisponible" class="sync-escaner-boton" type="button" @click="alternarLinterna">
                {{ linterna ? 'Apagar linterna' : 'Encender linterna' }}
              </button>
              <button class="sync-escaner-boton" type="button" @click="abrirPegar">
                Pegar el código en vez de escanear
              </button>
              <button class="sync-escaner-boton" type="button" @click="reiniciar">Cancelar</button>
            </div>
          </div>
        </template>

        <template v-else-if="fase === 'unirse'">
          <p class="sync-paso">
            Escribe el código de 6 dígitos que muestra el teléfono que creó el enlace. Los dos teléfonos necesitan
            internet para conectar así; sin internet, escanea el código QR.
          </p>
          <!-- SEG-P1: ver el aviso de la fase 'sala'. -->
          <p class="sync-aviso">
            Si el código te llegó por chat o mensaje, mejor escanea el código QR del otro teléfono: es la vía segura.
          </p>
          <input
            v-model="codigoSala"
            class="sync-codigo-input"
            type="text"
            inputmode="numeric"
            autocomplete="one-time-code"
            maxlength="6"
            placeholder="123456"
            aria-label="Código de la sala"
            @keyup.enter="conectarPorCodigo"
          />
          <button class="sync-boton" type="button" @click="conectarPorCodigo">Conectar con el código</button>
          <button class="sync-boton sync-secundario" type="button" @click="iniciarCamara">Escanear el código QR</button>
          <button class="sync-boton sync-secundario" type="button" @click="abrirPegar">Pegar el código</button>
          <button class="sync-boton sync-secundario" type="button" @click="reiniciar">Cancelar</button>
        </template>

        <template v-else-if="fase === 'emparejar'">
          <p class="sync-paso">
            Escribe el código de 6 dígitos que muestra el teléfono que creó el enlace. Sin ese código no se puede
            conectar.
          </p>
          <input
            v-model="codigoEmparejamiento"
            class="sync-codigo-input"
            type="text"
            inputmode="numeric"
            autocomplete="one-time-code"
            maxlength="6"
            placeholder="123456"
            aria-label="Código de emparejamiento"
            @keyup.enter="conectarUnion"
          />
          <button class="sync-boton" type="button" @click="conectarUnion">Conectar</button>
          <button class="sync-boton sync-secundario" type="button" @click="reiniciar">Cancelar</button>
        </template>

        <template v-else-if="fase === 'pegar'">
          <p class="sync-paso">Pega aquí el código del otro teléfono.</p>
          <textarea
            v-model="pegado"
            class="sync-texto"
            rows="5"
            placeholder="TP1…"
            aria-label="Pega aquí el código del otro teléfono"
          />
          <button class="sync-boton" type="button" @click="conectarPegado">Conectar</button>
          <button class="sync-boton sync-secundario" type="button" @click="reiniciar">Cancelar</button>
        </template>

        <template v-else-if="fase === 'sincronizando'">
          <SyncProgreso :progreso="progreso" />
        </template>

        <template v-else-if="fase === 'listo'">
          <p class="sync-titulo">Teléfonos sincronizados</p>
          <p v-if="CUENTAS_EMPLEADOS_ACTIVO && modoEmpleado" class="sync-paso">
            Tu acceso llegó a este teléfono. Ahora entra con tu usuario y tu contraseña en «Nube y cuenta» → «Entrar
            como empleado». Sin internet puedes vender igual; con internet, tu cuenta se crea sola al entrar.
          </p>
          <ul class="sync-lista">
            <li>{{ resultado.aplicados }} cambios recibidos del otro teléfono.</li>
            <li>{{ resultado.enviado }} cambios enviados.</li>
          </ul>
          <ul v-if="resultado.avisos.length" class="sync-lista">
            <li v-for="(a, i) in resultado.avisos" :key="i" class="sync-aviso">{{ a }}</li>
          </ul>
          <SyncDescartes
            :descartes="descartes"
            :hay-mas="hayMasDescartes"
            :invalidos="invalidosDescartes"
            :rechazados-servidor="rechazadosServidorDescartes"
            :fusionados="fusionadosDescartes"
            @restaurado="cargarDescartes"
            @mas="cargarMasDescartes"
          />
          <!-- Canal persistente (Lote A7): de puntual a persistente. Ya no
               hace falta abrir este panel en cada venta: con el canal
               abierto, al cobrar los cambios se empujan solos por WiFi.
               Sin internet, la reapertura es con el QR («Volver a
               conectar»): una PWA no puede descubrir al otro teléfono en
               la red sin señalización. -->
          <div class="sync-persistente">
            <p class="sync-paso">
              Canal persistente:
              {{
                red.estado === 'conectado'
                  ? 'abierto — los cambios se pasan solos por WiFi.'
                  : red.estado === 'reconectando'
                    ? 'reconectando solo…'
                    : red.estado === 'sin-red'
                      ? 'sin red local — se reabrirá solo al volver a la red, o con el QR.'
                      : 'activado — se abre solo al ver la red de la tienda.'
              }}
            </p>
            <button
              v-if="red.estado === 'conectado'"
              class="sync-boton sync-secundario"
              type="button"
              @click="red.detener()"
            >
              Cerrar canal persistente
            </button>
            <button v-else class="sync-boton" type="button" @click="activarCanalPersistente">
              Mantener canal abierto
            </button>
          </div>
          <button class="sync-boton" type="button" @click="cerrar">Listo</button>
        </template>

        <template v-else-if="fase === 'error'">
          <p class="sync-aviso">{{ error }}</p>
          <button v-if="camaraFallida" class="sync-boton" type="button" @click="abrirPegar">
            {{ rol === 'creador' ? 'Pegar la respuesta' : 'Pegar el código' }}
          </button>
          <button v-if="accionError === 'escanear'" class="sync-boton" type="button" @click="iniciarCamara">
            Escanear el código QR
          </button>
          <button class="sync-boton sync-secundario" type="button" @click="reiniciar">Empezar de nuevo</button>
        </template>

        <canvas ref="lienzo" class="sync-oculto" />
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.sync-mascara {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgb(0 0 0 / 55%);
}

.sync-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(100%, 520px);
  max-height: 92vh;
  padding: 16px 16px 24px;
  overflow-y: auto;
  color: var(--txt);
  background: var(--card);
  border-radius: var(--r-md) var(--r-md) 0 0;
}

.sync-cab {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.sync-cab h2 {
  margin: 0;
  font-size: 1.15rem;
}

.sync-cerrar {
  padding: 4px 10px;
  font-size: 1.6rem;
  line-height: 1;
  color: var(--mut);
  cursor: pointer;
  background: none;
  border: 0;
}

.sync-ayuda,
.sync-paso,
.sync-estado,
.sync-aviso,
.sync-titulo,
.sync-lista {
  margin: 0;
  font-size: 0.95rem;
  line-height: 1.5;
}

.sync-titulo {
  font-size: 1.05rem;
  font-weight: 600;
}

.sync-aviso {
  color: var(--bad-txt);
}

.sync-lista {
  padding-left: 20px;
}

/* Canal persistente (Lote A7): bloque separado en la pantalla de «listo». */
.sync-persistente {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
}

.sync-boton {
  padding: 12px 14px;
  font-size: 1rem;
  font-weight: 600;

  /* A-P4 (hallazgo de la verificación E2E): color: var(--bg) sobre
     var(--pri) no llega a 4,5:1 en tema claro (axe color-contrast).
     Mismo tratamiento que .btn.pri: degradado oscuro + texto blanco. */
  color: #fff;
  text-align: center;
  cursor: pointer;
  background: linear-gradient(135deg, #2563eb 0%, #1e40af 100%);
  border: 1px solid #1e40af;
  border-radius: var(--r-sm);
}

.sync-secundario {
  font-weight: 500;
  color: var(--txt);
  background: transparent;
  border-color: var(--brd);
}

.sync-oculto {
  display: none;
}

.sync-texto {
  width: 100%;
  padding: 8px;
  font-family: monospace;
  font-size: 0.8rem;
  color: var(--txt);
  word-break: break-all;
  background: var(--bg);
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
}

.sync-codigo {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 12px;
  background: var(--bg-2);
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
}

.sync-codigo-titulo {
  font-size: 0.85rem;
  font-weight: 600;
}

.sync-codigo-numero {
  font-family: monospace;
  font-size: 2rem;
  font-weight: 700;
  letter-spacing: 0.35em;
}

.sync-codigo-ayuda {
  font-size: 0.85rem;
  line-height: 1.4;
  color: var(--mut);
  text-align: center;
}

.sync-codigo-input {
  width: 100%;
  padding: 12px;
  font-family: monospace;
  font-size: 1.5rem;
  font-weight: 700;
  letter-spacing: 0.35em;
  text-align: center;
  color: var(--txt);
  background: var(--bg);
  border: 1px solid var(--brd);
  border-radius: var(--r-sm);
}

/* Escáner a pantalla completa: la cámara ocupa toda la pantalla, con una
   guía en el centro y los botones abajo, como en otras apps. */
.sync-escaner {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: #000;
}

.sync-escaner-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.sync-escaner-marco {
  position: relative;
  width: min(72vw, 340px);
  aspect-ratio: 1;
}

.sync-escaner-marco i {
  position: absolute;
  width: 36px;
  height: 36px;
  border: 4px solid #fff;
}

.sync-escaner-marco i:nth-child(1) {
  top: 0;
  left: 0;
  border-right: 0;
  border-bottom: 0;
  border-radius: 8px 0 0;
}

.sync-escaner-marco i:nth-child(2) {
  top: 0;
  right: 0;
  border-bottom: 0;
  border-left: 0;
  border-radius: 0 8px 0 0;
}

.sync-escaner-marco i:nth-child(3) {
  bottom: 0;
  left: 0;
  border-top: 0;
  border-right: 0;
  border-radius: 0 0 0 8px;
}

.sync-escaner-marco i:nth-child(4) {
  right: 0;
  bottom: 0;
  border-top: 0;
  border-left: 0;
  border-radius: 0 0 8px;
}

.sync-escaner-texto {
  position: relative;
  max-width: min(88vw, 420px);
  margin: 24px 16px 0;
  font-size: 1rem;
  line-height: 1.5;
  color: #fff;
  text-align: center;
  text-shadow: 0 1px 4px rgb(0 0 0 / 80%);
}

.sync-escaner-acciones {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px 16px calc(16px + env(safe-area-inset-bottom));
}

.sync-escaner-boton {
  padding: 12px 14px;
  font-size: 1rem;
  font-weight: 600;
  color: #fff;
  cursor: pointer;
  background: rgb(255 255 255 / 16%);
  border: 1px solid rgb(255 255 255 / 40%);
  border-radius: var(--r-sm);
}

@media (width >= 640px) {
  .sync-mascara {
    align-items: center;
  }

  .sync-panel {
    border-radius: var(--r-md);
  }
}

/* A-E3: DialogContent se teleporta a <body> (fuera de .sync-mascara):
   el panel necesita su propio posicionamiento fijo. */
body > .sync-panel {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 91;
  margin: 0 auto;
}

@media (width >= 640px) {
  body > .sync-panel {
    top: 50%;
    bottom: auto;
    transform: translateY(-50%);
  }
}
</style>
