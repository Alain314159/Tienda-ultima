#!/usr/bin/env node
/**
 * Presupuestos deterministas del build (robustez 2026-12-23, tanda 3).
 *
 * El presupuesto de precache (scripts/medir-precache.mjs) ya existía y
 * sigue siendo el gate principal de la primera instalación. Este
 * script añade los otros dos tamaños que importan y que nadie medía
 * en PR, siempre en bytes deterministas (nada de milisegundos: el
 * tiempo en un runner compartido es lotería, el tamaño no):
 *
 * 1. Entrada: el JS+CSS que index.html carga de forma síncrona
 *    (script module + hojas de estilo + modulepreload). Es lo que el
 *    teléfono parsea antes de pintar; un import pesado que se cuele
 *    en la entrada se ve aquí aunque el precache total no se mueva.
 * 2. Dist total: todo lo que viaja en el zip OTA de deploy.yml
 *    (`zip -qr bundle.zip dist/`). En PR se mide el dist sin
 *    comprimir como proxy determinista; en deploy, con `--zip`, se
 *    mide el zip real antes de firmarlo.
 *
 * Calibrado el 2026-12-23 sobre el build de producción de la base
 * 569ea0f (v7.4.0), medido en local: entrada 723,29 KiB en 42
 * archivos síncronos, dist total 2.372,13 KiB en 144 archivos y zip
 * OTA 1.004,52 KiB (mismo `zip -qr` de deploy.yml). Presupuesto =
 * medido + ~1 %, como el de precache. Subirlo exige justificar qué
 * entra; bajarlo cuando el build adelgace (trinquete).
 *
 * Integración robustez 7.4.1 (2026-12-23): entrada 770,94 KiB
 * (+47,65 sobre la base), dist 2.341,83 KiB (−30,30) y zip OTA
 * 1.000,20 KiB (−4,32). Lo que entra en la entrada es parseo y
 * diario que deben estar ANTES del primer dato: schemas 26,1 +
 * frontera 17,1 KiB (zod/mini parse-una-vez de cfg/sync/WiFi/
 * respaldo, zona puertas: sin él la cfg guardada y lo remoto se
 * leían sin validar) + diarioIntencion 3,1 KiB (idempotencia ante
 * apagón, vive en el arranque) + dinero 0,5 KiB. No se puede cargar
 * bajo demanda sin reabrir la ventana que cierran. A cambio el
 * precache total baja de 1.630,47 a 1.597,54 KiB (puertas −47
 * netos) y dist/zip también bajan: el teléfono descarga menos; solo
 * parsea ~48 KiB más antes de pintar. Presupuesto de entrada
 * 731 → 778 KiB (medido + ~1 %); dist y zip se quedan.
 *
 * Integración oleada APK+dinero 7.5.0 (2026-12-23): entrada
 * 782,93 KiB (+11,99 sobre 7.4.1), dist 2.364,41 KiB y zip OTA
 * 1.005,89 KiB (dist y zip dentro de presupuesto, se quedan). Lo que
 * entra en la entrada es arranque y superficie diaria que no puede
 * esperar a un import bajo demanda: handshake WiFi mutuo/PIN
 * anterior, cobro con falta y aislamiento de sesión, capital
 * idempotente y sync con cursor comprobado/deshacer importación.
 * Presupuesto de entrada 778 → 791 KiB (medido + ~1 %).
 *
 * Frente 44 conteo físico (2026-12-24): entrada 786,92 KiB (dentro,
 * se queda), dist 2.407,59 KiB y zip OTA 1.021,46 KiB. Lo que entra
 * es la sesión de conteo como chunk perezoso (ConteoSesion ~24 KiB
 * JS + ~4 KiB CSS, fuera de la entrada: solo se descarga al abrir
 * «Contar mercancía» y viaja en el precache como el resto de vistas)
 * más el servicio de conteo/aporte en chunks existentes. Debe viajar
 * en cada OTA porque es una función de la app, no un extra opcional.
 * Presupuesto dist 2.396 → 2.432 KiB y zip 1.015 → 1.032 KiB
 * (medido + ~1 %).
 *
 *
 * Integración oleada conteo/espera/repetir/devoluciones/fiados/
 * historial 7.6.0 (2026-12-24): entrada 818,89 KiB (+31,97 sobre el
 * frente 44 solo), dist 2.467,13 KiB y zip OTA 1.036,15 KiB. Lo que
 * entra en la entrada es superficie diaria que vive en los stores
 * del arranque y no puede esperar a un import bajo demanda: ventas
 * en espera y su reconciliación, devoluciones/cambios, repetir
 * venta, búsqueda en todo el historial y abono a deuda total/
 * prórroga de fiados (useFiadosStore ya viajaba en la entrada). Las
 * pantallas nuevas siguen perezosas (ConteoSesion y modales fuera de
 * la entrada); lo que crece es la lógica de dinero compartida.
 * Presupuesto entrada 791 → 827 KiB, dist 2.432 → 2.492 KiB y zip
 * 1.032 → 1.047 KiB (medido + ~1 %).
 *
 * Integración oleada batería 7.7.0 (2026-12-24): entrada 835,22 KiB
 * (+16,33 sobre 7.6.0), dist 2.496,58 KiB y zip OTA 1.047,19 KiB.
 * Lo que entra en la entrada es lógica de arranque/dinero que no
 * puede esperar a un import bajo demanda: ventana de hoy y agregados
 * de Inicio, fusión semántica de dos teléfonos y SSOT caja/fiado en
 * los stores del arranque, y sync adaptativa con recarga selectiva.
 * El panel de respaldo recompartible crece en su chunk perezoso.
 * Presupuesto entrada 827 → 844 KiB, dist 2.492 → 2.522 KiB y zip
 * 1.047 → 1.058 KiB (medido + ~1 %).
 *
 * Oleada calma proveedores/recurrentes (2026-12-24, desde 5435158):
 * entrada 841,18 KiB (dentro, se queda), dist 2.527,08 KiB y zip OTA
 * 1.059,28 KiB. Lo que entra es la sección «Proveedores y gastos
 * fijos» como chunks perezosos (vista ~12,4 KiB + store ~7,7 KiB +
 * tipos ~1,3 KiB, fuera de la entrada) y la lógica compartida de
 * dinero/sync/libro en chunks existentes. Debe viajar en cada OTA
 * porque es una función de la app, no un extra opcional. Presupuesto
 * dist 2.522 → 2.553 KiB y zip 1.058 → 1.070 KiB (medido + ~1 %).
 *
 * Integración oleada calma completa 7.8.0 (2026-12-24): entrada
 * 854,07 KiB (+18,85 sobre 7.7.0), dist 2.571,48 KiB y zip OTA
 * 1.072,92 KiB. Lo que entra en la entrada es lógica diaria
 * compartida que no puede esperar a un import bajo demanda: cantidad
 * canónica de fracción/peso en cobro, tema automático y búsqueda
 * global con clientes en el arranque, historial de precio en el
 * store de productos y compartir recordatorio/recibo/precios/cierre.
 * Las pantallas nuevas siguen perezosas (Proveedores y gastos fijos,
 * dinero dormido, ajuste de precios e historial por registro fuera
 * de la entrada). Presupuesto entrada 844 → 863 KiB, dist
 * 2.553 → 2.597 KiB y zip 1.070 → 1.084 KiB (medido + ~1 %).
 *
 * Integración multi-tienda 7.9.0 (2026-12-24): entrada 879,75 KiB
 * (+25,68 sobre 7.8.0), dist 2.612,39 KiB y zip OTA 1.087,72 KiB.
 * Lo que entra en la entrada es el registro de tiendas que decide la
 * base y las claves locales ANTES del primer dato, el selector de
 * tienda de la barra y la identidad de tienda en sync/respaldo de
 * los stores del arranque; la sección Tiendas y el respaldo de
 * todas siguen en chunks perezosos. Presupuesto entrada 863 → 889
 * KiB, dist 2.597 → 2.639 KiB y zip 1.084 → 1.099 KiB (medido + ~1 %).
 *
 * Oleada frentes restantes 7.10.0 (2026-12-24): entrada 890,77 KiB
 * (+11,02 sobre 7.9.0), dist 2.622,90 KiB. Entra lógica diaria de
 * arranque: errata/más vendidos, cabecera fuente grande y guardas
 * sync. Presupuesto entrada 889 → 900 KiB (medido + ~1 %).
 *
 * Densidad 7.10.1 (2026-12-24): entrada 899,75 KiB (+8,98 sobre
 * 7.10.0), dist 2.632,27 KiB y zip OTA 1.089,80 KiB (dentro, se
 * quedan). Lo que entra es solo CSS en la hoja síncrona: las hojas
 * acotadas de Inicio (.inicio) y de pantallas (.densidad-pantalla),
 * que deben estar antes del primer pintado para que ninguna vista
 * nazca con el aire viejo y luego salte; no entra JS nuevo de
 * arranque. Presupuesto entrada 900 → 909 KiB (medido + ~1 %): a
 * 900 quedaba un margen de 0,25 KiB, sin sitio para un ajuste de
 * CSS cualquiera.
 *
 * Oleada 7.11.0 (2026-12-24): entrada 903,09 KiB (dentro, se queda),
 * dist 2.641,41 KiB (+9,14 sobre 7.10.1) y zip OTA 1.095,00 KiB
 * (dentro, se queda). Lo que entra: pronóstico de caja (servicio +
 * tarjeta en Caja), atajos Android (registro en arranque nativo),
 * iconos de historiales (4 iconos + CSS de fila) y guardas de
 * noUncheckedIndexedAccess. Son funciones de la app y viajan en cada
 * OTA. Presupuesto dist 2.639 → 2.648 KiB (medido + ~0,25 %, trinquete
 * más apretado que el ~1 % habitual a propósito).
 *
 * Oleada 7.12.0 (2026-12-24): entrada 909,50 KiB y dist 2.649,67 KiB.
 * Lo que entra: diario de intención en pago a proveedor, gasto
 * recurrente y ajuste manual, y cancelar notificaciones al borrar
 * todo (su chunk entra en la precarga de la entrada). Presupuesto
 * entrada 909 → 911 KiB y dist 2.648 → 2.651 KiB (medido + ~0,15 %).
 *
 * Uso:
 *   node scripts/presupuestos-build.mjs [dist]
 *   node scripts/presupuestos-build.mjs [dist] --zip ota-dist/bundle.zip
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Presupuesto de la entrada síncrona (JS+CSS de index.html), en KiB. */
export const PRESUPUESTO_ENTRADA_KIB = 911;

