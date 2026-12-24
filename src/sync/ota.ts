/**
 * Actualizaciones OTA (over-the-air) — hechas por nosotros, gratis.
 *
 * Diseño: `~/workspace/your_files/diseno-ota-tienda-pro.md`.
 * Decisiones de Alain (2026-12-07):
 *  - Hosting SOLO Cloudflare Pages (sin respaldo en GitHub Pages).
 *  - Firma RSA desde el día uno (la clave pública vive en
 *    `capacitor.config.json` → plugins.LiveUpdate.publicKey; la privada
 *    solo en el secreto de GitHub `OTA_SIGNING_PRIVATE_KEY`).
 *  - Sin servicio permanente (decisión de Alain 2026-12-23): se
 *    comprueba al abrir, al volver a primer plano y aprovechando cada
 *    sincronización con la app abierta (sin temporizador nuevo).
 *    Normal: descarga automática como mucho una vez al día y se
 *    aplica al próximo arranque. Urgente (campo firmado del
 *    manifiesto): descarga en el momento y reinicio inmediato si no
 *    hay carrito ni operación en curso; si lo hay, avisa y aplica al
 *    terminar. WorkManager/push con la app cerrada: valorado en la
 *    oleada APK y no implementado (duplicaría la verificación RSA en
 *    nativo o exigiría FCM; ver docs/ACTUALIZACIONES.md).
 *  - Descarga sola con WiFi y también con datos móviles (el paquete
 *    ronda 1 MB; decisión de Alain 2026-12-23 tras tener que pulsar
 *    «descargar ahora» en su teléfono). Ajuste opcional «preguntar
 *    antes con datos móviles», apagado por defecto: activado, con
 *    datos móviles pregunta una vez por versión (sí/no) y el rechazo
 *    explícito se respeta.
 *  - La descarga se puede PAUSAR y REANUDAR (por trozos con Range).
 *  - Se aplica SOLO al próximo arranque (nunca se reinicia la app a
 *    mitad de una venta o de una sync).
 *  - v7.0.0 exige reinstalar el APK una vez (el plugin es código nativo).
 *  - R2 y Supabase Storage quedan FUERA.
 *
 * Regla dura: un bundle OTA NUNCA sube la versión del esquema Dexie
 * (las migraciones de esquema solo salen por APK). El manifiesto trae
 * `dexieSchemaVersion` y aquí se rechaza el bundle si es mayor.
 *
 * Plugin: `@capawesome/capacitor-live-update` (MIT, Capacitor 8) en modo
 * autoalojado. El plugin NO descarga por nosotros (no tiene pausa ni
 * reanudación): la descarga, la verificación (SHA-256 + firma RSA) y la
 * instalación en su carpeta de bundles se hacen aquí a mano (lote O2).
 * El plugin solo guarda QUÉ bundle usar al arrancar y hace el rollback
 * automático si el nuevo no arranca (`readyTimeout`).
 *
 * Lotes:
 *  - O1 (este archivo, primera parte): plugin + config + `ready()` +
 *    llaves RSA + versionado nativo. Solo nativo; en web/PWA no hace nada
 *    (la PWA se actualiza por su service worker).
 *  - O2: manifiesto, descarga reanudable, verificación e instalación.
 *  - O3: UI en Ajustes (panel «Actualizaciones de la app»).
 *  - O4: job `ota` en CI (zip + manifiesto + firma → Cloudflare Pages).
 *  - O5: docs.
 */
import { unzipSync } from 'fflate';
import { readonly, ref } from 'vue';
import { VERSION_RESPALDO } from '../db';
import { Log } from '../services/logger';
import { esNativo } from '../services/platform';
import { Storage } from '../services/storage';
import { esperarArranqueUtil, type ArranqueUtil } from '../services/arranqueUtil';

/** URL del manifiesto de actualizaciones (Cloudflare Pages, solo). */
export const URL_MANIFIESTO_OTA = 'https://tienda-pro-ota.pages.dev/updates.json';

/**
 * Origen único del que puede venir el bundle OTA (oleada 1, punto 7):
 * el manifiesto ya se descarga de ahí, pero su campo `url` podía
 * apuntar a cualquier sitio. La firma RSA ya limitaba el daño; esto
 * cierra también la descarga desde un origen ajeno.
 */
export const ORIGEN_OTA = 'https://tienda-pro-ota.pages.dev';

/**
 * Tope de tamaño del bundle OTA (oleada 1, punto 7): el bundle actual
 * ronda 1 MB comprimido; 25 MB deja crecer de sobra y evita que un
 * manifiesto comprometido agote datos y batería descargando sin fin
 * (la descarga sigue `size` a trozos).
 */
export const TAMANO_MAX_BUNDLE_OTA = 25 * 1024 * 1024;

/**
 * Carpeta de bundles del plugin dentro de `getFilesDir()` en Android.
 * El código del plugin la marca «DO NOT CHANGE!»: es el contrato estable
 * que permite instalar un bundle a mano (lote O2) y que el plugin lo
 * reconozca como descargado.
 */
export const DIR_BUNDLES_OTA = '_capacitor_live_update_bundles';

/** Clave en Storage para el estado OTA persistente (para Ajustes). */
export const CLAVE_ESTADO_OTA = 'ota-estado';

/**
 * Clave pública RSA (PEM) para verificar la firma del bundle.
 * Es la MISMA que `capacitor.config.json` → plugins.LiveUpdate.publicKey.
 * `LiveUpdate.getConfig()` NO devuelve la clave pública (solo appId y
 * autoUpdateStrategy), así que se duplica aquí como constante; el test
 * del lote O1/O2 comprueba que ambas coinciden para que no se desvíen
 * al rotar la llave. La privada solo vive en el secreto de GitHub
 * `OTA_SIGNING_PRIVATE_KEY`.
 */
export const CLAVE_PUBLICA_OTA =
  '-----BEGIN PUBLIC KEY-----MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAkYNo4BWh20+khjEE+9JenkpSwJHB/cmFa+tEGiv2piTQHaLkVi6qKuwcUheH6oxZP8ktrWXWANdvOPmi7ArFjWGpTYQNinDt5v65TkHzoioajU2sG+gqyfqIY8XW8DH/QHjKJq2VPRx+3OvngV+wM+jFtgmg8rIWYLafdre/T2jm29VvzWI0+PA9Vmt4NNrms99p8H/xldIDiNlN1j4Mp0SqZp2446wXoSEAdXZddPIZROILIjdDUsVij4MoFBObEAVA+chE/qg+g57hxDPdpaU0QAbuTui6v1eStGcNXyb1H5uP7BMS61DZbkxwFQwWXXIGBuG5dJdLeJ0g0uZL1wIDAQAB-----END PUBLIC KEY-----';

/** Tamaño de cada trozo de la descarga reanudable (256 KiB). */
export const TAMANO_TROZO_OTA = 256 * 1024;

/** Tope para pedir el manifiesto (10 s). */
export const TIMEOUT_MANIFIESTO_MS = 10000;

/** Clave en Storage para el estado de la descarga (para reanudar). */
export const CLAVE_DESCARGA_OTA = 'ota-descarga';

/** Clave en Storage para las versiones rechazadas con datos móviles. */
export const CLAVE_RECHAZADO_OTA = 'ota-rechazado';

/** Entre comprobaciones automáticas del manifiesto (6 h, vía general). */
export const INTERVALO_COMPROBACION_MS = 6 * 60 * 60 * 1000;

/**
 * Freno entre peticiones de manifiesto disparadas por primer plano o
 * por una sincronización (15 min): sin temporizador nuevo, el
 * disparador es la actividad que ya ocurre, pero el manifiesto no se
 * pide en cada vuelta de 45 s. Al abrir se comprueba siempre.
 */
export const INTERVALO_COMPROBACION_ACTIVIDAD_MS = 15 * 60 * 1000;

/** Cadencia de descarga automática de actualizaciones normales: una al día. */
export const INTERVALO_DESCARGA_NORMAL_MS = 24 * 60 * 60 * 1000;

/** Resultado de marcar la app como lista (`LiveUpdate.ready()`). */
export interface ResultadoListaOta {
  /** Id del bundle que se está usando (`null` = bundle del APK). */
  bundleActual: string | null;
  /** Id del bundle anterior (`null` = bundle del APK). */
  bundleAnterior: string | null;
  /** `true` si el plugin volvió solo al bundle del APK (el nuevo no arrancó). */
  huboRollback: boolean;
  /**
   * Tras un rollback, bundle bueno conservado al que se vuelve solo
   * (`setNextBundle` + `reload`), para no quedarse en el APK viejo.
   * `null` si no hubo rollback o no quedaba ningún bundle bueno.
   */
  recuperadoA: string | null;
  /** Cuándo se marcó lista (ISO). */
  fecha: string;
}

/** Estado OTA que muestra Ajustes (lote O3). */
export interface EstadoOta {
  /** `true` cuando `ready()` ya se llamó en este arranque. */
  listo: boolean;
  bundleActual: string | null;
  bundleAnterior: string | null;
  huboRollback: boolean;
  /** Última comprobación del manifiesto (ISO; `null` = nunca). */
  ultimaComprobacion: string | null;
  /** `true` si el manifiesto trae una versión más nueva que la instalada. */
  disponible: boolean;
  /** Versión disponible según el último manifiesto (`null` = ninguna). */
  versionDisponible: string | null;
  /** `true` mientras se está descargando un bundle. */
  descargando: boolean;
  /** Progreso de la descarga en curso (`null` = ninguna). */
  progreso: { descargado: number; total: number } | null;
  /** Último fallo OTA (`null` = ninguno). */
  ultimoError: { mensaje: string; fecha: string; version: string | null } | null;
  /** Última versión que arrancó bien y se confirmó con `ready()` (A2). */
  ultimoBueno: string | null;
  /**
   * Bundle bueno anterior a `ultimoBueno` (oleada APK): se conserva en
   * el teléfono (`autoDeleteBundles: false` + poda a máximo 2) para
   * que revertir caiga en él y no en el bundle viejo del APK.
   */
  bundleBuenoAnterior: string | null;
  /**
   * Bundle al que ya se intentó volver solo tras un rollback. Si ese
   * también revierte, no se reintenta (bucle de recargas): se prueba
   * el anterior o se queda en el APK. Se limpia al confirmar bueno.
   * Compatibilidad: es el ÚLTIMO de `recuperacionesIntentadas`, para
   * que un bundle anterior que lea este estado siga viendo una marca.
   */
  recuperacionIntentadaPara: string | null;
  /**
   * TODOS los bundles a los que ya se intentó volver solo en esta
   * cadena de rollbacks (P2-3 revisión oleada APK+dinero). Con una
   * sola marca, A fallaba, se probaba B, B fallaba y se volvía a A:
   * bucle A↔B de recargas. La lista se limpia al confirmar bueno.
   */
  recuperacionesIntentadas: string[];
  /** Cuánto tardó el último arranque útil en servir, en ms (A2). */
  ultimoArranqueMs: number | null;
  /**
   * Salud del último arranque confirmado: `ok`, `sin-confirmar` (tardó
   * más del tope interno y se confirmó igual: lento no es roto) o
   * `fallo` (no se confirmó; el plugin revierte). `null` = aún nada.
   */
  salud: 'ok' | 'sin-confirmar' | 'fallo' | null;
  /** Huella de fallos de carga del último arranque (para comparar). */
  ultimosFallosCarga: string[];
  /**
   * Huella guardada al instalar un bundle: los fallos que YA había
   * antes de actualizar. Si al arrancar el bundle nuevo fallan las
   * mismas tablas, no es culpa suya y se confirma igual (A2).
   */
  saludPrevia: { version: string; fallosCarga: string[] } | null;
  /** Última versión cuyo aviso «Actualizado a la versión X» ya se vio. */
  versionVista: string | null;
  /**
   * Versión recién aplicada cuyo aviso aún no se ha visto: se muestra
   * una sola vez al abrir y queda guardado hasta tocar «Entendido»
   * (añadido oleada 2: saber en la app si se actualizó).
   */
  avisoActualizadoPendiente: string | null;
  /**
   * Ajuste «preguntar antes con datos móviles» (2026-12-23). Apagado
   * por defecto: la actualización se descarga sola también con datos
   * móviles. Activado: con datos móviles (o conexión desconocida) no
   * descarga hasta que el usuario lo acepta, y un rechazo explícito
   * de esa versión se respeta.
   */
  preguntarAntesDatosMoviles: boolean;
  /** Última descarga automática de una actualización normal (ISO). */
  ultimaDescargaAutomaticaNormal: string | null;
  /**
   * Versión urgente ya descargada esperando un momento seguro para
   * reiniciar (carrito u operación en curso). Se aplica al terminar,
   * o al próximo arranque si la app se cierra antes.
   */
  urgentePendienteAplicar: string | null;
}

