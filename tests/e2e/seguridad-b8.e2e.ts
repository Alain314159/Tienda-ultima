/**
 * Pruebas E2E del lote B8 (Seguridad) en Chromium real contra el preview.
 *
 * - SEG-E1: el regreso con `?code=` no rompe la app (el intercambio PKCE
 *   en sí se prueba con supabase-js real + msw en tests/nube-pkce-msw.test.js;
 *   el deep link `tiendapro://auth` es de Capacitor y no existe en el
 *   navegador de escritorio, así que aquí se verifica que la URL de regreso
 *   no tumbe la SPA ni deje el código en la consola).
 * - SEG-P1: el aviso de compartir el código solo por un canal de confianza
 *   se ve en las fases 'sala' (creador) y 'unirse' de Compartir por WiFi.
 * - SEG-P2: la CSP nueva está en el HTML compilado y en el meta de la
 *   página, y navegar por la app no produce ninguna violación CSP en consola.
 * - SEG-P3: el bloqueo del respaldo persiste en localStorage entre recargas
 *   y la app arranca bien con el bloqueo activo.
 * - Rendimiento: se miden LCP/CLS/INP reales con web-vitals y se registran.
 * - Accesibilidad: se corre axe sobre la vista principal y se REGISTRAN las
 *   violaciones (sin afirmar: los arreglos son del lote B11–B13).
 *
 * Se corre con: `npm run preview` en otra terminal y
 * `npx playwright test` (o `BASE_URL=... npx playwright test`).
 */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const WEB_VITALS_IIFE = fileURLToPath(
  new URL('../../node_modules/web-vitals/dist/web-vitals.iife.js', import.meta.url)
);

