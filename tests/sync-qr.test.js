/**
 * QR de enlace: dibujar y leer (src/sync/qr.ts) — C-P9, lote r16.
 *
 * La ida y vuelta real (dibujar con qrcode + leer con jsQR) ya vive en
 * tests/sync-codigo.test.js. Aquí va lo que ese archivo no cubre: el
 * contrato de `qrACanvas` (opciones de dibujo, rechazo si el texto no
 * cabe) y `leerQr` con el vendor mockeado (código encontrado / sin
 * código / opciones que se pasan a jsQR). El fallo de carga del vendor
 * (ERROR_QR_VENDOR) vive en tests/sync-qr-vendor.test.js, que necesita
 * sus propios mocks.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('qrcode', () => ({ toCanvas: vi.fn() }));
vi.mock('jsqr', () => ({ default: vi.fn() }));

import { qrACanvas, leerQr, NIVEL_CORRECCION_QR, ERROR_QR_VENDOR } from '../src/sync/qr';
import { toCanvas } from 'qrcode';
import jsQR from 'jsqr';

const toCanvasMock = vi.mocked(toCanvas);
const jsQRMock = vi.mocked(jsQR);

function lienzoFalso() {
  return document.createElement('canvas');
}

function imagenVacia() {
  return { data: new Uint8ClampedArray(16), width: 2, height: 2 };
}

beforeEach(() => {
  vi.clearAllMocks();
  toCanvasMock.mockImplementation((_lienzo, _texto, _opts, cb) => cb(null));
  jsQRMock.mockReturnValue(null);
});

describe('constantes', () => {
  it("corrección 'M' (~15 % recuperable, W-M6) y nombre del error de vendor", () => {
    expect(NIVEL_CORRECCION_QR).toBe('M');
    expect(ERROR_QR_VENDOR).toBe('qr-vendor-no-disponible');
  });
});

describe('qrACanvas', () => {
  it('dibuja con corrección M, margen 4 y ancho 320 (R4 P2: margen ≥4)', async () => {
    const lienzo = lienzoFalso();
    await qrACanvas(lienzo, 'TP1COABC');
    expect(toCanvasMock).toHaveBeenCalledTimes(1);
    expect(toCanvasMock).toHaveBeenCalledWith(
      lienzo,
      'TP1COABC',
      { errorCorrectionLevel: 'M', margin: 4, width: 320 },
      expect.any(Function)
    );
  });

  it('rechaza si el texto no cabe en un QR (el vendor avisa por callback)', async () => {
    toCanvasMock.mockImplementation((_lienzo, _texto, _opts, cb) => cb(new Error('code too long')));
    await expect(qrACanvas(lienzoFalso(), 'x'.repeat(5000))).rejects.toThrow('code too long');
  });
});

describe('leerQr', () => {
  it('devuelve el texto del código encontrado', async () => {
    jsQRMock.mockReturnValue({ data: 'TP1COABC', binaryData: [], chunks: [], version: 1, location: null });
    const imagen = imagenVacia();
    await expect(leerQr(imagen)).resolves.toBe('TP1COABC');
    expect(jsQRMock).toHaveBeenCalledWith(imagen.data, imagen.width, imagen.height, {
      inversionAttempts: 'dontInvert',
    });
  });

  it('devuelve null si no hay ningún QR en la imagen', async () => {
    jsQRMock.mockReturnValue(null);
    await expect(leerQr(imagenVacia())).resolves.toBeNull();
  });
});
