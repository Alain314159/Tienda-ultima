/**
 * Salida accionable para los registros que la nube rechazó al subir.
 *
 * El motor (`cuarentenaNube.ts`) reintenta un número acotado de veces y
 * después deja el registro apartado: sigue vivo en este teléfono, pero
 * la nube no lo tiene y la copia fuera queda incompleta. Hasta ahora la
 * pantalla solo contaba cuántos había, sin decir cuáles ni ofrecer una
 * salida, así que el aviso podía quedarse para siempre.
 *
 * Aquí vive lo que la pantalla necesita, sin duplicar el formato del
 * motor: listar cada registro con una descripción reconocible (nombre,
 * concepto, importe o fecha de la copia local), reiniciar sus intentos
 * para resolverlo con una sincronización inmediata y descartarlo de la
 * lista de pendientes cuando el dueño acepta que no suba. Descartar NO
 * borra el registro local: solo deja de pedirse revisión y de
 * reintentarse; si después se edita, su nueva versión viaja por la vía
 * normal y puede subir entonces.
 */
import { db } from '../db';
import { ETIQUETAS_TABLAS } from '../tablasDatos';
import { fmt, fmtFH } from '../utils/formato';
import { CLAVE_CUARENTENA, MAX_INTENTOS_CUARENTENA, leerCuarentena } from './cuarentenaNube';

export interface RegistroSinSubir {
  tabla: string;
  id: string;
  /** Nombre legible de la tabla («Ventas», «Productos»…). */
  etiquetaTabla: string;
  /** Descripción reconocible de la copia local, o el identificador corto. */
  descripcion: string;
  intentos: number;
  /** Ya agotó los reintentos automáticos: sin acción manual no subirá. */
  agotado: boolean;
  /** Desde cuándo está sin subir (ms). */
  desde: number;
}

function textoUtil(valor: unknown): string {
  return typeof valor === 'string' && valor.trim() ? valor.trim() : '';
}

function numeroUtil(valor: unknown): number | null {
  return typeof valor === 'number' && Number.isFinite(valor) ? valor : null;
}

/**
 * Descripción reconocible de un registro local para que el dueño sepa
 * qué es sin ver identificadores internos: nombre o concepto primero,
 * importe y fecha cuando existen. Si el registro ya no está en este
 * teléfono (se borró después del rechazo), se dice eso: lo que no subió
 * es el borrado.
 */
export function describirRegistroSinSubir(tabla: string, id: string, fila: unknown): string {
  if (!fila || typeof fila !== 'object') return 'Un borrado que la nube no aceptó';
  const r = fila as Record<string, unknown>;
  const partes: string[] = [];
  const nombre =
    textoUtil(r.nombre) ||
    textoUtil(r.cliente) ||
    textoUtil(r.concepto) ||
    textoUtil(r.descripcion) ||
    textoUtil(r.titulo) ||
    textoUtil(r.nota);
  if (nombre) partes.push(nombre);
  else if (Array.isArray(r.items)) {
    const nombres = r.items
      .map((it) => textoUtil((it as Record<string, unknown> | null)?.nombre))
      .filter(Boolean)
      .slice(0, 3);
    if (nombres.length) partes.push(nombres.join(', '));
  }
  const importe = numeroUtil(r.total) ?? numeroUtil(r.monto) ?? numeroUtil(r.saldoPendiente) ?? numeroUtil(r.precio);
  if (importe !== null) partes.push(fmt(importe));
  const fecha = textoUtil(r.fecha) || textoUtil(r.fechaVenta) || textoUtil(r.creadoEn);
  if (fecha) {
    const legible = fmtFH(fecha);
    if (legible) partes.push(legible);
  }
  if (partes.length) return partes.join(' · ');
  return `${ETIQUETAS_TABLAS[tabla] ?? 'Registro'} ${id.slice(0, 8)}`;
}

/** Registros sin subir, del más reciente al más antiguo, ya descritos. */
export async function listarRegistrosSinSubir(): Promise<RegistroSinSubir[]> {
  const cuarentena = await leerCuarentena(db.syncMeta);
  const entradas = Object.values(cuarentena).sort((a, b) => b.desde - a.desde);
  const salida: RegistroSinSubir[] = [];
  for (const entrada of entradas) {
    let fila: unknown = null;
    if (db.tables.some((t) => t.name === entrada.tabla)) {
      fila = await db.table(entrada.tabla).get(entrada.id);
    }
    salida.push({
      tabla: entrada.tabla,
      id: entrada.id,
      etiquetaTabla: ETIQUETAS_TABLAS[entrada.tabla] ?? 'Datos',
      descripcion: describirRegistroSinSubir(entrada.tabla, entrada.id, fila),
      intentos: entrada.intentos,
      agotado: entrada.intentos >= MAX_INTENTOS_CUARENTENA,
      desde: entrada.desde,
    });
  }
  return salida;
}

/**
 * Resolver: reinicia los intentos para que la siguiente sincronización
 * lo vuelva a enviar con su versión actual (también si ya había
 * agotado los reintentos automáticos). Devuelve false si ya no estaba.
 */
export async function reintentarRegistroSinSubir(tabla: string, id: string): Promise<boolean> {
  const cuarentena = await leerCuarentena(db.syncMeta);
  const clave = tabla + '\u0000' + id;
  const entrada = cuarentena[clave];
  if (!entrada) return false;
  cuarentena[clave] = { ...entrada, intentos: 0 };
  await db.syncMeta.put({ clave: CLAVE_CUARENTENA, value: cuarentena });
  return true;
}

/**
 * Descartar: deja de pedirse revisión y de reintentarse, y se borra el
 * rastro del rechazo para que el contador de pendientes baje de
 * verdad. El registro local NO se toca. Devuelve false si ya no estaba.
 */
export async function descartarRegistroSinSubir(tabla: string, id: string): Promise<boolean> {
  const cuarentena = await leerCuarentena(db.syncMeta);
  const clave = tabla + '\u0000' + id;
  if (!cuarentena[clave]) return false;
  delete cuarentena[clave];
  await db.transaction('rw', db.syncMeta, db.descartes, async () => {
    if (Object.keys(cuarentena).length) {
      await db.syncMeta.put({ clave: CLAVE_CUARENTENA, value: cuarentena });
    } else {
      await db.syncMeta.delete(CLAVE_CUARENTENA);
    }
    const rastros = await db.descartes
      .filter((d) => d.motivo === 'rechazado-servidor' && d.tabla === tabla && d.registroId === id)
      .primaryKeys();
    await db.descartes.bulkDelete(rastros);
  });
  return true;
}
