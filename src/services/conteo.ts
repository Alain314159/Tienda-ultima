/**
 * Conteo físico guiado por anaquel (frente 44).
 *
 * Dónde vive cada cosa (decisión del diseño, sin resucitar
 * `auditorias`, que sigue fuera de sync y respaldo):
 * - El BORRADOR de la sesión vive local en `db.config`
 *   (`conteo-borrador-v1`): no viaja ni se respalda, y la pantalla lo
 *   dice. Cada tecleo se guarda al momento: un apagón o salir de la
 *   app no pierde lo contado.
 * - La VERDAD APLICADA vive en `ajustes` (que ya sincroniza y
 *   respalda) con `conteoId/esperado/contado` en la fila y ids
 *   deterministas `ajc-<sesionId>-<productoId>` /
 *   `lotc-<sesionId>-<productoId>`: aplicar es idempotente por
 *   producto (ver registrarAjuste), nunca todo-o-nada.
 * - El ORDEN de anaquel aprendido vive local (`orden-anaquel-v1`),
 *   nunca en el producto: sync es LWW por fila entera y reordenar
 *   podría pisar una edición concurrente de precio.
 *
 * Se teclea lo CONTADO (no la diferencia) con el esperado oculto por
 * defecto. El ajuste es `contado − esperadoAlContar` aplicado sobre
 * el stock actual, nunca «fijar stock = contado»: vender mientras se
 * cuenta no resucita nada. Para distinguir eso de un movimiento que
 * ya había pasado antes de contar pero la app no conocía (venta
 * offline de ayer que llega por sync), al contar se guarda la
 * HUELLA del producto (mapa movimiento → efecto sobre el stock) y
 * en revisión se compara: movimiento nuevo o cambiado con fecha
 * anterior al conteo (o futura, reloj ajeno mal) marca la fila para
 * recontar y la excluye de aplicar; con fecha posterior es normal
 * (venta/compra física tras contar: el delta cae sobre el stock
 * actual). Un AJUSTE marca siempre, también con fecha posterior:
 * no es un movimiento físico sino una corrección del stock a la
 * realidad —la misma naturaleza que el conteo— y aplicar además la
 * diferencia contada descontaría (o sumaría) dos veces lo mismo
 * (P2-2: ajuste manual tras contar). Eso incluye el ajuste de OTRO
 * conteo: dos teléfonos contando a la vez no se pisan en silencio.
 */
import { db } from '../db';
import { n, m, q, EPSILON_STOCK } from '../utils/numero';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { fechaMs } from '../utils/fecha';
import { calcFIFO, compararLotesFIFO } from './fifo';
import type { Ajuste, Compra, Lote, Producto, Venta } from '../types';

export const CLAVE_BORRADOR_CONTEO = 'conteo-borrador-v1';
export const CLAVE_ORDEN_ANAQUEL = 'orden-anaquel-v1';

export const MOTIVO_FALTANTE_CONTEO = 'faltante-conteo';
export const MOTIVO_SOBRANTE_CONTEO = 'sobrante-conteo';

/** Id determinista del ajuste de un producto en una sesión. */
export function idAjusteConteo(sesionId: string, productoId: string): string {
  return 'ajc-' + sesionId + '-' + productoId;
}

/** Id determinista del lote del sobrante de un producto en una sesión. */
export function idLoteConteo(sesionId: string, productoId: string): string {
  return 'lotc-' + sesionId + '-' + productoId;
}

/** Lo tecleado para un producto, con su foto al contar. */
export interface EntradaConteo {
  contado: number;
  esperado: number;
  /** Momento en que se registró el contado (ISO). */
  hora: string;
  /** Huella: clave de movimiento → efecto sobre el stock al contar. */
  huella: Record<string, number>;
  nombre: string;
  unidad: string;
  porPeso: boolean;
  /** Motivo elegido en revisión (por defecto según el signo). */
  motivo?: string;
  /** Costo unitario del sobrante tecleado/precargado en revisión. */
  costoUnitario?: number | null;
  /** «Sin costo» tocado a propósito: vacío nunca vale 0 en silencio. */
  sinCosto?: boolean;
}

