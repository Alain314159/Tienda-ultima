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
            // REN-E1 (lote r9): chart-vendor YA NO va en el precache.
            // W-P4 (2) lo metió porque un helper diminuto (`__defProp`,
            // campos `#privados` de la clase de toasts) quedó dentro de
            // chart-vendor y varios chunks de arranque lo importaban
            // estático — sin él la app ni montaba. B6 lo resolvió de raíz
            // (target es2022: los campos de clase son nativos) y hoy
            // ningún chunk del arranque importa chart-vendor (verificado
            // con scripts/verificar-rendimiento-r9.mjs): solo lo piden
            // los gráficos, por import() dinámico. El aviso de
            // DashboardView («la primera vez necesita internet») cubre el
            // primer uso offline, y la regla runtimeCaching de abajo lo
            // cachea tras la primera descarga. El PDF (404 KB) no se pide
            // en el arranque, así que sigue fuera.
            // REN-P1 (lote r9): purify.es-* también sale del precache:
            // DOMPurify solo es alcanzable por el import() dinámico de
            // jsPDF para doc.html(), que la app no usa (grep en src/ =
            // 0): 31,83 KB muertos en cada primera instalación. Si algún
            // día se usara doc.html(), el import() lo trae de red y la
            // regla runtimeCaching lo cachea.
            // REN-P1 (valoración de schemas-*): schemas-* SE QUEDA en el
            // precache a propósito. Zod solo se importa dinámicamente al
            // guardar un producto, pero guardar es acción diaria y
            // guardarProducto NO tiene fallback si el import() falla
            // offline: sin precache, el primer guardado offline tras
            // instalar fallaría. 84,5 KB que sí se usan.
            // REND-96: ZXing (lector de códigos, 345 + 26 KB) también sale
            // del precache: solo se usa al escanear, con import() dinámico
            // en useEscanerCodigo.ts, y el escáner avisa si es la primera
            // vez sin internet (mismo patrón que gráficos/PDF). Después de
            // la primera vez queda en la caché 'vendor-bajo-demanda' de
            // abajo y funciona offline. qr-vendor/jsqr-vendor (QR de
            // emparejamiento) y schemas SÍ se quedan: son la vía sin
            // internet para emparejar y para guardar, sin fallback.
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
              'assets/jspdf.es.min-*.js',
              'assets/jspdf.plugin.autotable-*.js',
              'assets/html2canvas-*.js',
              'assets/canvg-vendor-*.js',
              'assets/supabase-vendor-*.js',
              'assets/purify.es-*.js',
              'assets/chart-vendor-*.js',
              'assets/zxing-vendor-*.js',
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
                // Vendors bajo demanda (P2-A + W-P4 + REN-E1/REN-P1): CacheFirst es seguro
                // porque los nombres llevan hash de contenido; al
                // cambiar el código cambia el nombre y la entrada vieja
                // caduca sola (maxEntries/maxAgeSeconds). W-P4: búsqueda,
                // jsQR y QR ya no están aquí: van en el precache. REN-E1:
                // los gráficos vuelven aquí (fuera del precache, ver
                // globIgnores); REN-P1: purify también, por si algún día
                // se usa doc.html().
                urlPattern:
                  /\/assets\/(jspdf\.es\.min|jspdf\.plugin\.autotable|html2canvas|canvg-vendor|supabase-vendor|purify\.es|chart-vendor)-[^/]+\.js$/,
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
              {
                // REND-96: ZXing (lector de códigos) fuera del precache
                // (ver globIgnores): solo se usa al escanear, con
                // import() dinámico. La primera vez necesita internet;
                // después queda en esta caché y funciona offline.
                // Auditoria #18: chunk con nombre estable zxing-vendor
                // (manualChunks) + hash de contenido; antes se excluian
                // dos hashes escritos a mano que dejaban de aplicar en
                // silencio al cambiar la libreria. StaleWhileRevalidate
                // refresca en segundo plano tras actualizar.
                urlPattern: /\/assets\/zxing-vendor-[^/]+\.js$/,
                handler: 'StaleWhileRevalidate',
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
              !/(jspdf|html2canvas|canvg-vendor|chart-vendor|supabase-vendor|jsqr-vendor|qr-vendor|search-vendor|zxing-vendor|EquipoView|TiendaAhoraView|TurnosEmpleadosView|PanelTurno|useEmpleadoStore|useEquipoStore|useTurnosStore|useAvisosStore|sesionEmpleado|empleados|revocacion|tiendaAhora|avisos)/.test(
                d
              )
          );
        },
      },
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              // REN-E1 / REN-E2 (lote r9): regla PREVIA y explícita para
              // los helpers compartidos de @babel/runtime (typeof,
              // defineProperty, toPrimitive, toPropertyKey,
              // asyncToGenerator, slicedToArray…). Los usan a la vez
              // canvg y jsPDF: sin regla propia, Rolldown los metía
              // dentro de canvg-vendor y el chunk de jsPDF los importaba
              // estático desde ahí — cada exportación a PDF descargaba
              // canvg entero (152 KB) solo por un helper de ~100 bytes.
              // Es el mismo patrón que REN-E1 pedía para chart-vendor
              // (allí el helper era __defProp; B6 lo resolvió con el
              // target es2022, pero la regla explícita evita que otro
              // helper compartido vuelva a caer dentro de un vendor).
              // Con su propio chunk diminuto ('babel-helpers') ningún
              // vendor arrastra a otro: canvg solo llega por el import()
              // dinámico del plugin SVG de jsPDF, que la app no usa.
              if (id.includes('@babel/runtime')) return 'babel-helpers';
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
              if (id.includes('@zxing/')) return 'zxing-vendor';
            }
          },
        },
      },
    },
  };
});
