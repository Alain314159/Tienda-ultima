/**
 * Entrega de archivos de respaldo al usuario según la plataforma.
 *
 * Extraído de `useBackupStore.ts` (oleada P2-D): sin Pinia ni estado.
 *
 * Zona RESPALDO-UI (Z4-02): exportar ya no deja el archivo solo en el
 * teléfono. `entregarArchivoRespaldo` guarda (en nativo, en
 * Documents/backups/; en web, descarga) Y abre la hoja de compartir
 * del sistema para que la copia salga del teléfono (WhatsApp/correo/
 * Drive a uno mismo). La subcarpeta no es un capricho: el FileProvider
 * de Android (`file_paths.xml`, SEG-M1) solo expone Documents/backups/,
 * así que un export en la raíz de Documents/ no se podía compartir
 * (la URI quedaba fuera de las rutas concedidas y Share fallaba en el
 * teléfono). El export es `.json` (no `.json.gz`): `BackupFolder.listar`
 * lo filtra fuera, así que ni se lista como copia automática ni la
 * rotación lo borra.
 * Compartir sin cancelar devuelve `compartido: true`, pero eso solo
 * dice que la hoja se completó, no que el archivo quedara guardado
 * fuera: el store lo deja «pendiente de confirmar» hasta que el
 * usuario confirma que lo guardó fuera (ver useBackupStore).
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
  tipo = 'application/json',
  subcarpeta = ''
): Promise<string | null> {
  if (!esNativo()) {
    descargar(new Blob([contenido], { type: tipo }), nombre);
    return null;
  }
  const ruta = subcarpeta ? `${subcarpeta}/${nombre}` : nombre;
  const b64 = aBase64(new TextEncoder().encode(contenido));
  await Filesystem.writeFile({
    path: ruta,
    data: b64,
    directory: Directory.Documents,
    recursive: true,
  });
  return 'Documentos/' + ruta;
}

/** Subcarpeta de Documents/ expuesta por el FileProvider (file_paths.xml). */
export const SUBCARPETA_COMPARTIR = 'backups';

export interface ResultadoEntregaRespaldo {
  /** Ruta en el teléfono (nativo) o null si fue descarga web. */
  destino: string | null;
  /**
   * true solo si la hoja de compartir se completó sin cancelar. NO
   * prueba que el archivo quedara guardado fuera (pudo ir a una app
   * del mismo teléfono o no guardarse): quien llama debe pedir la
   * confirmación del usuario antes de registrar copia fuera.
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
 * el guardado). En nativo el archivo va a Documents/backups/, la
 * única ruta que el FileProvider expone para compartir.
 */
export async function entregarArchivoRespaldo(
  contenido: string,
  nombre: string,
  tipo = 'application/json'
): Promise<ResultadoEntregaRespaldo> {
  const destino = await entregarArchivoTexto(contenido, nombre, tipo, SUBCARPETA_COMPARTIR);
  try {
    if (esNativo()) {
      const { uri } = await Filesystem.getUri({
        path: `${SUBCARPETA_COMPARTIR}/${nombre}`,
        directory: Directory.Documents,
      });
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