const estadoInicial: EstadoOta = {
  listo: false,
  bundleActual: null,
  bundleAnterior: null,
  huboRollback: false,
  ultimaComprobacion: null,
  disponible: false,
  versionDisponible: null,
  descargando: false,
  progreso: null,
  ultimoError: null,
  ultimoBueno: null,
  bundleBuenoAnterior: null,
  recuperacionIntentadaPara: null,
  recuperacionesIntentadas: [],
  ultimoArranqueMs: null,
  salud: null,
  ultimosFallosCarga: [],
  saludPrevia: null,
  versionVista: null,
  avisoActualizadoPendiente: null,
  preguntarAntesDatosMoviles: false,
  ultimaDescargaAutomaticaNormal: null,
  urgentePendienteAplicar: null,
};

const estadoOtaRef = ref<EstadoOta>({ ...estadoInicial });

/** ¿Ya se leyó el estado persistido en este arranque? Sin leerlo, el
 * ajuste de datos móviles se vería apagado aunque el usuario lo activó. */
let estadoOtaCargado = false;

/** Estado OTA reactivo (solo lectura) para la UI. */
export const estadoOta = readonly(estadoOtaRef);

/** Restaura el estado OTA en memoria (tests y arranque). */
export function restablecerEstadoOta() {
  estadoOtaRef.value = { ...estadoInicial };
  estadoOtaCargado = false;
}

/**
 * Carga el estado OTA persistido (para Ajustes). Si no hay nada guardado,
 * devuelve el estado inicial.
 */
export async function cargarEstadoOta(): Promise<EstadoOta> {
  try {
    const guardado = (await Storage.getJSON(CLAVE_ESTADO_OTA)) as Partial<EstadoOta> | null;
    if (guardado && typeof guardado === 'object') {
      // Lista anti-bucle: la guardada si es válida, más la marca
      // única de versiones anteriores (sin duplicar).
      const intentadas = Array.isArray(guardado.recuperacionesIntentadas)
        ? guardado.recuperacionesIntentadas.filter((b): b is string => typeof b === 'string' && b.length > 0)
        : [];
      if (
        typeof guardado.recuperacionIntentadaPara === 'string' &&
        guardado.recuperacionIntentadaPara &&
        !intentadas.includes(guardado.recuperacionIntentadaPara)
      ) {
        intentadas.push(guardado.recuperacionIntentadaPara);
      }
      estadoOtaRef.value = {
        ...estadoInicial,
        ...guardado,
        recuperacionesIntentadas: intentadas,
        // Estado de una versión anterior (sin el ajuste) o valor
        // corrupto: apagado, que es el defecto.
        preguntarAntesDatosMoviles: guardado.preguntarAntesDatosMoviles === true,
      };
    }
  } catch (e) {
    Log.warn('ota: no se pudo cargar el estado guardado', e);
  }
  estadoOtaCargado = true;
  return estadoOtaRef.value;
}

/** Guarda el ajuste «preguntar antes con datos móviles» (Ajustes). */
export async function guardarPreguntarAntesDatosMoviles(preguntar: boolean): Promise<void> {
  estadoOtaRef.value = { ...estadoOtaRef.value, preguntarAntesDatosMoviles: preguntar === true };
  try {
    await Storage.setJSON(CLAVE_ESTADO_OTA, estadoOtaRef.value);
  } catch (e) {
    Log.warn('ota: no se pudo guardar el ajuste de datos móviles', e);
  }
}

/**
 * Decisión pura del aviso «Actualizado a la versión X» (una sola vez):
 * - Instalación nueva (sin versión vista ni versión buena previa):
 *   se registra y no se avisa (no es una actualización).
 * - Primer arranque con esta función tras actualizar (ronda 2): el
 *   estado viejo no trae `versionVista`, pero sí `ultimoBueno` (p.
 *   ej. 7.3.0); esa es la versión vista de hecho y arrancar en una
 *   mayor (7.4.0) SÍ avisa una vez. Sin esto, el primer upgrade que
 *   trae el aviso era justo el que no avisaba.
 * - Versión mayor que la vista: queda el aviso pendiente de esa
 *   versión (si ya había uno sin ver, manda la más nueva).
 * - Misma versión: el pendiente que hubiera se conserva hasta verlo.
 * - Versión menor (rollback al APK): se registra y no se avisa.
 */
export function decisionAvisoActualizado(
  versionVista: string | null,
  avisoPendiente: string | null,
  versionActual: string,
  ultimoBuenoPrevio: string | null = null
): { versionVista: string | null; avisoActualizadoPendiente: string | null } {
  if (!versionVista) {
    if (!ultimoBuenoPrevio) return { versionVista: versionActual, avisoActualizadoPendiente: null };
    versionVista = ultimoBuenoPrevio;
  }
  let cmp = 0;
  try {
    cmp = compararVersiones(versionActual, versionVista);
  } catch {
    return { versionVista, avisoActualizadoPendiente: avisoPendiente };
  }
  if (cmp > 0) return { versionVista, avisoActualizadoPendiente: versionActual };
  if (cmp < 0) return { versionVista: versionActual, avisoActualizadoPendiente: null };
  return { versionVista, avisoActualizadoPendiente: avisoPendiente };
}

/**
 * Registra la versión con la que arrancó la app (tras confirmar el
 * bundle). Si es mayor que la última vista, deja el aviso
 * «Actualizado a la versión X» pendiente y persistente hasta que se
 * toque «Entendido». Devuelve la versión a anunciar, si la hay.
 */
export async function registrarVersionAlArrancar(versionActual: string): Promise<string | null> {
  await cargarEstadoOta();
  const decision = decisionAvisoActualizado(
    estadoOtaRef.value.versionVista,
    estadoOtaRef.value.avisoActualizadoPendiente,
    versionActual,
    estadoOtaRef.value.ultimoBueno
  );
  estadoOtaRef.value = { ...estadoOtaRef.value, ...decision };
  // Si la urgente pendiente ya es la versión en uso, se aplicó: fuera.
  const pendiente = estadoOtaRef.value.urgentePendienteAplicar;
  if (pendiente) {
    try {
      if (compararVersiones(versionActual, pendiente) >= 0) {
        estadoOtaRef.value = { ...estadoOtaRef.value, urgentePendienteAplicar: null };
      }
    } catch {
      // Versión ilegible: se conserva el pendiente, no se pierde.
    }
  }
  try {
    await Storage.setJSON(CLAVE_ESTADO_OTA, estadoOtaRef.value);
  } catch (e) {
    Log.warn('ota: no se pudo guardar el aviso de actualizado', e);
  }
  return decision.avisoActualizadoPendiente;
}

/** Marca el aviso de actualizado como visto: no vuelve a salir. */
export async function marcarAvisoActualizadoVisto(): Promise<void> {
  const pendiente = estadoOtaRef.value.avisoActualizadoPendiente;
  estadoOtaRef.value = {
    ...estadoOtaRef.value,
    versionVista: pendiente ?? estadoOtaRef.value.versionVista,
    avisoActualizadoPendiente: null,
  };
  try {
    await Storage.setJSON(CLAVE_ESTADO_OTA, estadoOtaRef.value);
  } catch (e) {
    Log.warn('ota: no se pudo guardar el aviso de actualizado visto', e);
  }
}

/**
 * Bundles descargados que sobran (oleada APK): se conservan como
 * máximo el actual, el bueno anterior y el que ya espera al próximo
 * arranque; el resto se poda. Función pura para poder probarla.
 */
export function bundlesABorrar(
  descargados: readonly string[],
  conservar: readonly (string | null | undefined)[]
): string[] {
  const quedan = new Set(conservar.filter((b): b is string => typeof b === 'string' && b.length > 0));
  return descargados.filter((b) => !quedan.has(b));
}

/**
 * A qué bundle bueno volver tras un rollback (oleada APK). El plugin
 * solo sabe volver al bundle del APK; con el último bueno conservado
 * se vuelve a él. Orden: `ultimoBueno`, luego `bundleBuenoAnterior`.
 * Se salta el que no esté descargado, el bloqueado por rollback, el
 * que ya se está usando y el que ya se intentó recuperar (bucle).
 * `null` = quedarse en el APK, que es lo de antes. Función pura.
 */
export function decisionRecuperacionRollback(opciones: {
  ultimoBueno: string | null;
  bundleBuenoAnterior: string | null;
  bundleActual: string | null;
  descargados: readonly string[];
  bloqueados: readonly string[];
  recuperacionIntentadaPara?: string | null;
  recuperacionesIntentadas?: readonly string[];
}): string | null {
  const descargados = new Set(opciones.descargados);
  const bloqueados = new Set(opciones.bloqueados);
  const intentadas = new Set(opciones.recuperacionesIntentadas ?? []);
  if (opciones.recuperacionIntentadaPara) intentadas.add(opciones.recuperacionIntentadaPara);
  for (const candidato of [opciones.ultimoBueno, opciones.bundleBuenoAnterior]) {
    if (!candidato) continue;
    if (candidato === opciones.bundleActual) continue;
    if (intentadas.has(candidato)) continue;
    if (!descargados.has(candidato)) continue;
    if (bloqueados.has(candidato)) continue;
    return candidato;
  }
  return null;
}

/**
 * Poda de bundles (oleada APK): con `autoDeleteBundles: false` el
 * plugin ya no borra el anterior al confirmar, así que se borra aquí
 * todo lo que no sea el actual, el bueno anterior o el siguiente ya
 * descargado esperando arranque. Nunca lanza.
 */
export async function podarBundlesOta(): Promise<string[]> {
  if (!esNativo()) return [];
  try {
    const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
    const [{ bundleIds }, siguiente] = await Promise.all([
      LiveUpdate.getDownloadedBundles(),
      LiveUpdate.getNextBundle().catch(() => ({ bundleId: null })),
    ]);
    const sobran = bundlesABorrar(bundleIds ?? [], [
      estadoOtaRef.value.bundleActual,
      estadoOtaRef.value.ultimoBueno,
      estadoOtaRef.value.bundleBuenoAnterior,
      siguiente.bundleId,
    ]);
    const borrados: string[] = [];
    for (const bundleId of sobran) {
      try {
        await LiveUpdate.deleteBundle({ bundleId });
        borrados.push(bundleId);
      } catch (e) {
        Log.warn('ota: no se pudo podar un bundle viejo', { bundleId, e });
      }
    }
    if (borrados.length > 0) Log.info('ota: bundles viejos podados', { borrados });
    return borrados;
  } catch (e) {
    Log.warn('ota: no se pudo podar bundles', e);
    return [];
  }
}

