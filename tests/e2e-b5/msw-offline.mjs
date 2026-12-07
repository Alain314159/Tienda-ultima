/**
 * Helper servido por el dev server de Vite (import dinámico desde la
 * página): registra el Service Worker de msw 2.x con handlers que simulan
 * la caída de internet y expone start/stop en window.
 *
 * La "nube" es una ruta stand-in del mismo origen
 * (/Tienda-ultima/__b5-nube/*), que el dev server responde con el
 * fallback SPA (200). Tiene que ser del mismo origen: la CSP de la app
 * (connect-src 'self' …) bloquea desde la página cualquier fetch a otro
 * origen, así que un endpoint externo no se podría probar. Con el worker
 * activo, esa ruta falla como si no hubiera internet; el resto (la app)
 * sigue pasando. Así la simulación es determinista en el sandbox, donde
 * las URLs externas no se alcanzan de todas formas.
 */
import { setupWorker } from 'msw/browser';
import { http, HttpResponse } from 'msw';

// Patrón del mismo origen, resuelto contra la URL de la página (la app
// vive bajo la base /Tienda-ultima/). URL exacta del ping (sin comodín:
// el `*` de msw no casa con la ruta en este caso).
const nubePing = new URL('__b5-nube/ping', document.baseURI).href;

const worker = setupWorker(http.get(nubePing, () => HttpResponse.error()), http.post(nubePing, () => HttpResponse.error()));

export async function iniciarOffline() {
  // El Service Worker vive bajo la base de la app (/Tienda-ultima/), no
  // en la raíz del origen: registrarlo con su URL absoluta.
  await worker.start({
    quiet: true,
    serviceWorker: { url: new URL('mockServiceWorker.js', document.baseURI).href },
  });
  window.__mswOffline = true;
  return true;
}

export function pararOffline() {
  worker.stop();
  window.__mswOffline = false;
  return true;
}