export interface BorradorConteo {
  sesionId: string;
  creadaEn: string;
  /** periodoInicio al empezar: si al aplicar ya es otro, se avisa. */
  periodoInicioAlEmpezar: string;
  /** Orden de recorrido (ids). Los de stock 0 van en grupo al final. */
  orden: string[];
  entradas: Record<string, EntradaConteo>;
  /** Saltados por ahora en esta pasada (siguen pendientes). */
  saltados: string[];
}

export interface DatosConteo {
  productos: Producto[];
  lotes: Lote[];
  ventas: Venta[];
  compras: Compra[];
  ajustes: Ajuste[];
}

/** Existencia del producto según los lotes dados. */
export function stockDeLotes(lotes: Lote[], productoId: string): number {
  return q(
    lotes
      .filter((l) => l.productoId === productoId)
      .reduce((s, l) => s + (n(l.cantidadInicial) - n(l.cantidadVendida)), 0)
  );
}

function porNombre(a: Producto, b: Producto): number {
  return (a.nombre || '').localeCompare(b.nombre || '', 'es', { sensitivity: 'base' });
}

/**
 * Orden de recorrido: no archivados, primero los que tienen
 * existencia y al final el grupo «Sin existencia según la app» (no
 * excluidos: esperado 0 con físico encima es el sobrante más
 * importante). Dentro de cada grupo manda el orden de anaquel
 * aprendido y, sin él, el alfabético. Productos nuevos (sin sitio
 * en el orden guardado) entran al final de su grupo.
 */
export function ordenarParaConteo(productos: Producto[], lotes: Lote[], ordenGuardado: string[] = []): string[] {
  const sitio = new Map(ordenGuardado.map((id, i) => [id, i]));
  const activos = productos.filter((p) => !p.archivado);
  const conStock = activos.filter((p) => stockDeLotes(lotes, p.id) > EPSILON_STOCK);
  const sinStock = activos.filter((p) => stockDeLotes(lotes, p.id) <= EPSILON_STOCK);
  const ordenarGrupo = (grupo: Producto[]) =>
    [...grupo]
      .sort((a, b) => {
        const sa = sitio.get(a.id);
        const sb = sitio.get(b.id);
        if (sa !== undefined && sb !== undefined) return sa - sb;
        if (sa !== undefined) return -1;
        if (sb !== undefined) return 1;
        return porNombre(a, b);
      })
      .map((p) => p.id);
  return [...ordenarGrupo(conStock), ...ordenarGrupo(sinStock)];
}

/** Orden de anaquel guardado en este teléfono (vacío si no hay). */
export async function leerOrdenAnaquel(): Promise<string[]> {
  const fila = await db.config.get(CLAVE_ORDEN_ANAQUEL);
  const valor = fila?.value;
  return Array.isArray(valor) ? valor.filter((x): x is string => typeof x === 'string') : [];
}

/**
 * Guarda el orden de anaquel. Se fusiona con el anterior (los ids
 * que no vienen quedan detrás en su sitio relativo): reordenar una
 * sesión ya recortada a los restantes no borra el orden aprendido
 * del resto del catálogo.
 */
export async function guardarOrdenAnaquel(ids: string[]): Promise<void> {
  const previo = await leerOrdenAnaquel();
  const fusion = [...ids, ...previo.filter((id) => !ids.includes(id))];
  await P(db.config, { key: CLAVE_ORDEN_ANAQUEL, value: fusion });
}

/** Borrador nuevo (puro): la sesión nace antes del primer conteo. */
export function crearBorradorConteo(datos: {
  productos: Producto[];
  lotes: Lote[];
  periodoInicio: string;
  ordenGuardado?: string[];
  sesionId?: string;
  ahora?: string;
}): BorradorConteo {
  return {
    sesionId: datos.sesionId || genId('conteo'),
    creadaEn: datos.ahora || new Date().toISOString(),
    periodoInicioAlEmpezar: datos.periodoInicio || '',
    orden: ordenarParaConteo(datos.productos, datos.lotes, datos.ordenGuardado || []),
    entradas: {},
    saltados: [],
  };
}

export async function guardarBorradorConteo(borrador: BorradorConteo): Promise<void> {
  await P(db.config, { key: CLAVE_BORRADOR_CONTEO, value: borrador });
}

