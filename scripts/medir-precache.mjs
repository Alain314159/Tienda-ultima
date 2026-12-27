#!/usr/bin/env node
/**
 * Presupuesto de precache PWA (oleada 3, punto 13).
 *
 * El precache creció de 988,79 KiB (2026-12-04, oleada P2-A) a
 * ~1.926 KiB (2026-12-15) sin que nadie lo midiera en CI: cada vista
 * lazy nueva se descarga en la primera instalación aunque no se
 * ejecute al arrancar. Este script mide el precache REAL del build
 * (las URLs de `precacheAndRoute` en dist/sw.js y el tamaño de cada
 * archivo en dist/) y falla si supera el presupuesto.
 *
 * Presupuesto: medido el 2026-12-15 sobre el build de producción.
 * Antes de la oleada 3: 1.926,10 KiB en 130 URLs únicas (las capturas
 * del manifiesto, ~180 KiB, y el worker de MSW iban precacheados sin
 * servir a la app offline; salieron con globIgnores). Después:
 * 1.738,44 KiB en 127 entradas. Presupuesto = medido + margen pequeño
 * (~2 %). Subirlo exige justificar qué entra nuevo en la primera
 * instalación; bajarlo cuando el precache adelgace (trinquete).
 *
 * Trinquete 2026-12-22 (zona escáner/PDF/gráficos, ADR-0017): build
 * antes 1.733,67 KiB (126 entradas), después 1.592,59 KiB (123):
 * −141,08 KiB de esta zona (fuera pdf-*, Dashboard/insights/Ventas
 * adelgazan y qr-vendor deja de arrastrar código ajeno; QR/jsQR de
 * sync siguen precacheados). Presupuesto 1775 → 1634 KiB, mismo
 * margen absoluto (~41 KiB). Otra zona también recorta precache: el
 * coordinador hará el trinquete final integrado.
 *
 * Trinquete 2026-12-22 (SIMPLIFICAR 16): iconos PNG optimizados
 * (paleta 256), OTA y CSV/PapaParse fuera del precache web. Build
 * real antes/después: 1.733,67 KiB (126 entradas) → 1.627,42 KiB
 * (126), −106,25 KiB (−6,1 %). Presupuesto bajado en la misma
 * proporción: 1.775 × 1.627,42 / 1.733,67 ≈ 1.666 KiB.
 *
 * Dormir de verdad (2026-12-22): los chunks de empleados/cuentas
 * dormidos salen del precache (imports dinámicos tras la llave,
 * ADR-0015). Medido en el mismo build antes/después: 1.733,67 KiB
 * en 126 entradas → 1.683,40 KiB en 124 (−50,27 KiB). Presupuesto
 * bajado en trinquete a medido + ~2 %.
 *
 * Trinquete final integrado 2026-12-22 (todas las zonas sin decisión
 * juntas: escáner/PDF/gráficos, SIMPLIFICAR 16, dormir, socios, UX):
 * build integrado 1.438,01 KiB en 122 entradas (desde 1.733,67).
 * Presupuesto = medido + ~40 KiB = 1.478 KiB. QR/jsQR de sync siguen
 * precacheados; fuera empleados dormidos, OTA web, CSV, ZXing y PDF.
 *
 * Salida a errores 2026-12-23 (corregir abono/ajuste/arqueo): build
 * integrado 1.480,42 KiB en 126 entradas (+42,41 sobre el medido de
 * main). Lo que entra nuevo en la primera instalación es superficie
 * diaria que debe funcionar sin internet: el diálogo compartido
 * CorregirRegistroModal, la lista de abonos del fiado y las acciones
 * corregirAbono/corregirAjuste/corregirArqueo con sus resúmenes y el
 * libro con compensatorio. No es código dormido ni bajo demanda:
 * corregir un error tecleado es parte del uso normal offline, así
 * que no sale del precache. Presupuesto = medido + ~40 KiB = 1.520.
 *
 * Trinquete revisión 2026-12-23: la revisión independiente midió
 * 1.481,31 KiB y pidió bajar el presupuesto a ~1.490 para no dejar
 * ~39 KiB de colchón que la próxima zona reabsorba sin justificar.
 * Con los arreglos de la revisión el build mide 1.487,51 KiB en 126
 * entradas: presupuesto 1.520 → 1.490 KiB (margen ~2,5 KiB; subirlo
 * exige justificar qué entra nuevo, como siempre).
 *
 * Oleada 1 fiados 2026-12-23 (saldar 1 toque + deshacer durable +
 * aviso al abono): build 1.494,06 KiB en 122 entradas (+6,55 sobre el
 * medido de main). Lo nuevo es la barra Deshacer global en el entry
 * (debe reofrecerse al arrancar, también sin red tras un apagón) y
 * el plan de avisos con destino; superficie diaria offline, no sale
 * del precache. Presupuesto 1.490 → 1.497 KiB (margen ~2,7 KiB).
 *
 * Integración oleada 1 2026-12-23 (nav+ventas+fiados+búsqueda+caja+
 * ajustes/sync/OTA+textos, versión 7.3.0): build integrado
 * 1.527,61 KiB en 124 entradas (+40,10 sobre el medido de main,
 * 1.487,51; el presupuesto intermedio de fiados era 1.497). Lo que
 * entra es superficie diaria que debe funcionar sin internet: barra
 * con Fiados y badges, cobro fijo/chips/precio visible, barra
 * Deshacer durable, regla única de búsqueda en las pantallas
 * diarias, cerrar el día/puedes sacar, fecha de última sync,
 * borrado total honesto, guarda/confirmación OTA y contrato de
 * error sin jerga. Nada dormido ni bajo demanda nuevo. Presupuesto
 * 1.497 → 1.530 KiB (medido + ~2,4 KiB, el margen de siempre).
 *
 * Oleada 2 compras 2026-12-23 (frentes 13/48 + corregir compra
 * vendida): build 1.543,17 KiB en 124 entradas (+14,49 sobre la
 * base ea8f74d, 1.528,68). Lo que entra es la pantalla diaria de
 * Compras: precarga con procedencia, pregunta del interruptor,
 * margen en vivo, fecha retroactiva con guardas y la corrección
 * del costo ya vendido en el store; todo offline y sin código
 * dormido. Presupuesto 1.530 → 1.546 KiB (medido + ~2,8 KiB).
 *
 * Oleada 2 cierre-gasto 2026-12-23 (deshacer último cierre, solape
 * de cierres, gasto de bolsillo y «No era gasto»): build de la zona
 * 1.553,13 KiB en 124 entradas (+25,52 sobre el integrado oleada 1).
 * Lo nuevo es superficie diaria de Caja que debe funcionar sin
 * internet tras un apagón: deshacer/elegir cierre en el historial,
 * hoja «No era gasto», banda de bolsillo y la foto fresca del cierre.
 * Nada dormido ni bajo demanda. Presupuesto 1.530 → 1.556 KiB
 * (medido + ~2,5 KiB, el margen de siempre; la integración de la
 * oleada 2 lo re-mide con todas las zonas juntas).
 *
 * Integración oleada 2 2026-12-23 (capital+compras+fiado+cierre,
 * versión 7.4.0): build integrado 1.609,86 KiB en 124 entradas
 * (+81,18 sobre la base ea8f74d, 1.528,68; los presupuestos de zona
 * eran 1.546 compras y 1.556 cierre). Lo que entra es superficie
 * diaria que debe funcionar sin internet: dejar ganancia en la
 * tienda y tarjeta Tu tienda hoy con corregir movimiento del dueño,
 * precarga/margen/fecha retroactiva y corregir costo vendido en
 * Compras, fiar lo que falta y abono retroactivo con fusión de
 * clientes, y deshacer cierre/solape con gasto de bolsillo y «No era
 * gasto». Nada dormido ni bajo demanda nuevo. Presupuesto
 * 1.556 → 1.612 KiB (medido + ~2,1 KiB, el margen de siempre).
 *
 * Revisión oleada 2 + actualizaciones visibles 2026-12-23: build
 * 1.624,25 KiB en 124 entradas (+14,39 sobre el integrado 7.4.0).
 * Lo que entra es corrección de superficie diaria que debe funcionar
 * sin internet (reconciliación de conversiones al sincronizar,
 * corregir por totales con duplicados, componente de solapes, alias
 * de cliente en el cobro, medio par en patrimonio/libro) y la fila
 * Actualizaciones con el aviso de actualizado; el chunk OTA sigue
 * fuera del precache web. Presupuesto 1.612 → 1.627 KiB
 * (medido + ~2,7 KiB, el margen de siempre).
 *
 * Revisión oleada 2 ronda 2 2026-12-23 (núcleo): build 1.629,46 KiB
 * en 124 entradas (+3,68 sobre el HEAD aff88fa, 1.625,78). Lo que
 * entra es corrección de superficie diaria offline: corregir retiro
 * dentro de su saco con sacos netos de pérdida, aviso de actualizado
 * en el primer upgrade, salida de sesión pendiente sin red e
 * inventario agotado/recién creado veraz. Presupuesto 1.627 → 1.632
 * KiB (medido + ~2,5 KiB, el margen de siempre).
 *
 * Integración final oleada 2 2026-12-23 (merge tono profesional +
 * carrito reciente primero): build 1.630,47 KiB en 124 entradas
 * (+1,01 sobre ronda 2; solo textos y el orden del carrito, sin
 * superficie nueva). Presupuesto mínimo entero que pasa:
 * 1.632 → 1.631 KiB (medido + ~0,5 KiB; cualquier crecimiento
 * nuevo exige justificar qué entra, como siempre).
 *
 * Oleada robustez, zona idempotencia 2026-12-23 (tanda 4): build
 * 1.637,47 KiB en 125 entradas (+7,00 sobre la base 569ea0f,
 * 1.630,47). Lo que entra es el diario de intención ante apagón y
 * la idempotencia fuerte de compra/abono/gasto/arqueo/retiro: vive
 * en el arranque y en cada escritura de dinero, así que no puede
 * salir del precache ni cargarse bajo demanda (un apagón sin red
 * es justo el caso que protege). Presupuesto 1.631 → 1.640 KiB
 * (medido + ~2,5 KiB, el margen de siempre).
 *
 * Integración robustez 7.4.1 (2026-12-23): build integrado
 * 1.597,54 KiB en 128 entradas (−32,93 sobre la base 569ea0f,
 * 1.630,47): puertas adelgaza ~47 KiB de precache (validación
 * remota/respaldo reescrita parse-una-vez) y eso absorbe el diario
 * de idempotencia (+7), dinero, parches y la reparación de espejos.
 * Trinquete: presupuesto 1.640 → 1.600 KiB (medido + ~2,5 KiB).
 * OTA datos móviles/urgente + pull que sincroniza (2026-12-23):
 * 1.603,01 KiB en CI; entra en arranque (comprobación al abrir/
 * primer plano/sincronizar), no puede salir del precache.
 * Presupuesto 1.600 → 1.606 KiB (medido + ~3 KiB).
 *
 * Integración oleada APK+dinero 7.5.0 (2026-12-23): build integrado
 * 1.614,80 KiB en 128 entradas (+11,79 sobre el medido anterior,
 * 1.603,01; mismas entradas, sin chunks nuevos). Lo que entra es
 * superficie diaria que debe funcionar sin internet: handshake WiFi
 * mutuo y PIN anterior al reactivar (seguridad), cobro con falta sin
 * inventar efectivo y aislamiento de sesión, capitalizable igual a
 * la ganancia mostrada con idempotencia, y sync que converge con
 * cursor comprobado y deshacer importación visible. El chunk OTA
 * sigue fuera del precache web y el teclado son atributos en inputs
 * ya precacheados. Presupuesto 1.606 → 1.617 KiB (medido + ~2,2 KiB,
 * el margen de siempre).
 *
 * Frente 44 conteo físico (2026-12-24): build 1.657,14 KiB en 130
 * entradas (+42,34 sobre 7.5.0). Lo que entra es la sesión de conteo
 * (chunk perezoso ConteoSesion ~28 KiB con su CSS) y el servicio de
 * conteo/aporte: contar mercancía es trabajo de almacén sin internet
 * (apagones incluidos), así que la pantalla debe estar precacheada
 * como el resto de la superficie diaria, no descargarse al abrirla.
 * Presupuesto 1.617 a 1.660 KiB (medido + ~2,9 KiB, el margen de
 * siempre).
 *
 *
 * Integración oleada conteo/espera/repetir/devoluciones/fiados/
 * historial 7.6.0 (2026-12-24): build 1.716,74 KiB en 130 entradas
 * (+59,60 sobre el frente 44 solo). Entra la lógica de las cinco
 * funciones restantes de la oleada (espera, repetir, devoluciones,
 * fiados diario, historial completo): superficie diaria que debe
 * funcionar sin internet tras la primera instalación, como el resto
 * de vistas y stores precacheados. Presupuesto 1.660 a 1.734 KiB
 * (medido + ~1 %).
 *
 * Integración oleada batería 7.7.0 (2026-12-24): build 1.746,05 KiB
 * en 131 entradas (+29,31 sobre 7.6.0). Entra superficie diaria
 * offline: fusión semántica de dos teléfonos, SSOT caja/fiado,
 * recompartir copias y salida de cuarentena en el panel de respaldo,
 * ventana de hoy en Inicio y sync adaptativa con recarga selectiva.
 * Nada dormido nuevo (empleados/OTA/CSV/PDF siguen fuera).
 * Presupuesto 1.734 a 1.749 KiB (medido + ~2,9 KiB, el margen de
 * siempre).
 *
 * Oleada calma proveedores/recurrentes (2026-12-24, desde 5435158):
 * build 1.775,94 KiB en 139 entradas. Entra la sección «Proveedores
 * y gastos fijos» (vista, store y tipos como chunks perezosos) y la
 * lógica compartida de dinero/libro/sync: pagar a un proveedor y
 * atender un gasto fijo vencido es trabajo diario sin internet, como
 * cobrar un fiado. Presupuesto 1.749 a 1.779 KiB (medido + ~3 KiB).
 *
 * Integración oleada calma completa 7.8.0 (2026-12-24): build
 * 1.819,69 KiB en 142 entradas. Entra superficie diaria offline de
 * las seis ramas: proveedores/gastos fijos, compartir, fracción,
 * búsqueda global con clientes y tema automático, precios en bloque
 * e inventario/clientes (dinero dormido, CSV con vista previa,
 * historial por registro). Nada dormido nuevo. Presupuesto 1.779 a
 * 1.838 KiB (medido + ~1 %).
 *
 * Integración multi-tienda 7.9.0 (2026-12-24): build 1.859,77 KiB en
 * 143 entradas (+40,08 sobre 7.8.0). Entra la función completa:
 * registro de tiendas y base por tienda en el arranque, sección
 * Tiendas y selector, respaldo con identidad y copia de todas las
 * tiendas, identidad WiFi/nube por tienda y claves locales por
 * tienda. Es superficie de uso diario sin internet (cambiar de
 * tienda y cobrar en la otra no puede esperar a descargar un chunk);
 * la migración 0010 es SQL del servidor y no viaja en el precache.
 * Presupuesto 1.838 a 1.878 KiB (medido + ~1 %).
 *
 * Densidad 7.10.1 (2026-12-24): build 1.878,65 KiB en 143 entradas.
 * Entra el mismo CSS acotado de Inicio y pantallas de la hoja
 * síncrona (sin JS nuevo): la primera instalación sin internet ya
 * nace con la densidad nueva en todas las vistas. Presupuesto
 * 1.878 a 1.897 KiB (medido + ~1 %).
 *
 * Uso: node scripts/medir-precache.mjs [dist]
 * En CI corre tras el build en quality.yml (gate: si crece, rojo).
 * Avisa (warning, sin fallar) al pasar del 99 % del presupuesto.
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Presupuesto del precache en KiB (ver cabecera). */
export const PRESUPUESTO_PRECACHE_KIB = 1902 // 7.12.1 cuadre/conteo/cliente medido 1898,78;

