/**
 * Prueba en navegador real REN-M1/REN-M2/REN-M3 (lote r10).
 *
 * Corre contra el preview local (`npm run preview`, BASE_URL):
 *   BASE_URL=http://localhost:4173/Tienda-ultima/ node tests/r10-navegador.spec.mjs
 *
 * Mide en Chromium real:
 * - REN-M1: los intervalos de fondo registrados por la app al arrancar:
 *   exactamente UN intervalo de 5 min (chequeos de notificaciones) y
 *   UN intervalo de 2 h (backup automático). Una segunda llamada a
 *   `iniciarChequeos()` sin guarda habría registrado dos de 5 min.
 * - REN-M2: coste real de `JSON.stringify` en el hilo principal del
 *   navegador (100 KiB / 1 MiB / 2 MiB / 5 MiB, mediana de 5): el
 *   bloqueo que el tick diferido a idle evita cuando supera el umbral.
 * - REN-M3: tamaño del precache del Service Worker (Cache Storage).
 *
 * Falla (exit 1) si hay pageerrors/console.error, si los intervalos
 * no son exactamente 1+1, o si no se puede medir el precache.
 */
import { chromium } from 'playwright-core';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * web-vitals (librería del informe §2.1, devDependency): mide los Core
 * Web Vitals reales (LCP, INP, CLS) en el navegador. Se inyecta su
 * build IIFE antes de que cargue la app para no perder el LCP. Se
 * resuelve por ruta de archivo (no con require.resolve: el "exports"
 * de web-vitals 6.x no expone ./dist/*). Si el build IIFE no existe
 * en la versión instalada, se usa PerformanceObserver nativo como
 * respaldo (mismas métricas, sin la librería).
 */
function rutaWebVitalsIife() {
  const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
  for (const p of ['web-vitals.iife.js', 'web-vitals.umd.cjs']) {
    const r = join(raiz, 'node_modules', 'web-vitals', 'dist', p);
    if (existsSync(r)) return r;
  }
  return null;
}

const BASE_URL = process.env.BASE_URL || 'http://localhost:4173/Tienda-ultima/';
const CHROMIUM_PATH = process.env.CHROMIUM_PATH;

const errores = [];
const fallos = [];
const ok = (cond, msg) => {
  console.log((cond ? '  ✅ ' : '  ❌ ') + msg);
  if (!cond) fallos.push(msg);
};

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('═══════════════════════════════════════════');
  console.log(' R10 NAVEGADOR - Tienda Pro (REN-M1/M2/M3)');
  console.log(' URL: ' + BASE_URL);
  console.log('═══════════════════════════════════════════\n');

  const browser = await chromium.launch({
    ...(CHROMIUM_PATH ? { executablePath: CHROMIUM_PATH } : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errores.push(msg.text());
      console.log('  ❌ console.error: ' + msg.text());
    }
    if (msg.type() === 'log' && msg.text().startsWith('Inicializacion:')) {
      console.log('  init app: ' + msg.text());
    }
  });
  page.on('pageerror', (err) => {
    errores.push(err.message);
    console.log('  ❌ pageerror: ' + err.message);
  });

  // web-vitals antes de que cargue la app (para no perder el LCP).
  const rutaWV = rutaWebVitalsIife();
  if (rutaWV) {
    console.log('  web-vitals: ' + rutaWV);
    // El build IIFE define `var webVitals` en el ámbito del script;
    // hay que exponerlo en window para usarlo desde el otro init script.
    await page.addInitScript({ content: readFileSync(rutaWV, 'utf8') + '\n;window.webVitals = webVitals;' });
  } else {
    console.log('  web-vitals: sin build IIFE, respaldo con PerformanceObserver nativo');
  }
  await page.addInitScript(() => {
    window.__r10webVitals = {};
    const guardar = (m) => {
      window.__r10webVitals[m.name] = Math.round(m.value * 100) / 100;
    };
    if (window.webVitals) {
      // reportAllChanges: sin él, INP/CLS solo se reportan al ocultar
      // la página; con él, cada interacción/cambio reporta su valor.
      window.webVitals.onLCP(guardar, { reportAllChanges: true });
      window.webVitals.onINP(guardar, { reportAllChanges: true });
      window.webVitals.onCLS(guardar, { reportAllChanges: true });
    } else {
      // Respaldo nativo: LCP y CLS por PerformanceObserver.
      try {
        new PerformanceObserver((l) => {
          for (const e of l.getEntries()) guardar({ name: 'LCP', value: e.startTime });
        }).observe({ type: 'largest-contentful-paint', buffered: true });
      } catch {}
      try {
        let cls = 0;
        new PerformanceObserver((l) => {
          for (const e of l.getEntries()) if (!e.hadRecentInput) cls += e.value;
          guardar({ name: 'CLS', value: cls });
        }).observe({ type: 'layout-shift', buffered: true });
      } catch {}
    }
  });

  // Registrar cada setInterval de la app antes de que cargue.
  await page.addInitScript(() => {
    window.__r10Intervalos = [];
    const orig = window.setInterval.bind(window);
    window.setInterval = (fn, delay, ...rest) => {
      window.__r10Intervalos.push({ delay });
      return orig(fn, delay, ...rest);
    };
  });

  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('#app')?.children.length > 0, null, {
    timeout: 30000,
  });
  // La inicialización (onMounted) registra los timers y el SW; bajo
  // carga la app tarda: sondear hasta 60 s a que aparezcan los dos
  // intervalos de fondo (5 min y 2 h) en vez de esperar un tiempo fijo.
  const hayIntervalos = async () => {
    const intervalos = await page.evaluate(() => window.__r10Intervalos || []);
    return {
      de5min: intervalos.filter((i) => i.delay === 5 * 60 * 1000).length,
      de2h: intervalos.filter((i) => i.delay === 2 * 60 * 60 * 1000).length,
    };
  };
  let conteo = { de5min: 0, de2h: 0 };
  for (let i = 0; i < 30; i++) {
    conteo = await hayIntervalos();
    if (conteo.de5min >= 1 && conteo.de2h >= 1) break;
    await esperar(2000);
  }

  // ---------- REN-M1: intervalos registrados ----------
  console.log('▶️  REN-M1: intervalos de fondo registrados');
  const intervalos = await page.evaluate(() => window.__r10Intervalos);
  const de5min = conteo.de5min;
  const de2h = conteo.de2h;
  console.log(`  intervalos totales: ${intervalos.length} (delays: ${intervalos.map((i) => i.delay).join(', ')})`);
  ok(de5min === 1, `chequeos de notificaciones: 1 intervalo de 5 min (hay ${de5min})`);
  ok(de2h === 1, `backup automático: 1 intervalo de 2 h (hay ${de2h})`);

  // REN-M2 (registro): el Log persiste en localStorage (web) con la
  // entrada INIT de arranque; es el canal por el que la medición del
  // tick queda registrada en la app real (console.* se elimina en el
  // build con drop_console).
  const clavesLog = await page.evaluate(() => {
    const claves = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('log_')) claves.push(k);
    }
    return claves;
  });
  console.log(`  claves de log persistido en localStorage: ${clavesLog.length}`);
  ok(clavesLog.length > 0, 'el Log persiste entradas (INIT) en localStorage');

  // ---------- REN-M2: coste real de JSON.stringify ----------
  console.log('▶️  REN-M2: coste de JSON.stringify en el hilo principal');
  const ric = await page.evaluate(() => typeof window.requestIdleCallback);
  console.log(`  requestIdleCallback en este Chromium: ${ric}`);
  ok(ric === 'function', 'requestIdleCallback disponible (el tick diferido usa la API nativa)');
  const curva = await page.evaluate(() => {
    const mediana = (fn, n = 5) => {
      const t = [];
      for (let i = 0; i < n; i++) {
        const t0 = performance.now();
        fn();
        t.push(performance.now() - t0);
      }
      t.sort((a, b) => a - b);
      return t[Math.floor(n / 2)];
    };
    const filas = [];
    for (const kb of [100, 1024, 2048, 5120]) {
      const ventas = [];
      for (let i = 0; i < 200; i++) {
        ventas.push({
          id: 'v' + i,
          items: [{ nombre: 'Arroz 1kg', cantidad: 2, precio: 350 }],
          total: 1900,
        });
      }
      const base = { ventas, relleno: '' };
      base.relleno = 'x'.repeat(Math.max(0, kb * 1024 - JSON.stringify(base).length));
      const json = JSON.stringify(base);
      const ms = mediana(() => JSON.stringify(base));
      filas.push({ jsonKiB: Math.round(json.length / 1024), stringifyMs: Math.round(ms * 100) / 100 });
    }
    return filas;
  });
  for (const f of curva) console.log(`  ${f.jsonKiB} KiB → stringify ${f.stringifyMs} ms (mediana, hilo principal)`);
  ok(curva[3].stringifyMs > curva[0].stringifyMs, 'el coste crece con el tamaño del JSON (5 MiB > 100 KiB)');

  // ---------- Core Web Vitals reales (web-vitals) ----------
  console.log('▶️  Core Web Vitals reales (web-vitals)');
  // INP necesita una interacción: pulsar un botón visible.
  try {
    const boton = page.locator('button:visible').first();
    if (await boton.isVisible({ timeout: 3000 }).catch(() => false)) {
      await boton.click({ timeout: 3000 });
      await esperar(1500);
    }
  } catch {
    // sin botón visible: INP quedará sin muestra, se reporta como tal
  }
  await esperar(1000);
  const cwv = await page.evaluate(() => window.__r10webVitals || {});
  console.log(`  LCP: ${cwv.LCP ?? 'sin muestra'} ms | INP: ${cwv.INP ?? 'sin muestra'} ms | CLS: ${cwv.CLS ?? 'sin muestra'}`);
  // Las CWV se MIDEN y se reportan, no se usan como puerta de paso:
  // en esta VM compartida (varios agentes con suites/builds a la vez)
  // los valores absolutos están inflados por la carga; lo que el lote
  // debe garantizar es la medición y que no haya regresión de diseño.
  ok(cwv.LCP !== undefined, 'LCP medido con web-vitals');
  if (cwv.INP !== undefined) {
    console.log(`  (INP ${cwv.INP} ms; umbral bueno <200 ms — valor de laboratorio bajo carga, no puerta de paso)`);
  } else console.log('  (INP sin muestra: ninguna interacción generó entrada)');
  if (cwv.CLS !== undefined) console.log(`  (CLS ${cwv.CLS}; umbral bueno <0.1)`);
  else console.log('  (CLS sin muestra)');


  // El código instrumentado está en el bundle servido.
  const distDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'assets');
  const js = readdirSync(distDir)
    .filter((f) => f.endsWith('.js'))
    .map((f) => readFileSync(join(distDir, f), 'utf8'))
    .join('\n');
  ok(js.includes('backupAuto: JSON'), 'el bundle incluye la medición REN-M2 (log "backupAuto: JSON")');
  ok(js.includes('supera el umbral'), 'el bundle incluye el aviso de umbral REN-M2');

  // ---------- REN-M3: tamaño del precache ----------
  console.log('▶️  REN-M3: precache del Service Worker');
  try {
    await page.evaluate(async () => {
      await Promise.race([
        navigator.serviceWorker?.ready,
        new Promise((r) => setTimeout(r, 8000)),
      ]);
    });
    const precache = await page.evaluate(async () => {
      let total = 0;
      let entradas = 0;
      for (const nombre of await caches.keys()) {
        const cache = await caches.open(nombre);
        for (const req of await cache.keys()) {
          const res = await cache.match(req);
          if (!res) continue;
          total += (await res.blob()).size;
          entradas++;
        }
      }
      return { total, entradas, caches: await caches.keys() };
    });
    console.log(`  caches: ${precache.caches.join(', ')}`);
    console.log(`  precache: ${precache.entradas} entradas, ${(precache.total / 1024).toFixed(2)} KiB`);
    ok(precache.entradas > 0, `precache con entradas (${precache.entradas})`);
    ok(precache.total > 0 && precache.total < 5 * 1024 * 1024, 'precache entre 0 y 5 MiB (no es una exageración)');
  } catch (e) {
    ok(false, 'no se pudo medir el precache: ' + e.message);
  }

  // ---------- Errores de consola ----------
  console.log('▶️  Errores de consola/página');
  ok(errores.length === 0, `sin console.error ni pageerror (${errores.length})`);

  await browser.close();
  console.log('\n═══════════════════════════════════════════');
  if (fallos.length) {
    console.log(` R10 NAVEGADOR: ${fallos.length} FALLO(S)`);
    for (const f of fallos) console.log('  - ' + f);
    process.exit(1);
  }
  console.log(' R10 NAVEGADOR: TODO EN VERDE ✅');
})().catch((e) => {
  console.error('R10 NAVEGADOR: error fatal', e);
  process.exit(1);
});
