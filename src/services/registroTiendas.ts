/**
 * STUB ZONA UI (multi-tienda, 2026-12-24): implementación mínima del
 * contrato de la pizarra para que la UI compile y se pruebe sin esperar
 * a la zona registro. La zona registro sustituye este archivo por el
 * suyo (misma superficie exportada); la UI solo usa estas funciones.
 *
 * Contrato: registro fuera de las DBs, en localStorage
 * `tiendaPro:registroTiendas` JSON {version:1, activaId, tiendas:[…]}.
 * Primera tienda id 'principal', dbNombre 'TiendaProDB'. Nuevas: id
 * uuid, dbNombre `TiendaProDB-<id>`.
 */
import Dexie from 'dexie';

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

const CLAVE = 'tiendaPro:registroTiendas';
const ID_PRINCIPAL = 'principal';

function tiendaPrincipal(): TiendaRegistro {
  return {
    id: ID_PRINCIPAL,
    nombre: 'Tienda principal',
    dbNombre: 'TiendaProDB',
    rol: 'independiente',
    creadaEn: new Date().toISOString(),
  };
}

function guardarRegistro(registro: RegistroTiendas): void {
  try {
    localStorage.setItem(CLAVE, JSON.stringify(registro));
  } catch {
    // Sin localStorage no hay registro que persistir; la UI sigue con
    // la principal en memoria y el cambio de tienda no sobreviviría.
  }
}

function esTiendaValida(t: unknown): t is TiendaRegistro {
  if (!t || typeof t !== 'object') return false;
  const v = t as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    v.id !== '' &&
    typeof v.nombre === 'string' &&
    typeof v.dbNombre === 'string' &&
    v.dbNombre !== '' &&
    (v.rol === 'independiente' || v.rol === 'matriz' || v.rol === 'sucursal')
  );
}

/** Lee el registro; si no existe o está corrupto, siembra la principal. */
export function leerRegistro(): RegistroTiendas {
  let crudo: string | null = null;
  try {
    crudo = localStorage.getItem(CLAVE);
  } catch {
    crudo = null;
  }
  if (crudo) {
    try {
      const datos = JSON.parse(crudo) as Partial<RegistroTiendas>;
      const tiendas = Array.isArray(datos.tiendas) ? datos.tiendas.filter(esTiendaValida) : [];
      if (tiendas.length > 0) {
        if (!tiendas.some((t) => t.id === ID_PRINCIPAL)) tiendas.unshift(tiendaPrincipal());
        const activaId = tiendas.some((t) => t.id === datos.activaId) ? (datos.activaId as string) : ID_PRINCIPAL;
        return { version: 1, activaId, tiendas };
      }
    } catch {
      // JSON corrupto: se resiembra abajo.
    }
  }
  const registro: RegistroTiendas = { version: 1, activaId: ID_PRINCIPAL, tiendas: [tiendaPrincipal()] };
  guardarRegistro(registro);
  return registro;
}

/** La tienda activa según el registro. */
export function tiendaActiva(): TiendaRegistro {
  const registro = leerRegistro();
  return registro.tiendas.find((t) => t.id === registro.activaId) ?? registro.tiendas[0];
}

/** Nombre de la base Dexie de la tienda activa (lo usa src/db.ts). */
export function nombreDbActiva(): string {
  return tiendaActiva().dbNombre;
}

/** true si la tienda activa es la principal (o la de `id`, si se pasa). */
export function esPrincipal(id?: string): boolean {
  return (id ?? leerRegistro().activaId) === ID_PRINCIPAL;
}

function nombreValido(nombre: string, registro: RegistroTiendas, excluirId?: string): string {
  const limpio = String(nombre ?? '').trim();
  if (!limpio) throw new Error('Escribe un nombre para la tienda.');
  if (limpio.length > 80) throw new Error('El nombre es demasiado largo (máximo 80 caracteres).');
  const repetido = registro.tiendas.some(
    (t) => t.id !== excluirId && t.nombre.trim().toLowerCase() === limpio.toLowerCase()
  );
  if (repetido) throw new Error('Ya hay una tienda con ese nombre.');
  return limpio;
}

/** Crea una tienda nueva (no cambia a ella). Devuelve la tienda creada. */
export function crearTienda(nombre: string): TiendaRegistro {
  const registro = leerRegistro();
  const limpio = nombreValido(nombre, registro);
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : 't-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  const tienda: TiendaRegistro = {
    id,
    nombre: limpio,
    dbNombre: 'TiendaProDB-' + id,
    rol: 'independiente',
    creadaEn: new Date().toISOString(),
  };
  registro.tiendas.push(tienda);
  guardarRegistro(registro);
  return tienda;
}

/** Guarda la tienda activa y recarga la app para abrir su base. */
export function cambiarTienda(id: string): void {
  const registro = leerRegistro();
  if (!registro.tiendas.some((t) => t.id === id)) throw new Error('Esa tienda ya no existe.');
  registro.activaId = id;
  guardarRegistro(registro);
  location.reload();
}

/** Renombra una tienda en el registro. */
export function renombrarTienda(id: string, nombre: string): void {
  const registro = leerRegistro();
  const tienda = registro.tiendas.find((t) => t.id === id);
  if (!tienda) throw new Error('Esa tienda ya no existe.');
  tienda.nombre = nombreValido(nombre, registro, id);
  guardarRegistro(registro);
}

/**
 * Elimina una tienda que no sea la principal y borra su base de datos.
 * Si era la activa, la activa pasa a ser la principal antes de borrar
 * (quien llama recarga para salir de la base borrada).
 */
export async function eliminarTienda(id: string): Promise<void> {
  if (id === ID_PRINCIPAL) throw new Error('La tienda principal no se puede eliminar.');
  const registro = leerRegistro();
  const tienda = registro.tiendas.find((t) => t.id === id);
  if (!tienda) throw new Error('Esa tienda ya no existe.');
  if (registro.activaId === id) {
    registro.activaId = ID_PRINCIPAL;
    guardarRegistro(registro);
  }
  await Dexie.delete(tienda.dbNombre);
  const despues = leerRegistro();
  despues.tiendas = despues.tiendas.filter((t) => t.id !== id);
  if (despues.activaId === id) despues.activaId = ID_PRINCIPAL;
  guardarRegistro(despues);
}
