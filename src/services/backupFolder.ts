import { Filesystem, Directory } from '@capacitor/filesystem';
import { esNativo } from './platform';
import { textoDesdeBytes } from './backup';
import { cifrarRespaldo, descifrarSobre, esSobreCifrado, ErrorClaveRespaldo } from './claveRespaldo';
import { Log } from './logger';

const CARPETA = 'backups';
const MAX_BACKUPS = 30;

/**
 * ¿El error es por falta de espacio? El nombre estándar es
 * QuotaExceededError (IndexedDB/localStorage/Filesystem); en algunos
 * WebView llega como DOMException con code 22 o en el mensaje.
 */
export function esErrorCuota(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const o = e as Record<string, unknown>;
  if (o.name === 'QuotaExceededError' || o.code === 22) return true;
  const msg = typeof o.message === 'string' ? o.message : '';
  return /quotaexceeded|quota exceeded|no space|enospc|espacio insuficiente/i.test(msg);
}

// Comprimir texto a Blob (gzip si el navegador lo soporta)
async function comprimirGzip(texto: string) {
  if (typeof CompressionStream !== 'undefined') {
    try {
      const stream = new Blob([texto]).stream().pipeThrough(new CompressionStream('gzip'));
      return await new Response(stream).blob();
    } catch (e) {
      console.warn('gzip fallo, sin comprimir:', e);
    }
  }
  return new Blob([texto]);
}

