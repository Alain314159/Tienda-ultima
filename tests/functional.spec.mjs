import 'dotenv/config';
import { chromium, firefox, webkit } from 'playwright-core';

const BASE_URL = process.env.BASE_URL || 'https://alain314159.github.io/Tienda-ultima/';
const CHROMIUM_PATH = process.env.CHROMIUM_PATH;
const BROWSER = process.env.BROWSER || 'chromium';
const ENGINES = { chromium, firefox, webkit };
const esperar = (ms) => new Promise(r => setTimeout(r, ms));

const checks = [];
const errores = [];
let paso = 0;

const check = (nombre, cond, detalle = '') => {
  paso++;
  const ok = !!cond;
  checks.push({ paso, nombre, ok, detalle });
  console.log((ok ? '  ✅ ' : '  ❌ ') + 'P' + paso + '. ' + nombre + (detalle ? ' — ' + detalle : ''));
  if (!ok) errores.push('P' + paso + ': ' + nombre + ' ' + detalle);
};

const igual = (a, b, tol = 0.01) => Math.abs(a - b) < tol;

const autoConfirmarModal = async (page, textoBoton = 'Confirmar') => {
  await esperar(600);
  try {
    // filter(visible) evita matchear botones dentro de otros modales cerrados
    // (todos los .modal-box viven en el DOM aunque estén ocultos)
    const btn = page
      .locator('.modal-box button:has-text("' + textoBoton + '")')
      .filter({ visible: true })
      .first();
    await btn.waitFor({ state: 'visible', timeout: 3000 });
    await btn.click({ timeout: 5000 });
    await esperar(1500);
    return true;
  } catch (e) {
    try {
      const visibles = await page
        .locator('.modal-box')
        .filter({ visible: true })
        .allTextContents();
      // Solo es un problema si había un modal abierto que no se pudo confirmar
      if (visibles.length > 0) {
        console.log(
          '  ⚠ autoConfirmarModal falló (' + textoBoton + '): ' + String(e.message).split('\n')[0]
        );
        console.log(
          '  ⚠ modales visibles: ' + JSON.stringify(visibles.map((t) => t.replace(/\s+/g, ' ').slice(0, 120)))
        );
      }
    } catch {}
    return false;
  }
};

const clickVisible = async (page, selector) => {
  const btn = await page.locator(selector).filter({ visible: true }).first();
  await btn.click({ timeout: 10000 });
};

/**
 * Cierra el aviso «Tus datos parecen haberse perdido» (H-E1) si está
 * visible. El aviso es un banner FIJO (bottom: 6rem) que tapa los botones
 * que quedan cerca del final de la pantalla — en este test tapaba «Ver
 * libro diario» en Resúmenes y el clic fallaba por timeout. En el test la
 * BD se limpia a propósito, así que el aviso aparece (BD vacía + app
 * configurada) y hay que descartarlo como haría un usuario, antes de
 * seguir. No falla si el aviso no está.
 */
const cerrarAvisoDatos = async (page) => {
  try {
    const descartar = page
      .locator('div[aria-label="Avisos de datos"] button:has-text("Descartar")')
      .first();
    if (await descartar.isVisible({ timeout: 3000 })) {
      await descartar.click({ timeout: 5000 });
      await esperar(400);
    }
  } catch {
    // Sin aviso: seguir.
  }
};

const leerDB = (page, store, fn) => page.evaluate(async ({ store: nombreStore, fnStr }) => {
  const fnEval = eval('(' + fnStr + ')');
  const dbReq = indexedDB.open('TiendaProDB');
  return new Promise(resolve => {
    dbReq.onsuccess = () => {
      const db = dbReq.result;
      const tx = db.transaction(nombreStore, 'readonly');
      const req = tx.objectStore(nombreStore).getAll();
      req.onsuccess = () => resolve(fnEval(req.result));
    };
  });
}, { store, fnStr: fn.toString() });