/**
 * Tras un rollback del plugin (cae al APK), vuelve solo al último
 * bundle bueno conservado: `setNextBundle` + `reload`. El destino se
 * suma a `recuperacionesIntentadas` ANTES de recargar, para que si
 * ese bundle también revierte no se reintente ninguno de la cadena
 * (sin lista había bucle A↔B). Si no se pueden leer los bloqueados
 * no se recupera. Devuelve el destino o `null` si no hay ninguno
 * (se queda en el APK, como antes).
 */
async function recuperarUltimoBuenoTrasRollback(actual: string | null): Promise<string | null> {
  try {
    const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
    const [{ bundleIds }, bloqueados] = await Promise.all([
      LiveUpdate.getDownloadedBundles(),
      LiveUpdate.getBlockedBundles()
        .then((r) => r.bundleIds ?? [])
        .catch(() => null as string[] | null),
    ]);
    // P2-3: si no se sabe qué bundles están bloqueados, NO se
    // recupera a ciegas: el destino podría ser justo el bloqueado y
    // la recarga caería otra vez (bucle). Quedarse en el APK es el
    // estado seguro; la próxima comprobación puede reintentarlo.
    if (bloqueados === null) {
      Log.warn('ota: no se pudieron leer los bundles bloqueados; no se recupera solo, se queda en el APK');
      return null;
    }
    const destino = decisionRecuperacionRollback({
      ultimoBueno: estadoOtaRef.value.ultimoBueno,
      bundleBuenoAnterior: estadoOtaRef.value.bundleBuenoAnterior,
      bundleActual: actual,
      descargados: bundleIds ?? [],
      bloqueados,
      recuperacionIntentadaPara: estadoOtaRef.value.recuperacionIntentadaPara,
      recuperacionesIntentadas: estadoOtaRef.value.recuperacionesIntentadas,
    });
    if (!destino) return null;
    estadoOtaRef.value = {
      ...estadoOtaRef.value,
      recuperacionIntentadaPara: destino,
      recuperacionesIntentadas: [...new Set([...estadoOtaRef.value.recuperacionesIntentadas, destino])],
    };
    try {
      await Storage.setJSON(CLAVE_ESTADO_OTA, estadoOtaRef.value);
    } catch (e) {
      Log.warn('ota: no se pudo guardar la marca de recuperación', e);
    }
    await LiveUpdate.setNextBundle({ bundleId: destino });
    Log.warn('ota: rollback al APK; volviendo solo al último bundle bueno', { destino });
    await LiveUpdate.reload();
    return destino;
  } catch (e) {
    Log.warn('ota: no se pudo volver al último bundle bueno; se queda en el APK', e);
    return null;
  }
}

/**
 * Marca la app como lista (`LiveUpdate.ready()`).
 *
 * DEBE llamarse LO ANTES POSIBLE en el arranque nativo (en `main.ts`,
 * dentro del bloque nativo), antes de cualquier cambio de bundle. Si no
 * se llama antes de `readyTimeout` (10 s, configurado en
 * `capacitor.config.json`), el plugin vuelve SOLO al bundle del APK y
 * lo bloquea (rollback automático + `autoBlockRolledBackBundles`).
 *
 * En web/PWA no hace nada (el plugin no existe ahí; la PWA se actualiza
 * por su service worker). Nunca lanza: si `ready()` falla, se registra
 * y se sigue con el bundle actual.
 */
export async function marcarAppLista(): Promise<ResultadoListaOta | null> {
  if (!esNativo()) return null;
  // La recuperación tras rollback necesita el último bueno guardado:
  // sin cargar el estado persistido se creería que no hay ninguno.
  if (!estadoOtaCargado) await cargarEstadoOta();
  try {
    const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
    const r = await LiveUpdate.ready();
    const resultado: ResultadoListaOta = {
      bundleActual: r.currentBundleId ?? null,
      bundleAnterior: r.previousBundleId ?? null,
      huboRollback: r.rollback === true,
      recuperadoA: null,
      fecha: new Date().toISOString(),
    };
    estadoOtaRef.value = {
      ...estadoOtaRef.value,
      listo: true,
      bundleActual: resultado.bundleActual,
      bundleAnterior: resultado.bundleAnterior,
      huboRollback: resultado.huboRollback,
    };
    try {
      await Storage.setJSON(CLAVE_ESTADO_OTA, estadoOtaRef.value);
    } catch (e) {
      Log.warn('ota: no se pudo guardar el estado', e);
    }
    if (resultado.huboRollback) {
      Log.warn('ota: rollback automático al bundle del APK (el bundle nuevo no arrancó)', resultado);
      // Oleada APK: no quedarse en el APK viejo si queda un bundle
      // bueno conservado; se vuelve a él solo (con marca anti-bucle).
      resultado.recuperadoA = await recuperarUltimoBuenoTrasRollback(resultado.bundleActual);
    } else {
      Log.info('ota: app lista', resultado);
    }
    return resultado;
  } catch (e) {
    Log.warn('ota: ready() falló (se sigue con el bundle actual)', e);
    return null;
  }
}

/** Versión nativa instalada (del APK). `null` en web o si no se puede leer. */
export async function versionNativaInstalada(): Promise<{
  versionName: string;
  versionCode: number;
} | null> {
  if (!esNativo()) return null;
  try {
    const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
    const [{ versionName }, { versionCode }] = await Promise.all([
      LiveUpdate.getVersionName(),
      LiveUpdate.getVersionCode(),
    ]);
    // OJO: el plugin declara versionCode como STRING (aunque en Android
    // sea un int, el puente lo serializa). Se convierte a número para
    // compararlo con `minNativeVersionCode` del manifiesto (lote O2).
    const codigo = Number(versionCode);
    if (!Number.isFinite(codigo)) {
      Log.warn('ota: versionCode nativo no numérico', versionCode);
      return null;
    }
    return { versionName, versionCode: codigo };
  } catch (e) {
    Log.warn('ota: no se pudo leer la versión nativa', e);
    return null;
  }
}

/** Id del bundle que se está usando (`null` = bundle del APK). `null` en web. */
export async function bundleActual(): Promise<string | null> {
  if (!esNativo()) return null;
  try {
    const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
    const r = await LiveUpdate.getCurrentBundle();
    return r.bundleId ?? null;
  } catch (e) {
    Log.warn('ota: no se pudo leer el bundle actual', e);
    return null;
  }
}

/** Tope interno para confirmar el bundle (A2): readyTimeout nativo es 10 s. */
export const TOPE_CONFIRMACION_MS = 7000;

export interface ResultadoConfirmacionBundle {
  confirmado: boolean;
  motivo:
    | 'ok'
    | 'fallos-identicos'
    | 'sin-confirmar'
    | 'fallo-arranque'
    | 'fallo-ventas'
    | 'web'
    | 'ready-fallo'
    | 'rollback';
  arranqueMs?: number;
}

/**
 * Confirma el bundle en uso (`ready()`) solo cuando la app sirve
 * (oleada 1, pieza 14; frente 33, A2). Antes `main.ts` confirmaba tras
 * montar, sin saber si la tienda cargaba o vendía: un bundle roto
 * quedaba confirmado y el anterior se borraba.
 *
 * Espera en paralelo la señal de arranque útil y la precarga del chunk
 * de Ventas (archivo local: si no carga, el bundle está roto, no es la
 * red). Decisiones:
 *  - Arranque sin fallos nuevos + Ventas carga -> `ready()`.
 *  - Fallo definido (Ventas no carga, o tablas que no fallaban antes
 *    según `saludPrevia`) -> NO se llama `ready()`: el plugin revierte
 *    al vencer su timeout y bloquea esa versión.
 *  - Fallos idénticos a los previos -> se confirma igual: no es culpa
 *    del bundle y revertir no arregla los datos.
 *  - Tope interno de 7 s con señal PARCIAL (llegó el arranque útil o
 *    cargó Ventas, pero no lo otro) -> `ready()` y
 *    `salud: 'sin-confirmar'`: lento con prueba de vida no es roto.
 *  - Tope interno de 7 s SIN señal alguna (ni arranque útil ni
 *    Ventas) -> NO se llama `ready()` (P2-6, revisión oleada 1,
 *    decisión del coordinador): un bundle que ni montó no se
 *    confirma; el plugin revierte al vencer su timeout.
 *
 * La precarga de Ventas la inyecta quien llama (`main.ts`): `sync/`
 * no importa vistas. Importarla aquí cerraba un ciclo
 * (stores -> ota -> vista -> stores) en cuanto un store empezó a
 * disparar la comprobación OTA al sincronizar (18 violaciones de
 * dependency-cruiser, CI 51483564327).
 */
