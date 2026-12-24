/**
 * Tests del lote B13 (A-M1..A-M10, accesibilidad mejoras).
 *
 * Mezcla de tests de comportamiento (scroll con movimiento reducido,
 * live region assertiva de errores) y de texto sobre el CSS y los
 * templates, el mismo patrón que tests/accesibilidad.test.js: sin
 * navegador real, se comprueba por el DOM montado (happy-dom) y por
 * el código leído como texto.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { toast } from 'vue-sonner';
import { ir, comportamientoScroll } from '../src/utils/navegacion';
import { toastMsg, anunciarErrorCritico } from '../src/utils/toast';
import { TOAST } from '../src/constants';

const RAIZ = resolve(__dirname, '..');
// Oleada 4: styles.css quedó en @import por sección; leerlo devuelve
// el CSS completo concatenado en el orden de la cascada.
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
        .map((n) => readFileSync(resolve(RAIZ, 'src/styles/' + n + '.css'), 'utf8'))
        .join('\n')
    : readFileSync(resolve(RAIZ, rel), 'utf8');
const styles = leer('src/styles.css');

// ============================================================
// A-M2: scroll con prefers-reduced-motion
// ============================================================
describe('A-M2 scroll con movimiento reducido', () => {
  const matchMediaOriginal = window.matchMedia;

  function mockMatchMedia(reduce) {
    window.matchMedia = vi.fn().mockImplementation((q) => ({
      matches: q === '(prefers-reduced-motion: reduce)' ? reduce : false,
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  }

  afterEach(() => {
    window.matchMedia = matchMediaOriginal;
    vi.useRealTimers();
  });

  it('con reduce: comportamientoScroll es auto; sin reduce: smooth', () => {
    mockMatchMedia(true);
    expect(comportamientoScroll()).toBe('auto');
    mockMatchMedia(false);
    expect(comportamientoScroll()).toBe('smooth');
  });

  it('ir() hace scrollIntoView con behavior auto cuando el sistema lo pide', () => {
    mockMatchMedia(true);
    vi.useFakeTimers();
    const scroll = vi.fn();
    const el = { scrollIntoView: scroll, classList: { add: vi.fn(), remove: vi.fn() } };
    vi.spyOn(document, 'getElementById').mockReturnValue(el);
    const router = { currentRoute: { value: { name: 'dashboard' } }, push: vi.fn() };
    ir(router, 'dashboard', 'algo');
    vi.advanceTimersByTime(400);
    expect(scroll).toHaveBeenCalledWith({ behavior: 'auto', block: 'center' });
    document.getElementById.mockRestore();
  });

  it('ir() sigue con smooth cuando no hay movimiento reducido', () => {
    mockMatchMedia(false);
    vi.useFakeTimers();
    const scroll = vi.fn();
    const el = { scrollIntoView: scroll, classList: { add: vi.fn(), remove: vi.fn() } };
    vi.spyOn(document, 'getElementById').mockReturnValue(el);
    const router = { currentRoute: { value: { name: 'dashboard' } }, push: vi.fn() };
    ir(router, 'dashboard', 'algo');
    vi.advanceTimersByTime(400);
    expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
    document.getElementById.mockRestore();
  });
});

// ============================================================
// A-M4: live region assertiva para errores críticos
// ============================================================
describe('A-M4 live region assertiva de errores', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="anuncios-errores" role="alert" aria-live="assertive"></div>';
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('anunciarErrorCritico escribe el mensaje en #anuncios-errores', () => {
    anunciarErrorCritico('Algo falló');
    vi.advanceTimersByTime(50);
    expect(document.getElementById('anuncios-errores').textContent).toBe('Algo falló');
  });

  it('con acción, anuncia la etiqueta y el atajo Alt+T', () => {
    anunciarErrorCritico('Sin conexión', 'Reintentar');
    vi.advanceTimersByTime(50);
    const texto = document.getElementById('anuncios-errores').textContent;
    expect(texto).toContain('Reintentar');
    expect(texto).toContain('Alt+T');
  });

  it('toastMsg de error escribe en la live region; el de éxito no', () => {
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    toastMsg('Algo falló', TOAST.BAD);
    vi.advanceTimersByTime(50);
    expect(document.getElementById('anuncios-errores').textContent).toBe('Algo falló');
    document.getElementById('anuncios-errores').textContent = '';
    toastMsg('Todo bien', TOAST.OK);
    vi.advanceTimersByTime(50);
    expect(document.getElementById('anuncios-errores').textContent).toBe('');
  });

  it('sin región montada no rompe (p. ej. tests sin App.vue)', () => {
    document.body.innerHTML = '';
    expect(() => anunciarErrorCritico('Algo falló')).not.toThrow();
    expect(() => toastMsg('Algo falló', TOAST.BAD)).not.toThrow();
  });
});

// ============================================================
// A-M1/A-M5/A-M7/A-M9/A-M10: reglas en styles.css
// ============================================================
describe('A-M1/A-M5/A-M7/A-M9/A-M10 reglas en styles.css', () => {
  it('A-M1: ningún font-size del CSS baja de 0,75 rem', () => {
    const tamanos = [...styles.matchAll(/font-size:\s*([\d.]+)rem/g)].map((m) => Number(m[1]));
    expect(tamanos.length).toBeGreaterThan(10);
    const menores = tamanos.filter((v) => v < 0.75);
    expect(menores).toEqual([]);
  });

  it('A-M5: existen las 4 clases de la escala tipográfica', () => {
    for (const [clase, tam] of [
      ['texto-08', '0.8rem'],
      ['texto-09', '0.9rem'],
      ['texto-10', '1rem'],
      ['texto-125', '1.25rem'],
    ]) {
      expect(styles).toMatch(new RegExp(`\\.${clase} \\{\\s*font-size: ${tam.replace('.', '\\.')};`));
    }
  });

  it('A-M7: .balance .lbl a 0,75 rem y sin opacity', () => {
    const bloque = styles.match(/\.balance \.lbl \{[^}]*\}/)[0];
    expect(bloque).toContain('font-size: 0.75rem');
    expect(bloque).not.toContain('opacity');
  });

  it('A-M9: chart-toggle y font-scale-btn con objetivo 46 px (var(--ctl-h), densidad 2026-12-24)', () => {
    expect(styles).toMatch(/\.chart-toggle button \{[^}]*min-height: var\(--ctl-h\)/s);
    expect(styles).toMatch(/\.font-scale-btn \{[^}]*min-height: var\(--ctl-h\)/s);
  });

  it('A-M10: body sin user-select none; solo elementos interactivos lo bloquean', () => {
    const body = styles.match(/body \{[^}]*\}/)[0];
    expect(body).not.toContain('user-select');
    expect(body).not.toContain('touch-callout');
    expect(styles).toMatch(/button,\s*summary,\s*\.bottom-nav \{[^}]*user-select: none/s);
  });

  it('A-M1: .stat-sub y .status-badge en el piso de 0,75 rem', () => {
    expect(styles).toMatch(/\.stat \.stat-sub \{[^}]*font-size: 0\.75rem/s);
    expect(styles).toMatch(/\.status-badge \{[^}]*font-size: 0\.75rem/s);
  });
});

// ============================================================
// A-M3/A-M6/A-M8: templates
// ============================================================
describe('A-M3/A-M6/A-M8 templates', () => {
  it('A-M3: sin colores hardcodeados #2196F3/#6b7280 en los iconos (salvo charts de canvas)', () => {
    // Los charts usan hex como datos de canvas (var() no vale ahí); el
    // resto de iconos usa tokens. PanelTurno/TurnosEmpleadosView están
    // desactivados y ReciboModal es de otro flujo en curso: fuera del lote.
    for (const rel of [
      'src/components/AppIcon.vue',
      'src/components/BottomNav.vue',
      'src/components/GastoForm.vue',
      'src/components/MermaAjuste.vue',
      'src/components/StatusPanel.vue',
      'src/views/CajaView.vue',
      'src/views/ClientesView.vue',
      'src/views/ComprasView.vue',
      'src/views/DashboardView.vue',
      'src/views/FiadosView.vue',
      'src/views/InventarioView.vue',
      'src/views/ResumenesView.vue',
      'src/views/VentasView.vue',
    ]) {
      const texto = leer(rel);
      expect(texto, rel).not.toContain('#2196F3');
      expect(texto, rel).not.toContain('#6b7280');
      expect(texto, rel).not.toContain('mutColor');
    }
    expect(leer('src/components/AppIcon.vue')).toContain("default: 'var(--pri-txt)'");
  });

  it('A-M6: botones A−/A+ con aria-label dinámico con el valor actual', () => {
    // Oleada 4: Mi tienda/Pantalla vive en AjustesTiendaPantalla.vue.
    const texto = leer('src/components/ajustes/AjustesTiendaPantalla.vue');
    expect(texto).toContain("aria-label=\"'Reducir tamaño de letra, actual ' + etiquetaEscala + '×'\"");
    expect(texto).toContain("aria-label=\"'Aumentar tamaño de letra, actual ' + etiquetaEscala + '×'\"");
    expect(texto).toContain('etiquetaEscala');
  });

  it('A-M8: sugerencias de Inventario sin role listbox/option (botones nativos)', () => {
    const texto = leer('src/views/InventarioView.vue');
    expect(texto).not.toContain('role="listbox"');
    expect(texto).not.toContain('role="option"');
    expect(texto).toContain('class="sugerencia"');
  });

  it('A-M4: App.vue monta la live region assertiva de errores', () => {
    const texto = leer('src/App.vue');
    expect(texto).toContain('id="anuncios-errores"');
    expect(texto).toContain('aria-live="assertive"');
    expect(texto).toContain('role="alert"');
  });

  it('A-M1: sin texto funcional por debajo de 0,75 rem en los archivos del lote', () => {
    for (const rel of [
      'src/App.vue',
      'src/components/AjustesModal.vue',
      'src/components/BackupPanel.vue',
      'src/components/GlobalSearch.vue',
      'src/components/StatusPanel.vue',
      'src/views/CajaView.vue',
      'src/views/InventarioView.vue',
      'src/views/ResumenesView.vue',
    ]) {
      const texto = leer(rel);
      const menores = [...texto.matchAll(/font-size:\s*0\.(?:55|65|68|7|72|74)rem/g)];
      expect(menores, rel).toEqual([]);
    }
  });
});
