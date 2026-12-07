import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { VitePWA } from 'vite-plugin-pwa';
import { checker } from 'vite-plugin-checker';
import { visualizer } from 'rollup-plugin-visualizer';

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
          includeAssets: [
            'favicon.ico',
            'apple-touch-icon.png',
            'icons/icon-192.png',
            'icons/icon-512.png',
            'icons/icon-maskable-512.png',
            'screenshots/inicio-540.png',
            'screenshots/ventas-540.png',
          ],
          manifest: {
            id: '/Tienda-ultima/',
            name: 'Tienda Pro',
            short_name: 'Tienda Pro',
            description:
              'Gestion de tienda con datos locales, contabilidad, sincronización en la nube y respaldo local',
            lang: 'es',
            dir: 'ltr',
            // W-P6: el color primario real de la app es #3b82f6 (antes #2196F3).
            theme_color: '#3b82f6',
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
            // P2-A: vendors bajo demanda FUERA del precache. Se descargan
            // la primera vez que se usan (PDF, gráficos, nube) y quedan en
            // la caché 'vendor-bajo-demanda' de abajo, así que después
            // funcionan offline. Antes el precache era de 2335,59 KiB
            // (56 entradas); sin estos 9 chunks baja a ~989 KiB: la primera
            // carga offline solo necesita lo diario (ventas, cobro,
            // inventario).
            // W-P4: tres de esos vendors SÍ van en el precache (búsqueda,
            // jsQR y QR): la búsqueda es de uso diario y pesa 18 KB, y el
            // QR es LA vía de emparejamiento sin internet — si no está en
            // caché la primera vez offline, dos teléfonos no se pueden
            // emparejar. Juntos suman ~282 KB. Gráficos (207 KB) y PDF
            // (404 KB) siguen fuera y avisan con el patrón del PDF («la
            // primera vez necesita internet», ver DashboardView y
            // ResumenesView).
            // W-P4 (2): el vendor de gráficos TAMBIÉN va en el precache,
            // medido: un helper diminuto de Rolldown (`__defProp`, para
            // los campos `#privados` de la clase de toasts) quedó dentro
            // de chart-vendor y varios chunks de arranque lo importan
            // estático desde ahí — sin chart-vendor la app ni monta (el
            // `import()` del gráfico nunca llega a fallar con aviso). Con
            // él precacheado la primera carga offline arranca; el aviso
            // queda como respaldo si la caché falla. El PDF (404 KB) no
            // se pide en el arranque, así que sigue fuera.
            globIgnores: [
              'assets/jspdf.es.min-*.js',
              'assets/jspdf.plugin.autotable-*.js',
              'assets/html2canvas-*.js',
              'assets/canvg-vendor-*.js',
              'assets/supabase-vendor-*.js',
            ],
            // W-M1: sin regla de Google Fonts: la app usa pila de fuentes
            // del sistema (src/styles.css) y la CSP (`font-src 'self'
            // data:` en index.html) bloquearía igualmente cualquier
            // fuente remota, así que la regla estaba muerta.
            runtimeCaching: [
              {
                // Vendors bajo demanda (P2-A + W-P4): CacheFirst es seguro
                // porque los nombres llevan hash de contenido; al
                // cambiar el código cambia el nombre y la entrada vieja
                // caduca sola (maxEntries/maxAgeSeconds). W-P4: búsqueda,
                // jsQR, QR y gráficos ya no están aquí: van en el precache.
                urlPattern:
                  /\/assets\/(jspdf\.es\.min|jspdf\.plugin\.autotable|html2canvas|canvg-vendor|supabase-vendor)-[^/]+\.js$/,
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
      // El bundler emite <link rel=modulepreload> para dependencias del entry.
      // P2-A: el filtro evita que un vendor bajo demanda se cuele en esos
      // enlaces (antes, con la regla jspdf en manualChunks, el helper
      // __vite__preload vivía en pdf-vendor y el entry lo importaba
      // estático: 435 KB en cada arranque; ver manualChunks).
      modulePreload: {
        resolveDependencies(_filename, deps) {
          return deps.filter(
            (d) =>
              !/(jspdf|html2canvas|canvg-vendor|chart-vendor|supabase-vendor|jsqr-vendor|qr-vendor|search-vendor)/.test(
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
              // P2-A: SIN regla para jspdf a propósito. Con
              // `id.includes('jspdf') → 'pdf-vendor'`, Rolldown metía
              // el helper virtual \0vite/preload-helper.js dentro de
              // pdf-vendor y el entry lo importaba estáticamente:
              // jsPDF entero (435 KB) se descargaba en cada arranque
              // solo por ese helper de ~3 KB (manualChunks no lo mueve;
              // comprobado en P2-A). Sin la regla, jspdf queda en sus
              // chunks propios (jspdf.es.min-*.js +
              // jspdf.plugin.autotable-*.js) y el helper en su chunk
              // diminuto preload-helper-*.js. Ambos chunks de jspdf
              // siguen fuera del precache (ver globIgnores).
              if (id.includes('dexie')) return 'db-vendor';
              // P2-A: vendors bajo demanda, con nombre estable para
              // poder excluirlos del precache (globIgnores) y
              // cachearlos en runtime. Solo se descargan al usarlos:
              // Supabase al sincronizar, canvg/html2canvas solo si
              // jsPDF renderiza SVG/HTML (hoy nunca: ver pdf.ts),
              // jsQR/qrcode al escanear o dibujar un QR, MiniSearch
              // al abrir la búsqueda global.
              if (id.includes('@supabase/')) return 'supabase-vendor';
              if (id.includes('canvg')) return 'canvg-vendor';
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
