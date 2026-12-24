/**
 * Identidad de tienda de un respaldo (multi-tienda 2026-12-24).
 *
 * Cada respaldo exportado lleva `tiendaId` y `tiendaNombre`. Los de
 * versiones anteriores no llevan ninguno: por contrato son de la tienda
 * principal. Importar un respaldo de otra tienda en la cargada nunca se
 * hace en silencio: el aviso de este módulo se muestra antes y la
 * importación exige confirmación explícita (`importarData` lo impone
 * también por código, no solo en la pantalla). «La cargada» es la
 * identidad congelada junto a la base (P1-1), no la activa que otra
 * pestaña haya dejado en el registro.
 */
import type { Respaldo } from '../../types';
import {
  ID_TIENDA_PRINCIPAL,
  esIdTiendaValido,
  tiendaCargada,
  type RolTienda,
  type TiendaRegistro,
} from '../../services/registroTiendas';
import { validarEsquema } from './validarEsquema';

export interface IdentidadRespaldo {
  tiendaId: string;
  tiendaNombre: string;
  rol: RolTienda;
  matrizId?: string;
  /** Sin `tiendaId`: respaldo de una versión anterior, es la principal. */
  formatoViejo: boolean;
}

const ROLES: readonly string[] = ['independiente', 'matriz', 'sucursal'];

/** Tienda a la que pertenece un respaldo (la principal si es viejo). */
export function identidadRespaldo(d: Respaldo): IdentidadRespaldo {
  const idCrudo: unknown = d.tiendaId;
  const formatoViejo = typeof idCrudo !== 'string' || idCrudo.trim() === '';
  const tiendaId = formatoViejo ? ID_TIENDA_PRINCIPAL : (idCrudo as string).trim();
  const nombreCrudo: unknown = d.tiendaNombre;
  const nombreCfg: unknown = d.cfg?.nombre;
  const tiendaNombre =
    (typeof nombreCrudo === 'string' && nombreCrudo.trim()) ||
    (typeof nombreCfg === 'string' && nombreCfg.trim()) ||
    (tiendaId === ID_TIENDA_PRINCIPAL ? 'Tienda principal' : 'Tienda sin nombre');
  const rolCrudo: unknown = d.tiendaRol;
  const rol: RolTienda =
    typeof rolCrudo === 'string' && ROLES.includes(rolCrudo) ? (rolCrudo as RolTienda) : 'independiente';
  const matrizCruda: unknown = d.tiendaMatrizId;
  return {
    tiendaId,
    tiendaNombre: String(tiendaNombre),
    rol,
    ...(typeof matrizCruda === 'string' && matrizCruda.trim() ? { matrizId: matrizCruda.trim() } : {}),
    formatoViejo,
  };
}

/** ¿El respaldo es de una tienda distinta de la cargada (o de `activa`)? */
export function esRespaldoDeOtraTienda(d: Respaldo, activa: TiendaRegistro = tiendaCargada()): boolean {
  return identidadRespaldo(d).tiendaId !== activa.id;
}

/**
 * Aviso serio y completo antes de importar en la tienda activa un
 * respaldo de otra tienda. Dice de qué tienda es la copia, en cuál se
 * importaría y qué pasa con cada una si se confirma.
 */
export function textoAvisoOtraTienda(d: Respaldo, activa: TiendaRegistro = tiendaCargada()): string {
  const identidad = identidadRespaldo(d);
  const origen = identidad.formatoViejo
    ? 'Esta copia es de una versión anterior y no identifica la tienda, así que se trata como de la tienda principal'
    : `Esta copia pertenece a la tienda «${identidad.tiendaNombre}»`;
  return (
    `${origen}, y la tienda abierta ahora es «${activa.nombre}». ` +
    `Si confirmas, los datos de la copia reemplazarán todos los datos de «${activa.nombre}». ` +
    `La tienda «${identidad.tiendaNombre}» no se modifica: solo se copia su respaldo sobre la tienda abierta. ` +
    'Si no era eso lo que querías, cancela y cambia primero a la tienda correcta.'
  );
}

/**
 * Valida un archivo de respaldo de todas las tiendas: un array con un
 * respaldo por tienda, cada uno con su `tiendaId`. Se valida todo antes
 * de tocar ninguna base: un archivo con una tienda dañada o repetida no
 * restaura ninguna.
 */
export function validarRespaldoTodas(datos: unknown): {
  ok: boolean;
  errores: string[];
  respaldos: Respaldo[];
} {
  if (!Array.isArray(datos)) {
    return { ok: false, errores: ['El archivo no es un respaldo de todas las tiendas'], respaldos: [] };
  }
  if (datos.length === 0) {
    return { ok: false, errores: ['El archivo no contiene ninguna tienda'], respaldos: [] };
  }
  const errores: string[] = [];
  const respaldos: Respaldo[] = [];
  const vistos = new Set<string>();
  datos.forEach((entrada, indice) => {
    const respaldo = entrada as Respaldo;
    const identidad = identidadRespaldo(respaldo ?? ({} as Respaldo));
    if (identidad.formatoViejo) {
      errores.push(
        `La entrada ${indice + 1} del archivo no identifica su tienda: un respaldo de todas las tiendas debe identificar cada una`
      );
      return;
    }
    // El tiendaId acaba en nombre de base, sufijo de claves locales y
    // nombre de archivo de copia: un id con `:`/espacios/ruta o
    // desmesurado es un archivo editado y se rechaza entero, antes de
    // dar de alta ninguna tienda con él.
    if (!esIdTiendaValido(identidad.tiendaId)) {
      errores.push(`La entrada ${indice + 1} del archivo trae un identificador de tienda no válido`);
      return;
    }
    if (identidad.matrizId !== undefined && !esIdTiendaValido(identidad.matrizId)) {
      errores.push(`La tienda «${identidad.tiendaNombre}» trae un identificador de matriz no válido`);
      return;
    }
    if (vistos.has(identidad.tiendaId)) {
      errores.push(`La tienda «${identidad.tiendaNombre}» viene dos veces en el archivo`);
      return;
    }
    vistos.add(identidad.tiendaId);
    const val = validarEsquema(respaldo);
    if (!val.ok) {
      errores.push(`La tienda «${identidad.tiendaNombre}» no es válida: ${val.errores.join('; ')}`);
      return;
    }
    respaldos.push(respaldo);
  });
  return { ok: errores.length === 0, errores, respaldos: errores.length === 0 ? respaldos : [] };
}