export async function confirmarBundleCuandoSirva(opciones: {
  /** Solo tests: señal de arranque inyectada. */
  esperarArranque?: () => Promise<ArranqueUtil>;
  /** Precarga del chunk de Ventas, inyectada por `main.ts`. */
  precargarVentas: () => Promise<unknown>;
  /** Solo tests: tope interno. */
  timeoutMs?: number;
}): Promise<ResultadoConfirmacionBundle> {
  if (!esNativo()) return { confirmado: false, motivo: 'web' };
  await cargarEstadoOta();
  const timeoutMs = opciones.timeoutMs ?? TOPE_CONFIRMACION_MS;
  const saludPrevia = estadoOtaRef.value.saludPrevia;
  const fallosPrevios = new Set(saludPrevia?.fallosCarga ?? []);

  type Evento =
    { tipo: 'arranque'; senal: ArranqueUtil } | { tipo: 'ventas-ok' } | { tipo: 'ventas-fallo' } | { tipo: 'tope' };
  const promesaArranque: Promise<Evento> = (opciones.esperarArranque ?? esperarArranqueUtil)().then(
    (senal) => ({ tipo: 'arranque', senal }) as Evento,
    () => ({ tipo: 'arranque', senal: { ok: false, fallosCarga: ['arranque'], ms: timeoutMs } }) as Evento
  );
  const promesaVentas: Promise<Evento> = opciones.precargarVentas().then(
    () => ({ tipo: 'ventas-ok' }) as Evento,
    () => ({ tipo: 'ventas-fallo' }) as Evento
  );
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  const promesaTope: Promise<Evento> = new Promise((resolve) => {
    temporizador = setTimeout(() => resolve({ tipo: 'tope' }), timeoutMs);
  });

  let arranque: ArranqueUtil | null = null;
  let ventasOk = false;
  let motivoFallo: 'fallo-arranque' | 'fallo-ventas' | null = null;
  let llegoAlTope = false;
  const pendientes = new Set<Promise<Evento>>([promesaArranque, promesaVentas]);
  try {
    while (pendientes.size > 0) {
      const evento = await Promise.race([...pendientes, promesaTope]);
      if (evento.tipo === 'tope') {
        llegoAlTope = true;
        break;
      }
      if (evento.tipo === 'arranque') {
        pendientes.delete(promesaArranque);
        arranque = evento.senal;
        const nuevos = arranque.fallosCarga.filter((f) => !fallosPrevios.has(f));
        if (nuevos.length > 0) {
          motivoFallo = 'fallo-arranque';
          break;
        }
      } else if (evento.tipo === 'ventas-ok') {
        pendientes.delete(promesaVentas);
        ventasOk = true;
      } else {
        pendientes.delete(promesaVentas);
        motivoFallo = 'fallo-ventas';
        break;
      }
      if (arranque && ventasOk) break;
    }
  } finally {
    if (temporizador) clearTimeout(temporizador);
  }

  const arranqueMs = arranque?.ms ?? timeoutMs;
  if (motivoFallo) {
    // No se llama ready(): el plugin revierte y bloquea esta versión.
    const instalada = await versionInstalada().catch(() => null);
    estadoOtaRef.value = {
      ...estadoOtaRef.value,
      salud: 'fallo',
      ultimoArranqueMs: arranqueMs,
      ultimosFallosCarga: arranque ? [...arranque.fallosCarga] : estadoOtaRef.value.ultimosFallosCarga,
      ultimoError: {
        mensaje: 'La última actualización no arrancó bien y se volverá sola a la versión anterior',
        fecha: new Date().toISOString(),
        version: instalada?.version ?? null,
      },
    };
    await guardarEstadoOta();
    Log.warn('ota: bundle no confirmado (fallo definido al arrancar)', { motivoFallo, arranque });
    return { confirmado: false, motivo: motivoFallo, arranqueMs };
  }

  // P2-6: al tope sin señal alguna de arranque útil (ni la señal ni
  // el chunk de Ventas) no se confirma el bundle: puede que ni haya
  // montado. Con señal parcial sí (lento con prueba de vida).
  if (llegoAlTope && !arranque && !ventasOk) {
    estadoOtaRef.value = {
      ...estadoOtaRef.value,
      salud: 'sin-confirmar',
      ultimoArranqueMs: arranqueMs,
    };
    await guardarEstadoOta();
    Log.warn('ota: bundle no confirmado (tope sin señal alguna de arranque útil)');
    return { confirmado: false, motivo: 'sin-confirmar', arranqueMs };
  }

  const sinConfirmar = llegoAlTope;
  const resultado = await marcarAppLista();
  if (resultado?.huboRollback) {
    // El plugin ya revirtió al APK (y marcarAppLista vuelve solo al
    // último bueno conservado si queda). NO pisar `ultimoBueno` con la
    // versión del APK: es justo el dato que permite recuperarse.
    estadoOtaRef.value = {
      ...estadoOtaRef.value,
      salud: 'fallo',
      ultimoArranqueMs: arranqueMs,
      ultimosFallosCarga: arranque ? [...arranque.fallosCarga] : estadoOtaRef.value.ultimosFallosCarga,
      ultimoError: {
        mensaje: resultado.recuperadoA
          ? 'La última actualización no arrancó bien y se volvió sola a la versión anterior'
          : 'La última actualización no arrancó bien y se volvió sola a la versión del APK',
        fecha: new Date().toISOString(),
        version: resultado.bundleAnterior,
      },
    };
    await guardarEstadoOta();
    return { confirmado: false, motivo: 'rollback', arranqueMs };
  }
  if (!resultado) {
    estadoOtaRef.value = {
      ...estadoOtaRef.value,
      salud: 'sin-confirmar',
      ultimoArranqueMs: arranqueMs,
      ultimosFallosCarga: arranque ? [...arranque.fallosCarga] : estadoOtaRef.value.ultimosFallosCarga,
    };
    await guardarEstadoOta();
    return { confirmado: false, motivo: 'ready-fallo', arranqueMs };
  }
  const instalada = await versionInstalada().catch(() => null);
  // Aviso de actualizado (ronda 2): se decide con el estado PREVIO,
  // antes de pisar `ultimoBueno` con la versión nueva. Si se decidiera
  // después (registrarVersionAlArrancar en main.ts), el estado viejo
  // sin `versionVista` ya parecería «esta versión ya era la buena» y
  // el primer upgrade (7.3.0 -> 7.4.0) no avisaría nunca.
  const versionConfirmada = instalada?.version ?? resultado.bundleActual;
  const decisionAviso = versionConfirmada
    ? decisionAvisoActualizado(
        estadoOtaRef.value.versionVista,
        estadoOtaRef.value.avisoActualizadoPendiente,
        versionConfirmada,
        estadoOtaRef.value.ultimoBueno
      )
    : null;
  const nuevoBueno = resultado.bundleActual ?? instalada?.version ?? estadoOtaRef.value.ultimoBueno;
  estadoOtaRef.value = {
    ...estadoOtaRef.value,
    ...(decisionAviso ?? {}),
    salud: sinConfirmar ? 'sin-confirmar' : 'ok',
    ultimoBueno: nuevoBueno,
    // Oleada APK: el bueno saliente queda como anterior conservado,
    // para que revertir caiga en él y no en el APK viejo.
    bundleBuenoAnterior:
      nuevoBueno && estadoOtaRef.value.ultimoBueno && estadoOtaRef.value.ultimoBueno !== nuevoBueno
        ? estadoOtaRef.value.ultimoBueno
        : estadoOtaRef.value.bundleBuenoAnterior,
    // Confirmado bueno: la marca anti-bucle ya no hace falta.
    recuperacionIntentadaPara: null,
    recuperacionesIntentadas: [],
    ultimoArranqueMs: arranqueMs,
    ultimosFallosCarga: arranque ? [...arranque.fallosCarga] : estadoOtaRef.value.ultimosFallosCarga,
  };
  await guardarEstadoOta();
  // Poda a máximo 2 bundles buenos (+ el siguiente si ya espera):
  // sin autoDeleteBundles, esto evita acumular bundles en el teléfono.
  await podarBundlesOta();
  return {
    confirmado: true,
    motivo: sinConfirmar ? 'sin-confirmar' : arranque && arranque.fallosCarga.length > 0 ? 'fallos-identicos' : 'ok',
    arranqueMs,
  };
}

// ============================================================
// LOTE O2 — Manifiesto, descarga reanudable, verificación e
// instalación. Solo nativo; en web/PWA todo devuelve «no disponible».
// ============================================================

/** Clave en Storage para el último manifiesto válido (para reanudar sin red). */
export const CLAVE_MANIFIESTO_OTA = 'ota-manifiesto';

/** Manifiesto `updates.json` (lo genera el job `ota` de CI, lote O4). */
export interface ManifiestoOta {
  version: string;
  bundleId: string;
  url: string;
  sha256: string;
  signature: string;
  size: number;
  minNativeVersion: string;
  minNativeVersionCode: number;
  dexieSchemaVersion: number;
  publishedAt: string;
  notes?: string | undefined;
  /**
   * Firma RSA-SHA256 (base64) del manifiesto canónico (#28): ata
   * version/bundleId/sha256/size/pisos a la clave privada. Sin ella,
   * quien controle el host podía re-servir un bundle viejo firmado
   * con una versión falsa (replay/downgrade encubierto).
   */
  manifestSignature: string;
  /**
   * Hash del contenido del `dist` publicado (frente 33, A1): lo que la
   * guarda de publicación compara para no republicar arreglos con la
   * misma versión. Ausente en manifiestos viejos.
   */
  contenidoSha256?: string | undefined;
  /**
   * Firma del canónico v2 (incluye `contenidoSha256`). Obligatoria si
   * `contenidoSha256` viene; la v1 se mantiene para teléfonos viejos.
   */
  manifestSignatureV2?: string | undefined;
  /**
   * Actualización urgente (2026-12-23): descarga en el momento y
   * reinicio inmediato si es seguro. Solo se honra si viene firmado
   * en el canónico v3; sin firma v3 se trata como normal. Ausente en
   * manifiestos viejos (= normal). El teléfono viejo lo ignora:
   * `validarManifiesto` construye el objeto campo a campo y las
   * firmas v1/v2 no cambian.
   */
  urgente?: boolean | undefined;
  /** Firma del canónico v3 (v2 + `urgente`). */
  manifestSignatureV3?: string | undefined;
}

/**
 * Texto canónico que firma el manifiesto (#28). Debe coincidir byte a
 * byte con scripts/generar-manifiesto-ota.mjs.
 */
export function manifiestoCanonico(
  m: Omit<
    ManifiestoOta,
    'manifestSignature' | 'manifestSignatureV2' | 'manifestSignatureV3' | 'notes' | 'contenidoSha256' | 'urgente'
  >
): string {
  return [
    'tienda-pro-ota-manifiesto-v1',
    m.version,
    m.bundleId,
    m.url,
    m.sha256.toLowerCase(),
    String(m.size),
    m.minNativeVersion,
    String(m.minNativeVersionCode),
    String(m.dexieSchemaVersion),
    m.publishedAt,
  ].join('\n');
}

/**
 * Texto canónico v2 que firma el manifiesto (frente 33, A1): campos de
 * la v1 más `contenidoSha256`. Debe coincidir byte a byte con
 * scripts/generar-manifiesto-ota.mjs. La v1 NO se toca: cambiarla
 * dejaría al teléfono viejo sin poder verificar y sin actualizar.
 */
export function manifiestoCanonicoV2(
  m: Omit<ManifiestoOta, 'manifestSignature' | 'manifestSignatureV2' | 'manifestSignatureV3' | 'notes' | 'urgente'>
): string {
  return [
    'tienda-pro-ota-manifiesto-v2',
    m.version,
    m.bundleId,
    m.url,
    m.sha256.toLowerCase(),
    String(m.size),
    m.minNativeVersion,
    String(m.minNativeVersionCode),
    String(m.dexieSchemaVersion),
    m.publishedAt,
    String(m.contenidoSha256 ?? '').toLowerCase(),
  ].join('\n');
}

/**
 * Texto canónico v3: campos de la v2 más `urgente` (1/0). Debe
 * coincidir byte a byte con scripts/generar-manifiesto-ota.mjs. Las
 * v1/v2 NO se tocan: el teléfono viejo las sigue verificando e
 * ignora `urgente` y esta firma (actualiza como normal).
 */
export function manifiestoCanonicoV3(
  m: Omit<ManifiestoOta, 'manifestSignature' | 'manifestSignatureV2' | 'manifestSignatureV3' | 'notes'>
): string {
  return [
    'tienda-pro-ota-manifiesto-v3',
    m.version,
    m.bundleId,
    m.url,
    m.sha256.toLowerCase(),
    String(m.size),
    m.minNativeVersion,
    String(m.minNativeVersionCode),
    String(m.dexieSchemaVersion),
    m.publishedAt,
    String(m.contenidoSha256 ?? '').toLowerCase(),
    m.urgente === true ? '1' : '0',
  ].join('\n');
}

/** Tipo de conexión (`@capacitor/network`). */
export type TipoConexion = 'wifi' | 'cellular' | 'none' | 'unknown';

/** Resultado de comprobar si hay actualización. */
export interface ComprobacionOta {
  disponible: boolean;
  manifiesto?: ManifiestoOta | undefined;
  /** Por qué no hay actualización (o por qué no se pudo comprobar). */
  motivo?:
    | 'web'
    | 'sin-internet'
    | 'reciente'
    | 'actualizado'
    | 'esquema-nuevo'
    | 'apk-viejo'
    | 'manifiesto-invalido'
    | 'red'
    | 'sin-version';
  tipoConexion?: TipoConexion;
}

/** Progreso de una descarga. */
export interface ProgresoDescarga {
  descargado: number;
  total: number;
  porcentaje: number;
  bundleId: string;
}

/** Estado de una descarga guardado para reanudar (Storage). */
export interface EstadoDescargaOta {
  bundleId: string;
  version: string;
  url: string;
  sha256: string;
  signature: string;
  descargado: number;
  total: number;
}

