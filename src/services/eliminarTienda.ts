// ============================================================
// Eliminar una tienda entera (revisión multi-tienda 2026-12-24)
// ============================================================
//
// Vive fuera de registroTiendas.ts porque borrar también las copias
// automáticas exige backupFolder, que importa db.ts, que importa el
// registro: dentro del registro sería un ciclo de módulos (lo caza
// dependency-cruiser). Aquí la flecha va en un solo sentido.

import Dexie from 'dexie';
import { BackupFolder } from './backupFolder';
import { Storage } from './storage';
import {
  ID_TIENDA_PRINCIPAL,
  claveLocal,
  guardarRegistro,
  leerRegistro,
  purgarClavesLocalesDeTienda,
  tiendaCargada,
} from './registroTiendas';

/**
 * Elimina una tienda que no sea la principal, ni la cargada en esta
 * pestaña, ni la activa del registro: borra su base Dexie entera, sus
 * claves locales con sufijo y sus copias automáticas de la carpeta
 * compartida, y la quita del registro. La principal no se borra por
 * este camino (es la que conoce el teléfono viejo y el respaldo viejo
 * sin tiendaId); la cargada tampoco (su base está abierta aquí) ni la
 * activa (puede estar abierta en otra pestaña). Una matriz con
 * sucursales tampoco, hasta borrar o reasignar las sucursales.
 *
 * Orden: primero la base y las copias, después el registro, RELEÍDO
 * tras los `await`: guardar el registro leído al principio pisaría
 * lo que otra pestaña hubiera creado, renombrado o cambiado mientras
 * se borraba. Si el borrado de la base falla, el registro queda
 * intacto y se puede reintentar.
 */
export async function eliminarTienda(id: string): Promise<void> {
  if (id === ID_TIENDA_PRINCIPAL) throw new Error('La tienda principal no se puede eliminar');
  const registro = leerRegistro();
  const tienda = registro.tiendas.find((t) => t.id === id);
  if (!tienda) throw new Error('Esa tienda no está en este teléfono');
  if (tiendaCargada().id === id || registro.activaId === id) {
    throw new Error('Cambia a otra tienda antes de eliminar esta');
  }
  if (registro.tiendas.some((t) => t.matrizId === id)) {
    throw new Error('Esta tienda es matriz de otra: elimina primero sus sucursales');
  }
  await Dexie.delete(tienda.dbNombre);
  purgarClavesLocalesDeTienda(id, tienda.dbNombre);
  // Las marcas del autosave viven en Capacitor Preferences en nativo
  // (services/storage.ts), no en localStorage: también caen.
  // Best-effort, como el resto de la purga.
  try {
    await Promise.all([
      Storage.remove(claveLocal('autosave_ultimoHash', id)),
      Storage.remove(claveLocal('autosave_ultimaFecha', id)),
    ]);
  } catch {
    // Una marca huérfana con el id de una tienda que ya no existe no
    // se lee desde ninguna tienda viva.
  }
  // Sus copias automáticas de la carpeta compartida (nativo) o de la
  // lista web: eliminar la tienda y dejar sus copias restaurables
  // sería no eliminarla. Best-effort por copia, como el resto de la
  // purga; la clave del dispositivo NO cae: abre las copias de las
  // demás tiendas.
  try {
    await BackupFolder.borrarDeTienda(id);
  } catch (e) {
    console.warn('eliminarTienda: no se pudieron borrar las copias automáticas de la tienda', e);
  }
  // Registro releído tras los await (ver cabecera): se quita solo esta
  // tienda de la lista vigente, sin revertir cambios de otra pestaña.
  // Si otra pestaña la dejó activa mientras se borraba, la activa
  // vuelve a la principal: no puede apuntar a una tienda que ya no está.
  const vigente = leerRegistro();
  vigente.tiendas = vigente.tiendas.filter((t) => t.id !== id);
  if (vigente.activaId === id) vigente.activaId = ID_TIENDA_PRINCIPAL;
  guardarRegistro(vigente);
}
