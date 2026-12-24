import { Filesystem, Directory } from '@capacitor/filesystem';
import { esNativo } from './platform';
import { textoDesdeBytes } from './backup';
import { cifrarRespaldo, descifrarSobre, esSobreCifrado } from './claveRespaldo';
import { Log } from './logger';
import { db } from '../db';
import { P } from '../utils/persistencia';

const CARPETA = 'backups';
/** Tope duro de copias en la carpeta; la retención por niveles decide cuáles. */
const MAX_BACKUPS = 30;

/**
 * Fecha de una copia: en web la trae la entrada (`fecha` ISO); en nativo
 * se lee del nombre (`backup-AAAA-MM-DD-HHMM[SS].json.gz`, los viejos sin
 * segundos también valen). Nombre sin fecha reconocible → null.
 */
export function fechaDeBackup(a: ArchivoBackup): Date | null {
  if (a.fecha) {
    const f = new Date(a.fecha);
    if (!Number.isNaN(f.getTime())) return f;
  }
  const m = /^backup-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})?(?:-.+)?\.json\.gz$/.exec(a.name);
  if (!m) return null;
  const [, anio, mes, dia, hora, minuto, segundo] = m;
  if (!anio || !mes || !dia || !hora || !minuto) return null;
  const f = new Date(+anio, +mes - 1, +dia, +hora, +minuto, +(segundo ?? 0));
  return Number.isNaN(f.getTime()) ? null : f;
}

/**
 * Tienda dueña de una copia de la carpeta, según el sufijo del nombre
 * (`backup-<fecha>-<hora>-<tiendaId>.json.gz`, multi-tienda). Las copias
 * anteriores a multi-tienda no llevan sufijo: son de la principal. La
 * carpeta nativa es compartida por todas las tiendas, así que la
 * rotación se aplica por tienda: las copias de una no expulsan las de
 * otra.
 */
export function tiendaDeBackup(nombre: string): string {
  const m = /^backup-\d{4}-\d{2}-\d{2}-\d{6}-(.+)\.json\.gz$/.exec(nombre);
  return m?.[1] ?? 'principal';
}

function inicioDiaLocal(f: Date): number {
  return new Date(f.getFullYear(), f.getMonth(), f.getDate()).getTime();
}

/**
 * Retención por niveles (hoy / ayer / semana / mes), en vez de «las 30
 * últimas seguidas» — que podían ser todas de hoy y dejar sin copia
 * anterior a una corrupción descubierta a la semana.
 *
 * Anclada a la copia más reciente (no al reloj: si la app estuvo meses
 * sin abrir, rotar no borra el historial de golpe; el ancla avanza con
 * cada copia nueva):
 *  - Hoy: hasta 5 (deshacer un error de hoy sin perder la mañana).
 *  - Ayer: hasta 2.
 *  - Últimos 7 días: la última de cada día.
 *  - Últimas 4 semanas: la última de cada semana.
 *  - Últimos 12 meses: la última de cada mes.
 *  - Más viejo: se borra. Sin fecha reconocible: se conserva (no se
 *    borra lo que no se sabe datar), salvo presión del tope.
 * Y siempre el tope duro `max` (30): si los niveles conservan más, se
 * quedan las más recientes (las sin fecha salen primero).
 */