/** Resultado de una descarga. */
export interface ResultadoDescargaOta {
  ok: boolean;
  bundleId?: string;
  /** Por qué no se descargó / instaló. */
  motivo?:
    | 'web'
    | 'en-curso'
    | 'necesita-permiso-datos'
    | 'rechazado-datos'
    | 'pausado'
    | 'red'
    | 'verificacion'
    | 'instalacion'
    | 'manifiesto-invalido'
    | 'actualizado'
    | 'esquema-nuevo'
    | 'apk-viejo'
    | 'sin-version';
}

/** Pausa pedida por el usuario (se revisa tras cada trozo). */
let pausaPedida = false;
/** Descarga en curso (evita dos descargas a la vez). */
let descargaEnCurso = false;

/** Solo tests: deja el módulo en su estado inicial. */
export function restablecerDescargaOta() {
  pausaPedida = false;
  descargaEnCurso = false;
}

/** Guarda el estado OTA en memoria y en Storage (best-effort). */
async function guardarEstadoOta() {
  try {
    await Storage.setJSON(CLAVE_ESTADO_OTA, estadoOtaRef.value);
  } catch (e) {
    Log.warn('ota: no se pudo guardar el estado', e);
  }
}

/** Registra un fallo OTA en el estado (para Ajustes). */
async function registrarErrorOta(mensaje: string, version: string | null) {
  estadoOtaRef.value = {
    ...estadoOtaRef.value,
    ultimoError: { mensaje, fecha: new Date().toISOString(), version },
  };
  await guardarEstadoOta();
}

/**
 * Compara dos versiones semver "x.y.z": -1 si a<b, 0 si a==b, 1 si a>b.
 * Lanza si alguna no es x.y.z numérico.
 */
export function compararVersiones(a: string, b: string): number {
  const pa = /^(\d+)\.(\d+)\.(\d+)$/.exec(a.trim());
  const pb = /^(\d+)\.(\d+)\.(\d+)$/.exec(b.trim());
  if (!pa || !pb) throw new Error(`compararVersiones: versión no semver x.y.z: "${a}" vs "${b}"`);
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/**
 * Valida un manifiesto (desconocido, viene de la red). Devuelve el
 * manifiesto tipado o `null` si le falta algo o tiene un tipo raro.
 * No confía en el servidor: todo se comprueba antes de usarlo.
 */
export function validarManifiesto(datos: unknown): ManifiestoOta | null {
  if (!datos || typeof datos !== 'object') return null;
  const m = datos as Record<string, unknown>;
  const esTexto = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
  const esSemver = (v: unknown) => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v);
  if (!esSemver(m.version) || !esTexto(m.bundleId) || !esTexto(m.url)) return null;
  // #28: bundleId es la versión y la URL es exactamente su bundle;
  // nada de rutas con ids arbitrarios antes de verificar.
  if (m.bundleId !== m.version) return null;
  if (!esTexto(m.manifestSignature)) return null;
  if (!esTexto(m.sha256) || !/^[0-9a-f]{64}$/i.test(m.sha256)) return null;
  if (!esTexto(m.signature)) return null;
  if (typeof m.size !== 'number' || !Number.isFinite(m.size) || m.size <= 0 || m.size > TAMANO_MAX_BUNDLE_OTA) {
    return null;
  }
  if (!esSemver(m.minNativeVersion)) return null;
  if (typeof m.minNativeVersionCode !== 'number' || !Number.isFinite(m.minNativeVersionCode)) return null;
  if (typeof m.dexieSchemaVersion !== 'number' || !Number.isFinite(m.dexieSchemaVersion)) return null;
  if (!esTexto(m.publishedAt)) return null;
  if (m.notes !== undefined && typeof m.notes !== 'string') return null;
  // A1: contenidoSha256 y su firma v2 vienen juntos o no vienen. Un
  // manifiesto viejo sin ninguno sigue válido (solo firma v1); uno con
  // hash pero sin firma v2 no se acepta: el hash no estaría atado.
  const traeContenido = m.contenidoSha256 !== undefined;
  const traeFirmaV2 = m.manifestSignatureV2 !== undefined;
  if (traeContenido !== traeFirmaV2) return null;
  if (traeContenido && (!esTexto(m.contenidoSha256) || !/^[0-9a-f]{64}$/i.test(m.contenidoSha256))) return null;
  if (traeFirmaV2 && !esTexto(m.manifestSignatureV2)) return null;
  // Urgente firmado (v3): `urgente` sin firma v3 NO se honra (queda
  // normal, no se rechaza el manifiesto: un host comprometido no
  // puede forzar reinicios, y un manifiesto a medio migrar sigue
  // actualizando como normal).
  if (m.urgente !== undefined && typeof m.urgente !== 'boolean') return null;
  const traeFirmaV3 = m.manifestSignatureV3 !== undefined;
  if (traeFirmaV3 && !esTexto(m.manifestSignatureV3)) return null;
  try {
    // Oleada 1, punto 7: solo https y solo el origen OTA propio.
    const u = new URL(m.url);
    if (u.origin !== ORIGEN_OTA) return null;
    if (u.pathname !== `/bundle-${m.version}.zip` || u.search || u.hash) return null;
  } catch {
    return null;
  }
  return {
    version: m.version as string,
    bundleId: m.bundleId as string,
    url: m.url as string,
    sha256: (m.sha256 as string).toLowerCase(),
    signature: m.signature as string,
    size: m.size as number,
    minNativeVersion: m.minNativeVersion as string,
    minNativeVersionCode: m.minNativeVersionCode as number,
    dexieSchemaVersion: m.dexieSchemaVersion as number,
    publishedAt: m.publishedAt as string,
    notes: m.notes as string | undefined,
    manifestSignature: m.manifestSignature as string,
    contenidoSha256: traeContenido ? (m.contenidoSha256 as string).toLowerCase() : undefined,
    manifestSignatureV2: traeFirmaV2 ? (m.manifestSignatureV2 as string) : undefined,
    urgente: traeFirmaV3 ? m.urgente === true : undefined,
    manifestSignatureV3: traeFirmaV3 ? (m.manifestSignatureV3 as string) : undefined,
  };
}

/**
 * Tipo de conexión actual (`@capacitor/network`, bajo demanda).
 * En web cae a `navigator.onLine` (`unknown` si hay red, `none` si no).
 */
export async function tipoConexion(): Promise<TipoConexion> {
  try {
    const { Network } = await import('@capacitor/network');
    const s = await Network.getStatus();
    return s.connectionType ?? 'unknown';
  } catch {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'none';
    return 'unknown';
  }
}

/**
 * Versión instalada: el id del bundle OTA en uso, o la versión del APK
 * si se usa el bundle del APK. `null` en web o si no se puede leer.
 */
export async function versionInstalada(): Promise<{ version: string; versionCode: number } | null> {
  const [bundle, nativa] = await Promise.all([bundleActual(), versionNativaInstalada()]);
  if (!nativa) return null;
  return { version: bundle ?? nativa.versionName, versionCode: nativa.versionCode };
}

/**
 * ¿Este manifiesto se puede aplicar sobre lo instalado? `null` = sí.
 * Compartida por comprobar y descargar (A3): descargar revalida antes
 * de gastar datos, porque entre comprobar y descargar pudo instalarse
 * esa misma versión o cambiar el piso.
 */
export function evaluarManifiesto(
  manifiesto: ManifiestoOta,
  instalada: { version: string; versionCode: number }
): 'actualizado' | 'esquema-nuevo' | 'apk-viejo' | null {
  let masNueva: boolean;
  try {
    masNueva = compararVersiones(manifiesto.version, instalada.version) > 0;
  } catch {
    return 'actualizado';
  }
  if (!masNueva) return 'actualizado';
  // REGLA DURA: un bundle OTA nunca sube la versión del esquema Dexie.
  if (manifiesto.dexieSchemaVersion > VERSION_RESPALDO) return 'esquema-nuevo';
  if (manifiesto.minNativeVersionCode > instalada.versionCode) return 'apk-viejo';
  return null;
}

/**
 * Comprueba si hay actualización (pide el manifiesto a Cloudflare Pages).
 * No lanza: cualquier fallo se devuelve como `motivo`.
 * Con `forzar: true` ignora el intervalo de 6 h entre comprobaciones.
 */
export async function comprobarActualizacion(
  opciones: { forzar?: boolean; clavePublicaPem?: string | undefined; intervaloMinimoMs?: number } = {}
): Promise<ComprobacionOta> {
  if (!esNativo()) return { disponible: false, motivo: 'web' };
  const conexion = await tipoConexion();
  if (conexion === 'none') return { disponible: false, motivo: 'sin-internet', tipoConexion: conexion };

  // Entre comprobaciones automáticas no se vuelve a pedir el manifiesto:
  // se devuelve lo último que se guardó.
  const ultima = estadoOtaRef.value.ultimaComprobacion;
  const intervaloMinimo = opciones.intervaloMinimoMs ?? INTERVALO_COMPROBACION_MS;
  if (!opciones.forzar && ultima && Date.now() - new Date(ultima).getTime() < intervaloMinimo) {
    const guardado = (await Storage.getJSON(CLAVE_MANIFIESTO_OTA)) as ManifiestoOta | null;
    return {
      disponible: estadoOtaRef.value.disponible,
      manifiesto: guardado ?? undefined,
      motivo: 'reciente',
      tipoConexion: conexion,
    };
  }

  let manifiesto: ManifiestoOta | null = null;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MANIFIESTO_MS);
    try {
      const r = await fetch(URL_MANIFIESTO_OTA, { signal: ctrl.signal, cache: 'no-store' });
      if (!r.ok) throw new Error('manifiesto: HTTP ' + r.status);
      manifiesto = validarManifiesto(await r.json());
    } finally {
      clearTimeout(t);
    }
  } catch (e) {
    Log.warn('ota: no se pudo pedir el manifiesto', e);
    return { disponible: false, motivo: 'red', tipoConexion: conexion };
  }
  if (!manifiesto) return { disponible: false, motivo: 'manifiesto-invalido', tipoConexion: conexion };
  // #28: sin firma de manifiesto válida no hay actualización, aunque
  // el zip viejo que apunte lleve firma válida de bundle.
  if (!(await verificarManifiesto(manifiesto, opciones.clavePublicaPem))) {
    return { disponible: false, motivo: 'manifiesto-invalido', tipoConexion: conexion };
  }

  const instalada = await versionInstalada();
  if (!instalada) return { disponible: false, motivo: 'sin-version', tipoConexion: conexion };

  estadoOtaRef.value = { ...estadoOtaRef.value, ultimaComprobacion: new Date().toISOString() };
  try {
    await Storage.setJSON(CLAVE_MANIFIESTO_OTA, manifiesto);
  } catch (e) {
    Log.warn('ota: no se pudo guardar el manifiesto', e);
  }

  const noAplicable = evaluarManifiesto(manifiesto, instalada);
  if (noAplicable) {
    if (noAplicable === 'esquema-nuevo') {
      Log.warn('ota: el bundle sube el esquema Dexie, hace falta APK', {
        manifiesto: manifiesto.dexieSchemaVersion,
        local: VERSION_RESPALDO,
      });
    }
    estadoOtaRef.value = { ...estadoOtaRef.value, disponible: false, versionDisponible: null };
    await guardarEstadoOta();
    return { disponible: false, motivo: noAplicable, tipoConexion: conexion };
  }

  estadoOtaRef.value = {
    ...estadoOtaRef.value,
    disponible: true,
    versionDisponible: manifiesto.version,
  };
  await guardarEstadoOta();
  return { disponible: true, manifiesto, tipoConexion: conexion };
}

