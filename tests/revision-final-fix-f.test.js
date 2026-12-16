/**
 * Tests del lote FIX-F de la revisión final (Capacitor/misc + resto R3):
 * - R5 P2: icono y splash en verde de marca #15803d (sin azul).
 * - R5 P5: sección GitHub del panel deshabilitada sin token (sin error
 *   rojo ni botón muerto).
 * - R5 P6: viewport-fit=cover y theme-color verde (meta + manifiesto).
 * - R5 P7: App.vue ya no usa useOnline (solo el servicio de
 *   conectividad, que usa Network en nativo).
 * - R5 M2: CSP con los hosts que la app usa (GitHub + OTA Pages).
 * - R3 resto: sin restos de #3b82f6 en el CSS vivo; splash web en verde;
 *   base de 16 px; pista visual del swipe en Favoritos.
 * - functional.spec.mjs:357: sin «Actualizar cuadre» (botón muerto).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';

// Oleada 4: styles.css quedó en @import por sección (ver accesibilidad-b13).
const leer = (rel) =>
  rel === 'src/styles.css'
    ? [
        'base',
        'tarjetas',
        'listas-nav',
        'avisos-filas',
        'ventas-inventario',
        'cuadre-animaciones',
        'historial-stock',
        'onboarding-paneles',
        'utilidades',
      ]
        .map((n) => readFileSync('src/styles/' + n + '.css', 'utf8'))
        .join('\n')
    : readFileSync(rel, 'utf8');

describe('FIX-F R5 P6/M2: index.html', () => {
  it('viewport con viewport-fit=cover y theme-color verde de marca', () => {
    const html = leer('index.html');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('content="#15803d"');
    expect(html).not.toContain('#3b82f6');
  });

  it('CSP: connect-src con GitHub y OTA Pages, sin hosts de más', () => {
    const html = leer('index.html');
    expect(html).toContain('https://api.github.com');
    expect(html).toContain('https://tienda-pro-ota.pages.dev');
    expect(html).toContain('wss://*.supabase.co');
    expect(html).toContain('https://accounts.google.com');
    expect(html).not.toContain('api.capgo.app');
    expect(html).not.toContain('*.pages.dev');
  });
});

describe('FIX-F R5 P6: manifiesto PWA', () => {
  it('theme_color verde de marca', () => {
    const config = leer('vite.config.ts');
    expect(config).toContain("theme_color: '#15803d'");
    expect(config).not.toContain("theme_color: '#3b82f6'");
  });
});

describe('FIX-F R5 P5: sección GitHub del panel', () => {
  it('sin token la sección se deshabilita con mensaje, sin error rojo', () => {
    const panel = leer('src/components/StatusPanel.vue');
    expect(panel).toContain('ghDisponible');
    expect(panel).toContain('no está disponible en esta compilación');
    expect(panel).toContain('v-if="ghDisponible"');
    expect(panel).not.toContain('Token de GitHub no configurado');
  });
});

describe('FIX-F R5 P7: App.vue sin useOnline', () => {
  it('App.vue usa el servicio de conectividad; useOnline solo vive ahí (rama web)', () => {
    const app = leer('src/App.vue');
    // El comentario de App.vue menciona `useOnline` por nombre; lo que
    // no debe haber es uso: ni import ni llamada (sí usa otros
    // composables de VueUse: useTitle, watchDebounced).
    expect(app).not.toMatch(/useOnline\s*\(/);
    expect(app).not.toMatch(/import[^;]*useOnline/);
    expect(app).toContain("from './services/conectividad'");
    const servicio = leer('src/services/conectividad.ts');
    expect(servicio).toContain('useOnline');
    expect(servicio).toContain('Network.getStatus()');
  });
});

describe('FIX-F R3 resto: CSS vivo sin azul viejo', () => {
  it('sin #3b82f6 fuera de comentarios; splash web en verde', () => {
    const css = leer('src/styles.css');
    const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(sinComentarios).not.toContain('#3b82f6');
    expect(sinComentarios).not.toContain('59, 130, 246');
    // Los tintes translúcidos del primario usan el RGB de --pri (#2f6fed).
    expect(sinComentarios).toContain('rgba(47, 111, 237,');
    expect(css).toContain('linear-gradient(135deg, #15803d 0%, #166534 100%)');
  });

  it('base de 16 px y variables de contraste de FIX-C intactas', () => {
    const css = leer('src/styles.css');
    expect(css).toContain('font-size: calc(16px * var(--font-scale))');
    expect(css).toContain('--pri: #2f6fed;');
    expect(css).toContain('--mut-2: #5b6b7f;');
  });

  it('Favoritos tiene pista visual del desplazamiento horizontal', () => {
    const ventas = leer('src/views/VentasView.vue');
    expect(ventas).toContain('data-sin-swipe');
    // Oleada 4: el mask era un style= y ahora vive en utilidades.css.
    expect(leer('src/styles.css')).toContain('mask-image: linear-gradient(to right');
  });
});

describe('FIX-F R5 P2: icono y splash en verde', () => {
  it('existen los archivos generados', () => {
    for (const rel of [
      'public/icons/icon-512.png',
      'public/icons/icon-192.png',
      'public/icons/icon-maskable-512.png',
      'android/app/src/main/res/drawable-port-xxxhdpi/splash.png',
      'android/app/src/main/res/drawable-land-xxxhdpi/splash.png',
      'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png',
      'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png',
    ]) {
      expect(existsSync(rel), rel).toBe(true);
    }
  });
});

describe('FIX-F functional.spec: sin botón muerto', () => {
  it('el spec ya no clica «Actualizar cuadre» y espera el cuadre', () => {
    const spec = leer('tests/functional.spec.mjs');
    // El comentario que explica el cambio puede nombrar el botón; lo
    // que no debe haber es el selector que lo clicaba.
    expect(spec).not.toContain('has-text("Actualizar cuadre")');
    expect(spec).toContain("waitForSelector('text=Ganancia bruta'");
  });

  it('ningún spec clica el botón muerto «Actualizar cuadre»', () => {
    // El guardián solo cubría functional.spec.mjs y stress.spec.mjs
    // quedó clicándolo: el E2E Matrix programado murió por timeout de
    // locator (run 49436684995, 2026-12-14). lote-r2 y e2e-r9 tenían
    // el mismo clic muerto vía getByRole.
    for (const rel of ['tests/stress.spec.mjs', 'tests/e2e/lote-r2.spec.ts', 'tests/e2e-r9.spec.ts']) {
      const spec = leer(rel);
      expect(spec, rel).not.toContain('has-text("Actualizar cuadre")');
      expect(spec, rel).not.toContain("name: 'Actualizar cuadre'");
    }
    expect(leer('tests/stress.spec.mjs')).toContain("waitForSelector('text=Ganancia bruta'");
  });
});