/** Borrador guardado en este teléfono, o null si no hay o no vale. */
export async function leerBorradorConteo(): Promise<BorradorConteo | null> {
  const fila = await db.config.get(CLAVE_BORRADOR_CONTEO);
  const v = fila?.value as Partial<BorradorConteo> | undefined;
  if (
    !v ||
    typeof v.sesionId !== 'string' ||
    !Array.isArray(v.orden) ||
    typeof v.entradas !== 'object' ||
    !v.entradas
  ) {
    return null;
  }
  return {
    sesionId: v.sesionId,
    creadaEn: typeof v.creadaEn === 'string' ? v.creadaEn : '',
    periodoInicioAlEmpezar: typeof v.periodoInicioAlEmpezar === 'string' ? v.periodoInicioAlEmpezar : '',
    orden: v.orden.filter((x): x is string => typeof x === 'string'),
    entradas: v.entradas as Record<string, EntradaConteo>,
    saltados: Array.isArray(v.saltados) ? v.saltados.filter((x): x is string => typeof x === 'string') : [],
  };
}

export async function descartarBorradorConteo(): Promise<void> {
  await db.config.delete(CLAVE_BORRADOR_CONTEO);
}

/** Progreso de la sesión: contados con marca, pendientes sin tocar. */
export function progresoConteo(borrador: BorradorConteo): { total: number; contados: number; pendientes: number } {
  const total = borrador.orden.length;
  const contados = borrador.orden.filter((id) => borrador.entradas[id]).length;
  return { total, contados, pendientes: total - contados };
}

/** Siguiente producto por contar (los saltados van después). */
export function siguientePendiente(borrador: BorradorConteo): string | null {
  const pendientes = borrador.orden.filter((id) => !borrador.entradas[id]);
  return pendientes.find((id) => !borrador.saltados.includes(id)) ?? pendientes[0] ?? null;
}

interface MovimientoStock {
  efecto: number;
  fecha: string;
  conteoId?: string | undefined;
}

/**
 * Movimientos que afectan el stock del producto y que la app conoce:
 * ventas no anuladas por ítem (efecto −), compras no anuladas (+) y
 * ajustes (cantidad con signo, compensatorios incluidos como filas
 * propias). Una venta anulada entra con efecto 0: si se anula
 * después de contar, el efecto cambia y la fila se marca.
 */
function movimientosDeProducto(productoId: string, datos: DatosConteo): Map<string, MovimientoStock> {
  const mapa = new Map<string, MovimientoStock>();
  for (const v of datos.ventas) {
    let efecto = 0;
    let toca = false;
    for (const it of v.items || []) {
      if (it.productoId !== productoId || it.ventaRapida) continue;
      toca = true;
      if (!v.anulada && !it.anulado) efecto = q(efecto - n(it.cantidad));
    }
    if (toca) mapa.set('v:' + v.id, { efecto, fecha: v.fecha });
  }
  for (const c of datos.compras) {
    if (c.productoId !== productoId) continue;
    mapa.set('c:' + c.id, { efecto: c.anulada ? 0 : q(n(c.cantidad)), fecha: c.fecha });
  }
  for (const a of datos.ajustes) {
    if (a.productoId !== productoId) continue;
    mapa.set('a:' + a.id, { efecto: q(n(a.cantidad)), fecha: a.fecha, conteoId: a.conteoId });
  }
  return mapa;
}

/** Huella del producto ahora mismo (clave → efecto), para guardar. */
export function huellaProducto(productoId: string, datos: DatosConteo): Record<string, number> {
  const huella: Record<string, number> = {};
  for (const [clave, mov] of movimientosDeProducto(productoId, datos)) huella[clave] = mov.efecto;
  return huella;
}

/** Lee de la BD fresca todo lo que el conteo necesita juzgar. */
export async function leerDatosConteo(): Promise<DatosConteo> {
  const [productos, lotes, ventas, compras, ajustes] = await Promise.all([
    db.productos.toArray(),
    db.lotes.toArray(),
    db.ventas.toArray(),
    db.compras.toArray(),
    db.ajustes.toArray(),
  ]);
  return { productos, lotes, ventas, compras, ajustes };
}

/**
 * Registra lo contado de un producto y guarda el borrador al
 * momento (apagón o salir de la app no pierde lo contado). El
 * esperado y la huella se toman frescos de la BD en este instante.
 * Recontar sobrescribe la entrada con foto nueva.
 */
