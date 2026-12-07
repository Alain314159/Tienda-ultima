/**
 * QR de enlace: fallo de carga del vendor (src/sync/qr.ts) — C-P9, lote r16.
 *
 * Archivo aparte de tests/sync-qr.test.js porque aquí el mock del vendor
 * es «la importación explota»: `qrACanvas` y `leerQr` deben traducir ese
 * fallo a ERROR_QR_VENDOR (es lo que SyncQrCodigo y SyncWifi usan para
 * avisar que el QR necesita internet la primera vez).
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('qrcode', () => {
  throw new Error('fallo de carga del vendor');
});
vi.mock('jsqr', () => {
  throw new Error('fallo de carga del vendor');
});

import { qrACanvas, leerQr, ERROR_QR_VENDOR } from '../src/sync/qr';

describe('vendor de QR no disponible', () => {
  it('qrACanvas rechaza con ERROR_QR_VENDOR', async () => {
    await expect(qrACanvas(document.createElement('canvas'), 'TP1COABC')).rejects.toThrow(ERROR_QR_VENDOR);
  });

  it('leerQr rechaza con ERROR_QR_VENDOR', async () => {
    await expect(leerQr({ data: new Uint8ClampedArray(16), width: 2, height: 2 })).rejects.toThrow(ERROR_QR_VENDOR);
  });
});
