/**
 * Identidad de tienda para la sincronización (multi-tienda, frente 04).
 *
 * El registro de tiendas vive fuera de las bases (contrato de la oleada
 * multi-tienda): localStorage `tiendaPro:registroTiendas` con
 * `{version:1, activaId, tiendas:[{id,nombre,dbNombre,rol,matrizId?,creadaEn}]}`.
 * La primera tienda es `principal` sobre la base histórica; las demás
 * llevan id uuid y base propia.
 *
 * Este módulo NO importa `services/registroTiendas` (zona registro):
 * lee la clave del contrato directamente para que la zona sync no
 * dependa de un archivo que aterriza en paralelo. Si el registro no
 * existe o está corrupto, la tienda activa es `principal`: es el
 * comportamiento de siempre (una sola tienda) y el defecto de todo lo
 * viejo (teléfono sin actualizar, payload sin `tiendaId`).
 *
 * Reglas que impone sync con esta identidad:
 * - WiFi: el saludo `hola` lleva `tiendaId` + `nombreTienda`; si el
 *   otro teléfono está en otra tienda se rechaza antes de pedir o
 *   aplicar una sola fila (cero filas, mensaje llano).
 * - Nube: el servidor de hoy es tienda = uid (migraciones 0001/0003:
 *   `sync_registros` con PK `(user_id, tabla, registro_id)` y
 *   `tienda_de(uid)`), sin entidad tienda. Hasta que la migración
 *   `0010_tiendas_entidad.sql` esté aplicada y verificada en
 *   producción, una tienda que no sea la principal NO sincroniza con
 *   la nube: subirla mezclaría sus filas con las de la principal bajo
 *   el mismo uid. Se bloquea con mensaje claro; la principal sigue
 *   igual que siempre y la tienda nueva funciona en local y por WiFi.
 */

/** Id fijo de la tienda de siempre, igual en todos los teléfonos. */
export const TIENDA_PRINCIPAL_ID = 'principal';

/** Nombre llano de la principal cuando el registro no trae otro. */
export const NOMBRE_TIENDA_PRINCIPAL = 'la tienda de siempre';

/** Clave del registro de tiendas (contrato multi-tienda). */
export const CLAVE_REGISTRO_TIENDAS = 'tiendaPro:registroTiendas';

export interface IdentidadTienda {
  id: string;
  nombre: string;
}

/** Almacenamiento mínimo (localStorage o falso en tests). */
export interface AlmacenTiendas {
  getItem(clave: string): string | null;
}

function textoLimpio(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length > 0 && t.length <= max ? t : null;
}

/**
 * Identidad de la tienda activa según el registro. Sin registro, con
 * registro corrupto o con una activa que no está en la lista, devuelve
 * la principal: nunca inventa una tienda ni bloquea la de siempre por
 * un registro a medias (un apagón al crear la segunda tienda no puede
 * dejar la principal sin sincronizar).
 */
export function identidadTiendaActiva(almacen?: AlmacenTiendas | null): IdentidadTienda {
  const principal: IdentidadTienda = { id: TIENDA_PRINCIPAL_ID, nombre: NOMBRE_TIENDA_PRINCIPAL };
  let crudo: string | null = null;
  try {
    const a = almacen ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    crudo = a?.getItem(CLAVE_REGISTRO_TIENDAS) ?? null;
  } catch {
    return principal;
  }
  if (!crudo) return principal;
  try {
    const registro = JSON.parse(crudo) as { activaId?: unknown; tiendas?: unknown };
    if (!registro || typeof registro !== 'object' || !Array.isArray(registro.tiendas)) return principal;
    const activaId = textoLimpio(registro.activaId, 256);
    if (!activaId) return principal;
    for (const entrada of registro.tiendas) {
      if (!entrada || typeof entrada !== 'object') continue;
      const t = entrada as { id?: unknown; nombre?: unknown };
      if (textoLimpio(t.id, 256) !== activaId) continue;
      return {
        id: activaId,
        nombre: textoLimpio(t.nombre, 300) ?? (activaId === TIENDA_PRINCIPAL_ID ? NOMBRE_TIENDA_PRINCIPAL : activaId),
      };
    }
    // La activa no está en la lista: registro a medias. Si dice ser la
    // principal, principal; si dice ser otra que no existe, no se
    // sincroniza como si fuera la principal (mezclaría), pero tampoco
    // se inventa nombre: el id basta para el mensaje y para bloquear
    // la nube.
    return activaId === TIENDA_PRINCIPAL_ID ? principal : { id: activaId, nombre: activaId };
  } catch {
    return principal;
  }
}