/** Presupuesto del dist completo sin comprimir (proxy del zip OTA), en KiB. */
export const PRESUPUESTO_DIST_KIB = 2656; // 7.12.1: cuadre/conteo/cliente manual medido 2651,16 + margen

/** Presupuesto del zip OTA real, en KiB (solo con --zip en deploy). */
export const PRESUPUESTO_ZIP_KIB = 1099;

/**
 * Archivos que index.html carga de forma síncrona: script module,
 * hojas de estilo y modulepreload. Devuelve rutas relativas a dist.
 * Lanza si no hay script de entrada (eso sería un build roto).
 */
export function extraerEntrada(html) {
  const rutas = [];
  const re = /<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const etiqueta = m[0];
    const esScriptModule = etiqueta.startsWith('<script') && /type="module"/.test(etiqueta);
    const esEstilo = /rel="stylesheet"/.test(etiqueta);
    const esPreload = /rel="modulepreload"/.test(etiqueta);
    if (esScriptModule || esEstilo || esPreload) rutas.push(m[1]);
  }
  if (!rutas.some((r) => r.endsWith('.js'))) {
    throw new Error('presupuestos-build: index.html sin script de entrada');
  }
  // Las rutas llevan la base (/Tienda-ultima/assets/...): el archivo
  // vive bajo dist/ sin la base. Se recorta hasta assets/ o el nombre.
  return [...new Set(rutas)].map((r) => {
    const limpia = r.replace(/^\.?\//, '');
    const idx = limpia.indexOf('assets/');
    return idx >= 0 ? limpia.slice(idx) : limpia;
  });
}