// Convertir Blob a base64 (formato que espera Filesystem)
async function blobABase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      const b64 = String(result).split(',')[1];
      resolve(b64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export const BackupFolder = {
  // En web no hay carpeta persistente: usar descarga.
  // El archivo se descarga CIFRADO (sobre v2, ver claveRespaldo.ts): el
  // sobre es JSON texto, así que sigue siendo reimportable por la app en
  // este mismo navegador (la clave del dispositivo vive en su
  // almacenamiento local). Para llevarlo a otro teléfono hay que usar el
  // export plano o el export cifrado con contraseña de Ajustes.
  async guardar(datos: unknown, nombrePersonalizado: string | null = null) {
    const fecha = new Date();
    const iso = fecha.toISOString().slice(0, 10);
    const hora = String(fecha.getHours()).padStart(2, '0') + String(fecha.getMinutes()).padStart(2, '0');
    const nombre = nombrePersonalizado || `backup-${iso}-${hora}.json.gz`;

    const json = JSON.stringify(datos);
    // P2-C (1.11): el autosave ya no sale en claro. Si el cifrado falla,
    // guardar LANZA y no escribe nada en claro: un fallo silencioso que
    // dejara copias legibles en la carpeta compartida sería peor que no
    // guardar (el autosave lo reintenta y avisa).
    const sobre = await cifrarRespaldo(json);

    if (!esNativo()) {
      // Web: descargar el SOBRE como JSON PLANO (texto, no gzip binario).
      // Antes se descargaba el blob gzip con el nombre sin ".gz": un .json
      // binario que la propia app no podía re-importar (readAsText →
      // basura → "Datos invalidos").
      const url = URL.createObjectURL(new Blob([JSON.stringify(sobre)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = nombre.replace('.gz', '');
      a.click();
      URL.revokeObjectURL(url);
      return nombre;
    }

    // Nativo: comprimir el SOBRE y escribir en Directory.Documents.
    // Escritura atómica (1.4): primero a un archivo temporal y luego
    // renombrado al nombre final. Un corte (apagón, app cerrada) a mitad
    // ya no deja un respaldo a medias con nombre de respaldo válido: o
    // está el viejo completo, o el nuevo completo; el .tmp huérfano se
    // ignora al listar y se limpia en la siguiente rotación.
    const blob = await comprimirGzip(JSON.stringify(sobre));
    const b64 = await blobABase64(blob);
    const temporal = `${CARPETA}/${nombre}.tmp`;
    try {
      await Filesystem.writeFile({
        path: temporal,
        data: b64,
        directory: Directory.Documents,
        recursive: true,
      });
      await Filesystem.rename({ from: temporal, to: `${CARPETA}/${nombre}`, directory: Directory.Documents });
    } catch (e) {
      // No dejar el temporal a medias: si el renombrado falló, el
      // respaldo no existe y el temporal es basura.
      try {
        await Filesystem.deleteFile({ path: temporal, directory: Directory.Documents });
      } catch (e2) {
        Log.warn('BackupFolder: no se pudo limpiar el temporal tras fallo', e2);
      }
      throw e;
    }
    return nombre;
  },

  async listar() {
    if (!esNativo()) return [];
    try {
      const r = await Filesystem.readdir({
        path: CARPETA,
        directory: Directory.Documents,
      });
      return (r.files || []).filter((f) => f.name.endsWith('.json.gz')).sort((a, b) => b.name.localeCompare(a.name));
    } catch (e) {
      Log.warn('BackupFolder: no se pudo listar la carpeta de respaldos', e);
      return [];
    }
  },

  /**
   * Lee un respaldo de la carpeta y devuelve los datos.
   * Compatibilidad hacia atrás (P2-C): los autosaves viejos en claro
   * (gzip con el JSON de los datos dentro) se leen igual que siempre; los
   * nuevos vienen en un sobre cifrado v2 (`cifrado: true`) y se descifran
   * aquí. `opts.pin` es el PIN con el que se cifró el sobre, necesario
   * cuando no hay clave de sesión en memoria (p. ej. tras recargar).
   * Un fallo de descifrado LANZA `ErrorClaveRespaldo` (PIN_REQUERIDO o
   * CLAVE_INCORRECTA): el archivo NO se borra ni se modifica y la UI
   * puede pedir el PIN o mostrar el motivo. Solo el archivo ilegible o
   * con JSON roto devuelve null, como antes.
   */
  async leer(nombre: string, opts?: { pin?: string }) {
    if (!esNativo()) return null;
    let texto: string;
    try {
      const r = await Filesystem.readFile({
        path: `${CARPETA}/${nombre}`,
        directory: Directory.Documents,
      });
      // r.data es base64. Convertir a bytes y dejar que el helper compartido
      // decida gzip-vs-plano por magic bytes (mismo criterio que el import
      // de Ajustes — por si un .json.gz viejo fue renombrado a mano).
      const bin = atob(String(r.data));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      texto = await textoDesdeBytes(bytes);
    } catch (e) {
      console.error('BackupFolder.leer', e);
      return null;
    }
    let obj: unknown;
    try {
      obj = JSON.parse(texto);
    } catch (e) {
      console.error('BackupFolder.leer: JSON roto en ' + nombre, e);
      return null;
    }
    if (!esSobreCifrado(obj)) return obj;
    const plano = await descifrarSobre(obj, opts?.pin);
    return JSON.parse(plano);
  },

  async eliminar(nombre: string) {
    if (!esNativo()) return;
    try {
      await Filesystem.deleteFile({
        path: `${CARPETA}/${nombre}`,
        directory: Directory.Documents,
      });
    } catch (e) {
      Log.warn('BackupFolder: no se pudo borrar ' + nombre, e);
    }
  },

  /**
   * Borra TODA la carpeta de respaldos (P1-B, al cerrar sesión y borrar
   * datos). Solo en nativo; en web no hay carpeta y no hace nada.
   * Devuelve cuántos respaldos borró. Best-effort por archivo: un archivo
   * que no se pueda borrar no impide borrar los demás. La carpeta en sí
   * se intenta quitar al final (rmdir si el plugin lo ofrece); si queda
   * vacía no pasa nada: el próximo respaldo la vuelve a crear.
   * No toca las exportaciones sueltas en Documents/ (respaldo-tienda-*.json,
   * cuadre-*.pdf) ni los logs: solo la carpeta `backups/`.
   */
  async borrarTodo() {
    if (!esNativo()) return 0;
    const archivos = await this.listar();
    let borrados = 0;
    for (const a of archivos) {
      try {
        await Filesystem.deleteFile({
          path: `${CARPETA}/${a.name}`,
          directory: Directory.Documents,
        });
        borrados++;
      } catch (e) {
        Log.warn('BackupFolder: no se pudo borrar ' + a.name, e);
      }
    }
    // Temporales huérfanos (.tmp) que listar() no muestra.
    try {
      const r = await Filesystem.readdir({ path: CARPETA, directory: Directory.Documents });
      for (const f of r.files || []) {
        if (f.name.endsWith('.tmp')) {
          try {
            await Filesystem.deleteFile({
              path: `${CARPETA}/${f.name}`,
              directory: Directory.Documents,
            });
          } catch {
            // Un temporal que no se deja borrar no es un respaldo.
          }
        }
      }
    } catch {
      // Sin carpeta no hay nada que limpiar.
    }
    try {
      const fs = Filesystem as unknown as { rmdir?: (o: unknown) => Promise<void> };
      if (typeof fs.rmdir === 'function') {
        await fs.rmdir({ path: CARPETA, directory: Directory.Documents, recursive: true });
      }
    } catch {
      // La carpeta vacía no molesta: se vuelve a crear al guardar.
    }
    return borrados;
  },

  async rotar(max = MAX_BACKUPS) {
    const archivos = await this.listar();
    const sobrantes = archivos.slice(max);
    for (const a of sobrantes) {
      await this.eliminar(a.name);
    }
    // Temporales huérfanos de escrituras interrumpidas (apagón a mitad del
    // guardado): nunca son respaldos válidos y no los lista `listar()`.
    try {
      const r = await Filesystem.readdir({ path: CARPETA, directory: Directory.Documents });
      for (const f of r.files || []) {
        if (f.name.endsWith('.tmp')) await this.eliminar(f.name);
      }
    } catch (e) {
      Log.warn('BackupFolder: no se pudieron limpiar los temporales', e);
    }
    return sobrantes.length;
  },

  async info() {
    const archivos = await this.listar();
    return {
      cantidad: archivos.length,
      ultimo: archivos[0] ? archivos[0].name : null,
      archivos: archivos.map((a) => a.name),
    };
  },
};
