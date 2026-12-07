/**
 * Conectividad real para la interfaz (lote C1, hallazgo H1).
 *
 * Antes, «sin conexión» dependía solo de `navigator.onLine` (App.vue →
 * SyncIndicador): en el WebView de Android ese flag es poco fiable —
 * suele decir que hay conexión aunque no la haya (WiFi conectado sin
 * internet, portal cautivo, datos sin señal). Ahora la fuente es:
 *
 * - En Android (nativo): el plugin oficial `@capacitor/network`:
 *   `Network.getStatus()` al arrancar + evento `networkStatusChange`.
 * - En web: `useOnline` de VueUse, como antes.
 *
 * Expone `online` y `tipoConexion` como refs, y `cuandoOnline()` para
 * esperar a que vuelva la conexión con un tope.
 *
 * Nota honesta: el plugin dice si hay ENLACE (WiFi/datos), no si hay
 * internet de verdad (un WiFi sin internet da `connected: true`). La
 * sync ya gestiona ese caso (reintentos y estado de error); el
 * indicador no miente sobre lo que puede saber. Para saber si hay ruta
 * real hasta el servidor está el latido de `src/sync/conectividad.ts`.
 */
import { ref, watch } from 'vue';
import { useOnline } from '@vueuse/core';
import type { ConnectionType } from '@capacitor/network';
import { esNativo } from './platform';

/** Tipo de conexión que reporta el plugin (o el navegador en web). */
export type TipoConexion = ConnectionType;

/** ¿Hay enlace de red? Reactivo. */
export const online = ref(true);

/** Tipo de enlace actual (`wifi`/`cellular`/`none`/`unknown`). Reactivo. */
export const tipoConexion = ref<TipoConexion>('unknown');

/** La fuente web de VueUse (una sola instancia por módulo). */
const enLineaWeb = useOnline();

let promesaInicio: Promise<void> | null = null;
let detenerEscucha: (() => void) | null = null;

function aplicar(connected: boolean, type: TipoConexion): void {
  online.value = connected;
  tipoConexion.value = connected ? type : 'none';
}

/** Tipo de conexión que expone el navegador, si lo expone. */
function tipoDesdeNavegador(): TipoConexion {
  const conexion = (navigator as Navigator & { connection?: { type?: string } }).connection;
  const tipo = conexion?.type;
  if (tipo === 'wifi' || tipo === 'cellular' || tipo === 'none' || tipo === 'unknown') return tipo;
  return 'unknown';
}

/** Rama web: sincroniza desde `useOnline` y escucha sus cambios. */
function iniciarWeb(): () => void {
  online.value = enLineaWeb.value;
  tipoConexion.value = enLineaWeb.value ? tipoDesdeNavegador() : 'none';
  const parar = watch(enLineaWeb, (enLinea) => {
    online.value = enLinea;
    tipoConexion.value = enLinea ? tipoDesdeNavegador() : 'none';
  });
  return parar;
}

/** Rama nativa: estado inicial + evento del plugin. */
async function iniciarNativo(): Promise<() => void> {
  const { Network } = await import('@capacitor/network');
  const estado = await Network.getStatus();
  aplicar(estado.connected, estado.connectionType);
  const handle = await Network.addListener('networkStatusChange', (nuevoEstado) => {
    aplicar(nuevoEstado.connected, nuevoEstado.connectionType);
  });
  return () => {
    void handle.remove();
  };
}

/**
 * Arranca la escucha (idempotente; devuelve la misma promesa si ya
 * arrancó). Se llama sola al importar el módulo, sin tocar `main.ts`.
 */
export function iniciarConectividad(): Promise<void> {
  if (promesaInicio) return promesaInicio;
  promesaInicio = (async () => {
    if (esNativo()) {
      try {
        detenerEscucha = await iniciarNativo();
      } catch {
        detenerEscucha = iniciarWeb();
      }
    } else {
      detenerEscucha = iniciarWeb();
    }
  })();
  return promesaInicio;
}

/** Para la escucha y deja el servicio listo para volver a arrancar. */
export function detenerConectividad(): void {
  detenerEscucha?.();
  detenerEscucha = null;
  promesaInicio = null;
  online.value = true;
  tipoConexion.value = 'unknown';
}

/**
 * Resuelve cuando vuelve la conexión (de inmediato si ya la hay).
 * Rechaza con `conectividad-timeout` si expira el tope.
 */
export function cuandoOnline(timeoutMs = 30000): Promise<void> {
  if (online.value) return Promise.resolve();
  return new Promise<void>((resolver, rechazar) => {
    let terminado = false;
    let pararWatch: () => void = () => {};
    const temporizador = setTimeout(() => {
      if (!terminado) {
        terminado = true;
        pararWatch();
        rechazar(new Error('conectividad-timeout'));
      }
    }, timeoutMs);
    pararWatch = watch(online, (enLinea) => {
      if (enLinea && !terminado) {
        terminado = true;
        clearTimeout(temporizador);
        pararWatch();
        resolver();
      }
    });
  });
}

// Inicialización perezosa al importar (sin tocar main.ts).
void iniciarConectividad();