/** KiB totales de una lista de rutas relativas a dist. Lanza si falta alguna. */
export function medirArchivos(dirDist, rutas) {
  let bytes = 0;
  const detalle = [];
  for (const ruta of rutas) {
    const tam = statSync(join(dirDist, ruta)).size;
    bytes += tam;
    detalle.push({ ruta, kib: tam / 1024 });
  }
  detalle.sort((a, b) => b.kib - a.kib);
  return { kib: bytes / 1024, detalle };
}

/** KiB totales de todo el árbol de dist (proxy sin comprimir del zip OTA). */
export function medirDist(dirDist) {
  let bytes = 0;
  let archivos = 0;
  const pila = [dirDist];
  while (pila.length > 0) {
    const dir = pila.pop();
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const ruta = join(dir, e.name);
      if (e.isDirectory()) pila.push(ruta);
      else if (e.isFile()) {
        bytes += statSync(ruta).size;
        archivos += 1;
      }
    }
  }
  if (archivos === 0) throw new Error(`presupuestos-build: dist vacío en ${dirDist}`);
  return { kib: bytes / 1024, archivos };
}

export function evaluarPresupuesto(kib, presupuesto) {
  if (kib > presupuesto) return 'excede';
  if (kib > presupuesto * 0.99) return 'aviso';
  return 'ok';
}