export async function registrarContado(
  borrador: BorradorConteo,
  productoId: string,
  contado: number,
  ahora: string = new Date().toISOString()
): Promise<EntradaConteo> {
  if (!Number.isFinite(contado) || contado < 0) {
    throw new Error('Escribe cuántos hay de verdad, 0 o más.');
  }
  const datos = await leerDatosConteo();
  const producto = datos.productos.find((p) => p.id === productoId);
  if (!producto) throw new Error('Ese producto ya no existe. Revisa la lista e inténtalo de nuevo.');
  const porPeso = producto.porPeso === true;
  if (!porPeso && !Number.isInteger(contado)) {
    throw new Error('Este producto se cuenta en unidades enteras: escribe un número sin decimales.');
  }
  const esperado = stockDeLotes(datos.lotes, productoId);
  const previa = borrador.entradas[productoId];
  const diferencia = q(contado - esperado);
  const entrada: EntradaConteo = {
    contado: q(contado),
    esperado,
    hora: ahora,
    huella: huellaProducto(productoId, datos),
    nombre: producto.nombre || '',
    unidad: producto.unidad || '',
    porPeso,
    motivo:
      previa?.motivo && Math.sign(n(previa.contado) - n(previa.esperado)) === Math.sign(diferencia)
        ? previa.motivo
        : diferencia < 0
          ? MOTIVO_FALTANTE_CONTEO
          : MOTIVO_SOBRANTE_CONTEO,
    costoUnitario: previa?.costoUnitario ?? null,
    sinCosto: previa?.sinCosto === true,
  };
  borrador.entradas[productoId] = entrada;
  borrador.saltados = borrador.saltados.filter((id) => id !== productoId);
  if (!borrador.orden.includes(productoId)) borrador.orden.push(productoId);
  await guardarBorradorConteo(borrador);
  return entrada;
}

/** Marca un producto como saltado por ahora (sigue pendiente). */
export async function marcarSaltado(borrador: BorradorConteo, productoId: string): Promise<void> {
  if (!borrador.saltados.includes(productoId)) borrador.saltados.push(productoId);
  await guardarBorradorConteo(borrador);
}

/** Sube o baja un producto en el recorrido y aprende el orden. */
export async function moverEnOrdenConteo(
  borrador: BorradorConteo,
  productoId: string,
  direccion: -1 | 1
): Promise<void> {
  const i = borrador.orden.indexOf(productoId);
  const j = i + direccion;
  if (i < 0 || j < 0 || j >= borrador.orden.length) return;
  const actual = borrador.orden[i];
  const siguiente = borrador.orden[j];
  if (actual === undefined || siguiente === undefined) return;
  borrador.orden[i] = siguiente;
  borrador.orden[j] = actual;
  await guardarBorradorConteo(borrador);
  await guardarOrdenAnaquel(borrador.orden);
}

/**
 * Incorpora al borrador los productos activos creados después de
 * empezar (entran al final de su grupo). Los ya presentes no se
 * mueven y los archivados con entrada se quedan: su ajuste sigue
 * siendo válido.
 */
export async function incorporarProductosNuevos(
  borrador: BorradorConteo,
  productos: Producto[],
  lotes: Lote[]
): Promise<boolean> {
  const nuevos = ordenarParaConteo(productos, lotes, borrador.orden).filter((id) => !borrador.orden.includes(id));
  if (nuevos.length === 0) return false;
  borrador.orden.push(...nuevos);
  await guardarBorradorConteo(borrador);
  return true;
}

/** Guarda motivo/costo elegidos en revisión (sobreviven a un apagón). */
export async function actualizarEntradaRevision(
  borrador: BorradorConteo,
  productoId: string,
  cambios: { motivo?: string; costoUnitario?: number | null; sinCosto?: boolean }
): Promise<void> {
  const entrada = borrador.entradas[productoId];
  if (!entrada) return;
  Object.assign(entrada, cambios);
  await guardarBorradorConteo(borrador);
}

export type EstadoFilaConteo = 'sin-contar' | 'cuadra' | 'diferencia' | 'cambiado' | 'ya-aplicado';

