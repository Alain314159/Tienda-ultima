/**
 * Tests del bucle de escaneo QR de SyncWifi (useEscanerQr, R4 P6).
 *
 * Sin cámara real en happy-dom: getUserMedia, el vídeo y el lienzo se
 * falsifican; leerQr se mockea para entregar «sin código», un código
 * válido, uno de otro tipo o el fallo de vendor. Lo que se verifica es
 * la ORQUESTACIÓN del composable: bucle de lectura, parada al detectar,
 * linterna y camino de fallo de vendor.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ref } from 'vue';

vi.mock('../src/sync/qr', () => ({
  leerQr: vi.fn(),
  ERROR_QR_VENDOR: 'qr-vendor-no-disponible',
}));
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { leerQr, ERROR_QR_VENDOR } from '../src/sync/qr';
import { useEscanerQr, MENSAJE_QR_SIN_INTERNET } from '../src/components/syncWifi/useEscanerQr';

const leerQrMock = vi.mocked(leerQr);

let getUserMediaMock;

function videoFalso({ listo = true } = {}) {
  const v = document.createElement('video');
  Object.defineProperty(v, 'readyState', { value: listo ? 4 : 0, configurable: true });
  Object.defineProperty(v, 'videoWidth', { value: listo ? 1280 : 0, configurable: true });
  Object.defineProperty(v, 'videoHeight', { value: listo ? 720 : 0, configurable: true });
  // happy-dom valida que srcObject sea un MediaStream real: se sombrea
  // el setter con una propiedad plana (el composable solo la asigna).
  Object.defineProperty(v, 'srcObject', { value: null, writable: true, configurable: true });
  v.play = vi.fn().mockResolvedValue(undefined);
  return v;
}

/** Marca el vídeo como listo (para el test de reintento con vídeo no listo). */
function marcarVideoListo(v) {
  Object.defineProperty(v, 'readyState', { value: 4, configurable: true });
  Object.defineProperty(v, 'videoWidth', { value: 1280, configurable: true });
  Object.defineProperty(v, 'videoHeight', { value: 720, configurable: true });
}

function lienzoFalso() {
  const c = document.createElement('canvas');
  const ctx = {
    drawImage: vi.fn(),
    getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(4) })),
  };
  c.getContext = vi.fn(() => ctx);
  return { c, ctx };
}

function flujoFalso({ torch = true } = {}) {
  const pista = {
    stop: vi.fn(),
    getCapabilities: () => ({ torch }),
    applyConstraints: vi.fn().mockResolvedValue(undefined),
  };
  return { pista, flujo: { getTracks: () => [pista], getVideoTracks: () => [pista] } };
}

