/**
 * Actualizaciones OTA (over-the-air) — hechas por nosotros, gratis.
 *
 * Diseño: `~/workspace/your_files/diseno-ota-tienda-pro.md`.
 * Decisiones de Alain (2026-12-07):
 *  - Hosting SOLO Cloudflare Pages (sin respaldo en GitHub Pages).
 *  - Firma RSA desde el día uno (la clave pública vive en
 *    `capacitor.config.json` → plugins.LiveUpdate.publicKey; la privada
 *    solo en el secreto de GitHub `OTA_SIGNING_PRIVATE_KEY`).
 *  - Con WiFi descarga sola; con datos móviles PREGUNTA una vez por
 *    versión (sí/no).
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
import { readonly, ref } from 'vue';
import { Log } from '../services/logger';
import { esNativo } from '../services/platform';
import { Storage } from '../services/storage';

/** URL del manifiesto de actualizaciones (Cloudflare Pages, solo). */
export const URL_MANIFIESTO_OTA = 'https://tienda-pro-ota.pages.dev/updates.json';

/**
 * Carpeta de bundles del plugin dentro de `getFilesDir()` en Android.
 * El código del plugin la marca «DO NOT CHANGE!»: es el contrato estable
 * que permite instalar un bundle a mano (lote O2) y que el plugin lo
 * reconozca como descargado.
 */
export const DIR_BUNDLES_OTA = '_capacitor_live_update_bundles';

/** Clave en Storage para el estado OTA persistente (para Ajustes). */
export const CLAVE_ESTADO_OTA = 'ota-estado';

/** Resultado de marcar la app como lista (`LiveUpdate.ready()`). */
export interface ResultadoListaOta {
  /** Id del bundle que se está usando (`null` = bundle del APK). */
  bundleActual: string | null;
  /** Id del bundle anterior (`null` = bundle del APK). */
  bundleAnterior: string | null;
  /** `true` si el plugin volvió solo al bundle del APK (el nuevo no arrancó). */
  huboRollback: boolean;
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
  /** Última comprobación del manifiesto (ISO; `null` = nunca) — lote O2. */
  ultimaComprobacion: string | null;
}

const estadoInicial: EstadoOta = {
  listo: false,
  bundleActual: null,
  bundleAnterior: null,
  huboRollback: false,
  ultimaComprobacion: null,
};

const estadoOtaRef = ref<EstadoOta>({ ...estadoInicial });

/** Estado OTA reactivo (solo lectura) para la UI. */
export const estadoOta = readonly(estadoOtaRef);

/** Restaura el estado OTA en memoria (tests y arranque). */
export function restablecerEstadoOta() {
  estadoOtaRef.value = { ...estadoInicial };
}

/**
 * Carga el estado OTA persistido (para Ajustes). Si no hay nada guardado,
 * devuelve el estado inicial.
 */
export async function cargarEstadoOta(): Promise<EstadoOta> {
  try {
    const guardado = (await Storage.getJSON(CLAVE_ESTADO_OTA)) as Partial<EstadoOta> | null;
    if (guardado && typeof guardado === 'object') {
      estadoOtaRef.value = { ...estadoInicial, ...guardado };
    }
  } catch (e) {
    Log.warn('ota: no se pudo cargar el estado guardado', e);
  }
  return estadoOtaRef.value;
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
  try {
    const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
    const r = await LiveUpdate.ready();
    const resultado: ResultadoListaOta = {
      bundleActual: r.currentBundleId ?? null,
      bundleAnterior: r.previousBundleId ?? null,
      huboRollback: r.rollback === true,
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