export interface FilaRevisionConteo {
  productoId: string;
  nombre: string;
  unidad: string;
  porPeso: boolean;
  estado: EstadoFilaConteo;
  esperado: number | null;
  contado: number | null;
  diferencia: number;
  /** Diferencia desproporcionada: red de seguridad del conteo ciego. */
  desproporcionada: boolean;
  /** Valor FIFO del faltante (aproximado); null si no cabe valorar. */
  valorFaltante: number | null;
  /** Costo precargado del último lote con costo; null si no hay. */
  costoSugerido: number | null;
  costoUnitario: number | null;
  sinCosto: boolean;
  motivo: string;
  stockActual: number;
}

/** ¿La foto ya no vale? Ver la cabecera del módulo (huella). */
function fotoInvalidada(
  borrador: BorradorConteo,
  productoId: string,
  entrada: EntradaConteo,
  datos: DatosConteo,
  ahoraMs: number
): boolean {
  const horaMs = fechaMs(entrada.hora);
  const actuales = movimientosDeProducto(productoId, datos);
  for (const [clave, efectoGuardado] of Object.entries(entrada.huella || {})) {
    const actual = actuales.get(clave);
    if (!actual) return true; // el movimiento desapareció
    if (q(actual.efecto) === q(efectoGuardado)) continue;
    if (actual.conteoId && actual.conteoId !== borrador.sesionId) return true;
    // P2-2: un ajuste corregido tras contar ya movió el stock a la
    // realidad; la diferencia contada no debe caer otra vez encima.
    if (clave.startsWith('a:')) return true;
    const f = fechaMs(actual.fecha);
    if (!f || f <= horaMs || f > ahoraMs) return true;
  }
  for (const [clave, actual] of actuales) {
    if (clave in (entrada.huella || {})) continue;
    if (q(actual.efecto) === 0) continue; // sin efecto en el stock
    if (actual.conteoId === borrador.sesionId) continue; // el propio, ya aplicado
    if (actual.conteoId && actual.conteoId !== borrador.sesionId) return true;
    // P2-2: ajuste manual (o compensatorio) posterior al conteo:
    // ya corrigió el stock; aplicar la diferencia descontaría doble.
    if (clave.startsWith('a:')) return true;
    const f = fechaMs(actual.fecha);
    if (!f || f <= horaMs || f > ahoraMs) return true;
  }
  return false;
}

export interface RevisionConteo {
  filas: FilaRevisionConteo[];
  /** Totales de lo que se aplicaría (solo filas 'diferencia'). */
  faltanUnidades: number;
  sobranUnidades: number;
  valorFaltante: number;
  valorSobrante: number;
  /** Sobrantes sin costo decidido: vacío nunca vale 0 en silencio. */
  faltaCosto: number;
  cambiados: number;
  yaAplicados: number;
  sinContar: number;
  cuadrados: number;
}

