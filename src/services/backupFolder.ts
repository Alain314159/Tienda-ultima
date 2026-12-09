import { Filesystem, Directory } from '@capacitor/filesystem';
import { esNativo } from './platform';
import { textoDesdeBytes } from './backup';
import { cifrarRespaldo, descifrarSobre, esSobreCifrado } from './claveRespaldo';
import { Log } from './logger';
import { db } from '../db';
import { P } from '../utils/persistencia';

const CARPETA = 'backups';
const MAX_BACKUPS = 30;

/**
 * En web no hay carpeta persistente (antes `guardar` solo descargaba el
 * archivo y `listar` devolvía siempre []: «Backup ahora» decía que el
 * respaldo estaba creado pero la lista seguía en «Sin backups todavía» y
 * «Restaurar el más reciente» desactivado — hallazgo 3 de la prueba en
 * dos pestañas 2026-12-09). La carpeta web vive en IndexedDB
 * (`db.config`, clave `backupsWeb`): la misma lista cifrada (sobre v2)
 * que en nativo va a `Documents/backups/`, así crear → listar →
 * restaurar funciona de extremo a extremo también en web. No hace falta
 * subir la versión del esquema Dexie: `config` ya es clave/valor.
 * Sacar una copia en archivo sigue siendo posible: cada entrada se puede
 * descargar desde el panel (sobre JSON reimportable) y el export de
 * Ajustes sigue descargando el respaldo plano/cifrado.
 */
export const KEY_LISTA_WEB = 'backupsWeb';

/** Una entrada de la lista web: nombre, fecha ISO y sobre cifrado v2. */
export interface EntradaBackupWeb {
  nombre: string;
  fecha: string;
  sobre: unknown;
}

/** Un archivo de la lista: nombre y, en web, su fecha de guardado. */
export interface ArchivoBackup {
  name: string;
  fecha?: string;
}

async function leerListaWeb(): Promise<EntradaBackupWeb[]> {
  try {
    const rec = await db.config.get(KEY_LISTA_WEB);
    const v = rec?.value;
    if (!Array.isArray(v)) return [];
    return (v as EntradaBackupWeb[]).filter(
      (e) => e && typeof e.nombre === 'string' && typeof e.fecha === 'string' && 'sobre' in e
    );
  } catch (e) {
    Log.warn('BackupFolder: no se pudo leer la lista de respaldos web', e);
    return [];
  }
}

async function guardarListaWeb(lista: EntradaBackupWeb[]): Promise<void> {
  await P(db.config, { key: KEY_LISTA_WEB, value: lista, fecha: new Date().toISOString() });
}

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
  // En web la «carpeta» es la lista de IndexedDB (ver cabecera): el
  // respaldo se guarda CIFRADO (sobre v2, ver claveRespaldo.ts) y es
  // reimportable por la app en este mismo navegador (la clave del
  // dispositivo vive en su almacenamiento local). Para llevarlo a otro
  // teléfono hay que usar el export plano o el export cifrado con
  // contraseña de Ajustes, o «Descargar» la entrada desde el panel.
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
      // Web: guardar el SOBRE en la lista de IndexedDB (ver cabecera).
      // Antes se descargaba el archivo y no quedaba registro en ningún
      // sitio: la lista siempre estaba vacía y nada se podía restaurar.
      // NO se descarga aquí: el autosave dispara `guardar` cada 10
      // operaciones y al salir — descargar en cada disparo llenaría la
      // carpeta de Descargas. Para sacar una copia en archivo están el
      // botón «Descargar» de cada entrada y el export de Ajustes.
      const lista = await leerListaWeb();
      const entrada: EntradaBackupWeb = { nombre, fecha: new Date().toISOString(), sobre };
      const actualizada = [entrada, ...lista.filter((e) => e.nombre !== nombre)].slice(0, MAX_BACKUPS);
      await guardarListaWeb(actualizada);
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

  async listar(): Promise<ArchivoBackup[]> {
    if (!esNativo()) {
      const lista = await leerListaWeb();
      return lista.map((e) => ({ name: e.nombre, fecha: e.fecha })).sort((a, b) => b.name.localeCompare(a.name));
    }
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
   * Devuelve el contenido GUARDADO de un respaldo SIN descifrar: el sobre
   * cifrado v2 tal cual (web: de la lista; nativo: el JSON del archivo).
   * Lo usa el store para que «Último respaldo» de Ajustes apunte al
   * respaldo más reciente de verdad (carpeta o snapshot automático), y
   * el panel para descargar una copia en archivo. Null si no existe o
   * no se puede leer; nunca descifra ni pide el PIN.
   */
  async leerCrudo(nombre: string): Promise<unknown | null> {
    if (!esNativo()) {
      const lista = await leerListaWeb();
      return lista.find((e) => e.nombre === nombre)?.sobre ?? null;
    }
    try {
      const r = await Filesystem.readFile({
        path: `${CARPETA}/${nombre}`,
        directory: Directory.Documents,
      });
      const bin = atob(String(r.data));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return JSON.parse(await textoDesdeBytes(bytes));
    } catch (e) {
      Log.warn('BackupFolder: no se pudo leer ' + nombre, e);
      return null;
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
    if (!esNativo()) {
      const lista = await leerListaWeb();
      const entrada = lista.find((e) => e.nombre === nombre);
      if (!entrada) return null;
      const obj: unknown = entrada.sobre;
      // Un sobre cifrado con el PIN y sin clave de sesión en memoria
      // lanza ErrorClaveRespaldo (PIN_REQUERIDO): se propaga como en
      // nativo para que la UI pueda pedir el PIN. Solo el sobre ilegible
      // o con JSON roto devuelve null.
      if (!esSobreCifrado(obj)) return obj;
      const plano = await descifrarSobre(obj, opts?.pin);
      try {
        return JSON.parse(plano);
      } catch (e) {
        console.error('BackupFolder.leer: JSON roto en ' + nombre, e);
        return null;
      }
    }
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
    if (!esNativo()) {
      const lista = await leerListaWeb();
      await guardarListaWeb(lista.filter((e) => e.nombre !== nombre));
      return;
    }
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
   * datos). En web borra la lista de IndexedDB. Devuelve cuántos
   * respaldos borró. Best-effort por archivo: un archivo que no se pueda
   * borrar no impide borrar los demás. La carpeta en sí se intenta
   * quitar al final (rmdir si el plugin lo ofrece); si queda vacía no
   * pasa nada: el próximo respaldo la vuelve a crear.
   * No toca las exportaciones sueltas en Documents/ (respaldo-tienda-*.json,
   * cuadre-*.pdf) ni los logs: solo la carpeta `backups/`.
   */
  async borrarTodo() {
    if (!esNativo()) {
      const lista = await leerListaWeb();
      await guardarListaWeb([]);
      return lista.length;
    }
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
    // Solo nativo: los temporales huérfanos viven en la carpeta del
    // plugin Filesystem; en web no hay .tmp que limpiar y el readdir
    // dejaría un aviso espurio en el log en cada rotación.
    if (!esNativo()) return sobrantes.length;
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
    const ultimo = archivos[0] ? archivos[0].name : null;
    // En web cada entrada trae su fecha de guardado: es la que usa
    // «Último respaldo» de Ajustes para no contradecir a este panel.
    // En nativo no se conoce la fecha sin leer el archivo: null.
    const fechaUltimo = archivos[0]?.fecha ?? null;
    return {
      cantidad: archivos.length,
      ultimo,
      fechaUltimo,
      archivos: archivos.map((a) => a.name),
    };
  },
};