(async () => {
  console.log('═══════════════════════════════════════════');
  console.log(' TEST FUNCIONAL - Tienda Pro');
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

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();

  page.on('pageerror', err => {
    errores.push('pageerror: ' + err.message);
    console.log('  ❌ pageerror: ' + err.message);
  });
  page.on('console', msg => {
    if (msg.type() === 'error') {
      const t = msg.text();
      if (t.includes('favicon') || t.includes('workbox')) return;
      errores.push('console.error: ' + t);
      console.log('  ❌ console.error: ' + t);
    }
  });

  try {
    console.log('\n▶️  Cargando app...');
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await esperar(3500);

    console.log('\n▶️  Limpiando IndexedDB para test limpio...');
    await page.evaluate(async () => {
      const dbs = await indexedDB.databases();
      for (const db of dbs) {
        if (db.name) indexedDB.deleteDatabase(db.name);
      }
    });
    await esperar(500);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await esperar(3500);

    const appOk = (await page.content()).length > 500;
    check('App carga correctamente', appOk);

    // La BD se limpió: el aviso de posible pérdida de datos (H-E1) aparece
    // y su banner fijo tapa botones del final de la pantalla. Se descarta
    // ya, como haría un usuario, para que no estorbe en todo el test.
    await cerrarAvisoDatos(page);

    // ============ PRODUCTO ============
    console.log('\n▶️  TEST: Crear producto');
    // HITO 1: Productos ya no es sección aparte; el formulario vive en
    // Inventario tras el botón "Crear producto".
    await page.click('nav button:has-text("Inventario")');
    await esperar(1200);
    await page.click('button:has-text("Crear producto")');
    await esperar(700);

    await page.fill('input[placeholder="Nombre del producto"]', 'Papa Test');
    await page.fill('input[placeholder="Precio de venta"]', '8');
    // Crear corto (2026-12-22): el stock mínimo vive plegado en
    // «Más datos (opcional)»; se abre como haría un usuario.
    await page.evaluate(() => {
      const d = document.querySelector('.modal-box details');
      if (d && !d.open) d.querySelector('summary')?.click();
    });
    await page.waitForSelector('input[placeholder="Stock mín."]', { state: 'visible', timeout: 10000 });
    await page.fill('input[placeholder="Stock mín."]', '3');
    await clickVisible(page, '.modal-box button:has-text("Guardar")');
    // Oleada 2: tras crear, la app abre el diálogo «Producto guardado»
    // (ofrece registrar su compra; nace sin stock). Se cierra como un
    // usuario con «Seguir en Inventario» antes de seguir navegando.
    await clickVisible(page, '.modal-box button:has-text("Seguir en Inventario")');
    await esperar(1500);

    const numProd = await leerDB(page, 'productos', arr => arr.length);
    check('Producto creado en DB', numProd === 1, 'count=' + numProd);

    // ============ APORTE ============
    // W5 (2026-12-09 §8): la compra NO puede dejar la caja en negativo:
    // sin efectivo no hay compra. Se aporta $1000 antes de comprar.
    console.log('\n▶️  TEST: Aporte de $1000 para poder comprar');
    await page.click('nav button:has-text("Más")');
    await esperar(700);
    await page.click('.sheet button:has-text("Caja")');
    await esperar(1200);
    await clickVisible(page, 'section:visible button:has-text("Añadir inversión")');
    await esperar(600);
    await page.fill('#meter-monto', '1000');
    await clickVisible(page, '.modal-box button:has-text("Añadir inversión")');
    await esperar(1500);

    const aporteData = await leerDB(page, 'capital', arr => arr.reduce((s, x) => s + (x.monto || 0), 0));
    check('Aporte registrado ($1000)', igual(aporteData, 1000), 'total=$' + aporteData);

    // ============ COMPRA ============
    console.log('\n▶️  TEST: Registrar compra de 10 a $5');
    // Oleada 1: Compras vive en la hoja Más, no en la barra inferior.
    await page.click('nav button:has-text("Más")');
    await esperar(700);
    await page.click('.sheet button:has-text("Compras")');
    await esperar(1200);

    await page.fill('input[placeholder="Buscar producto..."]', 'Papa');
    await esperar(1000);
    const dropItem = await page.$('.drop-item');
    if (dropItem) await dropItem.click();
    await esperar(800);

    await page.fill('input[placeholder="Cantidad"]', '10');
    await page.fill('input[placeholder="Costo por unidad"]', '5');
    await esperar(500);
    await clickVisible(page, 'section:visible button:has-text("Registrar Compra")');
    await esperar(800);
    await autoConfirmarModal(page, 'Confirmar');
    await esperar(1500);

    const compras = await leerDB(page, 'compras', arr => arr.length);
    check('Compra registrada en DB', compras === 1, 'count=' + compras);

    const lotes = await leerDB(page, 'lotes', arr => arr.length);
    check('Lote creado', lotes === 1, 'count=' + lotes);

    // ============ VENTA ============
    console.log('\n▶️  TEST: Registrar venta de 3 a $8');
    await page.click('nav button:has-text("Ventas")');
    await esperar(1200);

    await page.fill('input[placeholder="Buscar producto por nombre o código..."]', 'Papa');
    await esperar(1000);
    const dropVenta = await page.$('.drop-item');
    if (dropVenta) await dropVenta.click();
    await esperar(800);

    const cantInput = await page.$('.cart-item .qty-input input');
    if (cantInput) {
      await cantInput.fill('3');
      await cantInput.evaluate((el) => el.blur());
      await esperar(600);
    }

    await clickVisible(page, 'section:visible button:has-text("Cobrar venta")');
    await esperar(1200);

    // El campo "Dinero recibido" ahora es #cobro-recibido con placeholder
    // "0.00" (antes "Monto recibido"): sin llenarlo, la validación 2.2
    // rechaza el pago, no se registra la venta y el modal queda abierto.
    await page.fill('#cobro-recibido', '100');
    await esperar(500);
    await clickVisible(page, '.modal-box button:has-text("Confirmar pago")');
    await esperar(2500);
    await autoConfirmarModal(page, 'Confirmar');

    const ventaData = await leerDB(page, 'ventas', arr => {
      const activas = arr.filter(v => !v.anulada);
      return {
        num: activas.length,
        total: activas.reduce((s, v) => s + (v.total || 0), 0),
        ganancia: activas.reduce((s, v) => s + (v.ganancia || 0), 0)
      };
    });

    check('1 venta registrada', ventaData.num === 1, 'num=' + ventaData.num);
    check('Total venta = $24', igual(ventaData.total, 24), 'total=$' + ventaData.total);
    check('Ganancia venta = $9', igual(ventaData.ganancia, 9), 'ganancia=$' + ventaData.ganancia);

    // ============ STOCK ============
    console.log('\n▶️  TEST: Verificar stock tras venta');
    const stockData = await leerDB(page, 'lotes', arr => {
      return arr.reduce((s, l) => s + (l.cantidadInicial - l.cantidadVendida), 0);
    });
    check('Stock final = 7', igual(stockData, 7), 'stock=' + stockData);

    // ============ GASTO ============
    // HITO 3: los gastos viven solo en Caja (botón "Registrar gasto").
    console.log('\n▶️  TEST: Registrar gasto de $50');
    await page.click('nav button:has-text("Más")');
    await esperar(700);
    await page.click('.sheet button:has-text("Caja")');
    await esperar(1200);
    await clickVisible(page, '.card:has-text("Merma, gastos y arqueo") button:has-text("Registrar gasto")');
    await esperar(600);

    // Gasto corto (2026-12-22): la categoría vive plegada en
    // «Más datos (opcional)» dentro de #ref-gasto.
    await page.evaluate(() => {
      const d = document.querySelector('#ref-gasto details');
      if (d && !d.open) d.querySelector('summary')?.click();
    });
    await page.waitForSelector('#ref-gasto select', { state: 'visible', timeout: 10000 });
    const selectCat = await page.$('#ref-gasto select');
    if (selectCat) await selectCat.selectOption('Luz');
    await page.fill('#ref-gasto input[placeholder*="Concepto"]', 'Recibo prueba');
    await page.fill('#ref-gasto input[placeholder="Monto"]', '50');
    await clickVisible(page, '#ref-gasto button:has-text("Registrar Gasto")');
    await esperar(800);
    await autoConfirmarModal(page, 'Confirmar');
    await esperar(1500);

    const gastosCount = await leerDB(page, 'gastos', arr => arr.length);
    check('1 gasto registrado', gastosCount === 1, 'count=' + gastosCount);

    // ============ LIBRO DIARIO ============
    console.log('\n▶️  TEST: Libro diario (partida doble)');
    const libro = await leerDB(page, 'asientos', arr => {
      const porCuenta = {};
      let totalDebe = 0;
      let totalHaber = 0;
      const tipos = {};
      arr.forEach(a => {
        porCuenta[a.cuentaDebe] = (porCuenta[a.cuentaDebe] || 0) + a.monto;
        porCuenta[a.cuentaHaber] = (porCuenta[a.cuentaHaber] || 0) - a.monto;
        totalDebe += a.monto;
        totalHaber += a.monto;
        tipos[a.refTipo] = (tipos[a.refTipo] || 0) + 1;
      });
      return { num: arr.length, porCuenta, totalDebe, totalHaber, tipos };
    });

    // ============ ASIENTOS ============
    console.log('\n▶️  TEST: Verificar libro diario (asientos automaticos)');
    check('Asientos generados > 0', libro.num > 0, 'num=' + libro.num);
    check('Asiento de compra', (libro.tipos.compra || 0) >= 1, JSON.stringify(libro.tipos));
    check('Asiento de venta', (libro.tipos.venta || 0) >= 1);
    check('Asiento de costo', (libro.tipos.costo || 0) >= 1);
    check('Asiento de gasto', (libro.tipos.gasto || 0) >= 1);

    // ============ SIN SOCIOS (ADR-0016) ============
    console.log('\n▶️  TEST: Caja sin bloque de socios, con movimiento del dueño');
    await page.click('nav button:has-text("Más")');
    await esperar(700);
    await page.click('.sheet button:has-text("Caja")');
    await esperar(1200);

    const textoCaja = await page.locator('section:visible').first().innerText();
    check('Sin bloque de socios en Caja', !textoCaja.includes('Agregar socio'));
    check('Movimiento del dueño visible', textoCaja.includes('Movimiento del dueño'));
    const sociosCount = await leerDB(page, 'socios', arr => arr.length);
    check('0 socios creados', sociosCount === 0, 'count=' + sociosCount);

    // ============ SALDO EN CAJA ============
    console.log('\n▶️  TEST: Saldo en caja');
    console.log('  Esperado: $1000 (aporte) + $24 (venta) - $50 (compra) - $50 (gasto con espejo movCaja) = $924');

    const caja = await page.evaluate(async () => {
      const dbReq = indexedDB.open('TiendaProDB');
      return new Promise(resolve => {
        dbReq.onsuccess = () => {
          const db = dbReq.result;
          const tx = db.transaction(['ventas', 'compras', 'gastos', 'capital', 'retiros', 'movCaja', 'config'], 'readonly');
          const out = { ventas: 0, compras: 0, capital: 0, retiros: 0, movCajaNeto: 0, capitalInicial: 0 };
          let pending = 6;
          const done = () => { pending--; if (!pending) resolve(out); };

          tx.objectStore('ventas').getAll().onsuccess = e => { out.ventas = e.target.result.filter(v => !v.anulada).reduce((s, v) => s + (v.total || 0), 0); done(); };
          tx.objectStore('compras').getAll().onsuccess = e => { out.compras = e.target.result.filter(c => !c.anulada).reduce((s, c) => s + (c.total || 0), 0); done(); };
          tx.objectStore('capital').getAll().onsuccess = e => { out.capital = e.target.result.reduce((s, x) => s + (x.monto || 0), 0); done(); };
          tx.objectStore('retiros').getAll().onsuccess = e => { out.retiros = e.target.result.reduce((s, x) => s + (x.monto || 0), 0); done(); };
          // El gasto con saleDeCaja ya descuenta vía su movCaja espejo: NO restarlo aparte (doble conteo)
          tx.objectStore('movCaja').getAll().onsuccess = e => { out.movCajaNeto = e.target.result.reduce((s, x) => s + (x.tipo === 'ingreso' ? x.monto : -x.monto), 0); done(); };
          tx.objectStore('config').get('cfg').onsuccess = e => { out.capitalInicial = e.target.result?.value?.capitalInicial || 0; done(); };
        };
      });
    });

    // Misma fórmula acumulativa que useCajaStore.saldoCaja
    const saldo = caja.capitalInicial + caja.ventas + caja.capital - caja.compras - caja.retiros + caja.movCajaNeto;
    console.log('  Detalle: ' + JSON.stringify(caja));
    check('Saldo en caja = $924', igual(saldo, 924), 'saldo=$' + saldo);

    check('Libro diario generado', libro.num > 0, 'asientos=' + libro.num);
    check('Libro balanceado (Debe = Haber)', igual(libro.totalDebe, libro.totalHaber),
      'debe=' + libro.totalDebe + ' haber=' + libro.totalHaber);
    check('Cuenta Caja del libro = saldoCaja del sistema', igual(libro.porCuenta['Caja'] || 0, saldo),
      'libro=$' + (libro.porCuenta['Caja'] || 0));

    // ============ CUADRE (HITO 2: vive en Resúmenes, no en Caja) ============
    console.log('\n▶️  TEST: Generar cuadre');
    await page.click('nav button:has-text("Más")');
    await esperar(700);
    await page.click('.sheet button:has-text("Resúmenes")');
    await esperar(1200);

    try { await clickVisible(page, 'section:visible button:has-text("Hoy")'); await esperar(600); } catch {}
    // El botón «Actualizar cuadre» ya no existe (revisión final, FIX-C):
    // el cuadre se regenera solo al cambiar el período. Se espera a que
    // aparezca el cuadre regenerado en vez de clicar un botón muerto.
    await page.waitForSelector('text=Ganancia bruta', { timeout: 15000 });
    await esperar(2500);

    const cuadreOk = await page.$('text=Ganancia bruta');
    check('Cuadre se genero correctamente', cuadreOk);

    // ============ BALANCE GENERAL ============
    console.log('\n▶️  TEST: Balance general (estado de situacion)');
    // Red de seguridad: si el aviso de datos volvió a aparecer, se
    // descarta antes de clicar (su banner fijo tapa «Ver diagnóstico»).
    await cerrarAvisoDatos(page);
    await clickVisible(page, 'section:visible button:has-text("Ver diagnóstico")');
    await esperar(1200);
    const bgActivo = await page.$('text=TOTAL ACTIVO');
    check('Balance general renderizado', bgActivo);
    const bgPatri = await page.$('text=TOTAL PATRIMONIO');
    check('Totales de patrimonio presentes', bgPatri);

    // ============ RESUMEN ============
    console.log('\n═══════════════════════════════════════════');
    console.log(' RESUMEN');
    console.log('═══════════════════════════════════════════');
    const ok = checks.filter(c => c.ok).length;
    const total = checks.length;
    console.log(' Checks: ' + ok + '/' + total);
    const erroresFinales = errores;
    console.log(' Errores de ejecucion: ' + erroresFinales.length);

    if (erroresFinales.length > 0) {
      console.log('\n--- ERRORES ---');
      erroresFinales.forEach((e, i) => console.log(' ' + (i + 1) + '. ' + e));
    }

    if (ok === total && erroresFinales.length === 0) {
      console.log('\n🎉 TODOS LOS CHECKS PASARON');
      process.exit(0);
    } else {
      console.log('\n⚠️  ' + (total - ok) + ' CHECK(S) FALLIDO(S)');
      process.exit(1);
    }

  } catch (e) {
    console.log('\n❌ EXCEPCION: ' + e.message);
    errores.push('excepcion: ' + e.message);
    try {
      await page.screenshot({ path: 'functional-error.png', fullPage: true });
      console.log('  📷 Screenshot: ./functional-error.png');
    } catch {}
    process.exit(1);
  } finally {
    await browser.close();
  }
})();