function comprobar(nombre, kib, presupuesto, detalle) {
  const estado = evaluarPresupuesto(kib, presupuesto);
  console.log(
    `${nombre}: ${kib.toFixed(2)} KiB (presupuesto ${presupuesto} KiB, ${((kib / presupuesto) * 100).toFixed(1)} %)` +
      (detalle ? ` — ${detalle}` : '')
  );
  if (estado === 'aviso') {
    console.log(`::warning::${nombre} va por el ${((kib / presupuesto) * 100).toFixed(1)} % del presupuesto.`);
  }
  return estado !== 'excede';
}

const esEjecucionDirecta =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (esEjecucionDirecta) {
  const args = process.argv.slice(2);
  const idxZip = args.indexOf('--zip');
  const rutaZip = idxZip >= 0 ? args[idxZip + 1] : null;
  const dirDist = args.find((a) => !a.startsWith('--') && a !== rutaZip)
    ? resolve(process.cwd(), args.find((a) => !a.startsWith('--') && a !== rutaZip))
    : join(RAIZ, 'dist');

  let todoOk = true;
  const html = readFileSync(join(dirDist, 'index.html'), 'utf8');
  const entrada = medirArchivos(dirDist, extraerEntrada(html));
  todoOk =
    comprobar(
      'entrada',
      entrada.kib,
      PRESUPUESTO_ENTRADA_KIB,
      entrada.detalle.map((d) => `${d.ruta} ${d.kib.toFixed(1)} KiB`).join(' · ')
    ) && todoOk;

  const dist = medirDist(dirDist);
  todoOk = comprobar('dist total', dist.kib, PRESUPUESTO_DIST_KIB, `${dist.archivos} archivos`) && todoOk;

  if (rutaZip) {
    const kibZip = statSync(resolve(process.cwd(), rutaZip)).size / 1024;
    todoOk = comprobar('zip OTA', kibZip, PRESUPUESTO_ZIP_KIB, rutaZip) && todoOk;
  }

  if (!todoOk) {
    console.error(
      '::error::Un presupuesto de tamaño se ha superado. Saca lo nuevo de la entrada/dist (import dinámico, ' +
        'globIgnores en vite.config.ts) o sube el presupuesto en scripts/presupuestos-build.mjs justificando ' +
        'qué entra y por qué debe viajar en cada OTA.'
    );
    process.exit(1);
  }
}