/** Revisión pura del borrador contra los datos dados. */
export function revisarConteo(
  borrador: BorradorConteo,
  datos: DatosConteo,
  ahoraMs: number = Date.now()
): RevisionConteo {
  const filas: FilaRevisionConteo[] = [];
  const revision: RevisionConteo = {
    filas,
    faltanUnidades: 0,
    sobranUnidades: 0,
    valorFaltante: 0,
    valorSobrante: 0,
    faltaCosto: 0,
    cambiados: 0,
    yaAplicados: 0,
    sinContar: 0,
    cuadrados: 0,
  };
  for (const productoId of borrador.orden) {
    const producto = datos.productos.find((p) => p.id === productoId);
    const entrada = borrador.entradas[productoId];
    const stockActual = stockDeLotes(datos.lotes, productoId);
    const base: FilaRevisionConteo = {
      productoId,
      nombre: producto?.nombre || entrada?.nombre || productoId,
      unidad: producto?.unidad || entrada?.unidad || '',
      porPeso: producto?.porPeso === true || entrada?.porPeso === true,
      estado: 'sin-contar',
      esperado: null,
      contado: null,
      diferencia: 0,
      desproporcionada: false,
      valorFaltante: null,
      costoSugerido: null,
      costoUnitario: null,
      sinCosto: false,
      motivo: MOTIVO_FALTANTE_CONTEO,
      stockActual,
    };
    if (!entrada) {
      revision.sinContar++;
      filas.push(base);
      continue;
    }
    const diferencia = q(n(entrada.contado) - n(entrada.esperado));
    base.esperado = q(n(entrada.esperado));
    base.contado = q(n(entrada.contado));
    base.diferencia = diferencia;
    base.motivo = entrada.motivo || (diferencia < 0 ? MOTIVO_FALTANTE_CONTEO : MOTIVO_SOBRANTE_CONTEO);
    base.sinCosto = entrada.sinCosto === true;
    // Costo precargado del último lote con costo (visible y editable).
    const lotesProducto = datos.lotes.filter((l) => l.productoId === productoId).sort(compararLotesFIFO);
    const ultimoConCosto = [...lotesProducto].reverse().find((l) => n(l.costo) > 0);
    base.costoSugerido = ultimoConCosto ? m(n(ultimoConCosto.costo)) : null;
    base.costoUnitario =
      entrada.costoUnitario !== null && entrada.costoUnitario !== undefined
        ? m(n(entrada.costoUnitario))
        : base.costoSugerido;
    base.desproporcionada =
      Math.abs(diferencia) > EPSILON_STOCK &&
      ((!base.porPeso && Math.abs(diferencia) > 20) ||
        (base.esperado > EPSILON_STOCK && Math.abs(diferencia) > 0.5 * base.esperado));
    if (diferencia < -EPSILON_STOCK) {
      const fifo = calcFIFO(productoId, Math.abs(diferencia), datos.lotes);
      base.valorFaltante = fifo.error ? null : fifo.costoTotal;
    }
    const yaAplicado = datos.ajustes.some((a) => a.id === idAjusteConteo(borrador.sesionId, productoId));
    if (yaAplicado) {
      base.estado = 'ya-aplicado';
      revision.yaAplicados++;
    } else if (fotoInvalidada(borrador, productoId, entrada, datos, ahoraMs)) {
      base.estado = 'cambiado';
      revision.cambiados++;
    } else if (Math.abs(diferencia) <= EPSILON_STOCK) {
      base.estado = 'cuadra';
      revision.cuadrados++;
    } else {
      base.estado = 'diferencia';
      if (diferencia < 0) {
        revision.faltanUnidades = q(revision.faltanUnidades + Math.abs(diferencia));
        revision.valorFaltante = m(revision.valorFaltante + n(base.valorFaltante));
      } else {
        revision.sobranUnidades = q(revision.sobranUnidades + diferencia);
        if (base.sinCosto) {
          // Valor 0 a propósito y dicho en pantalla.
        } else if (base.costoUnitario === null) {
          revision.faltaCosto++;
        } else {
          revision.valorSobrante = m(revision.valorSobrante + diferencia * base.costoUnitario);
        }
      }
    }
    filas.push(base);
  }
  return revision;
}

/** Firma del registrador de ajustes (useAjustesStore.registrarAjuste). */
export type RegistrarAjusteConteo = (datos: {
  productoId: string;
  productoNombre: string;
  productoUnidad?: string | undefined;
  cantidad: number;
  motivo: string;
  costoUnitario?: number | null;
  id?: string;
  loteId?: string;
  conteoId?: string;
  esperado?: number | undefined;
  contado?: number | undefined;
}) => Promise<{ ajuste: Ajuste; costoPerdida: number; yaExistia?: boolean }>;

export interface AplicadoConteo {
  productoId: string;
  nombre: string;
  diferencia: number;
  ajusteId: string;
  /** Pérdida FIFO si faltó; valor del lote si sobró. */
  valor: number;
  yaExistia: boolean;
}

export interface BloqueadoConteo {
  productoId: string;
  nombre: string;
  razon: 'sin-existencia' | 'falta-costo' | 'cambiado';
  mensaje: string;
}

export interface ResultadoAplicarConteo {
  aplicados: AplicadoConteo[];
  bloqueados: BloqueadoConteo[];
  faltanUnidades: number;
  sobranUnidades: number;
  valorFaltante: number;
  valorSobrante: number;
  /** Productos que quedan en el borrador (recontar o seguir). */
  restantes: number;
  /** true si la sesión quedó cerrada y el borrador se borró. */
  sesionCerrada: boolean;
}

/**
 * Aplica el conteo por producto (nunca todo-o-nada): cada diferencia
 * va en su transacción vía registrarAjuste con id determinista, así
 * un apagón a mitad, un doble toque o reanudar y aplicar otra vez
 * ajusta cada producto una sola vez. Un faltante que ya no cabe en
 * la existencia actual bloquea solo ese producto; los cambiados y
 * los sin contar no se tocan. El borrador se queda solo con lo que
 * falta resolver (bloqueados, cambiados, sin contar) o se borra si
 * no queda nada. Un error inesperado se propaga sin tocar el
 * borrador: al reanudar, lo ya aplicado se salta solo.
 */
