/**
 * E2E del lote B13 (A-M1..A-M10) en Chromium real contra el preview del
 * build (`npm run preview`). Teclado de verdad, axe-core y medidas de
 * objetivos táctiles. Se corre con: `npx playwright test` (o
 * `npx playwright test tests/a11y-b13.spec.ts`).
 *
 * No toca la red ni Supabase: todo es UI local con la base vacía del
 * perfil fresco de Playwright.
 */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.beforeEach(async ({ page }) => {
  await page.goto('./#/dashboard', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('nav')).toBeVisible({ timeout: 15_000 });
});

test('teclado: foco visible y orden de tabulación hasta Ventas', async ({ page }) => {
  // Tabular: cada parada debe ser un elemento visible con anillo :focus-visible.
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    const foco = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        etiqueta: el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 30) || el.tagName,
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
        visible: r.width > 0 && r.height > 0,
      };
    });
    expect(foco, `Tab ${i + 1}: el foco cayó fuera de la app`).not.toBeNull();
    expect(foco!.visible).toBe(true);
    // Anillo :focus-visible de la app (3 px, styles.css): sin él, el
    // usuario de teclado no sabe dónde está.
    expect(foco!.outlineStyle).not.toBe('none');
    if (foco!.etiqueta === 'Ventas') break;
    if (i === 29) throw new Error('Ventas no apareció en los primeros 30 Tab');
  }
  // Enter sobre Ventas navega de verdad.
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/ventas/);
});

test('Ajustes Pantalla: aria-label dinámico de A−/A+', async ({ page }) => {
  await page.locator('nav button', { hasText: 'Más' }).click();
  await page.locator('.sheet button', { hasText: 'Ajustes' }).click();
  await expect(page.locator('.modal-box')).toBeVisible();
  await page.locator('.modal-box button[data-menu="pantalla"]').click();
  const menos = page.locator('.font-scale-btn', { hasText: 'A−' });
  const mas = page.locator('.font-scale-btn', { hasText: 'A+' });
  await expect(menos).toBeVisible();
  await expect(mas).toBeVisible();
  const antes = await mas.getAttribute('aria-label');
  expect(antes).toMatch(/^Aumentar tamaño de letra, actual [\d,]+×$/);
  expect(await menos.getAttribute('aria-label')).toMatch(/^Reducir tamaño de letra, actual [\d,]+×$/);
  await mas.click();
  const despues = await mas.getAttribute('aria-label');
  expect(despues).not.toBe(antes);
  expect(despues).toMatch(/^Aumentar tamaño de letra, actual [\d,]+×$/);
});

test('live region assertiva anuncia un error real (gasto sin concepto)', async ({ page }) => {
  await page.locator('nav button:has-text("Más")').click();
  await page.locator('.sheet button:has-text("Caja")').click();
  await expect(page).toHaveURL(/#\/caja/);
  await page.locator('button:has-text("Registrar gasto")').first().click();
  const enviar = page.locator('button.btn.warn:has-text("Registrar gasto")').last();
  await expect(enviar).toBeVisible();
  await enviar.click();
  // El error llega a la live region assertiva propia (A-M4), no solo al toast polite.
  await expect(page.locator('#anuncios-errores')).toHaveText(/Concepto obligatorio/);
  const attrs = await page.locator('#anuncios-errores').evaluate((el) => ({
    live: el.getAttribute('aria-live'),
    role: el.getAttribute('role'),
    clase: el.className,
  }));
  expect(attrs).toEqual({ live: 'assertive', role: 'alert', clase: 'sr-only' });
});

test('objetivos táctiles ~44 px (chart-toggle y font-scale-btn)', async ({ page }) => {
  // Gráficos en Resúmenes bajo demanda (2026-12-22).
  await page.goto('./#/resumenes', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Ver gráficos' }).click();
  const toggle = page.locator('.chart-toggle button').first();
  await expect(toggle).toBeVisible();
  const cajaToggle = await toggle.boundingBox();
  expect(cajaToggle!.height).toBeGreaterThanOrEqual(43);
  await page.locator('nav button', { hasText: 'Más' }).click();
  await page.locator('.sheet button', { hasText: 'Ajustes' }).click();
  await page.locator('.modal-box button[data-menu="pantalla"]').click();
  const fsb = page.locator('.font-scale-btn').first();
  await expect(fsb).toBeVisible();
  const cajaFsb = await fsb.boundingBox();
  expect(cajaFsb!.height).toBeGreaterThanOrEqual(43);
});

test('prefers-reduced-motion: scroll instantáneo a la sección', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reduce = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  expect(reduce).toBe(true);
  await page.goto('./#/caja?abrir=gasto', { waitUntil: 'domcontentloaded' });
  const destino = page.locator('#ref-gasto');
  await expect(destino).toBeVisible({ timeout: 15_000 });
  // El scroll se dispara en onMounted tras cargar datos (asíncrono): se
  // espera a que empiece (scrollY > 0). Con reduce el salto es
  // instantáneo (behavior auto, A-M2): la primera muestra distinta de
  // cero ya es la posición final, sin animación suave en curso.
  await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 10_000 }).toBeGreaterThan(0);
  const y1 = await page.evaluate(() => window.scrollY);
  await page.waitForTimeout(120);
  const y2 = await page.evaluate(() => window.scrollY);
  expect(y1).toBe(y2);
  // Y el destino queda centrado en el viewport (block: center).
  const pos = await destino.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { centro: r.top + r.height / 2, vh: window.innerHeight };
  });
  expect(Math.abs(pos.centro - pos.vh / 2)).toBeLessThan(pos.vh * 0.25);
});

test('axe: Dashboard sin violaciones', async ({ page }) => {
  // Axe debe medir el Dashboard ya cargado, no la pantalla de inicio:
  // mientras el splash está en el DOM su contenido queda fuera de los
  // landmarks (falso positivo "region" preexistente).
  await page.locator('.splash-screen').waitFor({ state: 'detached', timeout: 30_000 });
  const results = await new AxeBuilder({ page }).analyze();
  // Excluida "role-img-alt" por historial del lote; Inicio ya no tiene
  // gráficos (2026-12-22) y los canvas de Resúmenes llevan aria-label.
  const resto = results.violations.filter((v) => v.id !== 'role-img-alt');
  expect(resto).toEqual([]);
});

test('axe: Ajustes abierto sin violaciones', async ({ page }) => {
  await page.locator('.splash-screen').waitFor({ state: 'detached', timeout: 30_000 });
  await page.locator('nav button', { hasText: 'Más' }).click();
  await page.locator('.sheet button', { hasText: 'Ajustes' }).click();
  await expect(page.locator('.modal-box')).toBeVisible();
  const results = await new AxeBuilder({ page }).include('.modal-box').analyze();
  expect(results.violations).toEqual([]);
});
