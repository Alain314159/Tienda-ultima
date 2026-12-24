/**
 * Historial de cambios visible por registro (producto, cliente…).
 *
 * Lee la tabla `cambios` que ya alimenta la sincronización: cada alta,
 * edición o borrado deja una fila con fecha, tipo y dispositivo. No se
 * inventa un diff que esa tabla no guarda: se dice cuándo se guardó y
 * desde dónde, no qué campo cambió. Sin migración ni tabla nueva.
 */
import { db } from '../db';
import type { Cambio } from '../sync/tipos';

export interface EntradaHistorial {
  id: number;
  fecha: string;
  texto: string;
  detalle: string;
}

export function textoDeCambio(c: Cambio, esElPrimero: boolean): { texto: string; detalle: string } {
  const texto =
    c.tipo === 'delete'
      ? 'Registro borrado'
      : esElPrimero
        ? 'Registro creado o primer guardado conocido'
        : 'Cambios guardados';
  const detalle =
    c.propagar === 1 || c.propagar === undefined
      ? c.origen
        ? 'Llegó por ' + (c.origen === 'nube' ? 'la nube' : c.origen === 'wifi' ? 'WiFi directo' : c.origen)
        : 'En este teléfono'
      : 'Llegó de otro teléfono' +
        (c.origen ? ' por ' + (c.origen === 'nube' ? 'la nube' : c.origen === 'wifi' ? 'WiFi directo' : c.origen) : '');
  return { texto, detalle };
}

/** Últimas entradas (más reciente primero) y total conocido del registro. */
export async function historialDeRegistro(
  tabla: string,
  registroId: string,
  limite = 20
): Promise<{ entradas: EntradaHistorial[]; total: number }> {
  const filas = await db.cambios.where('[tabla+registroId]').equals([tabla, registroId]).toArray();
  filas.sort((a, b) => (a.ts || 0) - (b.ts || 0) || (a.id ?? 0) - (b.id ?? 0));
  const total = filas.length;
  const entradas = filas
    .map((c, i) => {
      const { texto, detalle } = textoDeCambio(c, i === 0);
      return {
        id: c.id ?? i,
        fecha: c.ts > 0 ? new Date(c.ts).toISOString() : '',
        texto,
        detalle,
      };
    })
    .slice(-Math.max(1, limite))
    .reverse();
  return { entradas, total };
}
