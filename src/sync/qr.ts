/**
 * QR de enlace: dibujar y leer. Las librerías se cargan solo cuando se usan,
 * para no pesar en el arranque de la app.
 */

/** Píxeles RGBA de una imagen, como los entrega un canvas. */
export interface ImagenQr {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Corrección de errores del QR de emparejamiento (W-M6): 'M' (~15 % de
 * palabras recuperables) en vez de 'L' (~7 %): el QR se lee con brillo
 * bajo o reflejos; el código crece poco (el texto es un código corto).
 */
export const NIVEL_CORRECCION_QR = 'M' as const;

/**
 * Margen del QR de emparejamiento, en módulos (R4 P2): la skill de QR
 * exige ≥4 para códigos fotografiados — con 1 el decodificador no
 * distingue bien los patrones de búsqueda de la zona de silencio y la
 * lectura falla. 4 es el valor por defecto de la librería.
 */
export const MARGEN_QR = 4 as const;

/** El vendor de QR no se pudo cargar (la primera vez necesita internet): distinto de «no hay QR en la imagen». */
export const ERROR_QR_VENDOR = 'qr-vendor-no-disponible';

/** Dibuja el código en un canvas. Rechaza si el texto no cabe en un QR. */
export async function qrACanvas(lienzo: HTMLCanvasElement, texto: string): Promise<void> {
  let toCanvas: typeof import('qrcode').toCanvas;
  try {
    // La anotación no se puede escribir como tipo importado directo
    // (el módulo usa `export =`): se infiere de la importación.
    toCanvas = (await import('qrcode')).toCanvas;
  } catch {
    // W-P4: como leerQr, el vendor de dibujo tampoco está en el precache.
    throw new Error(ERROR_QR_VENDOR);
  }
  await new Promise<void>((resolver, rechazar) => {
    toCanvas(
      lienzo,
      texto,
      { errorCorrectionLevel: NIVEL_CORRECCION_QR, margin: MARGEN_QR, width: 320 },
      (e: Error | null | undefined) => {
        if (e) rechazar(e);
        else resolver();
      }
    );
  });
}

/** Lee el texto de un QR en una imagen, o null si no hay ninguno. */
export async function leerQr(imagen: ImagenQr): Promise<string | null> {
  let jsQR: typeof import('jsqr').default;
  try {
    jsQR = (await import('jsqr')).default;
  } catch {
    // W-P4: el vendor no está en el precache y sin internet la importación
    // dinámica falla. Antes el escáner reintentaba en silencio para siempre;
    // ahora el error tiene nombre propio para que la UI avise.
    throw new Error(ERROR_QR_VENDOR);
  }
  const leido = jsQR(imagen.data, imagen.width, imagen.height, { inversionAttempts: 'dontInvert' });
  return leido ? leido.data : null;
}