/** ¿Se rechazó descargar esta versión con datos móviles? */
export async function fueRechazadoDatos(version: string): Promise<boolean> {
  try {
    const lista = (await Storage.getJSON(CLAVE_RECHAZADO_OTA)) as string[] | null;
    return Array.isArray(lista) && lista.includes(version);
  } catch {
    return false;
  }
}

/** Marca una versión como rechazada para descargar con datos móviles. */
export async function rechazarDescargaDatos(version: string): Promise<void> {
  try {
    const lista = ((await Storage.getJSON(CLAVE_RECHAZADO_OTA)) as string[] | null) ?? [];
    if (!lista.includes(version)) {
      lista.push(version);
      await Storage.setJSON(CLAVE_RECHAZADO_OTA, lista);
    }
  } catch (e) {
    Log.warn('ota: no se pudo guardar el rechazo de datos', e);
  }
}

/** Pide pausar la descarga en curso (se detiene tras el trozo actual). */
export function pausarDescarga() {
  pausaPedida = true;
}

/** Ruta del zip parcial en la caché. */
function rutaParcial(bundleId: string): string {
  return `ota-parcial-${bundleId}.zip`;
}

/** Lee el estado de descarga guardado (`null` = no hay nada que reanudar). */
async function leerEstadoDescarga(): Promise<EstadoDescargaOta | null> {
  try {
    const e = (await Storage.getJSON(CLAVE_DESCARGA_OTA)) as EstadoDescargaOta | null;
    if (!e || typeof e !== 'object' || typeof e.bundleId !== 'string') return null;
    return e;
  } catch {
    return null;
  }
}

/** Descarga guardada para reanudar (`null` = ninguna). Para Ajustes (lote O3). */
export async function descargaGuardada(): Promise<EstadoDescargaOta | null> {
  return leerEstadoDescarga();
}

/** Último manifiesto válido guardado (`null` = ninguno). Para Ajustes (lote O3). */
export async function manifiestoGuardado(): Promise<ManifiestoOta | null> {
  try {
    const m = (await Storage.getJSON(CLAVE_MANIFIESTO_OTA)) as ManifiestoOta | null;
    return validarManifiesto(m) ? (m as ManifiestoOta) : null;
  } catch {
    return null;
  }
}

async function guardarEstadoDescarga(e: EstadoDescargaOta) {
  try {
    await Storage.setJSON(CLAVE_DESCARGA_OTA, e);
  } catch (err) {
    Log.warn('ota: no se pudo guardar el estado de descarga', err);
  }
}

async function borrarEstadoDescarga() {
  try {
    await Storage.remove(CLAVE_DESCARGA_OTA);
  } catch (err) {
    Log.warn('ota: no se pudo borrar el estado de descarga', err);
  }
}

/** Uint8Array → base64 (por trozos: un zip de varios MB no cabe en un `apply`). */
export function bytesABase64(bytes: Uint8Array): string {
  let bin = '';
  const PASO = 0x8000;
  for (let i = 0; i < bytes.length; i += PASO) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + PASO) as unknown as number[]);
  }
  return btoa(bin);
}

/** base64 → Uint8Array. */
export function base64ABytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** SHA-256 de unos bytes, en hexadecimal minúscula (Web Crypto). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** PEM "-----BEGIN PUBLIC KEY-----..." → bytes DER. `null` si no es un PEM válido. */
export function pemADer(pem: string): Uint8Array | null {
  const b64 = pem.replace('-----BEGIN PUBLIC KEY-----', '').replace('-----END PUBLIC KEY-----', '').replace(/\s+/g, '');
  if (!b64) return null;
  try {
    return base64ABytes(b64);
  } catch {
    return null;
  }
}

/**
 * Verifica un zip: SHA-256 (hex del manifiesto) Y firma RSA-SHA256
 * (base64 del manifiesto, sobre los bytes del zip). Las dos tienen que
 * pasar; si una falla, el bundle se descarta. Nunca lanza.
 * `clavePublicaPem` solo existe para los tests (una llave de prueba);
 * en producción siempre es `CLAVE_PUBLICA_OTA`.
 */