/** URLs del manifiesto de precache embebido en el service worker. */
export function extraerUrlsPrecache(swTexto) {
  const urls = [];
  const re = /\{url:"([^"]+)",revision:/g;
  let m;
  while ((m = re.exec(swTexto)) !== null) urls.push(m[1]);
  // Sin duplicados: includeAssets + globPatterns metían dos veces los
  // iconos/capturas; Workbox cachea por URL, así que el tamaño real
  // que se descarga es el de las URLs únicas.
  return [...new Set(urls)];
}

/**
 * Mide el precache de un directorio dist: entradas y KiB totales.
 * Lanza si falta sw.js, si el manifiesto está vacío o si alguna URL
 * precacheada no existe en dist (eso sería un precache roto).
 */
export function medirPrecache(dirDist) {
  const sw = readFileSync(join(dirDist, 'sw.js'), 'utf8');
  const urls = extraerUrlsPrecache(sw);
  if (urls.length === 0) throw new Error(`medir-precache: sin entradas de precache en ${join(dirDist, 'sw.js')}`);
  let bytes = 0;
  const detalle = [];
  for (const url of urls) {
    // Las URLs del manifiesto son relativas al scope (sin la base
    // /Tienda-ultima/): el archivo vive tal cual bajo dist/.
    const ruta = join(dirDist, url.replace(/^\//, ''));
    const tam = statSync(ruta).size;
    bytes += tam;
    detalle.push({ url, kib: tam / 1024 });
  }
  detalle.sort((a, b) => b.kib - a.kib);
  return { entradas: urls.length, kib: bytes / 1024, detalle };
}

export function evaluarPresupuesto(kib, presupuesto = PRESUPUESTO_PRECACHE_KIB) {
  if (kib > presupuesto) return 'excede';
  if (kib > presupuesto * 0.99) return 'aviso';
  return 'ok';
}

const esEjecucionDirecta =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (esEjecucionDirecta) {
  const dirDist = process.argv[2] ? join(process.cwd(), process.argv[2]) : join(RAIZ, 'dist');
  const { entradas, kib, detalle } = medirPrecache(dirDist);
  const estado = evaluarPresupuesto(kib);
  console.log(
    `precache: ${entradas} entradas, ${kib.toFixed(2)} KiB (presupuesto ${PRESUPUESTO_PRECACHE_KIB} KiB, ` +
      `${((kib / PRESUPUESTO_PRECACHE_KIB) * 100).toFixed(1)} %)`
  );
  console.log('  mayores: ' + detalle.slice(0, 5).map((d) => `${d.url} ${d.kib.toFixed(1)} KiB`).join(' · '));
  if (estado === 'excede') {
    console.error(
      `::error::El precache (${kib.toFixed(2)} KiB) supera el presupuesto (${PRESUPUESTO_PRECACHE_KIB} KiB). ` +
        'Saca lo nuevo del precache (globIgnores + runtimeCaching en vite.config.ts) o sube el presupuesto ' +
        'en scripts/medir-precache.mjs justificando qué entra en la primera instalación.'
    );
    process.exit(1);
  }
  if (estado === 'aviso') {
    console.log(`::warning::El precache va por el ${((kib / PRESUPUESTO_PRECACHE_KIB) * 100).toFixed(1)} % del presupuesto.`);
  }
}
