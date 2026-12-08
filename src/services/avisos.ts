/**
 * Avisos del jefe al empleado (Lote A10, diseño §7.3): reglas puras.
 *
 * Un aviso es una nota de una vía («Cierra a las 6», «El arroz subió»)
 * que el jefe escribe en Equipo para un empleado. Viaja por la red
 * como cualquier fila (la tabla `avisos` es sincronizable, D7): el
 * teléfono del empleado la muestra como tarjeta en Ventas hasta que la
 * marca como leída, y la lectura viaja de vuelta como acuse («visto»)
 * para el jefe. Sin respuestas: el empleado solo confirma lectura.
 */
import type { Aviso } from '../types/empleado';
import { genId } from '../utils/id';

/** Texto máximo de un aviso: una nota corta, no un chat. */
export const AVISO_TEXTO_MAX = 280;

/**
 * Valida el texto de un aviso. Vacío o solo espacios no vale; más de
 * `AVISO_TEXTO_MAX` caracteres tampoco.
 */
export function validarTextoAviso(texto: string): { ok: boolean; error?: string } {
  const limpio = (texto ?? '').trim();
  if (!limpio) return { ok: false, error: 'Escribe el aviso.' };
  if (limpio.length > AVISO_TEXTO_MAX) {
    return { ok: false, error: `El aviso no puede pasar de ${AVISO_TEXTO_MAX} caracteres.` };
  }
  return { ok: true };
}

/**
 * Crea el aviso que el jefe envía a un empleado: sin leer, con fecha de
 * envío. El id lleva prefijo `avi` (ordenable por fecha como el resto).
 */
export function crearAviso(destinatarioEmpleadoId: string, texto: string, ahora: Date = new Date()): Aviso {
  const limpio = (texto ?? '').trim();
  if (!limpio) throw new Error('Escribe el aviso.');
  return {
    id: genId('avi'),
    texto: limpio,
    destinatarioEmpleadoId,
    leido: false,
    leidoEn: null,
    fecha: ahora.toISOString(),
  };
}

/**
 * Marca un aviso como leído (acuse del empleado): pone `leido` y la
 * fecha de lectura. Un aviso ya leído se devuelve tal cual.
 */
export function marcarAvisoLeido(aviso: Aviso, ahora: Date = new Date()): Aviso {
  if (aviso.leido) return aviso;
  return { ...aviso, leido: true, leidoEn: ahora.toISOString() };
}

/** Avisos de un empleado, del más reciente al más viejo. */
export function avisosDe(avisos: Aviso[], empleadoId: string): Aviso[] {
  return avisos
    .filter((a) => a.destinatarioEmpleadoId === empleadoId)
    .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0));
}

/** Avisos sin leer de un empleado (la tarjeta de Ventas). */
export function avisosSinLeerDe(avisos: Aviso[], empleadoId: string): Aviso[] {
  return avisosDe(avisos, empleadoId).filter((a) => !a.leido);
}