export async function verificarZip(
  zipBytes: Uint8Array,
  sha256Esperado: string,
  firmaBase64: string,
  clavePublicaPem: string = CLAVE_PUBLICA_OTA
): Promise<boolean> {
  try {
    const hash = await sha256Hex(zipBytes);
    if (hash !== sha256Esperado.toLowerCase()) {
      Log.warn('ota: SHA-256 no coincide', { esperado: sha256Esperado, real: hash });
      return false;
    }
    const der = pemADer(clavePublicaPem);
    if (!der) {
      Log.warn('ota: clave pública OTA inválida');
      return false;
    }
    const clave = await crypto.subtle.importKey(
      'spki',
      der as BufferSource,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const firma = base64ABytes(firmaBase64);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', clave, firma as BufferSource, zipBytes as BufferSource);
    if (!ok) Log.warn('ota: firma RSA no válida');
    return ok;
  } catch (e) {
    Log.warn('ota: verificación falló', e);
    return false;
  }
}

/**
 * Verifica la firma del manifiesto (#28) con la clave pública OTA.
 * Nunca lanza. `clavePublicaPem` solo para tests.
 */
export async function verificarManifiesto(
  manifiesto: ManifiestoOta,
  clavePublicaPem: string = CLAVE_PUBLICA_OTA
): Promise<boolean> {
  try {
    const der = pemADer(clavePublicaPem);
    if (!der) return false;
    const clave = await crypto.subtle.importKey(
      'spki',
      der as BufferSource,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const verificar = async (firmaBase64: string, texto: string) =>
      crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        clave,
        base64ABytes(firmaBase64) as BufferSource,
        new TextEncoder().encode(texto) as BufferSource
      );
    // Doble firma (A1): la v1 ata los campos de siempre (también la
    // verifica el teléfono viejo, que ignora los nuevos); si viene
    // contenidoSha256, la v2 tiene que atarlo además.
    if (!(await verificar(manifiesto.manifestSignature, manifiestoCanonico(manifiesto)))) {
      Log.warn('ota: firma del manifiesto no válida');
      return false;
    }
    if (manifiesto.urgente === true && !manifiesto.manifestSignatureV3) {
      Log.warn('ota: manifiesto urgente sin firma v3');
      return false;
    }
    if (manifiesto.manifestSignatureV3 !== undefined) {
      if (!(await verificar(manifiesto.manifestSignatureV3, manifiestoCanonicoV3(manifiesto)))) {
        Log.warn('ota: firma v3 del manifiesto no válida');
        return false;
      }
    }
    if (manifiesto.contenidoSha256 !== undefined) {
      if (!manifiesto.manifestSignatureV2) {
        Log.warn('ota: manifiesto con contenidoSha256 sin firma v2');
        return false;
      }
      if (!(await verificar(manifiesto.manifestSignatureV2, manifiestoCanonicoV2(manifiesto)))) {
        Log.warn('ota: firma v2 del manifiesto no válida');
        return false;
      }
    }
    return true;
  } catch (e) {
    Log.warn('ota: verificación del manifiesto falló', e);
    return false;
  }
}

/**
 * Límites del zip OTA al descomprimir (robustez 2026-12-23): el bundle
 * real ronda 1–2 MB expandido y unas decenas de archivos; estos topes
 * dejan crecer de sobra y cortan una zip-bomb (un zip firmado pero
 * corrupto/hostil que expande a GB y agota memoria/disco del teléfono)
 * ANTES de descomprimir la entrada que los supera, vía el `filter` de
 * fflate, que ve nombre y tamaño original sin expandir nada.
 */
export const MAX_ENTRADAS_ZIP_OTA = 2000;
export const MAX_EXPANDIDO_ARCHIVO_OTA = 32 * 1024 * 1024;
export const MAX_EXPANDIDO_TOTAL_OTA = 64 * 1024 * 1024;

/** Entrada del zip tal como la anuncia su cabecera (sin descomprimir). */
export interface EntradaZipOta {
  name: string;
  originalSize: number;
}

/**
 * Ruta de entrada segura para escribir bajo la carpeta del bundle:
 * relativa, sin segmentos `..`/`.`/vacíos, sin barra invertida ni
 * unidad Windows ni NUL. Un `../` en el zip escribiría fuera de la
 * carpeta del bundle (zip-slip).
 */
export function esRutaSeguraZipOta(nombre: string): boolean {
  if (!nombre || nombre.includes('\\') || nombre.includes('\0')) return false;
  if (nombre.startsWith('/') || /^[a-zA-Z]:/.test(nombre)) return false;
  const cuerpo = nombre.endsWith('/') ? nombre.slice(0, -1) : nombre;
  if (!cuerpo) return false;
  return cuerpo.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

/**
 * Valida el conjunto de entradas anunciado por el zip. Devuelve el
 * motivo del rechazo o `null` si todo cabe. Pura, para probarla sin
 * fabricar una zip-bomb de verdad.
 */
export function validarEntradasZipOta(entradas: EntradaZipOta[]): string | null {
  if (entradas.length > MAX_ENTRADAS_ZIP_OTA) {
    return `demasiadas entradas (${entradas.length} > ${MAX_ENTRADAS_ZIP_OTA})`;
  }
  const vistas = new Set<string>();
  let total = 0;
  for (const e of entradas) {
    if (!esRutaSeguraZipOta(e.name)) return `ruta insegura en el zip: ${e.name}`;
    if (vistas.has(e.name)) return `entrada duplicada en el zip: ${e.name}`;
    vistas.add(e.name);
    if (!Number.isFinite(e.originalSize) || e.originalSize < 0) {
      return `tamaño inválido en el zip: ${e.name}`;
    }
    if (e.originalSize > MAX_EXPANDIDO_ARCHIVO_OTA) {
      return `archivo demasiado grande al expandir: ${e.name} (${e.originalSize} bytes)`;
    }
    total += e.originalSize;
    if (total > MAX_EXPANDIDO_TOTAL_OTA) {
      return `el zip expande demasiado en total (${total} bytes)`;
    }
  }
  return null;
}

/**
 * Instala un zip verificado como bundle del plugin:
 * descomprime (fflate), escribe cada archivo en
 * `_capacitor_live_update_bundles/<bundleId>/` (Directory.Data, que es
 * `getFilesDir()` en Android, el mismo sitio que usa el plugin),
 * comprueba que `index.html` quede en la raíz y marca el bundle para
 * el próximo arranque (`setNextBundle`). Nunca lanza.
 *
 * Nada se escribe hasta validar el zip entero (límites de expandido,
 * nº de entradas y rutas, ver `validarEntradasZipOta`): un zip
 * rechazado no deja instalación parcial. Si una escritura falla a
 * mitad, se intenta borrar la carpeta del bundle a medias.
 */
export async function instalarBundle(bundleId: string, zipBytes: Uint8Array): Promise<boolean> {
  let limpiarParcial: (() => Promise<void>) | null = null;
  try {
    if (!esRutaSeguraZipOta(bundleId) || bundleId.includes('/')) {
      Log.warn('ota: bundleId inseguro, no se instala', { bundleId });
      return false;
    }
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    // El filter de fflate ve cada entrada (nombre + tamaño original)
    // antes de descomprimirla: en cuanto una supera un límite o trae
    // ruta insegura se marca el rechazo y no se expande nada más.
    // Incremental (no revalidar la lista entera por entrada: un zip
    // con millones de entradas convertiría la defensa en el ataque).
    let rechazo: string | null = null;
    let cuenta = 0;
    let totalAnunciado = 0;
    const vistas = new Set<string>();
    const archivos = unzipSync(zipBytes, {
      filter: (f) => {
        if (rechazo) return false;
        cuenta++;
        if (cuenta > MAX_ENTRADAS_ZIP_OTA) rechazo = `demasiadas entradas (> ${MAX_ENTRADAS_ZIP_OTA})`;
        else if (!esRutaSeguraZipOta(f.name)) rechazo = `ruta insegura en el zip: ${f.name}`;
        else if (vistas.has(f.name)) rechazo = `entrada duplicada en el zip: ${f.name}`;
        else if (!Number.isFinite(f.originalSize) || f.originalSize < 0)
          rechazo = `tamaño inválido en el zip: ${f.name}`;
        else if (f.originalSize > MAX_EXPANDIDO_ARCHIVO_OTA)
          rechazo = `archivo demasiado grande al expandir: ${f.name} (${f.originalSize} bytes)`;
        else {
          totalAnunciado += f.originalSize;
          if (totalAnunciado > MAX_EXPANDIDO_TOTAL_OTA)
            rechazo = `el zip expande demasiado en total (${totalAnunciado} bytes)`;
        }
        vistas.add(f.name);
        if (rechazo) return false;
        // Directorios y basura de macOS no se escriben: ni expandirlos.
        return !f.name.endsWith('/') && !f.name.startsWith('__MACOSX/');
      },
    });
    if (rechazo) {
      Log.warn('ota: zip rechazado sin instalar nada', { motivo: rechazo });
      return false;
    }
    const nombres = Object.keys(archivos);
    // La cabecera pudo mentir: lo expandido de verdad también tiene
    // que caber en los límites antes de escribir el primer archivo.
    const rechazoReal = validarEntradasZipOta(
      Object.entries(archivos).map(([nombre, datos]) => ({ name: nombre, originalSize: datos.length }))
    );
    if (rechazoReal) {
      Log.warn('ota: zip rechazado sin instalar nada', { motivo: rechazoReal });
      return false;
    }
    if (!nombres.includes('index.html')) {
      Log.warn('ota: el zip no trae index.html en la raíz');
      return false;
    }
    limpiarParcial = async () => {
      try {
        await Filesystem.rmdir({
          path: `${DIR_BUNDLES_OTA}/${bundleId}`,
          directory: Directory.Data,
          recursive: true,
        });
      } catch {
        // Best-effort: sin setNextBundle el parcial nunca arranca.
      }
    };
    for (const [nombre, datos] of Object.entries(archivos)) {
      await Filesystem.writeFile({
        path: `${DIR_BUNDLES_OTA}/${bundleId}/${nombre}`,
        data: bytesABase64(datos),
        directory: Directory.Data,
        recursive: true,
      });
    }
    // El plugin solo acepta el bundle si index.html está en la raíz.
    await Filesystem.stat({ path: `${DIR_BUNDLES_OTA}/${bundleId}/index.html`, directory: Directory.Data });
    const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
    await LiveUpdate.setNextBundle({ bundleId });
    Log.info('ota: bundle instalado para el próximo arranque', { bundleId });
    return true;
  } catch (e) {
    if (limpiarParcial) await limpiarParcial();
    Log.warn('ota: instalación del bundle falló', e);
    return false;
  }
}

/**
 * Descarga un bundle con pausa y reanudación.
 *
 * - Por trozos de 256 KiB con `Range`: si se corta la red o el usuario
 *   pausa, se guarda el offset y se sigue donde quedó (no desde cero).
 * - Si el servidor no acepta `Range` (HTTP 200 en vez de 206), se baja
 *   el archivo entero de una vez.
 * - Con datos móviles descarga sola salvo que el ajuste «preguntar
 *   antes con datos móviles» esté activo: entonces exige
 *   `permitirDatos: true` (la UI pregunta antes) y si no, devuelve
 *   `necesita-permiso-datos` o `rechazado-datos` si esa versión ya se
 *   rechazó explícitamente. Con el ajuste apagado, un rechazo de la
 *   época en que siempre se preguntaba no bloquea la descarga.
 * - Al completar, verifica SHA-256 + firma RSA y lo instala. Si la
 *   verificación falla, borra el zip y el estado.
 * Nunca lanza: todo fallo se devuelve como `motivo`.
 */
export async function descargarActualizacion(
  manifiesto: ManifiestoOta,
  opciones: {
    permitirDatos?: boolean;
    onProgress?: (p: ProgresoDescarga) => void;
    /** Solo tests: llave pública de prueba para verificar la firma. */
    clavePublicaPem?: string | undefined;
  } = {}
): Promise<ResultadoDescargaOta> {
  if (!esNativo()) return { ok: false, motivo: 'web' };
  if (descargaEnCurso) return { ok: false, motivo: 'en-curso' };
  if (!validarManifiesto(manifiesto)) return { ok: false, motivo: 'manifiesto-invalido' };
  if (!(await verificarManifiesto(manifiesto, opciones.clavePublicaPem))) {
    return { ok: false, motivo: 'manifiesto-invalido' };
  }
  // A3: revalidar contra lo instalado AHORA (pudo instalarse esta
  // misma versión entre comprobar y descargar, o el manifiesto
  // guardado puede haber quedado viejo). Sin versión legible no se
  // descarga a ciegas.
  const instalada = await versionInstalada();
  if (!instalada) return { ok: false, motivo: 'sin-version' };
  const noAplicable = evaluarManifiesto(manifiesto, instalada);
  if (noAplicable) return { ok: false, motivo: noAplicable };

  const conexion = await tipoConexion();
  if (conexion === 'none') return { ok: false, motivo: 'red' };
  if (!estadoOtaCargado) await cargarEstadoOta();
  // Datos móviles (o conexión desconocida, que puede serlo): solo se
  // pregunta si el ajuste está activo y el usuario no acaba de aceptar
  // en la pregunta (`permitirDatos: true`). Apagado por defecto.
  if (conexion !== 'wifi' && !opciones.permitirDatos && estadoOtaRef.value.preguntarAntesDatosMoviles) {
    if (await fueRechazadoDatos(manifiesto.version)) return { ok: false, motivo: 'rechazado-datos' };
    return { ok: false, motivo: 'necesita-permiso-datos' };
  }

  descargaEnCurso = true;
  pausaPedida = false;
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const ruta = rutaParcial(manifiesto.bundleId);
  try {
    // ¿Hay una descarga a medias de este mismo bundle? Se reanuda.
    let descargado = 0;
    const previo = await leerEstadoDescarga();
    if (
      previo &&
      previo.bundleId === manifiesto.bundleId &&
      previo.url === manifiesto.url &&
      previo.sha256 === manifiesto.sha256
    ) {
      descargado = previo.descargado;
      try {
        const info = await Filesystem.stat({ path: ruta, directory: Directory.Cache });
        // La caché la puede vaciar el sistema: si el parcial no está o
        // no mide lo que dice el estado, se empieza desde cero.
        if (info.size !== descargado) descargado = 0;
      } catch {
        descargado = 0;
      }
    } else {
      // Parcial de otro bundle u otro zip (mismo id, sha distinto: A3):
      // se descarta y se empieza de cero, no se reanuda contra otro zip.
      try {
        await Filesystem.deleteFile({ path: ruta, directory: Directory.Cache });
      } catch {
        // No había parcial: nada que borrar.
      }
      if (previo) await borrarEstadoDescarga();
    }

    estadoOtaRef.value = {
      ...estadoOtaRef.value,
      descargando: true,
      progreso: { descargado, total: manifiesto.size },
    };
    await guardarEstadoOta();

    const avisar = () => {
      estadoOtaRef.value = {
        ...estadoOtaRef.value,
        progreso: { descargado, total: manifiesto.size },
      };
      opciones.onProgress?.({
        descargado,
        total: manifiesto.size,
        porcentaje: manifiesto.size > 0 ? Math.round((descargado / manifiesto.size) * 100) : 0,
        bundleId: manifiesto.bundleId,
      });
    };

    while (descargado < manifiesto.size) {
      if (pausaPedida) {
        await guardarEstadoDescarga({
          bundleId: manifiesto.bundleId,
          version: manifiesto.version,
          url: manifiesto.url,
          sha256: manifiesto.sha256,
          signature: manifiesto.signature,
          descargado,
          total: manifiesto.size,
        });
        estadoOtaRef.value = { ...estadoOtaRef.value, descargando: false };
        await guardarEstadoOta();
        return { ok: false, motivo: 'pausado', bundleId: manifiesto.bundleId };
      }
      const fin = Math.min(descargado + TAMANO_TROZO_OTA - 1, manifiesto.size - 1);
      let r: Response;
      try {
        r = await fetch(manifiesto.url, { headers: { Range: `bytes=${descargado}-${fin}` } });
      } catch (e) {
        Log.warn('ota: trozo falló por red (se puede reanudar)', e);
        await guardarEstadoDescarga({
          bundleId: manifiesto.bundleId,
          version: manifiesto.version,
          url: manifiesto.url,
          sha256: manifiesto.sha256,
          signature: manifiesto.signature,
          descargado,
          total: manifiesto.size,
        });
        estadoOtaRef.value = { ...estadoOtaRef.value, descargando: false };
        await guardarEstadoOta();
        return { ok: false, motivo: 'red', bundleId: manifiesto.bundleId };
      }
      if (r.status === 200) {
        // El servidor no acepta Range: baja el archivo entero de una vez.
        const entero = new Uint8Array(await r.arrayBuffer());
        await Filesystem.writeFile({ path: ruta, data: bytesABase64(entero), directory: Directory.Cache });
        descargado = entero.length;
        avisar();
        break;
      }
      if (r.status !== 206) {
        Log.warn('ota: el servidor devolvió HTTP ' + r.status + ' al pedir un trozo');
        await guardarEstadoDescarga({
          bundleId: manifiesto.bundleId,
          version: manifiesto.version,
          url: manifiesto.url,
          sha256: manifiesto.sha256,
          signature: manifiesto.signature,
          descargado,
          total: manifiesto.size,
        });
        estadoOtaRef.value = { ...estadoOtaRef.value, descargando: false };
        await guardarEstadoOta();
        return { ok: false, motivo: 'red', bundleId: manifiesto.bundleId };
      }
      const trozo = new Uint8Array(await r.arrayBuffer());
      if (trozo.length === 0) {
        Log.warn('ota: el servidor devolvió un trozo vacío');
        estadoOtaRef.value = { ...estadoOtaRef.value, descargando: false };
        await guardarEstadoOta();
        return { ok: false, motivo: 'red', bundleId: manifiesto.bundleId };
      }
      if (descargado === 0) {
        await Filesystem.writeFile({ path: ruta, data: bytesABase64(trozo), directory: Directory.Cache });
      } else {
        await Filesystem.appendFile({ path: ruta, data: bytesABase64(trozo), directory: Directory.Cache });
      }
      descargado += trozo.length;
      await guardarEstadoDescarga({
        bundleId: manifiesto.bundleId,
        version: manifiesto.version,
        url: manifiesto.url,
        sha256: manifiesto.sha256,
        signature: manifiesto.signature,
        descargado,
        total: manifiesto.size,
      });
      avisar();
    }

    // Verificar el zip completo (SHA-256 + firma RSA).
    const leido = await Filesystem.readFile({ path: ruta, directory: Directory.Cache });
    const zipBytes = base64ABytes(leido.data as string);
    const verificado = await verificarZip(zipBytes, manifiesto.sha256, manifiesto.signature, opciones.clavePublicaPem);
    if (!verificado) {
      try {
        await Filesystem.deleteFile({ path: ruta, directory: Directory.Cache });
      } catch {
        // Ya no está: nada que borrar.
      }
      await borrarEstadoDescarga();
      await registrarErrorOta('La actualización no pasó la verificación (SHA-256 o firma)', manifiesto.version);
      estadoOtaRef.value = { ...estadoOtaRef.value, descargando: false, progreso: null };
      await guardarEstadoOta();
      return { ok: false, motivo: 'verificacion', bundleId: manifiesto.bundleId };
    }

    // Instalar para el próximo arranque.
    const instalado = await instalarBundle(manifiesto.bundleId, zipBytes);
    try {
      await Filesystem.deleteFile({ path: ruta, directory: Directory.Cache });
    } catch {
      // No pasa nada si ya no está.
    }
    await borrarEstadoDescarga();
    estadoOtaRef.value = { ...estadoOtaRef.value, descargando: false, progreso: null };
    if (!instalado) {
      await registrarErrorOta('No se pudo instalar la actualización', manifiesto.version);
      await guardarEstadoOta();
      return { ok: false, motivo: 'instalacion', bundleId: manifiesto.bundleId };
    }
    estadoOtaRef.value = {
      ...estadoOtaRef.value,
      disponible: false,
      versionDisponible: null,
      bundleActual: manifiesto.bundleId,
      // A2: huella de salud previa a este bundle. Al arrancar con él,
      // solo los fallos NUEVOS cuentan como «lo rompió la actualización».
      saludPrevia: { version: manifiesto.version, fallosCarga: [...estadoOtaRef.value.ultimosFallosCarga] },
    };
    await guardarEstadoOta();
    return { ok: true, bundleId: manifiesto.bundleId };
  } catch (e) {
    Log.warn('ota: descarga falló', e);
    estadoOtaRef.value = { ...estadoOtaRef.value, descargando: false };
    await guardarEstadoOta();
    return { ok: false, motivo: 'red', bundleId: manifiesto.bundleId };
  } finally {
    descargaEnCurso = false;
  }
}

/** Reanuda la descarga de un manifiesto (es `descargarActualizacion`, que ya reanuda sola). */
export async function reanudarDescarga(
  manifiesto: ManifiestoOta,
  opciones: {
    permitirDatos?: boolean;
    onProgress?: (p: ProgresoDescarga) => void;
    /** Solo tests: llave pública de prueba para verificar la firma. */
    clavePublicaPem?: string | undefined;
  } = {}
): Promise<ResultadoDescargaOta> {
  return descargarActualizacion(manifiesto, opciones);
}

/**
 * Vuelve a la versión anterior buena conservada (oleada APK); si no
 * queda ninguna descargada, vuelve a la del APK. Se aplica al próximo
 * arranque. Devuelve a dónde se vuelve, o `null` si no se pudo.
 */
export async function volverVersionAnterior(): Promise<{ destino: 'anterior' | 'apk'; version: string | null } | null> {
  if (!esNativo()) return null;
  if (!estadoOtaCargado) await cargarEstadoOta();
  try {
    const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
    const [{ bundleIds }, bloqueados, actual] = await Promise.all([
      LiveUpdate.getDownloadedBundles(),
      LiveUpdate.getBlockedBundles()
        .then((r) => r.bundleIds ?? [])
        .catch(() => null as string[] | null),
      LiveUpdate.getCurrentBundle()
        .then((r) => r.bundleId ?? null)
        .catch(() => estadoOtaRef.value.bundleActual),
    ]);
    // Manual: manda el anterior al actual; si el actual no es el
    // último bueno (p. ej. bundle del APK), el último bueno sirve.
    // Sin saber los bloqueados no se elige anterior a ciegas (podría
    // ser el bloqueado): se cae en el APK, como sin anterior.
    const destino =
      bloqueados === null
        ? null
        : decisionRecuperacionRollback({
            ultimoBueno: estadoOtaRef.value.bundleBuenoAnterior,
            bundleBuenoAnterior: estadoOtaRef.value.ultimoBueno,
            bundleActual: actual,
            descargados: bundleIds ?? [],
            bloqueados,
            recuperacionIntentadaPara: null,
            recuperacionesIntentadas: [],
          });
    if (destino) {
      await LiveUpdate.setNextBundle({ bundleId: destino });
      estadoOtaRef.value = { ...estadoOtaRef.value, disponible: false, versionDisponible: null };
      await guardarEstadoOta();
      Log.info('ota: vuelta a la versión anterior buena (se aplica al reiniciar)', { destino });
      return { destino: 'anterior', version: destino };
    }
    return (await volverVersionApk()) ? { destino: 'apk', version: null } : null;
  } catch (e) {
    Log.warn('ota: no se pudo volver a la versión anterior', e);
    return null;
  }
}

/**
 * Vuelve a la versión del APK (olvida el bundle OTA). La app sigue con
 * el bundle actual hasta el próximo arranque. Solo nativo.
 */
export async function volverVersionApk(): Promise<boolean> {
  if (!esNativo()) return false;
  try {
    const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
    await LiveUpdate.reset();
    estadoOtaRef.value = { ...estadoOtaRef.value, disponible: false, versionDisponible: null };
    await guardarEstadoOta();
    Log.info('ota: vuelta a la versión del APK (se aplica al reiniciar)');
    return true;
  } catch (e) {
    Log.warn('ota: reset() falló', e);
    return false;
  }
}

/**
 * ¿Es seguro reiniciar ahora para aplicar una urgente? Lo registra
 * App.vue (carrito vacío, sin cobro ni diálogo en curso). Sin
 * registro se asume que NO: una urgente descargada espera al próximo
 * arranque antes que cortar una venta.
 */
let esSeguroReiniciar: () => boolean = () => false;

/** App.vue registra cuándo es seguro reiniciar (sin carrito ni operación). */
export function registrarSeguridadReinicioOta(fn: () => boolean): void {
  esSeguroReiniciar = fn;
}

/**
 * Aplica la urgente ya descargada recargando la vista web con el
 * bundle nuevo (`LiveUpdate.reload()`: no reinicia el proceso
 * nativo). Solo si es seguro; si no, queda pendiente y devuelve
 * false. Al arrancar con ella, el aviso «Actualizado a la versión X»
 * sale como siempre.
 */
export async function aplicarUrgentePendiente(): Promise<boolean> {
  if (!esNativo()) return false;
  if (!estadoOtaCargado) await cargarEstadoOta();
  if (!estadoOtaRef.value.urgentePendienteAplicar) return false;
  if (!esSeguroReiniciar()) return false;
  estadoOtaRef.value = { ...estadoOtaRef.value, urgentePendienteAplicar: null };
  await guardarEstadoOta();
  try {
    const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
    await LiveUpdate.reload();
    return true;
  } catch (e) {
    Log.warn('ota: no se pudo recargar para aplicar la urgente; se aplicará al próximo arranque', e);
    return false;
  }
}

export type DisparadorComprobacionOta = 'apertura' | 'primer-plano' | 'sincronizacion';

/**
 * Comprobación automática sin servicio permanente (2026-12-23). La
 * disparan la apertura (main.ts), el regreso a primer plano y cada
 * sincronización con la app abierta (App.vue / useNubeStore): no hay
 * temporizador nuevo. Al abrir se pide el manifiesto siempre; en
 * primer plano y tras sincronizar, como mucho cada 15 min.
 *
 * - Normal: descarga automática como mucho una vez al día (también
 *   con datos móviles, salvo ajuste de preguntar activo) y se aplica
 *   al próximo arranque.
 * - Urgente (firmada v3): descarga en el momento sin esperar la
 *   cadencia diaria ni preguntar por datos, y reinicio inmediato si
 *   es seguro; si hay carrito u operación en curso queda pendiente,
 *   App.vue avisa y la aplica al terminar (o al próximo arranque).
 *
 * Sin reintentos en bucle que gasten datos: la descarga reanuda
 * donde quedó y una versión que ya falló verificación o instalación
 * no se vuelve a descargar sola.
 * `clavePublicaPem` y `puedeReiniciar` solo existen para los tests.
 */
export async function comprobarEnSegundoPlano(
  opciones: {
    /** Solo tests: llave pública de prueba para verificar la firma. */
    clavePublicaPem?: string | undefined;
    disparador?: DisparadorComprobacionOta;
    /** Solo tests: sustituye la seguridad de reinicio registrada. */
    puedeReiniciar?: () => boolean;
  } = {}
): Promise<void> {
  try {
    if (!esNativo()) return;
    if (!estadoOtaCargado) await cargarEstadoOta();
    const seguro = opciones.puedeReiniciar ?? esSeguroReiniciar;
    // Urgente ya descargada esperando: si ahora es seguro, se aplica
    // sin pedir el manifiesto otra vez.
    if (estadoOtaRef.value.urgentePendienteAplicar && seguro()) {
      const anterior = esSeguroReiniciar;
      if (opciones.puedeReiniciar) esSeguroReiniciar = opciones.puedeReiniciar;
      try {
        await aplicarUrgentePendiente();
      } finally {
        esSeguroReiniciar = anterior;
      }
      return;
    }
    const disparador = opciones.disparador ?? 'apertura';
    const c = await comprobarActualizacion({
      clavePublicaPem: opciones.clavePublicaPem,
      forzar: disparador === 'apertura',
      intervaloMinimoMs: INTERVALO_COMPROBACION_ACTIVIDAD_MS,
    });
    if (!c.disponible || !c.manifiesto) return;
    if (estadoOtaRef.value.ultimoError?.version === c.manifiesto.version) return;
    if (c.manifiesto.urgente === true) {
      const r = await descargarActualizacion(c.manifiesto, {
        clavePublicaPem: opciones.clavePublicaPem,
        // Urgente: no espera WiFi ni pregunta por datos móviles.
        permitirDatos: true,
      });
      if (!r.ok) return;
      estadoOtaRef.value = { ...estadoOtaRef.value, urgentePendienteAplicar: c.manifiesto.version };
      await guardarEstadoOta();
      if (seguro()) {
        const anterior = esSeguroReiniciar;
        if (opciones.puedeReiniciar) esSeguroReiniciar = opciones.puedeReiniciar;
        try {
          await aplicarUrgentePendiente();
        } finally {
          esSeguroReiniciar = anterior;
        }
      }
      // Si no es seguro, App.vue observa `urgentePendienteAplicar`:
      // avisa y la aplica al terminar la venta en curso.
      return;
    }
    // Normal: una descarga automática al día como mucho.
    const ultimaNormal = estadoOtaRef.value.ultimaDescargaAutomaticaNormal;
    if (ultimaNormal && Date.now() - new Date(ultimaNormal).getTime() < INTERVALO_DESCARGA_NORMAL_MS) return;
    // La puerta de datos móviles (ajuste activo / rechazo explícito)
    // la aplica descargarActualizacion: aquí no se duplica la regla.
    const r = await descargarActualizacion(c.manifiesto, { clavePublicaPem: opciones.clavePublicaPem });
    if (r.ok) {
      estadoOtaRef.value = { ...estadoOtaRef.value, ultimaDescargaAutomaticaNormal: new Date().toISOString() };
      await guardarEstadoOta();
    }
  } catch (e) {
    Log.warn('ota: comprobación en segundo plano falló', e);
  }
}
