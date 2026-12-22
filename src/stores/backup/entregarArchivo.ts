/**
 * Entrega de archivos de respaldo al usuario según la plataforma.
 *
 * Extraído de `useBackupStore.ts` (oleada P2-D): sin Pinia ni estado.
 *
 * Zona RESPALDO-UI (Z4-02): exportar ya no deja el archivo solo en el
 * teléfono. `entregarArchivoRespaldo` guarda como siempre (Documents/
 * en nativo, descarga en web) Y abre la hoja de compartir del sistema
 * para que la copia salga del teléfono (WhatsApp/correo/Drive a uno
 * mismo). Solo si el compartir se completa sin cancelar se devuelve
 * `compartido: true`, que es lo que el store registra como copia fuera.
 * Cancelar la hoja no es un error: el archivo queda guardado y no se
 * registra copia fuera.
 */
import { Filesystem, Directory } from '@capacitor/filesystem';
import { aBase64 } from '../../services/backup';
import { esNativo } from '../../services/platform';

export function descargar(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  // R4 M12: revocar el object URL justo tras el clic puede matar la
  // descarga antes de que el navegador la arranque; 1 s de margen es
  // suficiente para que empiece y no deja el blob colgando.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Entrega un archivo de texto al usuario según la plataforma:
 * - Web: descarga del navegador (blob + <a download>). Devuelve null.
 * - Nativo (Android WebView): la descarga de blob: NO funciona — el
 *   WebView no tiene gestor de descargas para ese esquema. Se escribe
 *   directamente en Documents/ con el plugin Filesystem y devuelve la
 *   ruta usada (para que el toast le diga al usuario dónde quedó).
 */
export async function entregarArchivoTexto(
  contenido: string,
  nombre: string,
  tipo = 'application/json'
): Promise<string | null> {
  if (!esNativo()) {
    descargar(new Blob([contenido], { type: tipo }), nombre);
    return null;
  }
  const b64 = aBase64(new TextEncoder().encode(contenido));
  await Filesystem.writeFile({
    path: nombre,
    data: b64,
    directory: Directory.Documents,
    recursive: true,
  });
  return 'Documentos/' + nombre;
}

export interface ResultadoEntregaRespaldo {
  /** Ruta en el teléfono (nativo) o null si fue descarga web. */
  destino: string | null;
  /**
   * true solo si la hoja de compartir se completó sin cancelar. Es la
   * única señal de que la copia salió del teléfono; guardar en
   * Documents/ o descargar en el mismo teléfono no cuenta.
   */
  compartido: boolean;
  /** El usuario canceló la hoja de compartir (el archivo sí quedó guardado). */
  cancelado: boolean;
}

function esCancelacion(e: unknown): boolean {
  if (e instanceof Error) {
    if (e.name === 'AbortError') return true;
    if (/cancel/i.test(e.message)) return true;
  }
  return false;
}

/**
 * Guarda el respaldo y abre la hoja de compartir, en ese orden: si el
 * compartir falla o se cancela, la copia guardada en el teléfono ya
 * existe y no se pierde nada. Nunca lanza por el compartir (solo por
 * el guardado): el resultado dice si salió del teléfono o no.
 */
export async function entregarArchivoRespaldo(
  contenido: string,
  nombre: string,
  tipo = 'application/json'
): Promise<ResultadoEntregaRespaldo> {
  const destino = await entregarArchivoTexto(contenido, nombre, tipo);
  try {
    if (esNativo()) {
      const { uri } = await Filesystem.getUri({ path: nombre, directory: Directory.Documents });
      const { Share } = await import('@capacitor/share');
      await Share.share({
        title: 'Respaldo de Tienda Pro',
        text: 'Copia de respaldo de Tienda Pro. Guárdala fuera del teléfono.',
        files: [uri],
        dialogTitle: 'Compartir respaldo fuera del teléfono',
      });
      return { destino, compartido: true, cancelado: false };
    }
    // Web: compartir el archivo si el navegador lo permite. Si no
    // (escritorio sin Web Share de archivos, o gesto ya caducado tras
    // el cifrado), la descarga ya hecha es la entrega y no se registra
    // copia fuera: el archivo puede haber quedado en el mismo equipo.
    const archivo = new File([contenido], nombre, { type: tipo });
    const nav = navigator as Navigator & {
      canShare?: (datos: { files: File[] }) => boolean;
      share?: (datos: { title: string; text: string; files: File[] }) => Promise<void>;
    };
    if (nav.share && nav.canShare && nav.canShare({ files: [archivo] })) {
      await nav.share({
        title: 'Respaldo de Tienda Pro',
        text: 'Copia de respaldo de Tienda Pro. Guárdala fuera del teléfono.',
        files: [archivo],
      });
      return { destino, compartido: true, cancelado: false };
    }
    return { destino, compartido: false, cancelado: false };
  } catch (e) {
    return { destino, compartido: false, cancelado: esCancelacion(e) };
  }
}
