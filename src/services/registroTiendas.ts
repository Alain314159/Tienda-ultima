/**
 * STUB ZONA BACKUP (oleada multi-tienda 2026-12-24): implementación mínima
 * del contrato de la pizarra para que la zona de respaldo compile y se
 * pruebe sin esperar a la zona registro. Al integrar, la zona registro
 * sustituye este archivo por el suyo manteniendo los exports del
 * contrato: `leerRegistro`, `tiendaActiva`, `nombreDbActiva`,
 * `crearTienda`, `cambiarTienda`, `renombrarTienda`, `eliminarTienda` y
 * `esPrincipal` (la zona backup usa además `CLAVE_REGISTRO_TIENDAS` y
 * `guardarRegistro` para dar de alta en el registro una tienda que llega
 * en un respaldo de todas las tiendas; si el módulo definitivo no los
 * expone, necesita un equivalente).
 *
 * Contrato: registro fuera de las bases de datos, en localStorage bajo
 * `tiendaPro:registroTiendas`, JSON
 * `{version:1, activaId, tiendas:[{id, nombre, dbNombre, rol, matrizId?, creadaEn}]}`.
 * La primera tienda es `principal` y conserva la base histórica
 * `TiendaProDB`; las demás usan `TiendaProDB-<id>`.
 */
import Dexie from 'dexie';

export const CLAVE_REGISTRO_TIENDAS = 'tiendaPro:registroTiendas';
export const ID_TIENDA_PRINCIPAL = 'principal';
export const DB_TIENDA_PRINCIPAL = 'TiendaProDB';

export type RolTienda = 'independiente' | 'matriz' | 'sucursal';

export interface TiendaRegistro {
  id: string;
  nombre: string;
  dbNombre: string;
  rol: RolTienda;
  matrizId?: string;
  creadaEn: string;
}

export interface RegistroTiendas {
  version: 1;
  activaId: string;
  tiendas: TiendaRegistro[];
}

function tiendaPrincipal(): TiendaRegistro {
  return {
    id: ID_TIENDA_PRINCIPAL,
    nombre: 'Tienda principal',
    dbNombre: DB_TIENDA_PRINCIPAL,
    rol: 'independiente',
    creadaEn: new Date().toISOString(),
  };
}

function registroPorDefecto(): RegistroTiendas {
  return { version: 1, activaId: ID_TIENDA_PRINCIPAL, tiendas: [tiendaPrincipal()] };
}

function esTiendaValida(t: unknown): t is TiendaRegistro {
  if (!t || typeof t !== 'object') return false;
  const o = t as Record<string, unknown>;
  return (
    typeof o.id === 'string' &&
    o.id.length > 0 &&
    typeof o.nombre === 'string' &&
    typeof o.dbNombre === 'string' &&
    o.dbNombre.length > 0 &&
    (o.rol === 'independiente' || o.rol === 'matriz' || o.rol === 'sucursal')
  );
}

/**
 * Lee el registro. Sin registro guardado (instalación anterior a
 * multi-tienda) devuelve el de una sola tienda principal, sin escribir
 * nada: la base histórica sigue siendo la de la principal.
 */
export function leerRegistro(): RegistroTiendas {
  try {
    const crudo = localStorage.getItem(CLAVE_REGISTRO_TIENDAS);
    if (!crudo) return registroPorDefecto();
    const parsed = JSON.parse(crudo) as Partial<RegistroTiendas>;
    const tiendas = Array.isArray(parsed.tiendas) ? parsed.tiendas.filter(esTiendaValida) : [];
    if (!tiendas.length) return registroPorDefecto();
    if (!tiendas.some((t) => t.id === ID_TIENDA_PRINCIPAL)) tiendas.unshift(tiendaPrincipal());
    const activaId =
      typeof parsed.activaId === 'string' && tiendas.some((t) => t.id === parsed.activaId)
        ? parsed.activaId
        : ID_TIENDA_PRINCIPAL;
    return { version: 1, activaId, tiendas };
  } catch {
    return registroPorDefecto();
  }
}

/** Guarda el registro completo (extra del stub; ver cabecera). */
export function guardarRegistro(registro: RegistroTiendas): void {
  localStorage.setItem(CLAVE_REGISTRO_TIENDAS, JSON.stringify(registro));
}

/** Tienda activa según el registro (la principal si algo no cuadra). */
export function tiendaActiva(): TiendaRegistro {
  const registro = leerRegistro();
  return registro.tiendas.find((t) => t.id === registro.activaId) ?? registro.tiendas[0];
}

/** Nombre de la base de datos de la tienda activa. */
export function nombreDbActiva(): string {
  return tiendaActiva().dbNombre;
}

/** ¿Es la tienda principal? Sin argumento, la activa. */
export function esPrincipal(id: string = tiendaActiva().id): boolean {
  return id === ID_TIENDA_PRINCIPAL;
}

function nuevoId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'tienda-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/** Crea una tienda nueva en el registro (su base nace al abrirla). */
export function crearTienda(nombre: string, rol: RolTienda = 'independiente', matrizId?: string): TiendaRegistro {
  const limpio = nombre.trim();
  if (!limpio) throw new Error('La tienda necesita un nombre.');
  const registro = leerRegistro();
  const id = nuevoId();
  const tienda: TiendaRegistro = {
    id,
    nombre: limpio,
    dbNombre: `${DB_TIENDA_PRINCIPAL}-${id}`,
    rol,
    ...(matrizId ? { matrizId } : {}),
    creadaEn: new Date().toISOString(),
  };
  registro.tiendas.push(tienda);
  guardarRegistro(registro);
  return tienda;
}

/** Marca la tienda como activa y recarga: cada tienda vive en su base. */
export function cambiarTienda(id: string): void {
  const registro = leerRegistro();
  if (!registro.tiendas.some((t) => t.id === id)) throw new Error('Esa tienda no existe en este teléfono.');
  registro.activaId = id;
  guardarRegistro(registro);
  if (typeof location !== 'undefined') location.reload();
}

/** Cambia el nombre visible de una tienda. */
export function renombrarTienda(id: string, nombre: string): void {
  const limpio = nombre.trim();
  if (!limpio) throw new Error('La tienda necesita un nombre.');
  const registro = leerRegistro();
  const tienda = registro.tiendas.find((t) => t.id === id);
  if (!tienda) throw new Error('Esa tienda no existe en este teléfono.');
  tienda.nombre = limpio;
  guardarRegistro(registro);
}

/**
 * Elimina una tienda que no sea la principal ni la activa, y borra su
 * base de datos. La principal no se elimina nunca: es la base histórica.
 */
export async function eliminarTienda(id: string): Promise<void> {
  if (esPrincipal(id)) throw new Error('La tienda principal no se puede eliminar.');
  const registro = leerRegistro();
  const tienda = registro.tiendas.find((t) => t.id === id);
  if (!tienda) throw new Error('Esa tienda no existe en este teléfono.');
  if (registro.activaId === id) throw new Error('Cambia primero a otra tienda para poder eliminar esta.');
  registro.tiendas = registro.tiendas.filter((t) => t.id !== id);
  guardarRegistro(registro);
  await Dexie.delete(tienda.dbNombre);
}