export async function aplicarConteo(
  borrador: BorradorConteo,
  registrar: RegistrarAjusteConteo,
  opciones: { confirmadoPeriodoActual?: boolean; ahoraMs?: number } = {}
): Promise<ResultadoAplicarConteo> {
  const cfg = (await db.config.get('cfg'))?.value as { periodoInicio?: string } | undefined;
  const periodoActual = cfg?.periodoInicio || '';
  if (
    borrador.periodoInicioAlEmpezar &&
    periodoActual &&
    borrador.periodoInicioAlEmpezar !== periodoActual &&
    !opciones.confirmadoPeriodoActual
  ) {
    const error = new Error(
      'Empezaste este conteo en el período anterior. Si lo aplicas ahora, las diferencias caen en el período de ahora.'
    ) as Error & { codigo?: string };
    error.codigo = 'periodo-cambio';
    throw error;
  }
  const datos = await leerDatosConteo();
  const revision = revisarConteo(borrador, datos, opciones.ahoraMs ?? Date.now());
  const aplicados: AplicadoConteo[] = [];
  const bloqueados: BloqueadoConteo[] = [];
  const quedan = new Set<string>();

  for (const fila of revision.filas) {
    if (fila.estado === 'sin-contar') {
      quedan.add(fila.productoId);
      continue;
    }
    if (fila.estado === 'cambiado') {
      quedan.add(fila.productoId);
      bloqueados.push({
        productoId: fila.productoId,
        nombre: fila.nombre,
        razon: 'cambiado',
        mensaje:
          'Esto cambió desde que lo contaste. Ahora la app dice ' +
          fila.stockActual +
          (fila.unidad ? ' ' + fila.unidad : '') +
          ': recontarlo antes de aplicar, para no descontar dos veces.',
      });
      continue;
    }
    if (fila.estado === 'cuadra' || fila.estado === 'ya-aplicado') continue;
    // estado 'diferencia'
    if (fila.diferencia > 0 && !fila.sinCosto && fila.costoUnitario === null) {
      quedan.add(fila.productoId);
      bloqueados.push({
        productoId: fila.productoId,
        nombre: fila.nombre,
        razon: 'falta-costo',
        mensaje: 'Escribe el costo por unidad de lo que sobró, o toca «Sin costo».',
      });
      continue;
    }
    if (fila.diferencia < 0 && Math.abs(fila.diferencia) > fila.stockActual + EPSILON_STOCK) {
      quedan.add(fila.productoId);
      bloqueados.push({
        productoId: fila.productoId,
        nombre: fila.nombre,
        razon: 'sin-existencia',
        mensaje: 'Ya no alcanza la existencia para descontar lo que faltó: recontar este producto.',
      });
      continue;
    }
    try {
      const r = await registrar({
        productoId: fila.productoId,
        productoNombre: fila.nombre,
        productoUnidad: fila.unidad,
        cantidad: fila.diferencia,
        motivo: fila.motivo,
        costoUnitario: fila.diferencia > 0 ? (fila.sinCosto ? 0 : fila.costoUnitario) : null,
        id: idAjusteConteo(borrador.sesionId, fila.productoId),
        loteId: idLoteConteo(borrador.sesionId, fila.productoId),
        conteoId: borrador.sesionId,
        esperado: fila.esperado ?? undefined,
        contado: fila.contado ?? undefined,
      });
      aplicados.push({
        productoId: fila.productoId,
        nombre: fila.nombre,
        diferencia: fila.diferencia,
        ajusteId: r.ajuste.id,
        valor:
          fila.diferencia < 0 ? m(r.costoPerdida) : m(fila.diferencia * (fila.sinCosto ? 0 : n(fila.costoUnitario))),
        yaExistia: r.yaExistia === true,
      });
    } catch (e) {
      const mensaje = e instanceof Error ? e.message : String(e);
      if (/en existencia/.test(mensaje)) {
        quedan.add(fila.productoId);
        bloqueados.push({
          productoId: fila.productoId,
          nombre: fila.nombre,
          razon: 'sin-existencia',
          mensaje: 'Ya no alcanza la existencia para descontar lo que faltó: recontar este producto.',
        });
        continue;
      }
      throw e;
    }
  }

  // El borrador se queda solo con lo que falta resolver.
  borrador.orden = borrador.orden.filter((id) => quedan.has(id));
  for (const id of Object.keys(borrador.entradas)) {
    if (!quedan.has(id)) delete borrador.entradas[id];
  }
  borrador.saltados = borrador.saltados.filter((id) => quedan.has(id));
  const sesionCerrada = borrador.orden.length === 0;
  if (sesionCerrada) await descartarBorradorConteo();
  else await guardarBorradorConteo(borrador);

  return {
    aplicados,
    bloqueados,
    faltanUnidades: q(aplicados.filter((a) => a.diferencia < 0).reduce((s, a) => s + Math.abs(a.diferencia), 0)),
    sobranUnidades: q(aplicados.filter((a) => a.diferencia > 0).reduce((s, a) => s + a.diferencia, 0)),
    valorFaltante: m(aplicados.filter((a) => a.diferencia < 0).reduce((s, a) => s + a.valor, 0)),
    valorSobrante: m(aplicados.filter((a) => a.diferencia > 0).reduce((s, a) => s + a.valor, 0)),
    restantes: borrador.orden.length,
    sesionCerrada,
  };
}

