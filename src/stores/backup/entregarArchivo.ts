/**
 * Entrega de archivos de respaldo al usuario según la plataforma.
 *
 * Extraído de `useBackupStore.ts` (oleada P2-D): sin Pinia ni estado.
 */
import { Filesystem, Directory } from '@capacitor/filesystem';
import { aBase64 } from '../../services/backup';
import { esNativo } from '../../services/platform';

export function descargar(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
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