export function seleccionarRetencion(
  archivos: ArchivoBackup[],
  max: number = MAX_BACKUPS
): { conservar: string[]; borrar: string[] } {
  const conFecha = archivos.map((a) => ({ name: a.name, fecha: fechaDeBackup(a) }));
  const ordenados = [...conFecha].sort((x, y) => {
    const fx = x.fecha?.getTime() ?? -Infinity;
    const fy = y.fecha?.getTime() ?? -Infinity;
    if (fy !== fx) return fy - fx;
    return y.name.localeCompare(x.name);
  });
  const ancla = ordenados.find((a) => a.fecha)?.fecha ?? new Date();
  const anclaDia = inicioDiaLocal(ancla);
  const conservar = new Set<string>();
  const cupos = new Map<string, number>();
  const tomar = (clave: string, cupo: number): boolean => {
    const usados = cupos.get(clave) ?? 0;
    if (usados >= cupo) return false;
    cupos.set(clave, usados + 1);
    return true;
  };
  for (const a of ordenados) {
    if (!a.fecha) {
      conservar.add(a.name);
      continue;
    }
    const dias = Math.max(0, Math.round((anclaDia - inicioDiaLocal(a.fecha)) / 86400000));
    let queda = false;
    if (dias === 0) queda = tomar('hoy', 5);
    else if (dias === 1) queda = tomar('ayer', 2);
    else if (dias < 7) queda = tomar('dia-' + dias, 1);
    else if (dias < 35) queda = tomar('semana-' + Math.floor(dias / 7), 1);
    else {
      const meses = (ancla.getFullYear() - a.fecha.getFullYear()) * 12 + (ancla.getMonth() - a.fecha.getMonth());
      if (meses <= 12) queda = tomar('mes-' + a.fecha.getFullYear() + '-' + a.fecha.getMonth(), 1);
    }
    if (queda) conservar.add(a.name);
  }
  // Tope duro: las más recientes primero (ordenados ya va así; las sin
  // fecha quedan al final y salen antes que cualquier copia datada).
  const listaConservar: string[] = [];
  for (const a of ordenados) {
    if (!conservar.has(a.name)) continue;
    if (listaConservar.length < max) listaConservar.push(a.name);
  }
  const setConservar = new Set(listaConservar);
  return {
    conservar: listaConservar,
    borrar: archivos.map((a) => a.name).filter((n) => !setConservar.has(n)),
  };
}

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
      resolve(b64 ?? '');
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
    // Fecha y hora LOCALES con segundos: antes la fecha era UTC y la hora
    // local con resolución de minuto, así que dos guardados en el mismo
    // minuto se pisaban (con el contador cada 10 escrituras eso pasa de
    // verdad) y cerca de medianoche el nombre decía otro día.
    const pad = (n: number) => String(n).padStart(2, '0');
    const iso = `${fecha.getFullYear()}-${pad(fecha.getMonth() + 1)}-${pad(fecha.getDate())}`;
    const hora = pad(fecha.getHours()) + pad(fecha.getMinutes()) + pad(fecha.getSeconds());
    // Multi-tienda: el nombre lleva la tienda dueña de la copia (la
    // principal conserva el nombre histórico, sin sufijo). Sin esto, en
    // la carpeta nativa compartida no se sabría de qué tienda es cada
    // copia y la rotación de una tienda borraría las de otra.
    const tiendaId = (datos as { tiendaId?: unknown } | null)?.tiendaId;
    const sufijo =
      typeof tiendaId === 'string' && tiendaId.trim() && tiendaId !== 'principal'
        ? '-' + tiendaId.trim().replace(/[^A-Za-z0-9_-]/g, '')
        : '';
    const nombre = nombrePersonalizado || `backup-${iso}-${hora}${sufijo}.json.gz`;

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
      const candidatas = [entrada, ...lista.filter((e) => e.nombre !== nombre)];
      // Retención por niveles también al guardar (no solo en `rotar`):
      // cortar a «las 30 últimas» aquí expulsaría la copia del mes antes
      // de que `rotar` pudiera conservarla.
      const { conservar } = seleccionarRetencion(
        candidatas.map((e) => ({ name: e.nombre, fecha: e.fecha })),
        MAX_BACKUPS
      );
      const setConservar = new Set(conservar);
      await guardarListaWeb(candidatas.filter((e) => setConservar.has(e.nombre)));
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
      // Solo copias automáticas (`.json.gz`): los exports compartibles
      // (`respaldo-*.json`) viven en esta misma carpeta porque es la
      // única que el FileProvider expone, y quedan excluidos a
      // propósito: ni se listan como copia automática ni la rotación
      // (que borra desde esta lista) puede llevárselos.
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
   * No toca las exportaciones (respaldo-*.json, que desde el arreglo
   * del compartir viven en esta misma carpeta por el FileProvider)
   * ni los logs: solo las copias automáticas `.json.gz` y los `.tmp`.
   * La carpeta solo se quita si queda vacía; si queda un export
   * dentro, se conserva con él.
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
      // Solo quitar la carpeta si quedó vacía de verdad: un rmdir
      // recursivo se llevaría también los exports `.json` que viven
      // aquí para poder compartirse, y borrar las copias automáticas
      // no debe borrar el archivo que el usuario exportó.
      const resto = await Filesystem.readdir({ path: CARPETA, directory: Directory.Documents });
      if ((resto.files || []).length === 0) {
        const fs = Filesystem as unknown as { rmdir?: (o: unknown) => Promise<void> };
        if (typeof fs.rmdir === 'function') {
          await fs.rmdir({ path: CARPETA, directory: Directory.Documents, recursive: false });
        }
      }
    } catch {
      // La carpeta vacía no molesta: se vuelve a crear al guardar.
    }
    return borrados;
  },

  /**
   * Borra solo las copias automáticas de UNA tienda (eliminar tienda /
   * borrado con alcance de una tienda): las de las demás, en la misma
   * carpeta compartida o lista web, no se tocan. Devuelve cuántas borró.
   */
  async borrarDeTienda(tiendaId: string): Promise<number> {
    const copias = (await this.listar()).filter((a) => tiendaDeBackup(a.name) === tiendaId);
    for (const copia of copias) await this.eliminar(copia.name);
    return copias.length;
  },

  /**
   * Aplica la retención por niveles (hoy/ayer/semana/mes, ver
   * `seleccionarRetencion`) con tope duro `max`. Devuelve cuántas copias
   * borró. Antes conservaba las `max` últimas seguidas: 30 copias podían
   * ser todas de hoy.
   */
  async rotar(max = MAX_BACKUPS) {
    const archivos = await this.listar();
    // Retención por tienda (multi-tienda): cada tienda conserva sus
    // copias por niveles; las de una no cuentan contra el cupo de otra.
    const porTienda = new Map<string, ArchivoBackup[]>();
    for (const a of archivos) {
      const tienda = tiendaDeBackup(a.name);
      porTienda.set(tienda, [...(porTienda.get(tienda) ?? []), a]);
    }
    const borrar: string[] = [];
    for (const lista of porTienda.values()) borrar.push(...seleccionarRetencion(lista, max).borrar);
    const sobrantes = borrar.map((name) => ({ name }));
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
