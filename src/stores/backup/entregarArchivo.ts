/**
 * Entrega de archivos de respaldo al usuario según la plataforma.
 *
 * Extraído de `useBackupStore.ts` (oleada P2-D): sin Pinia ni estado.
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
