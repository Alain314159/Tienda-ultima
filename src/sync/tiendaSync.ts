/**
 * Identidad de tienda para la sincronización (multi-tienda, frente 04).
 *
 * El registro de tiendas vive fuera de las bases (contrato de la oleada
 * multi-tienda): localStorage `tiendaPro:registroTiendas` con
 * `{version:1, activaId, tiendas:[{id,nombre,dbNombre,rol,matrizId?,creadaEn}]}`.
 * La primera tienda es `principal` sobre la base histórica; las demás
 * llevan id uuid y base propia.
 *
 * La identidad de sync es la tienda CARGADA en esta pestaña
 * (`tiendaCargada()`, congelada junto a la base en `db.ts`): saludo
 * WiFi, bloqueo de nube y tiempo real derivan de ella, no de releer
 * el registro en cada uso. Con dos pestañas, la que cambia de tienda
 * no puede hacer que esta salude como la otra con filas de la suya ni
 * que la nube se desbloquee para una sucursal (o se bloquee para la
 * principal). La lectura cruda del registro (`leerRegistroCrudo`,
 * sin reparación de arranque) solo se usa con un almacén inyectado,
 * que simula la carga de otra pestaña en tests: si la activa
 * declarada no está en la lista, esa carga la sigue tratando como
 * esa tienda desconocida (y la nube se bloquea), nunca como la
 * principal. Sin registro o corrupto, la cargada es `principal`: el
 * comportamiento de siempre y el defecto de todo lo viejo (teléfono
 * sin actualizar, payload sin `tiendaId`).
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

import {
  CLAVE_REGISTRO_TIENDAS,
  ID_TIENDA_PRINCIPAL,
  NOMBRE_POR_DEFECTO_PRINCIPAL,
  leerRegistroCrudo,
  tiendaCargada,
} from '../services/registroTiendas';

export { CLAVE_REGISTRO_TIENDAS };

/** Id fijo de la tienda de siempre, igual en todos los teléfonos. */
export const TIENDA_PRINCIPAL_ID = ID_TIENDA_PRINCIPAL;

/** Nombre llano de la principal cuando el registro no trae otro. */
export const NOMBRE_TIENDA_PRINCIPAL = 'la tienda de siempre';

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
 * Identidad de la tienda de esta carga. Sin almacén inyectado es la
 * congelada junto a la base (`tiendaCargada()`): otra pestaña que
 * cambie de tienda no cambia ni el saludo WiFi ni el bloqueo de nube
 * de esta. El nombre por defecto de la principal («Tienda Pro», la
 * semilla del registro) se dice como siempre («la tienda de
 * siempre») hasta que la cfg siembre el nombre real.
 *
 * Con almacén inyectado (solo tests: simula la carga de otra
 * pestaña) se lee ese registro crudo: sin registro, corrupto o con
 * una activa que no está en la lista, principal o esa tienda
 * desconocida según el caso (ver cabecera), nunca inventada.
 */
export function identidadTiendaActiva(almacen?: AlmacenTiendas | null): IdentidadTienda {
  if (almacen === undefined) {
    const cargada = tiendaCargada();
    return {
      id: cargada.id,
      nombre:
        cargada.id === TIENDA_PRINCIPAL_ID && cargada.nombre === NOMBRE_POR_DEFECTO_PRINCIPAL
          ? NOMBRE_TIENDA_PRINCIPAL
          : cargada.nombre,
    };
  }
  const principal: IdentidadTienda = { id: TIENDA_PRINCIPAL_ID, nombre: NOMBRE_TIENDA_PRINCIPAL };
  const registro = leerRegistroCrudo(almacen);
  if (!registro?.activaId) return principal;
  const activaId = registro.activaId;
  const entrada = registro.tiendas.find((t) => t.id === activaId);
  if (entrada) {
    return {
      id: activaId,
      nombre: entrada.nombre ?? (activaId === TIENDA_PRINCIPAL_ID ? NOMBRE_TIENDA_PRINCIPAL : activaId),
    };
  }
  // La activa no está en la lista: registro a medias. Si dice ser la
  // principal, principal; si dice ser otra que no existe, no se
  // sincroniza como si fuera la principal (mezclaría), pero tampoco
  // se inventa nombre: el id basta para el mensaje y para bloquear
  // la nube.
  return activaId === TIENDA_PRINCIPAL_ID ? principal : { id: activaId, nombre: activaId };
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
