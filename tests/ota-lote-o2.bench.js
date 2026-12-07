/**
 * Bench O2 (OTA): coste de la verificación e instalación de un bundle.
 *
 * Lo que se mide (el camino caliente de descargar → verificar → instalar):
 *  - SHA-256 de un zip de ~600 KiB (lo que baja la app en cada actualización).
 *  - Verificación RSA-SHA256 del mismo zip (Web Crypto).
 *  - Descompresión del zip con fflate (lo que hace `instalarBundle`).
 *  - Conversión a base64 de un trozo de 256 KiB (lo que hace cada trozo
 *    al escribirlo con Filesystem).
 *
 * Se corre aparte: `npx vitest bench tests/ota-lote-o2.bench.js`
 * (los *.bench.js no entran en `npm test`).
 *
 * La llave RSA es de prueba (generada aquí); la verificación usa la
 * misma ruta que en producción (`verificarZip` con llave inyectada).
 */
import { test, expect } from 'vitest';
import 'fake-indexeddb/auto';
import { generateKeyPairSync, sign as firmarCripto, randomBytes } from 'node:crypto';
import { zipSync, strToU8, unzipSync } from 'fflate';
import { bytesABase64, sha256Hex, verificarZip } from '../src/sync/ota';

const parPrueba = generateKeyPairSync('rsa', { modulusLength: 2048 });
const CLAVE_PUBLICA_TEST = parPrueba.publicKey.export({ type: 'spki', format: 'pem' });

const zipBytes = zipSync({
  'index.html': strToU8('<html><body>Tienda Pro 6.1.0</body></html>'),
  'assets/app.js': strToU8('console.log("6.1.0");'),
  'assets/grande.bin': randomBytes(600 * 1024),
});
const sha = await sha256Hex(zipBytes);
const firma = firmarCripto('sha256', Buffer.from(zipBytes), parPrueba.privateKey).toString('base64');
const trozo = zipBytes.slice(0, 256 * 1024);

test('coste de verificar e instalar un bundle OTA de ~600 KiB', async ({ bench }) => {
  let sink = '';
  const result = await bench.compare(
    bench('SHA-256 600 KiB', async () => {
      sink = await sha256Hex(zipBytes);
    }),
    bench('verificarZip (SHA-256 + RSA) 600 KiB', async () => {
      sink = String(await verificarZip(zipBytes, sha, firma, CLAVE_PUBLICA_TEST));
    }),
    bench('unzipSync 600 KiB', () => {
      const archivos = unzipSync(zipBytes);
      sink = String(Object.keys(archivos).length);
    }),
    bench('bytesABase64 trozo 256 KiB', () => {
      sink = bytesABase64(trozo).slice(0, 8);
    }),
    { time: 500 }
  );
  expect(sink.length).toBeGreaterThan(0);
  for (const nombre of [
    'SHA-256 600 KiB',
    'verificarZip (SHA-256 + RSA) 600 KiB',
    'unzipSync 600 KiB',
    'bytesABase64 trozo 256 KiB',
  ]) {
    const r = result.get(nombre);
    expect(r).toBeTruthy();
    expect(r.throughput.mean).toBeGreaterThan(0);
  }
});