function montar({ video, lienzo, tipoEsperado = 'respuesta', escaneando = () => true } = {}) {
  const alDetectar = vi.fn();
  const alFalloCamara = vi.fn();
  const alLectorNoDisponible = vi.fn();
  const esc = useEscanerQr({
    video: ref(video ?? videoFalso()),
    lienzo: ref(lienzo ?? lienzoFalso().c),
    estaEscaneando: escaneando,
    tipoEsperado: () => tipoEsperado,
    alDetectar,
    alFalloCamara,
    alLectorNoDisponible,
  });
  return { esc, alDetectar, alFalloCamara, alLectorNoDisponible };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  getUserMediaMock = vi.fn();
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: getUserMediaMock },
    configurable: true,
  });
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('useEscanerQr: bucle de lectura', () => {
  it('abre la cámara trasera, lee en bucle y para al detectar un código válido', async () => {
    const { pista, flujo } = flujoFalso();
    getUserMediaMock.mockResolvedValue(flujo);
    const video = videoFalso();
    const { c, ctx } = lienzoFalso();
    const { esc, alDetectar } = montar({ video, lienzo: c });
    leerQrMock.mockResolvedValueOnce(null).mockResolvedValueOnce('TP1CAABCDEF');

    await esc.abrirCamara();
    expect(getUserMediaMock).toHaveBeenCalledWith(
      expect.objectContaining({ video: expect.objectContaining({ facingMode: 'environment' }), audio: false })
    );
    expect(video.play).toHaveBeenCalled();
    // Primera vuelta: sin código → el lienzo se capa a 640 px (R4 P6:
    // la skill recomienda ~640, no 800) y se reintenta a los 250 ms.
    expect(leerQrMock).toHaveBeenCalledTimes(1);
    expect(c.width).toBe(640);
    expect(ctx.drawImage).toHaveBeenCalledWith(video, 0, 0, 640, 360);

    await vi.advanceTimersByTimeAsync(250);
    expect(leerQrMock).toHaveBeenCalledTimes(2);
    expect(alDetectar).toHaveBeenCalledWith('TP1CAABCDEF');
    // Al detectar se para la cámara y el bucle no sigue.
    expect(pista.stop).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(leerQrMock).toHaveBeenCalledTimes(2);
  });

  it('ignora códigos de otro tipo y sigue leyendo hasta el esperado', async () => {
    getUserMediaMock.mockResolvedValue(flujoFalso().flujo);
    const { esc, alDetectar } = montar({ tipoEsperado: 'respuesta' });
    // 'TP1CO…' es una OFERTA: se ignora y se sigue; 'TP1CA…' es la respuesta.
    leerQrMock.mockResolvedValueOnce('TP1COABCDEF').mockResolvedValueOnce('TP1CAABCDEF');

    await esc.abrirCamara();
    // Primera vuelta (durante abrirCamara): la OFERTA se ignora y no detecta.
    expect(alDetectar).not.toHaveBeenCalled();
    expect(leerQrMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(250);
    // Segunda vuelta: la RESPUESTA esperada sí se detecta.
    expect(alDetectar).toHaveBeenCalledTimes(1);
    expect(alDetectar).toHaveBeenCalledWith('TP1CAABCDEF');
  });

  it('con el vídeo aún no listo reintenta a los 200 ms hasta que lo esté', async () => {
    getUserMediaMock.mockResolvedValue(flujoFalso().flujo);
    const video = videoFalso({ listo: false });
    const { esc } = montar({ video });
    leerQrMock.mockResolvedValue(null);

    await esc.abrirCamara();
    expect(leerQrMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(leerQrMock).not.toHaveBeenCalled();
    marcarVideoListo(video);
    await vi.advanceTimersByTimeAsync(200);
    expect(leerQrMock).toHaveBeenCalledTimes(1);
  });

  it('si deja de escanear, el bucle se detiene solo', async () => {
    getUserMediaMock.mockResolvedValue(flujoFalso().flujo);
    let escaneando = true;
    const { esc } = montar({ escaneando: () => escaneando });
    leerQrMock.mockResolvedValue(null);

    await esc.abrirCamara();
    expect(leerQrMock).toHaveBeenCalledTimes(1);
    escaneando = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(leerQrMock).toHaveBeenCalledTimes(1);
  });
});

describe('useEscanerQr: linterna', () => {
  it('se enciende y se apaga solo si la cámara trasera la tiene', async () => {
    const { pista, flujo } = flujoFalso({ torch: true });
    getUserMediaMock.mockResolvedValue(flujo);
    const { esc, alDetectar } = montar({});
    leerQrMock.mockResolvedValue(null);

    await esc.abrirCamara();
    expect(esc.linternaDisponible.value).toBe(true);
    expect(esc.linterna.value).toBe(false);

    await esc.alternarLinterna();
    expect(pista.applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
    expect(esc.linterna.value).toBe(true);

    await esc.alternarLinterna();
    expect(pista.applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: false }] });
    expect(esc.linterna.value).toBe(false);
    expect(alDetectar).not.toHaveBeenCalled();
  });

  it('sin linterna en la cámara, no se ofrece', async () => {
    getUserMediaMock.mockResolvedValue(flujoFalso({ torch: false }).flujo);
    const { esc } = montar({});
    leerQrMock.mockResolvedValue(null);

    await esc.abrirCamara();
    expect(esc.linternaDisponible.value).toBe(false);
  });
});

describe('useEscanerQr: fallos', () => {
  it('si el lector no carga (ERROR_QR_VENDOR), avisa una vez y para el bucle', async () => {
    const { pista, flujo } = flujoFalso();
    getUserMediaMock.mockResolvedValue(flujo);
    const { esc, alLectorNoDisponible, alDetectar } = montar({});
    leerQrMock.mockRejectedValue(new Error(ERROR_QR_VENDOR));

    await esc.abrirCamara();
    await vi.advanceTimersByTimeAsync(0);
    expect(alLectorNoDisponible).toHaveBeenCalledTimes(1);
    expect(alLectorNoDisponible).toHaveBeenCalledWith(MENSAJE_QR_SIN_INTERNET);
    expect(pista.stop).toHaveBeenCalled();
    expect(alDetectar).not.toHaveBeenCalled();
    // Sin reintentos: el vendor no se arregla reintentando.
    await vi.advanceTimersByTimeAsync(2000);
    expect(leerQrMock).toHaveBeenCalledTimes(1);
    expect(alLectorNoDisponible).toHaveBeenCalledTimes(1);
  });

  it('si la cámara se deniega, avisa con el mensaje claro', async () => {
    getUserMediaMock.mockRejectedValue(new DOMException('denegado', 'NotAllowedError'));
    const { esc, alFalloCamara, alDetectar } = montar({});

    await esc.abrirCamara();
    expect(alFalloCamara).toHaveBeenCalledTimes(1);
    expect(alFalloCamara.mock.calls[0][0]).toContain('bloqueada');
    expect(alDetectar).not.toHaveBeenCalled();
  });

  it('detenerCamara apaga la cámara aunque no se haya detectado nada', async () => {
    const { pista, flujo } = flujoFalso();
    getUserMediaMock.mockResolvedValue(flujo);
    const { esc } = montar({});
    leerQrMock.mockResolvedValue(null);

    await esc.abrirCamara();
    esc.detenerCamara();
    expect(pista.stop).toHaveBeenCalled();
    expect(esc.linterna.value).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(leerQrMock).toHaveBeenCalledTimes(1);
  });
});
