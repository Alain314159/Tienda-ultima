/**
 * Escáner de códigos de barras de producto en Ventas (falta #3 del
 * análisis de mercado): cámara trasera, lectura continua de códigos 1D
 * (EAN-13, EAN-8, UPC-A, UPC-E, Code128, Code39) con ZXing.
 *
 * La librería (@zxing/browser) se carga con import() dinámico SOLO
 * cuando se abre el escáner: con el ajuste apagado el botón no aparece
 * y ZXing no pesa en el arranque ni en el bundle inicial. El lector se
 * crea con hints de formatos 1D para que no pierda tiempo probando QR.
 *
 * Patrón de cámara tomado de `useEscanerQr` (SyncWifi): mismo mapa de
 * errores de getUserMedia a mensajes claros, y parada defensiva de las
 * pistas para no dejar la cámara encendida.
 */
import { ref } from 'vue';
import type { Ref } from 'vue';

/** Formatos 1D que lee el escáner (los de producto; QR no hace falta aquí). */
export const FORMATOS_CODIGO_BARRAS = ['EAN-13', 'EAN-8', 'UPC-A', 'UPC-E', 'Code128', 'Code39'] as const;

/** El lector de códigos necesita internet la primera vez (REND-96:
 * ZXing ya no va en el precache del SW; la primera vez se descarga y
 * después queda en caché y funciona offline). */
export const MENSAJE_ESCANER_SIN_INTERNET =
  'El lector de códigos necesita internet la primera vez: conéctate una vez y después funciona sin internet. Mientras tanto puedes buscar el producto por nombre.';

/** Por qué no se pudo abrir la cámara, y qué hacer en cada caso. */
export function mensajeErrorCamara(e: unknown): string {
  if (e instanceof DOMException) {
    if (e.name === 'NotAllowedError' || e.name === 'SecurityError')
      return 'La cámara está bloqueada para la app. Actívala en Ajustes → Aplicaciones → Tienda Pro → Permisos → Cámara y vuelve a intentarlo. Mientras tanto puedes buscar el producto por nombre.';
    if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')
      return 'No se encontró una cámara trasera en este teléfono. Busca el producto por nombre en su lugar.';
    if (e.name === 'NotReadableError' || e.name === 'AbortError')
      return 'Otra aplicación está usando la cámara. Ciérrala y vuelve a intentarlo, o busca el producto por nombre.';
  }
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia)
    return 'Este teléfono no permite abrir la cámara desde la app. Busca el producto por nombre en su lugar.';
  return 'No se pudo abrir la cámara. Busca el producto por nombre en su lugar.';
}

/**
 * Carga ZXing (lector de códigos) bajo demanda. Devuelve null si no se
 * pudo descargar (sin internet la primera vez): quien llama avisa con
 * MENSAJE_ESCANER_SIN_INTERNET.
 */
async function cargarZXing() {
  try {
    const { BrowserMultiFormatReader } = await import('@zxing/browser');
    // Los enums viven en @zxing/library (el browser solo re-exporta
    // BarcodeFormat); también dinámico para no pesar en el arranque.
    const { BarcodeFormat, DecodeHintType } = await import('@zxing/library');
    return { BrowserMultiFormatReader, BarcodeFormat, DecodeHintType };
  } catch {
    return null;
  }
}

export function useEscanerCodigo(opts: {
  video: Ref<HTMLVideoElement | null>;
  estaEscaneando: () => boolean;
  alDetectar: (codigo: string) => void;
  alFalloCamara: (mensaje: string, e: unknown) => void;
}) {
  const { video, estaEscaneando, alDetectar, alFalloCamara } = opts;
  /** La cámara está abierta y el lector corriendo. */
  const activo = ref(false);

  let controles: { stop: () => void } | null = null;
  /** Apertura en curso: el import dinámico de ZXing es asíncrono y
   * `activo` solo se enciende al final — sin esta guarda un doble toque
   * abría dos lectores y el primer stream quedaba sin referencia (R4 P7). */
  let abriendo = false;

  /** Para la lectura y apaga la cámara (doble parada defensiva: el
   * stop de ZXing más las pistas del vídeo, para no dejarla encendida). */
  function detenerEscaner(): void {
    try {
      controles?.stop();
    } catch {
      // Ya parado: no pasa nada.
    }
    controles = null;
    activo.value = false;
    const v = video.value;
    const flujo = v?.srcObject as MediaStream | null;
    for (const pista of flujo?.getTracks() ?? []) pista.stop();
    if (v) v.srcObject = null;
  }

  /**
   * Abre la cámara trasera y lee códigos hasta que aparezca uno válido.
   * Carga ZXing en este momento (import dinámico): la primera vez tarda
   * un poco más, después queda en caché del navegador (y del SW, así
   * que también funciona offline). Rechaza solo por fallo de cámara;
   * los frames sin código no son errores (ZXing los ignora solo).
   */
  async function abrirEscaner(): Promise<void> {
    // R4 P7: guarda de reentrada — si ya está abierto o abriéndose, no
    // se crea otro lector (el doble toque en «Seguir escaneando» creaba
    // dos decodeFromConstraints y filtraba el primer stream).
    if (activo.value || abriendo) return;
    abriendo = true;
    try {
      // REND-96: si el lector no se pudo descargar (sin internet la
      // primera vez), el mensaje lo dice claro en vez del genérico de
      // cámara: la cámara no es el problema.
      const zx = await cargarZXing();
      if (!zx) {
        detenerEscaner();
        alFalloCamara(MENSAJE_ESCANER_SIN_INTERNET, new Error('zxing-no-disponible'));
        return;
      }
      const { BrowserMultiFormatReader, BarcodeFormat, DecodeHintType } = zx;
      try {
        // R4 M8: los formatos viven en FORMATOS_CODIGO_BARRAS (nombres);
        // el mapa a los enums de ZXing está junto al lector para no
        // repetir los literales en dos sitios.
        const formatoPorNombre = {
          'EAN-13': BarcodeFormat.EAN_13,
          'EAN-8': BarcodeFormat.EAN_8,
          'UPC-A': BarcodeFormat.UPC_A,
          'UPC-E': BarcodeFormat.UPC_E,
          Code128: BarcodeFormat.CODE_128,
          Code39: BarcodeFormat.CODE_39,
        } as const;
        const hints = new Map();
        hints.set(
          DecodeHintType.POSSIBLE_FORMATS,
          FORMATOS_CODIGO_BARRAS.map((f) => formatoPorNombre[f])
        );
        hints.set(DecodeHintType.TRY_HARDER, true);
        const lector = new BrowserMultiFormatReader(hints);
        const v = video.value;
        if (!v) throw new Error('sin-video');
        activo.value = true;
        controles = await lector.decodeFromConstraints(
          {
            video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          },
          v,
          (resultado) => {
            // Sin resultado = frame sin código: seguir leyendo.
            if (!resultado || !estaEscaneando()) return;
            const codigo = resultado.getText().trim();
            if (!codigo) return;
            detenerEscaner();
            alDetectar(codigo);
          }
        );
      } catch (e) {
        detenerEscaner();
        alFalloCamara(mensajeErrorCamara(e), e);
      }
    } finally {
      abriendo = false;
    }
  }

  return { activo, abrirEscaner, detenerEscaner };
}
