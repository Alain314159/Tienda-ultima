/**
 * Escáner QR de SyncWifi: cámara trasera, bucle de lectura con jsQR y
 * linterna.
 *
 * Extraído de `SyncWifi.vue` (oleada P2-D). El componente padre sigue
 * siendo dueño de la fase y del rol: el composable solo recibe cómo saber
 * si se está escaneando, qué tipo de código se espera y qué hacer cuando
 * aparece uno válido o la cámara falla.
 */
import { nextTick, ref } from 'vue';
import type { Ref } from 'vue';
import { leerQr, ERROR_QR_VENDOR } from '../../sync/qr';
import { esCodigoEnlace, limpiarCodigo } from '../../sync/codigo';
import { toastMsg } from '../../utils/toast';

/** Mensaje cuando el lector QR no se pudo cargar (la primera vez necesita internet). */
export const MENSAJE_QR_SIN_INTERNET =
  'El lector de códigos QR necesita internet la primera vez: conéctate una vez y después funciona sin internet. Mientras tanto puedes pegar el código.';

export function useEscanerQr(opts: {
  video: Ref<HTMLVideoElement | null>;
  lienzo: Ref<HTMLCanvasElement | null>;
  estaEscaneando: () => boolean;
  /** 'respuesta' si el rol es creador (espera la respuesta), 'oferta' si se une. */
  tipoEsperado: () => 'respuesta' | 'oferta';
  alDetectar: (codigo: string) => void;
  alFalloCamara: (mensaje: string, e: unknown) => void;
  /** El vendor jsQR no se pudo cargar (W-P4): no hay bucle que reintentar. */
  alLectorNoDisponible?: (mensaje: string) => void;
}) {
  const { video, lienzo, estaEscaneando, tipoEsperado, alDetectar, alFalloCamara, alLectorNoDisponible } = opts;
  /** La cámara trasera tiene linterna y se puede encender. */
  const linternaDisponible = ref(false);
  const linterna = ref(false);

  let flujo: MediaStream | null = null;
  let temporizador: ReturnType<typeof setTimeout> | undefined;

  function detenerCamara(): void {
    clearTimeout(temporizador);
    temporizador = undefined;
    for (const pista of flujo?.getTracks() ?? []) pista.stop();
    flujo = null;
    linterna.value = false;
    linternaDisponible.value = false;
  }

  /** Por qué no se pudo abrir la cámara, y qué hacer en cada caso. */
  function mensajeCamara(e: unknown): string {
    if (e instanceof DOMException) {
      if (e.name === 'NotAllowedError' || e.name === 'SecurityError')
        return 'La cámara está bloqueada para la app. Actívala en Ajustes → Aplicaciones → Tienda Pro → Permisos → Cámara y vuelve a intentarlo. Mientras tanto puedes pegar el código.';
      if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')
        return 'No se encontró una cámara trasera en este teléfono. Pega el código en su lugar.';
      if (e.name === 'NotReadableError' || e.name === 'AbortError')
        return 'Otra aplicación está usando la cámara. Ciérrala y vuelve a intentarlo, o pega el código.';
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia)
      return 'Este teléfono no permite abrir la cámara desde la app. Pega el código en su lugar.';
    return 'No se pudo abrir la cámara. Pega el código en su lugar.';
  }

  async function abrirCamara(): Promise<void> {
    try {
      flujo = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      // El vídeo a pantalla completa se monta al cambiar de fase.
      await nextTick();
      const v = video.value;
      if (!v) throw new Error('sin-video');
      v.srcObject = flujo;
      await v.play().catch(() => undefined);
      // Linterna: solo si la cámara trasera dice tenerla (WebView/Capacitor).
      const pista = flujo.getVideoTracks()[0];
      const capacidades = (pista?.getCapabilities?.() ?? {}) as { torch?: boolean };
      linternaDisponible.value = capacidades.torch === true;
      linterna.value = false;
      bucle();
    } catch (e) {
      alFalloCamara(mensajeCamara(e), e);
    }
  }

  async function alternarLinterna(): Promise<void> {
    const pista = flujo?.getVideoTracks()[0];
    if (!pista) return;
    try {
      await pista.applyConstraints({ advanced: [{ torch: !linterna.value }] } as unknown as MediaTrackConstraints);
      linterna.value = !linterna.value;
    } catch {
      toastMsg('Este teléfono no permite encender la linterna desde aquí');
    }
  }

  /** Lee la cámara varias veces por segundo hasta encontrar un código válido. */
  function bucle(): void {
    temporizador = undefined;
    const v = video.value;
    const c = lienzo.value;
    if (!estaEscaneando() || !v || !c) return;
    if (v.readyState < 2 || v.videoWidth === 0) {
      temporizador = setTimeout(bucle, 200);
      return;
    }
    // R4 P6: el lienzo de decodificación se capa a ~640 px en su lado
    // mayor (la skill de QR lo recomienda: decodificar fotogramas
    // 4K enteros gasta batería y memoria sin mejorar la lectura).
    const ancho = Math.min(640, v.videoWidth);
    const alto = Math.round((ancho * v.videoHeight) / v.videoWidth);
    c.width = ancho;
    c.height = alto;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, ancho, alto);
    leerQr(ctx.getImageData(0, 0, ancho, alto))
      .then((texto) => {
        const codigo = texto ? limpiarCodigo(texto) : '';
        if (esCodigoEnlace(codigo, tipoEsperado())) {
          detenerCamara();
          alDetectar(codigo);
        } else if (estaEscaneando()) temporizador = setTimeout(bucle, 250);
      })
      .catch((e) => {
        // W-P4: si el vendor no cargó (primera vez sin internet), reintentar
        // cada 300 ms para siempre no lo arregla: se avisa una vez y se para
        // el bucle (queda «Pegar el código»). Cualquier otro error de lectura
        // sigue reintentando como antes.
        if (e instanceof Error && e.message === ERROR_QR_VENDOR) {
          detenerCamara();
          if (alLectorNoDisponible) alLectorNoDisponible(MENSAJE_QR_SIN_INTERNET);
          return;
        }
        if (estaEscaneando()) temporizador = setTimeout(bucle, 300);
      });
  }

  return { linterna, linternaDisponible, abrirCamara, detenerCamara, alternarLinterna };
}
