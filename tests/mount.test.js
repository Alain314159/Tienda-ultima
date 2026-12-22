/**
 * Test de montaje de la aplicación completa.
 * Verifica que App.vue (shell) y las 8 vistas rendericen sin errores
 * de runtime (bindings no definidos en templates, etc.).
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createApp, h } from 'vue';
import { createPinia } from 'pinia';

// Silenciar ruido externo (logger, PWA, autosave)
// W-M3: la vuelta de fondo loguea con Log.warn/error (sin latido, sin
// conexión real): el mock debe cubrirlos o el montaje rompe con
// «Log.warn is not a function» como rechazo no manejado.
vi.mock('../src/services/logger.js', () => ({
  Log: { init: async () => {}, evento: () => {}, warn: () => {}, error: () => {} },
}));
vi.mock('../src/services/autosave.js', () => ({
  Autosave: { init: async () => {}, verificarAlArrancar: async () => {}, notificarOperacion: () => {} },
}));
vi.mock('virtual:pwa-register', () => ({ registerSW: () => {} }), { virtual: true });

// A-E3 (lote r11): los modales migraron a reka-ui Dialog; el Dialog real
// no renderiza su contenido en happy-dom (ver tests/accesibilidad.test.js),
// asi que se usa el mismo stub passthrough que alli.
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    AlertDialogRoot: raiz('AlertDialogRoot'),
    AlertDialogPortal: passthrough('AlertDialogPortal'),
    AlertDialogOverlay: passthrough('AlertDialogOverlay'),
    AlertDialogContent: passthrough('AlertDialogContent'),
    AlertDialogTitle: passthrough('AlertDialogTitle'),
    AlertDialogDescription: passthrough('AlertDialogDescription'),
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: passthrough('DialogContent'),
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

import App from '../src/App.vue';
import router from '../src/router/index';
import AppIcon from '../src/components/AppIcon.vue';

/** Monta la app y devuelve errores de Vue capturados. */
async function montarApp() {
  const errores = [];
  const warn = console.warn;
  const err = console.error;
  console.warn = (...args) => {
    const msg = String(args[0] || '');
    if (msg.includes('[Vue warn]')) errores.push(args.join(' '));
  };
  console.error = (...args) => {
    errores.push(args.join(' '));
  };

  const app = createApp({ render: () => h(App) });
  const pinia = createPinia();
  app.use(pinia);
  app.use(router);
  app.component('Icon', AppIcon);
  app.config.errorHandler = (e) => errores.push('ERROR_HANDLER: ' + (e && e.message));

  const contenedor = document.createElement('div');
  contenedor.id = 'app';
  document.body.appendChild(contenedor);
  app.mount(contenedor);

  // Esperar a que resuelva la inicialización asíncrona
  await new Promise((r) => setTimeout(r, 500));

  console.warn = warn;
  console.error = err;
  return { app, contenedor, errores };
}

// ADR-0015: turnos-empleados ya no es ruta (cuentas desactivadas).
const VISTAS = ['dashboard', 'ventas', 'compras', 'inventario', 'caja', 'resumenes', 'fiados'];

describe('Montaje de la app', () => {
  beforeAll(() => {
    // Chart.js y jsPDF usan canvas; stub mínimo
    window.requestIdleCallback = (cb) => setTimeout(cb, 0);
    if (!window.matchMedia) {
      window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
    }
  });

  it('renderiza el shell sin warnings de bindings no definidos', async () => {
    const { contenedor, errores } = await montarApp();
    const html = contenedor.innerHTML;
    expect(html).toContain('Tienda Pro');
    expect(html.length).toBeGreaterThan(2000);
    const graves = errores.filter((e) => e.includes('Vue warn') || e.includes('ERROR_HANDLER'));
    expect(graves).toEqual([]);
  });

  it.each(VISTAS)('renderiza la vista %s sin errores', async (vista) => {
    const { contenedor, errores } = await montarApp();
    await router.push({ name: vista });
    await router.isReady();
    await new Promise((r) => setTimeout(r, 200));
    const html = contenedor.innerHTML;
    expect(html.length).toBeGreaterThan(500);
    const graves = errores.filter((e) => e.includes('Vue warn') || e.includes('ERROR_HANDLER'));
    expect(graves).toEqual([]);
  });
});

// ============================================================
// NUBE Y WIFI: la nube se abre desde el indicador de la cabecera y
// el WiFi desde dentro de «Nube y sincronización» (dormir
// superficie, 2026-12-22: antes ambos vivían en el sheet «Más» y el
// sheet quedaba abierto tapando los paneles).
// ============================================================
describe('Nube desde la cabecera y WiFi desde la nube', () => {
  async function esperarTexto(contenedor, texto) {
    const { nextTick } = await import('vue');
    // CuentaNube y SyncWifi son componentes asíncronos
    // (defineAsyncComponent): el panel puede tardar un instante en
    // aparecer tras el clic, así que se espera a que el texto esté en
    // el DOM en vez de exigirlo a los 50 ms.
    const fin = Date.now() + 3000;
    while (!contenedor.innerHTML.includes(texto) && Date.now() < fin) {
      await new Promise((r) => setTimeout(r, 50));
      await nextTick();
    }
    expect(contenedor.innerHTML).toContain(texto);
  }

  it('el indicador de la cabecera abre «Nube y sincronización»', async () => {
    const { app, contenedor, errores } = await montarApp();
    const indicador = contenedor.querySelector('.sync-ind');
    expect(indicador).toBeTruthy();
    indicador.click();
    await esperarTexto(contenedor, 'Nube y sincronización');
    // Dentro vive el WiFi, ya sin entrada propia en «Más» (el panel
    // es asíncrono: se espera su sección, no solo el título).
    await esperarTexto(contenedor, 'Pasar a otro teléfono sin internet');
    const graves = errores.filter((e) => e.includes('Vue warn') || e.includes('ERROR_HANDLER'));
    expect(graves).toEqual([]);
    app.unmount();
    contenedor.remove();
  });

  it('«Compartir por WiFi» dentro de la nube abre su panel y cierra la nube', async () => {
    const { app, contenedor, errores } = await montarApp();
    contenedor.querySelector('.sync-ind').click();
    await esperarTexto(contenedor, 'Compartir por WiFi');
    const btn = [...contenedor.querySelectorAll('button')].find((b) =>
      b.textContent.trim().startsWith('Compartir por WiFi')
    );
    expect(btn).toBeTruthy();
    btn.click();
    await esperarTexto(contenedor, 'Este teléfono crea el enlace');
    const graves = errores.filter((e) => e.includes('Vue warn') || e.includes('ERROR_HANDLER'));
    expect(graves).toEqual([]);
    app.unmount();
    contenedor.remove();
  });
});
