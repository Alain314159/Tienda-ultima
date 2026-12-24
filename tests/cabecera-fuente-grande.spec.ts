/**
 * Cabecera superior con fuente grande en Chromium real (oleada
 * restantes 2026-12-24, zona D): a 390 px y escala 1x/1,5x/2x nada
 * desborda, no se pierde búsqueda/Claro/Ajustes, el chip de sync ni
 * el selector de tienda (se siembran dos tiendas para que exista), y
 * cada objetivo mide al menos 44 px de alto.
 *
 * La escala se aplica como la aplica la app: la variable
 * --font-scale en <html> (App.vue la fija desde cfg.fontScale).
 * Se corre con el preview levantado: `npx playwright test
 * tests/cabecera-fuente-grande.spec.ts`.
 */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'tiendaPro:registroTiendas',
      JSON.stringify({
        version: 1,
        activaId: 'principal',
        tiendas: [
          {
            id: 'principal',
            nombre: 'Tienda Pro',
            dbNombre: 'TiendaProDB',
            rol: 'independiente',
            creadaEn: '2026-12-24T00:00:00.000Z',
          },
          {
            id: 'segunda',
            nombre: 'Sucursal del parque',
            dbNombre: 'TiendaProDB-segunda',
            rol: 'independiente',
            creadaEn: '2026-12-24T00:00:00.000Z',
          },
        ],
      })
    );
  });
  await page.goto('./#/dashboard', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('header.header')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-accion="selector-tiendas"]')).toBeVisible({ timeout: 20_000 });
});

for (const escala of [1, 1.5, 2]) {
  test(`cabecera a ${escala}x en 390 px: sin desborde y objetivos >= 44 px`, async ({ page }) => {
    await page.evaluate((e) => {
      document.documentElement.style.setProperty('--font-scale', String(e));
    }, escala);
    // Un frame para que el layout se asiente con la nueva escala.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const medida = await page.evaluate(() => {
      const cabecera = document.querySelector('header.header') as HTMLElement;
      const botones = [...cabecera.querySelectorAll('button')].map((b) => {
        const r = b.getBoundingClientRect();
        return {
          etiqueta: b.getAttribute('aria-label') || b.textContent?.trim() || '',
          texto: b.textContent?.trim() || '',
          left: r.left,
          right: r.right,
          width: r.width,
          height: r.height,
        };
      });
      const r = cabecera.getBoundingClientRect();
      return { botones, cabecera: { left: r.left, right: r.right, height: r.height }, ancho: window.innerWidth };
    });

    // La cabecera entera dentro de la pantalla.
    expect(medida.cabecera.left).toBeGreaterThanOrEqual(0);
    expect(medida.cabecera.right).toBeLessThanOrEqual(medida.ancho + 1);
    // No tapa media pantalla ni a 2x.
    expect(medida.cabecera.height).toBeLessThan(280);

    // Nada se pierde: selector, sync con texto, búsqueda, tema, ajustes.
    const etiquetas = medida.botones.map((b) => b.etiqueta);
    expect(etiquetas.some((e) => e.startsWith('Tienda activa:'))).toBe(true);
    expect(etiquetas.some((e) => e.startsWith('Sincronización:'))).toBe(true);
    expect(etiquetas).toContain('Buscar');
    expect(etiquetas.some((e) => e.startsWith('Claro') || e.startsWith('Oscuro'))).toBe(true);
    expect(etiquetas).toContain('Ajustes');
    // Las etiquetas visibles siguen visibles (no solo el aria-label).
    const textos = medida.botones.map((b) => b.texto).join(' | ');
    expect(textos).toMatch(/Claro|Oscuro/);
    expect(textos).toContain('Ajustes');

    for (const b of medida.botones) {
      expect(b.left, b.etiqueta).toBeGreaterThanOrEqual(0);
      expect(b.right, b.etiqueta).toBeLessThanOrEqual(medida.ancho + 1);
      expect(b.height, b.etiqueta).toBeGreaterThanOrEqual(44);
      expect(b.width, b.etiqueta).toBeGreaterThanOrEqual(44);
    }
  });
}

for (const ancho of [319, 300]) {
  test(`cabecera a ${ancho} px: etiquetas sin desborde (scrollWidth)`, async ({ page }) => {
    await page.setViewportSize({ width: ancho, height: 700 });
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--font-scale', '2');
    });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    // Layout asentado (contenido async de Inicio) antes de medir.
    await page.waitForTimeout(400);

    const medida = await page.evaluate(() => {
      const cabecera = document.querySelector('header.header') as HTMLElement;
      const botones = [...cabecera.querySelectorAll('button')].map((b) => {
        const r = b.getBoundingClientRect();
        return {
          etiqueta: b.getAttribute('aria-label') || b.textContent?.trim() || '',
          texto: b.textContent?.trim() || '',
          left: r.left,
          right: r.right,
          width: r.width,
          height: r.height,
          scrollWidth: b.scrollWidth,
          clientWidth: b.clientWidth,
        };
      });
      const desbordan = [...document.querySelectorAll('*')]
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { el, r };
        })
        .filter(({ r }) => r.right > window.innerWidth + 1 && r.width > 0)
        .slice(0, 15)
        .map(
          ({ el, r }) =>
            `${el.tagName}.${String(el.className || '').slice(0, 60)} [${Math.round(r.left)},${Math.round(r.right)}] ${(el.textContent || '').trim().slice(0, 50)}`
        );
      return {
        botones,
        desbordan,
        ancho: window.innerWidth,
        scrollWidthDoc: document.documentElement.scrollWidth,
        scrollWidthCabecera: cabecera.scrollWidth,
        clientWidthCabecera: cabecera.clientWidth,
      };
    });

    // Ni la página ni la cabecera desbordan en horizontal.
    expect(medida.scrollWidthDoc, medida.desbordan.join(' ; ')).toBeLessThanOrEqual(medida.ancho + 1);
    expect(medida.scrollWidthCabecera).toBeLessThanOrEqual(medida.clientWidthCabecera + 1);
    const textos = medida.botones.map((b) => b.texto).join(' | ');
    expect(textos).toContain('Buscar');
    expect(textos).toMatch(/Claro|Oscuro/);
    expect(textos).toContain('Ajustes');
    for (const b of medida.botones) {
      expect(b.left, b.etiqueta).toBeGreaterThanOrEqual(0);
      expect(b.right, b.etiqueta).toBeLessThanOrEqual(medida.ancho + 1);
      // La etiqueta cabe dentro de su botón: no se corta ni desborda.
      expect(b.scrollWidth, b.etiqueta).toBeLessThanOrEqual(b.clientWidth + 1);
      expect(b.height, b.etiqueta).toBeGreaterThanOrEqual(44);
      expect(b.width, b.etiqueta).toBeGreaterThanOrEqual(44);
    }
  });
}
