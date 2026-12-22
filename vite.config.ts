import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { VitePWA } from 'vite-plugin-pwa';
import { checker } from 'vite-plugin-checker';
import { visualizer } from 'rollup-plugin-visualizer';

// Solo en desarrollo (`apply: 'serve'`): Vite inyecta los CSS como
// elementos <style> en línea (styles.css, vue-sonner, SFC con scoped),
// y la CSP de index.html (`style-src 'self'`, pensada para el build,
// donde los CSS son archivos) los bloquea: la app de desarrollo se
// quedaba sin estilos y con errores CSP en consola (lote B5). En dev
// se añade 'unsafe-inline' a style-src; el build no se toca y sigue
// sin unsafe-inline (lo vigila tests/e2e/seguridad-b8.e2e.ts).
const cspEstilosDev: Plugin = {
  name: 'csp-estilos-dev',
  apply: 'serve',
  transformIndexHtml(html) {
    return html.replace("style-src 'self';", "style-src 'self' 'unsafe-inline';");
  },
};

export default defineConfig(({ mode }) => {
  const isCapacitor = process.env.CAPACITOR === '1' || mode === 'capacitor';

  return {
    resolve: isCapacitor
      ? {
          alias: {
            'virtual:pwa-register': '/src/shims/pwa-register.js',
          },
        }
      : {},
    base: isCapacitor ? './' : '/Tienda-ultima/',
    plugins: [
      cspEstilosDev,
      vue(),
      !isCapacitor &&
        process.env.NODE_ENV !== 'production' &&
        checker({
          // vite-plugin-checker >= 1 ejecuta el comando sin shell y desde la raiz de Vite:
          // el globo va entre comillas. Incluye .ts para que el lint en desarrollo
          // cubra lo mismo que `npm run lint`.
          eslint: { lintCommand: 'eslint \"./src/**/*.{js,ts,vue}\"' },
          overlay: false,
        }),
      !isCapacitor &&
        VitePWA({
          registerType: 'autoUpdate',
          // Oleada 3: sin includeAssets — globPatterns ya precachea
          // ico/png y la lista los metía DOS veces en el manifiesto.
          // Las capturas del manifiesto y el worker de MSW quedan
          // fuera del precache (globIgnores): son para la ficha de
          // instalación y para un test E2E, no para la app offline.
          includeAssets: [],
          manifest: {
            id: '/Tienda-ultima/',
            name: 'Tienda Pro',
            short_name: 'Tienda Pro',
            description:
              'Gestion de tienda con datos locales, contabilidad, sincronización en la nube y respaldo local',
            lang: 'es',
            dir: 'ltr',
            // R5 P6 (revisión final): el color de marca es el verde
            // #15803d (Splash/StatusBar en capacitor.config.json y el
            // theme-color de index.html); antes era el azul #3b82f6.
            theme_color: '#15803d',
            background_color: '#f3f4f6',
            display: 'standalone',
            display_override: ['window-controls-overlay', 'standalone', 'minimal-ui'],
            orientation: 'portrait',
            scope: '/Tienda-ultima/',
            start_url: '/Tienda-ultima/',
            categories: ['business', 'productivity', 'finance'],
            icons: [
              { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
              { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
              // W-P6: maskable dedicado con padding (el logo al 80% centrado
              // en su fondo blanco): antes reutilizaba icon-512.png y
              // Android recortaba el logo al aplicar la máscara.
              { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
            ],
            // W-P6: capturas reales de la app (public/screenshots/).
            screenshots: [
              {
                src: 'screenshots/inicio-540.png',
                sizes: '540x720',
                type: 'image/png',
                form_factor: 'narrow',
                label: 'Inicio de Tienda Pro con ventas y ganancia del día',
              },
              {
                src: 'screenshots/ventas-540.png',
                sizes: '540x720',
                type: 'image/png',
                form_factor: 'narrow',
                label: 'Registro de una venta en Tienda Pro',
              },
            ],
            shortcuts: [
              {
                name: 'Nueva Venta',
                short_name: 'Venta',
                description: 'Registrar una venta',
                url: '/Tienda-ultima/#ventas',
                icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
              },
              {
                name: 'Registrar Compra',
                short_name: 'Compra',
                description: 'Registrar entrada de mercancia',
                url: '/Tienda-ultima/#compras',
                icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
              },
              {
                name: 'Arqueo de Caja',
                short_name: 'Arqueo',
                description: 'Auditoria fisica de caja e inventario',
                url: '/Tienda-ultima/#auditoria',
                icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
              },
            ],
          },
          workbox: {
            globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
            // Vendors bajo demanda FUERA del precache: se descargan la
            // primera vez que se usan (gráficos de Resúmenes, nube) y
            // quedan en la caché 'vendor-bajo-demanda' de abajo.
            // Búsqueda, jsQR y QR SÍ van en el precache: búsqueda de uso
            // diario y QR como vía de emparejamiento sin internet (no
            // tocar: el QR/jsQR de sync se queda precacheado).
            // chart-vendor fuera (REN-E1): ningún chunk del arranque lo
            // importa; solo lo piden los gráficos de Resúmenes al tocar
            // «Ver gráficos» (import() dinámico), con aviso de primera
            // vez sin internet. schemas-* se queda: guardar un producto
            // offline no tiene fallback si Zod no está en caché.
            // 2026-12-22: fuera ZXing (escáner, no se usa) y jsPDF/
            // autotable con sus arrastres (html2canvas, canvg, purify):
            // ya no hay chunks que excluir por ellos.
            globIgnores: [
              // Oleada 4 + dormir de verdad (2026-12-22): todo el
              // sistema de cuentas/empleados dormido (ADR-0015, llave
              // apagada) fuera del precache. Las vistas ya salían en
              // la oleada 4; ahora también los stores y servicios,
              // porque el código vivo ya no los importa
              // estáticamente: solo llegan por import() dinámico tras
              // la llave (src/stores/empleadosDormidos.ts) y quedan en
              // la caché runtime 'empleados-dormidos' de abajo tras la
              // primera descarga. Con la llave apagada el teléfono no
              // los descarga ni los guarda. Al reactivar la llave hay
              // que quitar estas líneas (ver ADR-0015).
              'assets/EquipoView-*.js',
              'assets/EquipoView-*.css',
              'assets/TiendaAhoraView-*.js',
              'assets/TiendaAhoraView-*.css',
              'assets/TurnosEmpleadosView-*.js',
              'assets/TurnosEmpleadosView-*.css',
              'assets/PanelTurno-*.js',
              'assets/PanelTurno-*.css',
              'assets/useEmpleadoStore-*.js',
              'assets/useEquipoStore-*.js',
              'assets/useTurnosStore-*.js',
              'assets/useAvisosStore-*.js',
              'assets/sesionEmpleado-*.js',
              'assets/empleados-*.js',
              'assets/revocacion-*.js',
              'assets/tiendaAhora-*.js',
              'assets/avisos-*.js',
              'screenshots/*.png',
              'mockServiceWorker.js',
              'assets/supabase-vendor-*.js',
              'assets/chart-vendor-*.js',
              // SIMPLIFICAR 16 (2026-12-22): OTA fuera del precache web.
              // `sync/ota.ts` solo actúa en el APK (main.ts lo importa
              // dinámico tras `esNativo()`); en web solo lo arrastra el
              // panel de estado, que se abre a mano. Sin precache, la
              // primera apertura del panel sin internet no carga el
              // chunk; tras la primera con internet queda en la caché
              // runtime de abajo. En el APK no hay service worker: el
              // chunk viaja en el bundle igual que antes.
              'assets/ota-*.js',
              // SIMPLIFICAR 16: CSV (PapaParse) con import dinámico en
              // InventarioView: exportar/importar productos es ocasional,
              // no diario. Mismo patrón que PDF/gráficos: primera vez
              // con internet (la vista avisa), después caché runtime.
              'assets/csv-*.js',
            ],
            // W-M1: sin regla de Google Fonts: la app usa pila de fuentes
            // del sistema (src/styles.css) y la CSP (`font-src 'self'
            // data:` en index.html) bloquearía igualmente cualquier
            // fuente remota, así que la regla estaba muerta.
            runtimeCaching: [
              {
                // Dormir de verdad (ADR-0015): chunks de
                // empleados/cuentas fuera del precache (globIgnores).
                // Solo se piden con la llave encendida (o el nombre de
                // un vendedor en «Ventas en conflicto», o turnos
                // activos): CacheFirst con hash de contenido, igual
                // que los vendors bajo demanda, para que tras la
                // primera descarga funcionen sin internet.
                urlPattern:
                  /\/assets\/(EquipoView|TiendaAhoraView|TurnosEmpleadosView|PanelTurno|useEmpleadoStore|useEquipoStore|useTurnosStore|useAvisosStore|sesionEmpleado|empleados|revocacion|tiendaAhora|avisos)-[^/]+\.(js|css)$/,
                handler: 'CacheFirst',
                options: {
                  cacheName: 'empleados-dormidos',
                  expiration: {
                    maxEntries: 32,
                    maxAgeSeconds: 60 * 60 * 24 * 30,
                  },
                  cacheableResponse: { statuses: [0, 200] },
                },
              },
              {
                // Vendors bajo demanda: CacheFirst es seguro porque los
                // nombres llevan hash de contenido; al cambiar el código
                // cambia el nombre y la entrada vieja caduca sola
                // (maxEntries/maxAgeSeconds). Búsqueda, jsQR y QR van en
                // el precache; gráficos, Supabase, OTA y CSV, aquí
                // (fuera del precache web, ADR-0017 y SIMPLIFICAR 16).
                urlPattern: /\/assets\/(supabase-vendor|chart-vendor|ota|csv)-[^/]+\.js$/,

                handler: 'CacheFirst',
                options: {
                  cacheName: 'vendor-bajo-demanda',
                  expiration: {
                    maxEntries: 16,
                    maxAgeSeconds: 60 * 60 * 24 * 30,
                  },
                  cacheableResponse: { statuses: [0, 200] },
                },
              },
            ],
          },
        }),
      // ANALYZE=1 npm run build -> genera bundle-report.html con el arbol de tamanos
      process.env.ANALYZE === '1' &&
        visualizer({
          filename: 'bundle-report.html',
          template: 'treemap',
          gzipSize: true,
          brotliSize: true,
        }),
    ].filter(Boolean),
    build: {
      // W-P4: 'es2022', no 'es2020'. Con es2020 Rolldown transpilaba los
      // campos de clase (`x = 1`) con un helper `_defineProperty` y lo
      // deduplicaba dentro de chart-vendor (chart.js trae el mismo
      // helper): varios chunks de arranque lo importaban estático desde
      // ahí y sin chart-vendor la app ni montaba — el aviso de gráficos
      // («la primera vez necesita internet») nunca podía aparecer. Con
      // es2022 los campos de clase son nativos y chart-vendor solo lo
      // piden los componentes de gráficos (import dinámico). Seguro:
      // campos de clase desde Chrome 74 / Safari 14.1; la app corre en
      // WebView moderna (Capacitor 8).
      target: 'es2022',
      minify: 'terser',
      terserOptions: {
        compress: {
          drop_console: true,
          drop_debugger: true,
        },
      },
      // El bundler emite <link rel=modulepreload> para dependencias del
      // entry; el filtro evita que un vendor bajo demanda se cuele en
      // esos enlaces y se descargue en cada arranque.
      modulePreload: {
        resolveDependencies(_filename, deps) {
          return deps.filter(
            (d) =>
              !/(chart-vendor|supabase-vendor|jsqr-vendor|qr-vendor|search-vendor|ota-|csv-|EquipoView|TiendaAhoraView|TurnosEmpleadosView|PanelTurno|useEmpleadoStore|useEquipoStore|useTurnosStore|useAvisosStore|sesionEmpleado|empleados|revocacion|tiendaAhora|avisos)/.test(
                d
              )
          );
        },
      },
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('/vue/') || id.includes('/@vue/') || id.includes('/pinia/')) return 'vue-vendor';
              if (id.includes('chart.js')) return 'chart-vendor';
              if (id.includes('dexie')) return 'db-vendor';
              // Vendors con nombre estable para excluirlos del
              // precache (globIgnores) o cachearlos en runtime:
              // Supabase al sincronizar, jsQR/qrcode al escanear o
              // dibujar el QR de emparejamiento, MiniSearch en la
              // búsqueda global.
              if (id.includes('@supabase/')) return 'supabase-vendor';
              if (id.includes('jsqr')) return 'jsqr-vendor';
              if (id.includes('/qrcode/')) return 'qr-vendor';
              if (id.includes('minisearch')) return 'search-vendor';
            }
          },
        },
      },
    },
  };
});
