import 'dotenv/config';
import { chromium, firefox, webkit } from 'playwright-core';

const BASE_URL = process.env.BASE_URL || 'https://alain314159.github.io/Tienda-ultima/';
const CHROMIUM_PATH = process.env.CHROMIUM_PATH;
const BROWSER = process.env.BROWSER || 'chromium';
const ENGINES = { chromium, firefox, webkit };

const errors = [];
const warnings = [];
const logs = [];
const acciones = [];

const grabar = (nombre) => {
  acciones.push({ nombre, ts: new Date().toISOString() });
  console.log('▶️  ' + nombre);
};

const esperar = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  console.log('═══════════════════════════════════════════');
  console.log(' SMOKE TEST - Tienda Pro');
  console.log(' URL: ' + BASE_URL);
  console.log('═══════════════════════════════════════════\n');

  // Multi-navegador: BROWSER=chromium|firefox|webkit (executablePath solo
  // si viene en env: los binarios de playwright-core instalados por CI se
  // autodetectan, CHROMIUM_PATH se mantiene para compatibilidad local)
  const engine = ENGINES[BROWSER] || chromium;
  const browser = await engine.launch({
    ...(CHROMIUM_PATH && BROWSER === 'chromium' ? { executablePath: CHROMIUM_PATH } : {}),
    headless: true,
    ...(BROWSER === 'chromium' ? { args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] } : {})
  });

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }
  });

  const page = await context.newPage();

  page.on('console', msg => {
    const log = { type: msg.type(), text: msg.text() };
    logs.push(log);
    if (msg.type() === 'error') {
      errors.push({ tipo: 'console.error', texto: msg.text() });
      console.log('  ❌ console.error: ' + msg.text());
    } else if (msg.type() === 'warning') {
      warnings.push({ tipo: 'console.warn', texto: msg.text() });
    }
  });

  page.on('pageerror', err => {
    errors.push({ tipo: 'pageerror', texto: err.message });
    console.log('  ❌ pageerror: ' + err.message);
  });

  page.on('requestfailed', req => {
    const url = req.url();
    if (url.includes('chrome-extension') || url.includes('devtools')) return;
    errors.push({ tipo: 'request-failed', texto: url });
    console.log('  ❌ request failed: ' + url);
  });

  page.on('response', res => {
    if (res.status() >= 400 && !res.url().includes('favicon')) {
      errors.push({ tipo: 'http-' + res.status(), texto: res.url() });
      console.log('  ⚠️  HTTP ' + res.status() + ': ' + res.url());
    }
  });

  try {
    grabar('Cargar pagina principal');
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await esperar(3000);

    grabar('Verificar app montada');
    const htmlApp = await page.content();
    if (htmlApp.length < 500) throw new Error('Contenido muy corto');
    console.log('  ✅ App montada (' + htmlApp.length + ' bytes)');

    grabar('Verificar header');
    const header = await page.$('.header');
    console.log(header ? '  ✅ Header visible' : '  ⚠️  Header no visible');

    grabar('Navegar a Ventas');
    await page.click('nav button:has-text("Ventas")');
    await esperar(800);
    console.log('  ✅ Seccion Ventas');

    // Oleada 1: la barra es Inicio/Ventas/Fiados/Inventario/Más;
    // Compras vive primera en la hoja Más.
    grabar('Navegar a Fiados');
    await page.click('nav button:has-text("Fiados")');
    await esperar(800);
    console.log('  ✅ Seccion Fiados');

    grabar('Navegar a Compras desde Mas');
    await page.click('nav button:has-text("Más")');
    await esperar(700);
    await page.click('.sheet button:has-text("Compras")');
    await esperar(800);
    console.log('  ✅ Seccion Compras');

    grabar('Navegar a Inventario');
    await page.click('nav button:has-text("Inventario")');
    await esperar(800);
    console.log('  ✅ Seccion Inventario');

    grabar('Abrir menu Mas');
    const masBtn = await page.$('nav button:has-text("Más")') || await page.$('nav button:has-text("Mas")');
    if (masBtn) {
      await masBtn.click();
      await esperar(800);
      const sheet = await page.$('.sheet');
      console.log(sheet ? '  ✅ Menu Mas abierto' : '  ⚠️  Menu no abrio');

      // HITO 3: Gastos y Socios viven en Caja; Reportes desapareció.
      // ADR-0015: Turnos y empleados ya no es sección (cuentas
      // desactivadas); el smoke navega a Caja y Resúmenes.
      for (const [sec, nombre] of [['caja', 'Caja'], ['resumenes', 'Resúmenes']]) {
        grabar('Navegar a ' + sec + ' desde sheet');
        if (!(await page.$('.sheet'))) { await masBtn.click(); await esperar(600); }
        const btn = await page.$('.sheet button:has-text("' + nombre + '")');
        if (btn) {
          await btn.click();
          await esperar(1200);
          console.log('  ✅ Seccion ' + sec);
        } else {
          console.log('  ⚠️  Boton ' + sec + ' no encontrado');
        }
      }
    } else {
      console.log('  ⚠️  Boton Mas no encontrado');
    }

    grabar('Abrir Ajustes desde Más (cabecera mínima 7.12.1)');
    await page.click('nav button:has-text("Más")');
    await esperar(600);
    const btnAjustes = await page.$('.sheet button:has-text("Ajustes")');
    if (btnAjustes) {
      await btnAjustes.click();
      await esperar(1000);
      const modal = await page.$('.modal-box');
      console.log(modal ? '  ✅ Modal Ajustes abierto' : '  ⚠️  Modal no aparecio');
      // Cerrar con el boton "Cerrar" del modal (no Escape)
      const btnCerrar = await page.$('.modal-box button:has-text("Cerrar")');
      if (btnCerrar) {
        await btnCerrar.click();
        await esperar(600);
        console.log('  ✅ Modal cerrado');
      }
    }

    grabar('Ir a Inicio');
    await page.click('nav button:has-text("Inicio")');
    await esperar(1500);
    console.log('  ✅ Seccion Inicio');

    grabar('Verificar grafico');
    // REND-96: el gráfico monta perezoso al entrar en vista — desplazar
    // hasta su tarjeta y esperar a que el canvas exista (el vendor tarda
    // en descargar y evaluar; con un fijo de 3 s no daba tiempo y el paso
    // sin conexión cortaba la descarga en vuelo).
    await page.evaluate(() => document.querySelector('.chart-wrap')?.scrollIntoView({ block: 'center' }));
    const canvas = await page.waitForSelector('#chartVentas', { timeout: 15000 }).catch(() => null);
    console.log(canvas ? '  ✅ Canvas chart presente' : '  ⚠️  Chart no encontrado');

    grabar('Verificar stats del dashboard');
    const stats = await page.$$('.stat');
    console.log('  ✅ ' + stats.length + ' stat(s)');

    grabar('Simular sin conexión: el chip del header avisa sin tapar botones');
    await page.context().setOffline(true);
    await esperar(800);
    const chipOff = await page.$('.sync-ind[data-estado="sin-conexion"]');
    if (!chipOff) throw new Error('Sin conexión no muestra el chip "Sin conexión" en el header');
    console.log('  ✅ Chip "Sin conexión" visible en el header');
    // Ya no hay banner fijo: ningún .banner.off debe existir
    const bannerOff = await page.$('.banner.off');
    if (bannerOff) throw new Error('Sigue existiendo el banner fijo .banner.off');
    // El icono Buscar debe seguir siendo clicable: el elemento en el centro
    // del botón tiene que ser el botón (o su hijo), no un banner encima
    const btnAjustes2 = await page.$('header button[aria-label="Buscar"]');
    const box = await btnAjustes2.boundingBox();
    const enPunto = await page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return el ? el.closest('button')?.getAttribute('aria-label') || el.tagName : null;
      },
      { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    );
    if (enPunto !== 'Buscar') throw new Error('El icono Buscar está tapado sin conexión (en el punto hay: ' + enPunto + ')');
    console.log('  ✅ Icono Buscar clicable sin conexión');
    await page.context().setOffline(false);
    await esperar(500);

    console.log('\n✅ FLUJO COMPLETADO');

  } catch (e) {
    errors.push({ tipo: 'flujo-roto', texto: e.message });
    console.log('\n❌ FLUJO INTERRUMPIDO: ' + e.message);
    try {
      await page.screenshot({ path: 'smoke-error.png', fullPage: true });
      console.log('  📷 Screenshot: ./smoke-error.png');
    } catch {}
  } finally {
    await browser.close();

    console.log('\n═══════════════════════════════════════════');
    console.log(' RESUMEN');
    console.log('═══════════════════════════════════════════');
    const erroresFinales = errors;
    console.log(' Acciones: ' + acciones.length);
    console.log(' Logs: ' + logs.length);
    console.log(' Warnings: ' + warnings.length);
    console.log(' Errores: ' + erroresFinales.length);

    if (erroresFinales.length > 0) {
      console.log('\n--- ERRORES ---');
      erroresFinales.forEach((e, i) => console.log(' ' + (i + 1) + '. [' + e.tipo + '] ' + e.texto));
      process.exit(1);
    } else {
      console.log('\n🎉 TODO OK');
      process.exit(0);
    }
  }
})();