/** ¿Es la tienda de siempre? Solo ella tiene nube hasta la 0010 verificada. */
export function esTiendaPrincipal(tienda: IdentidadTienda): boolean {
  return tienda.id === TIENDA_PRINCIPAL_ID;
}

/**
 * Identidad que declara el otro teléfono en su saludo. Un payload sin
 * `tiendaId` es un teléfono viejo (OTA sin multi-tienda): se trata
 * como la principal, que es la única tienda que conoce. Un `tiendaId`
 * presente pero vacío o no texto no llega aquí: la puerta de frontera
 * lo rechaza como sobre malformado antes de saludar.
 */
export function identidadTiendaRemota(hola: { tiendaId?: unknown; nombreTienda?: unknown }): IdentidadTienda {
  const id = textoLimpio(hola.tiendaId, 256);
  if (!id) return { id: TIENDA_PRINCIPAL_ID, nombre: NOMBRE_TIENDA_PRINCIPAL };
  return {
    id,
    nombre: textoLimpio(hola.nombreTienda, 300) ?? (id === TIENDA_PRINCIPAL_ID ? NOMBRE_TIENDA_PRINCIPAL : id),
  };
}

/** Mensaje llano del rechazo WiFi entre tiendas distintas (frente 04). */
export function mensajeTiendasDistintas(local: IdentidadTienda, remota: IdentidadTienda): string {
  return (
    `Este teléfono está en ${local.nombre} y el otro en ${remota.nombre}. ` +
    'No se mezclaron los datos. Pon los dos en la misma tienda e inténtalo otra vez.'
  );
}

/** Error con código estable y mensaje ya llano para mostrar tal cual. */
export class ErrorSyncTienda extends Error {
  readonly codigo: 'tiendas-distintas' | 'nube-tienda-no-principal';
  constructor(codigo: ErrorSyncTienda['codigo'], mensaje: string) {
    super(mensaje);
    this.name = 'ErrorSyncTienda';
    this.codigo = codigo;
  }
}

/** ¿Es este error uno de tienda con mensaje listo para la pantalla? */
export function esErrorSyncTienda(e: unknown): e is ErrorSyncTienda {
  return e instanceof ErrorSyncTienda;
}

/**
 * Motivo de bloqueo de nube para esta tienda, o `null` si puede
 * sincronizar. La principal nunca se bloquea por esto. Una tienda
 * nueva se bloquea hasta que la entidad tienda del servidor (0010)
 * esté aplicada y verificada: hoy el servidor guarda todo bajo el uid
 * del dueño y sus filas se mezclarían con las de la principal.
 */
export function motivoBloqueoNubeTienda(tienda: IdentidadTienda = identidadTiendaActiva()): string | null {
  if (esTiendaPrincipal(tienda)) return null;
  return (
    `${tienda.nombre} todavía no se guarda en la nube: la nube aún no distingue tiendas ` +
    'y se mezclaría con la tienda de siempre. Esta tienda funciona en este teléfono y ' +
    'por WiFi con otro teléfono que esté en la misma tienda. La tienda de siempre sí ' +
    'sigue sincronizando con la nube como hasta ahora.'
  );
}