test.describe('B8 — Seguridad en el navegador', () => {
  test('SEG-P2: la CSP nueva está en el build y no hay violaciones al navegar', async ({ page }) => {
    // El HTML compilado lleva la CSP nueva (como la verificó la revisión
    // para la CSP anterior: tiene que llegar al APK/PWA).
    const html = readFileSync('dist/index.html', 'utf8');
    expect(html).toContain("style-src 'self'; style-src-attr 'none'");
    expect(html).toContain("connect-src 'self' wss://*.supabase.co https://*.supabase.co");
    // Sin upgrade-insecure-requests en la CSP: se quitó el 2026-12-07 a
    // propósito (rompía el preview http de E2E; ver index.html). Se
    // mira el contenido del meta, no todo el HTML: el comentario de
    // index.html menciona la directiva al explicar por qué no está.
    const cspBuild = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)?.[1] ?? '';
    expect(cspBuild).not.toContain('upgrade-insecure-requests');
    expect(html).not.toContain("style-src 'self' 'unsafe-inline'");
    expect(html).not.toContain("connect-src 'self' ws: wss:");

    const violaciones: string[] = [];
    const erroresPagina: string[] = [];
    page.on('console', (msg) => {
      if (/Content Security Policy|violated|violación/i.test(msg.text())) violaciones.push(msg.text());
    });
    page.on('pageerror', (err) => erroresPagina.push(err.message));

    await page.goto('./');
    await expect(page.locator('#app')).not.toBeEmpty();
    // El meta CSP de la página es el mismo que el del build.
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    expect(csp).toContain("style-src-attr 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('upgrade-insecure-requests');

    // Oleada 4: sin unsafe-inline, los :style calculados de Vue (CSSOM)
    // y las clases utilitarias que sustituyeron a los style= estáticos
    // se siguen aplicando. El icono de la nav lleva width/height por
    // :style; si style-src-attr 'none' lo bloqueara, no habría estilo.
    const estiloIcono = await page.evaluate(() => {
      const icono = document.querySelector('nav svg, nav [style]');
      return icono ? getComputedStyle(icono).width : null;
    });
    expect(estiloIcono).not.toBeNull();
    expect(estiloIcono).not.toBe('auto');

    // Navegar por las vistas principales: cualquier violación CSP saldría aquí.
    for (const vista of ['Inventario', 'Ventas', 'Fiados', 'Más']) {
      await page.click(`nav button:has-text("${vista}")`, { timeout: 10_000 });
      await page.waitForTimeout(500);
    }
    expect(violaciones).toEqual([]);
    expect(erroresPagina).toEqual([]);
  });

  test('SEG-E1: la URL de regreso con ?code= no rompe la app', async ({ page }) => {
    const erroresPagina: string[] = [];
    const consolaErrores: string[] = [];
    page.on('pageerror', (err) => erroresPagina.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consolaErrores.push(msg.text());
    });
    // El deep link real (tiendapro://auth?code=...) lo atiende Capacitor;
    // en el navegador se comprueba que la misma URL como query de la SPA
    // no tumbe la app ni escriba el código en la consola.
    await page.goto('./?code=CODIGO-DE-PRUEBA-123&state=estado-de-prueba');
    await expect(page.locator('#app')).not.toBeEmpty();
    await page.waitForTimeout(1500);
    expect(erroresPagina).toEqual([]);
    expect(consolaErrores.filter((t) => t.includes('CODIGO-DE-PRUEBA-123'))).toEqual([]);
  });

  test('SEG-P1: el aviso de canal inseguro se ve al crear la sala y al unirse', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('#app')).not.toBeEmpty();
    // Dormir superficie (2026-12-22): el WiFi vive dentro de «Nube y
    // sincronización», que se abre desde el indicador de la cabecera.
    await page.click('.sync-ind', { timeout: 10_000 });
    await page.click('button:has-text("Compartir por WiFi")', { timeout: 10_000 });

    // Creador: fase 'sala' con el código y el aviso.
    await page.click('button:has-text("Este teléfono crea el enlace")', { timeout: 10_000 });
    await expect(page.locator('text=Código de la sala')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('text=mejor usa el código QR de abajo')).toBeVisible();
    await page.click('button[aria-label="Cerrar"]', { timeout: 10_000 });

    // Quien se une: fase 'unirse' con su aviso.
    await page.click('.sync-ind', { timeout: 10_000 });
    await page.click('button:has-text("Compartir por WiFi")', { timeout: 10_000 });
    await page.click('button:has-text("Este teléfono se une")', { timeout: 10_000 });
    await expect(page.locator('text=mejor escanea el código QR')).toBeVisible({ timeout: 10_000 });
  });

  test('SEG-P3: el bloqueo del respaldo persiste entre recargas', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('#app')).not.toBeEmpty();
    // Simula 5 contraseñas fallidas (lo que guarda registrarClaveFallida).
    await page.evaluate(() => {
      localStorage.setItem(
        'tp_clave_respaldo_bloqueo',
        JSON.stringify({ fallos: 5, bloqueoHasta: Date.now() + 60_000 })
      );
    });
    await page.reload();
    await expect(page.locator('#app')).not.toBeEmpty();
    const guardado = await page.evaluate(() => localStorage.getItem('tp_clave_respaldo_bloqueo'));
    expect(JSON.parse(guardado ?? '{}').fallos).toBe(5);
    // La app arranca bien con el bloqueo activo: no hay error de página.
    const errores: string[] = [];
    page.on('pageerror', (err) => errores.push(err.message));
    await page.reload();
    await expect(page.locator('#app')).not.toBeEmpty();
    expect(errores).toEqual([]);
    await page.evaluate(() => localStorage.removeItem('tp_clave_respaldo_bloqueo'));
  });

  test('rendimiento: web-vitals reales (LCP/CLS/INP) en la vista principal', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('#app')).not.toBeEmpty();
    // La CSP es `script-src 'self'` sin inline: `addScriptTag({ path })`
    // inyecta el contenido como script en línea y la CSP lo bloquea (eso
    // mismo demuestra que la CSP funciona). Se sirve el IIFE como script
    // externo de mismo origen con una ruta interceptada, que sí permite.
    await page.route('**/web-vitals.iife.js', (route) =>
      route.fulfill({ path: WEB_VITALS_IIFE, contentType: 'application/javascript' })
    );
    await page.addScriptTag({ url: new URL('web-vitals.iife.js', page.url()).toString() });
    await page.evaluate(() => {
      type ObservadorVital = (cb: (m: { value: number }) => void) => void;
      const wv = (
        window as unknown as { webVitals: { onLCP: ObservadorVital; onCLS: ObservadorVital; onINP: ObservadorVital } }
      ).webVitals;
      const store = ((window as unknown as { __vitals: Record<string, number> }).__vitals ??= {});
      wv.onLCP((m) => {
        store.LCP = m.value;
      });
      wv.onCLS((m) => {
        store.CLS = m.value;
      });
      wv.onINP((m) => {
        store.INP = m.value;
      });
    });
    // Una interacción para que haya INP que medir.
    await page.click('nav button:has-text("Inventario")', { timeout: 10_000 });
    await page.waitForTimeout(2000);
    const vitals = await page.evaluate(
      () => (window as unknown as { __vitals?: Record<string, number> }).__vitals ?? {}
    );
    console.log(`[web-vitals] LCP=${vitals.LCP} ms CLS=${vitals.CLS} INP=${vitals.INP} ms`);
    expect(typeof vitals.LCP).toBe('number');
    // Umbral laxo (15 s): en esta VM el LCP real ronda 10 s con la máquina
    // cargada (varias suites en paralelo); lo que se registra es la medida
    // para comparar entre pasadas, no un presupuesto de producción.
    expect(vitals.LCP).toBeLessThan(15000);
  });

  test('accesibilidad: axe sobre la vista principal (solo se registra)', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('#app')).not.toBeEmpty();
    const results = await new AxeBuilder({ page }).analyze();
    console.log(
      `[axe] violaciones: ${results.violations.length} ` +
        results.violations.map((v) => `${v.id}(${v.impact})`).join(', ')
    );
    // Sin afirmar: los arreglos de accesibilidad son del lote B11–B13.
    // Esta corrida deja la línea base para cuando ese lote los corrija.
  });
});