export interface FilaResumenConteo {
  ajuste: Ajuste;
  /** Cantidad efectiva tras correcciones (con signo). */
  cantidad: number;
  /** Pérdida si faltó; valor del lote si sobró. */
  valor: number;
}

export interface ResumenConteoAplicado {
  conteoId: string;
  filas: FilaResumenConteo[];
  faltanUnidades: number;
  sobranUnidades: number;
  valorFaltante: number;
  valorSobrante: number;
}

/**
 * Resumen reconstruible desde los ajustes del conteo (sobrevive a
 * perder el teléfono y el borrador, porque los ajustes viajan).
 * Cantidad/valor efectivos tras correcciones, con el mismo criterio
 * que el historial: manda el último rastro si coincide con la
 * cantidad efectiva (original + compensatorios).
 */
export async function resumenConteoAplicado(conteoId: string): Promise<ResumenConteoAplicado> {
  const [ajustes, lotes] = await Promise.all([db.ajustes.toArray(), db.lotes.toArray()]);
  const filas: FilaResumenConteo[] = ajustes
    .filter((a) => a.conteoId === conteoId && !a.corrigeA)
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)))
    .map((original) => {
      const compensatorios = ajustes.filter((a) => a.corrigeA === original.id);
      const cantidad = q(n(original.cantidad) + compensatorios.reduce((s, c) => s + n(c.cantidad), 0));
      const rastro = Array.isArray(original.correcciones) ? original.correcciones : [];
      const ultima = rastro[rastro.length - 1];
      let valor: number;
      if (ultima && q(n(ultima.despuesCantidad)) === cantidad) {
        valor = m(Math.max(0, n(ultima.despuesValor)));
      } else if (cantidad < 0) {
        valor = m(
          [original, ...compensatorios]
            .filter((a) => n(a.cantidad) < 0)
            .reduce((s, a) => s + Math.max(0, n(a.costoPerdida)), 0)
        );
      } else if (cantidad > 0) {
        valor = m(
          [original, ...compensatorios]
            .filter((a) => n(a.cantidad) > 0)
            .reduce((s, a) => {
              const lote = lotes.find((l) => l.compraId === 'aj-' + a.id);
              return s + (lote ? n(lote.cantidadInicial) * n(lote.costo) : 0);
            }, 0)
        );
      } else {
        valor = 0;
      }
      return { ajuste: original, cantidad, valor };
    });
  return {
    conteoId,
    filas,
    faltanUnidades: q(filas.filter((f) => f.cantidad < 0).reduce((s, f) => s + Math.abs(f.cantidad), 0)),
    sobranUnidades: q(filas.filter((f) => f.cantidad > 0).reduce((s, f) => s + f.cantidad, 0)),
    valorFaltante: m(filas.filter((f) => f.cantidad < 0).reduce((s, f) => s + f.valor, 0)),
    valorSobrante: m(filas.filter((f) => f.cantidad > 0).reduce((s, f) => s + f.valor, 0)),
  };
}
