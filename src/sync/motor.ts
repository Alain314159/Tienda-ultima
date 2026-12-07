/**
 * Motor de sincronización (puro): exportar cambios locales y aplicar los
 * remotos. No sabe nada del transporte: lo usan igual la nube y el WiFi directo.
 *
 * Regla de conflicto: gana la fila con mayor (ts, dispositivo). `ts` es la marca
 * lógica del dispositivo que hizo el cambio; 0 significa «edad desconocida»
 * (existía antes de que hubiera seguimiento) y pierde contra cualquier cambio
 * real. Un borrado solo se aplica si es más nuevo que el último cambio local de
 * esa fila, y la versión local que pierde se guarda en `descartes` para que
 * nada se pierda sin rastro.
 *
 * Lo que se aplica desde aquí se anota con `propagar: 0` (nació en otro
 * dispositivo) y viaja igual: así el cambio de un tercer dispositivo sigue su
 * camino. En el que ya lo tenía no modifica nada (misma marca y contenido), así
 * que devolverlo no produce rebotes.
 */
import type Dexie from 'dexie';
import { ES_SYNC, TABLAS_SINCRONIZABLES } from './tipos';
import type { Cambio, Descarte, FilaRemota } from './tipos';
import type { Seguimiento } from './seguimiento';

export interface ContextoSync {
  db: Dexie;
  seg: Seguimiento;
}

export interface ResultadoAplicar {
  /** Filas insertadas, modificadas o borradas en este dispositivo. */
  aplicados: number;
  /** Filas que no cambiaron nada aquí (ya estaban igual, eran más viejas o no viajan). */
  ignorados: number;
  /** Versiones locales reemplazadas o borradas, guardadas en `descartes`. */
  descartes: number;
  /** Filas remotas rechazadas por contenido inválido (motivo 'remoto-invalido'). */
  invalidos: number;
  /**
   * Avisos para el usuario (W-E2, W-E3): descartes por remoto inválido y
   * ventas aplicadas cuyos lotes no cubren el consumo. Los transportes
   * los muestran con un toast y en su resumen; sin ellos el problema era
   * silencioso.
   */
  avisos: string[];
  /** Tablas tocadas: las que hay que recargar en los stores. */
  tablas: string[];
}

const clave = (tabla: string, id: string): string => tabla + '\u0000' + id;

/** ¿Debe imponerse la fila remota sobre la local? Empate: gana el dispositivo mayor. */
export function ganaRemoto(tsRemoto: number, dispRemoto: string, tsLocal: number, dispLocal: string): boolean {
  if (tsRemoto !== tsLocal) return tsRemoto > tsLocal;
  return dispRemoto > dispLocal;
}

function canonico(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(canonico).join(',') + ']';
  const o = v as Record<string, unknown>;
  const claves = Object.keys(o)
    .sort()
    .filter((k) => o[k] !== undefined);
  return '{' + claves.map((k) => JSON.stringify(k) + ':' + canonico(o[k])).join(',') + '}';
}

/** Comparación de contenido independiente del orden de claves. */
export function mismoContenido(a: unknown, b: unknown): boolean {
  return canonico(a) === canonico(b);
}

function conDatos(f: FilaRemota): Record<string, unknown> {
  return { ...(f.datos as Record<string, unknown>), id: f.id };
}

function anotada(f: FilaRemota, tipo: Cambio['tipo'], origen: string): Cambio {
  return { tabla: f.tabla, registroId: f.id, tipo, ts: f.ts, dispositivo: f.dispositivo, propagar: 0, origen };
}

function esValida(f: FilaRemota): boolean {
  if (!ES_SYNC.has(f.tabla) || typeof f.id !== 'string' || !f.id) return false;
  if (f.borrado) return true;
  return typeof f.ts === 'number' && !!f.datos && typeof f.datos === 'object';
}

// ============================================================
// Validación de contenido remoto (1.8)
// ============================================================
// Antes solo se comprobaban tabla, id, ts numérico y datos objeto: montos
// negativos, fechas imposibles o una lápida con ts futuro se aplicaban sin
// más. Ahora cada fila pasa por su especificación de tabla (montos finitos
// y >= 0 donde aplica, fechas en rango 2000–2100, ids válidos) y lo que no
// la cumple se descarta a `descartes` con motivo 'remoto-invalido' en vez
// de aplicarse. La validación es deliberadamente laxa en lo que no es
// peligroso (no exige los schemas de formulario: una fila vieja sin un
// campo opcional sigue siendo válida).

/**
 * Marca lógica máxima aceptable para un cambio NUEVO: ahora + 5 min
 * (W-P3). Antes era 24 h para todo: un teléfono con el reloj adelantado
 * ganaba cada conflicto hasta que el otro escribiera algo (ping-pong de
 * ganadores según quién escribió último, no según qué es más nuevo).
 * 24 h solo queda para filas reconciliadas, cuya marca viene de fecha
 * propia (ver `validarFilaRemota` y `aplicarRemotas`).
 */
export const TS_FUTURO_NUEVO_MS = 5 * 60 * 1000;
/** Tolerancia a futuro solo para filas reconciliadas con ts de fecha propia. */
export const TS_FUTURO_RECONCILIADO_MS = 24 * 60 * 60 * 1000;

const fechaEnRango = (v: unknown): boolean => {
  if (v === undefined || v === null || v === '') return true; // ausente: no es su campo
  const t = new Date(v as string | number | Date).getTime();
  if (isNaN(t)) return false;
  const anio = new Date(t).getUTCFullYear();
  return anio >= 2000 && anio <= 2100;
};

/** Número (o texto numérico) finito, o null/undefined si el campo no viene. */
const esNumero = (v: unknown): boolean => {
  if (v === undefined || v === null || v === '') return true;
  const x = typeof v === 'number' ? v : Number(v);
  return typeof x === 'number' && isFinite(x);
};

const esNoNegativo = (v: unknown): boolean => {
  if (v === undefined || v === null || v === '') return true;
  const x = typeof v === 'number' ? v : Number(v);
  return typeof x === 'number' && isFinite(x) && x >= 0;
};

const esPorcentaje = (v: unknown): boolean => {
  if (v === undefined || v === null || v === '') return true;
  const x = typeof v === 'number' ? v : Number(v);
  return typeof x === 'number' && isFinite(x) && x >= 0 && x <= 100;
};

/** Número finito (o texto numérico) si el campo viene y es legible; null si no se puede comprobar. */
const num = (v: unknown): number | null => {
  if (v === undefined || v === null || v === '') return null;
  const x = typeof v === 'number' ? v : Number(v);
  return typeof x === 'number' && isFinite(x) ? x : null;
};

/** Milisegundos de una fecha si viene y es legible; null si no se puede comprobar. */
const fechaMs = (v: unknown): number | null => {
  if (v === undefined || v === null || v === '') return null;
  const t = new Date(v as string | number | Date).getTime();
  return isNaN(t) ? null : t;
};

/** Suma de `fn` sobre los ítems; null si algún ítem no se puede valorar (no se puede comprobar). */
const sumaItems = (
  items: Record<string, unknown>[],
  fn: (it: Record<string, unknown>) => number | null
): number | null => {
  let s = 0;
  for (const it of items) {
    const v = fn(it);
    if (v === null) return null;
    s += v;
  }
  return s;
};

interface EspecTabla {
  fechas?: string[];
  /** Campos numéricos que deben ser finitos y >= 0 si vienen. */
  noNeg?: string[];
  /** Campos numéricos que deben ser finitos (pueden ser negativos). */
  finitos?: string[];
  /** Campos de porcentaje 0–100 si vienen. */
  porcentajes?: string[];
  /** El campo `nombre` (si la tabla lo tiene) no puede venir vacío. */
  nombreObligatorio?: boolean;
}

const ESPEC_TABLAS: Record<string, EspecTabla> = {
  productos: { fechas: ['fechaCreacion'], noNeg: ['precio', 'stockMinimo', 'stockMin'], nombreObligatorio: true },
  lotes: { fechas: ['fecha'], noNeg: ['cantidadInicial', 'cantidadVendida', 'costo'] },
  ventas: { fechas: ['fecha', 'fechaAnulacion'], noNeg: ['total'], finitos: ['ganancia'] },
  compras: { fechas: ['fecha', 'fechaAnulacion'], noNeg: ['cantidad', 'costo', 'total'] },
  ajustes: { fechas: ['fecha'], finitos: ['cantidad'], noNeg: ['costoPerdida'] },
  // `cajaFisica`/`cajaSistema` no pueden ser negativos; `faltanteSobrante`
  // sí (es la diferencia: faltante − / sobrante +). `billetes` se comprueba
  // en la coherencia de abajo (W-P7): cada conteo >= 0 y la suma tiene que
  // ser el total contado, como exige hacerArqueo al guardar.
  arqueos: { fechas: ['fecha'], noNeg: ['cajaSistema', 'cajaFisica'], finitos: ['faltanteSobrante'] },
  movCaja: { fechas: ['fecha'], noNeg: ['monto'] },
  cierres: {
    fechas: ['fechaCierre', 'periodoInicio', 'periodoFin', 'fecha'],
    noNeg: [
      'totalVentas',
      'cogs',
      'gastos',
      'mermas',
      'numVentas',
      'ventas',
      'compras',
      'gananciaBruta',
      'valorInventario',
      'cajaFinal',
    ],
    finitos: ['ganancia'],
  },
  capital: { fechas: ['fecha'], noNeg: ['monto'] },
  retiros: { fechas: ['fecha'], noNeg: ['monto'] },
  socios: { fechas: ['fecha'], noNeg: ['aporte'], porcentajes: ['porcentaje'], nombreObligatorio: true },
  distribuciones: { fechas: ['fecha'], noNeg: ['monto', 'montoTotal'], porcentajes: ['porcentaje'] },
  gastos: { fechas: ['fecha'], noNeg: ['monto'] },
  pasivos: { fechas: ['fecha', 'vencimiento'], noNeg: ['monto'] },
  auditorias: { fechas: ['fechaInicio', 'fecha'] },
  fiados: {
    fechas: ['fechaVenta', 'fechaVencimiento'],
    noNeg: ['total', 'abonado', 'saldoPendiente'],
  },
  // `diferencia` es finito, no no-negativo: puede ser negativa (faltante).
  // `efectivoContado` es null mientras el turno está abierto.
  turnos: {
    fechas: ['fechaApertura', 'fechaCierre'],
    noNeg: ['efectivoInicial', 'ventas', 'numVentas', 'efectivoEsperado', 'efectivoContado'],
    finitos: ['diferencia'],
  },
  // Tablas de equipo (v15, Lote A1a). Sin especificación, validarFilaRemota
  // rechazaría sus filas como 'tabla sin especificación de validación':
  // estas entradas son lo que las hace sincronizables de verdad.
  // `pinHash` no se valida aquí (es un hash opaco PBKDF2, no un monto).
  empleados: { fechas: ['fechaRevocacion', 'caducidadCredencial'], nombreObligatorio: true },
  dispositivos: { fechas: ['ultimaVezVisto'], nombreObligatorio: true },
  miembros: { fechas: ['fechaAlta'] },
  avisos: { fechas: ['fecha', 'leidoEn'] },
};

/** Valida el contenido de una fila remota. Devuelve el motivo o null si es válida.
 *
 * `opciones.reconciliada` (W-P3): la fila ya está registrada en este
 * teléfono con esa misma marca (su `ts` es de fecha propia: lo escribió
 * este dispositivo o ya se aplicó antes), así que se le permite la
 * tolerancia histórica de 24 h a futuro. Un cambio NUEVO solo admite
 * 5 min: más que eso es un reloj adelantado que ganaría todos los
 * conflictos, y se descarta a `descartes` con motivo 'remoto-invalido'.
 *
 * Coherencia entre campos (P1-B): además de los rangos por campo, se
 * comprueban relaciones que se pueden verificar desde la propia fila, sin
 * leer el resto de la BD:
 * - `datos.id` distinto de `f.id` (la fila dice ser otra de la que es).
 * - Lotes con `cantidadVendida > cantidadInicial` (el FIFO nunca vende
 *   más de lo que entró; el escritor lo impide).
 * - Ventas: `total` = suma de `precio*cantidad` de los ítems no anulados
 *   y `ganancia` = suma de `ganancia` de esos ítems (así los escribe
 *   useCobro y así los recalcula la anulación parcial; la anulación total
 *   conserva el total, así que el check vale también para anuladas).
 * - Compras: `total` = `cantidad * costo` (ComprasView).
 * - Cierres: `gananciaBruta` = `ventas` − `cogs` y `ganancia` =
 *   `gananciaBruta` − `gastos` − `mermas` (cerrarPeriodo); `periodoFin`
 *   no puede ser anterior a `periodoInicio`.
 * - Turnos: `diferencia` = `efectivoContado` − `efectivoEsperado`
 *   (cerrarTurno; con el turno abierto `efectivoContado` es null y no se
 *   comprueba) y `fechaCierre` no anterior a `fechaApertura`.
 * - Distribuciones: `monto` = `montoTotal * porcentaje / 100`
 *   (registrarReparto).
 * - Fiados: `saldoPendiente` = `total` − `abonado` (registrarAbono;
 *   al saldar, resto ≤ 0,01 se pone a 0 con abonado = total), `abonado`
 *   ≤ `total`, y la suma de los abonos = `abonado`. Cada abono trae
 *   monto ≥ 0 y fecha válida. El cliente vacío se rechaza (el fiado
 *   nace con cliente obligatorio en el cobro).
 * Cada check solo se aplica cuando TODOS los campos que necesita están
 * presentes y son numéricos: una fila vieja sin un campo opcional no se
 * rechaza por no poder comprobarse. La tolerancia (0,01, más 0,001 por
 * ítem en ventas) cubre el redondeo a 4 decimales de `m()`.
 *
 * Lo que NO se comprueba, a propósito: que los ítems de una venta
 * referencien un producto que exista. Una venta puede llegar ANTES que la
 * fila de su producto (las ventanas bajan en orden de versión, no por
 * dependencias), así que «producto ausente al aplicar» no distingue una
 * fila hostil de una legítima que aún no llegó; rechazarla perdería ventas
 * válidas. Los productos además nunca se borran (solo se archivan), así
 * que un producto ausente casi siempre es «todavía no llegó».
 */
export function validarFilaRemota(f: FilaRemota, opciones: { reconciliada?: boolean } = {}): string | null {
  if (!ES_SYNC.has(f.tabla)) return 'tabla no sincronizable';
  if (typeof f.id !== 'string' || !f.id) return 'id inválido';
  if (typeof f.ts !== 'number' || !isFinite(f.ts) || f.ts < 0) return 'marca temporal inválida';
  const futuroMaxMs = opciones.reconciliada ? TS_FUTURO_RECONCILIADO_MS : TS_FUTURO_NUEVO_MS;
  if (f.ts > Date.now() + futuroMaxMs) return 'marca temporal en el futuro';
  if (typeof f.dispositivo !== 'string') return 'dispositivo inválido';
  if (f.ts !== 0 && !f.dispositivo) return 'dispositivo vacío con marca temporal';
  if (f.borrado) return null; // la lápida solo necesita tabla, id y marca válidos
  if (!f.datos || typeof f.datos !== 'object' || Array.isArray(f.datos)) return 'datos inválidos';
  const datos = f.datos as Record<string, unknown>;
  // La fila trae su propio id dentro de `datos` (así la escriben
  // obtenerEstadoCompleto/obtenerCambiosDesde): si dice ser otra fila,
  // es incoherente. Sin `id` en datos no se puede comprobar y no se rechaza.
  if ('id' in datos && datos.id !== f.id) return 'id incoherente con la fila';
  const espec = ESPEC_TABLAS[f.tabla];
  if (!espec) return 'tabla sin especificación de validación';
  if (f.tabla === 'ventas') {
    if (!Array.isArray(datos.items)) return 'items no es un array';
    for (const item of datos.items as unknown[]) {
      if (!item || typeof item !== 'object') return 'ítem de venta inválido';
      const it = item as Record<string, unknown>;
      if (!esNoNegativo(it.precio) || !esNoNegativo(it.cantidad) || !esNoNegativo(it.costo)) {
        // El mensaje lleva las palabras que usan los tests de respaldo
        // (red-team): 'negativos' y 'no finitos', además de 'ítem' (el
        // check de sync-validacion). Un ítem negativo o infinito corrompe
        // el respaldo (∞ → null → 0 al exportar).
        return 'ítem de venta con precio/cantidad/costo negativos o no finitos';
      }
      if (typeof it.nombre !== 'string' || !it.nombre.trim()) return 'ítem de venta sin nombre';
    }
  }
  if (espec.nombreObligatorio && 'nombre' in datos) {
    if (typeof datos.nombre !== 'string' || !datos.nombre.trim()) return 'nombre vacío';
  }
  for (const campo of espec.fechas ?? []) {
    if (!fechaEnRango(datos[campo])) return `fecha inválida en "${campo}"`;
  }
  for (const campo of espec.noNeg ?? []) {
    // El mensaje lleva las palabras que usan los tests (sync-validacion
    // busca 'monto'; red-team busca 'negativo' y 'no finitos'): el check
    // falla por negativo, por no finito o por no numérico.
    if (!esNoNegativo(datos[campo])) return `monto inválido en "${campo}": negativo o valores no finitos`;
  }
  for (const campo of espec.finitos ?? []) {
    if (!esNumero(datos[campo])) return `número no finito en "${campo}"`;
  }
  for (const campo of espec.porcentajes ?? []) {
    if (!esPorcentaje(datos[campo])) return `porcentaje inválido en "${campo}"`;
  }
  // Coherencia entre campos (P1-B): va DESPUÉS de los checks por campo,
  // para que una fila con la fecha rota diga «fecha inválida» y no
  // «total incoherente». Ver la cabecera de esta función.
  if (f.tabla === 'lotes') {
    const inicial = num(datos.cantidadInicial);
    const vendida = num(datos.cantidadVendida);
    if (inicial !== null && vendida !== null && vendida > inicial + 1e-6) {
      return 'cantidad vendida mayor que la inicial';
    }
  }
  if (f.tabla === 'ventas') {
    const activos = (datos.items as Record<string, unknown>[]).filter((it) => !it.anulado);
    const total = num(datos.total);
    if (total !== null) {
      const suma = sumaItems(activos, (it) => {
        const precio = num(it.precio);
        const cantidad = num(it.cantidad);
        return precio === null || cantidad === null ? null : precio * cantidad;
      });
      if (suma !== null && Math.abs(total - suma) > 0.01 + 0.001 * activos.length) {
        return 'total incoherente con los ítems';
      }
    }
    const ganancia = num(datos.ganancia);
    if (ganancia !== null) {
      const suma = sumaItems(activos, (it) => num(it.ganancia));
      if (suma !== null && Math.abs(ganancia - suma) > 0.01 + 0.001 * activos.length) {
        return 'ganancia incoherente con los ítems';
      }
    }
  }
  if (f.tabla === 'compras') {
    const total = num(datos.total);
    const cantidad = num(datos.cantidad);
    const costo = num(datos.costo);
    if (total !== null && cantidad !== null && costo !== null && Math.abs(total - cantidad * costo) > 0.01) {
      return 'total incoherente con cantidad y costo';
    }
  }
  if (f.tabla === 'cierres') {
    const ventas = num(datos.ventas) ?? num(datos.totalVentas);
    const cogs = num(datos.cogs);
    const bruta = num(datos.gananciaBruta);
    if (ventas !== null && cogs !== null && bruta !== null && Math.abs(bruta - (ventas - cogs)) > 0.01) {
      return 'ganancia bruta incoherente con ventas y cogs';
    }
    const gastos = num(datos.gastos);
    const mermas = num(datos.mermas);
    const ganancia = num(datos.ganancia);
    // W-P7: la ganancia del cierre suma además sobrantes de inventario y
    // ajustes de arqueo (cerrarPeriodo, lote C1/E10). Sin ellos, un cierre
    // real con sobrantes se marcaba «incoherente» y se descartaba en sync.
    // Ausentes = 0 (cierres viejos no los traen).
    const sobrantes = num(datos.sobrantes) ?? 0;
    const ajustesArqueo = num(datos.ajustesArqueo) ?? 0;
    if (
      bruta !== null &&
      gastos !== null &&
      mermas !== null &&
      ganancia !== null &&
      Math.abs(ganancia - (bruta - gastos - mermas + sobrantes + ajustesArqueo)) > 0.01
    ) {
      return 'ganancia incoherente con bruta, gastos y mermas';
    }
    const inicio = fechaMs(datos.periodoInicio);
    const fin = fechaMs(datos.periodoFin);
    if (inicio !== null && fin !== null && fin < inicio) return 'periodoFin anterior a periodoInicio';
  }
  if (f.tabla === 'arqueos') {
    // Billetes (W-P7): el conteo por denominación tiene que sumar el total
    // contado (`cajaFisica`), como exige hacerArqueo al guardar; un conteo
    // negativo o que no cuadra es un arqueo editado a mano.
    if (datos.billetes !== undefined && datos.billetes !== null) {
      const billetes = datos.billetes as Record<string, unknown>;
      if (typeof billetes !== 'object' || Array.isArray(billetes)) return 'billetes inválidos en arqueo';
      let suma = 0;
      for (const [denom, conteo] of Object.entries(billetes)) {
        const d = Number(denom);
        const c = num(conteo);
        if (!isFinite(d) || d <= 0 || c === null || c < 0) return 'conteo de billetes inválido en arqueo';
        suma += d * c;
      }
      const fisica = num(datos.cajaFisica);
      if (fisica !== null && Math.abs(suma - fisica) > 0.01) {
        return 'conteo de billetes incoherente con cajaFisica';
      }
    }
  }
  if (f.tabla === 'turnos') {
    const contado = num(datos.efectivoContado);
    const esperado = num(datos.efectivoEsperado);
    const diferencia = num(datos.diferencia);
    if (
      contado !== null &&
      esperado !== null &&
      diferencia !== null &&
      Math.abs(diferencia - (contado - esperado)) > 0.01
    ) {
      return 'diferencia incoherente con contado y esperado';
    }
    const apertura = fechaMs(datos.fechaApertura);
    const cierre = fechaMs(datos.fechaCierre);
    if (apertura !== null && cierre !== null && cierre < apertura) {
      return 'fechaCierre anterior a fechaApertura';
    }
  }
  if (f.tabla === 'distribuciones') {
    const monto = num(datos.monto);
    const total = num(datos.montoTotal);
    const porcentaje = num(datos.porcentaje);
    if (
      monto !== null &&
      total !== null &&
      porcentaje !== null &&
      Math.abs(monto - (total * porcentaje) / 100) > 0.01
    ) {
      return 'monto incoherente con montoTotal y porcentaje';
    }
  }
  if (f.tabla === 'distribuciones' && Array.isArray(datos.detalles)) {
    for (const d of datos.detalles as unknown[]) {
      if (!d || typeof d !== 'object') return 'detalle de distribución inválido';
      const det = d as Record<string, unknown>;
      if (!esNoNegativo(det.monto) || !esPorcentaje(det.porcentaje)) {
        return 'detalle de distribución inválido';
      }
    }
  }
  if (f.tabla === 'fiados') {
    if (typeof datos.cliente !== 'string' || !datos.cliente.trim()) return 'cliente vacío';
    const total = num(datos.total);
    const abonado = num(datos.abonado);
    const saldo = num(datos.saldoPendiente);
    if (total !== null && abonado !== null && abonado > total + 0.01) {
      return 'abonado mayor que el total';
    }
    if (total !== null && abonado !== null && saldo !== null && Math.abs(saldo - (total - abonado)) > 0.01) {
      return 'saldo pendiente incoherente con total y abonado';
    }
    if (Array.isArray(datos.abonos)) {
      let suma = 0;
      for (const a of datos.abonos as unknown[]) {
        if (!a || typeof a !== 'object') return 'abono de fiado inválido';
        const ab = a as Record<string, unknown>;
        if (!esNoNegativo(ab.monto)) return 'abono de fiado con monto inválido';
        if (!fechaEnRango(ab.fecha)) return 'abono de fiado con fecha inválida';
        const mAb = num(ab.monto);
        if (mAb !== null) suma += mAb;
      }
      if (abonado !== null && Math.abs(suma - abonado) > 0.01) {
        return 'suma de abonos incoherente con abonado';
      }
    }
  }
  return null;
}

/**
 * Estado completo: todas las filas vivas con su marca (0 si no hay seguimiento
 * de ellas) y todas las lápidas. Es lo que se envía la primera vez que se une
 * a un dispositivo o a una cuenta.
 *
 * Se construye sobre el paginador (P2-B): mismo contenido y mismo orden, sin
 * cargar todo el negocio en memoria a la vez. Los transportes usan el
 * paginador directamente; esta función queda para tests y llamadas puntuales.
 */
export async function obtenerEstadoCompleto(ctx: ContextoSync): Promise<FilaRemota[]> {
  const filas: FilaRemota[] = [];
  for await (const pagina of iterarEstadoCompleto(ctx)) {
    filas.push(...pagina);
  }
  return filas;
}

/**
 * Punto de reanudación del estado completo paginado (P2-B). Es
 * serializable (JSON): la nube lo guarda en `syncMeta` tras cada página
 * confirmada y retoma ahí si la vuelta se interrumpe.
 */
export interface CursorEstadoCompleto {
  /** Índice en TABLAS_SINCRONIZABLES de la tabla en curso. */
  tabla: number;
  /** Último id enviado de esa tabla (exclusivo); null al empezar la tabla. */
  ultimoId: string | null;
  /** true cuando ya se enviaron todas las tablas y quedan las lápidas. */
  lapidas: boolean;
  /** Último id de `cambios` revisado en la fase de lápidas (exclusivo). */
  ultimoCambioId: number;
}

export interface PaginaEstadoCompleto {
  filas: FilaRemota[];
  /** null cuando no queda nada: la página actual es la última. */
  siguiente: CursorEstadoCompleto | null;
}

/** ¿Es un cursor de estado completo con forma válida? Si no, empezar de cero antes que saltarse filas en silencio. */
function cursorValido(c: CursorEstadoCompleto): boolean {
  return (
    Number.isInteger(c.tabla) &&
    c.tabla >= 0 &&
    c.tabla <= TABLAS_SINCRONIZABLES.length &&
    (c.ultimoId === null || typeof c.ultimoId === 'string') &&
    typeof c.lapidas === 'boolean' &&
    typeof c.ultimoCambioId === 'number' &&
    c.ultimoCambioId >= 0
  );
}

/**
 * Una página del estado completo, en el mismo orden que
 * obtenerEstadoCompleto: tablas en el orden de TABLAS_SINCRONIZABLES,
 * filas por id ascendente dentro de cada tabla y lápidas al final (en
 * orden de `cambios.id`). Nunca carga más de `tamLote` filas: el
 * transporte envía por páginas sin tener todo el negocio en memoria.
 *
 * La reanudación es segura aunque el negocio cambie entre páginas: una
 * fila nueva (o modificada) que la paginación no alcance tiene su entrada
 * en `cambios` posterior al `hasta` del envío completo, así que la vuelta
 * incremental siguiente la recoge; una fila ya enviada que cambie después
 * de su página viaja también por esa vía.
 */
export async function obtenerPaginaEstadoCompleto(
  ctx: ContextoSync,
  cursor: CursorEstadoCompleto | null,
  tamLote = 500
): Promise<PaginaEstadoCompleto> {
  const { db, seg } = ctx;
  const lote = Math.max(1, Math.floor(tamLote) || 500);
  let cur: CursorEstadoCompleto =
    cursor && cursorValido(cursor) ? { ...cursor } : { tabla: 0, ultimoId: null, lapidas: false, ultimoCambioId: 0 };
  const filas: FilaRemota[] = [];

  while (filas.length < lote) {
    if (!cur.lapidas) {
      const tabla = TABLAS_SINCRONIZABLES[cur.tabla];
      const restantes = lote - filas.length;
      const leidas = await db
        .table(tabla)
        .where(':id')
        .above(cur.ultimoId ?? '')
        .limit(restantes)
        .toArray();
      if (leidas.length > 0) {
        const ids = leidas.map((f) => String(f.id));
        const marcas = await seg.ultimas(tabla, ids);
        for (const f of leidas) {
          const e = marcas.get(String(f.id));
          const seguida = e !== undefined && e.tipo === 'put';
          filas.push({
            tabla,
            id: String(f.id),
            datos: f,
            borrado: false,
            ts: seguida ? e.ts : 0,
            dispositivo: seguida ? e.dispositivo : '',
          });
        }
        cur = { ...cur, ultimoId: String(leidas[leidas.length - 1].id) };
      }
      if (leidas.length < restantes) {
        // Tabla agotada: a la siguiente (o a las lápidas).
        cur =
          cur.tabla + 1 >= TABLAS_SINCRONIZABLES.length
            ? { tabla: cur.tabla, ultimoId: null, lapidas: true, ultimoCambioId: 0 }
            : { tabla: cur.tabla + 1, ultimoId: null, lapidas: false, ultimoCambioId: 0 };
      }
      continue;
    }

    // Fase de lápidas: entradas de borrado de `cambios` en orden de id.
    // Una entrada solo es lápida si sigue siendo la última de su fila y la
    // fila ya no está viva (igual que obtenerEstadoCompleto).
    const entradas = await db
      .table<Cambio, number>('cambios')
      .where(':id')
      .above(cur.ultimoCambioId)
      .limit(100)
      .toArray();
    if (entradas.length === 0) return { filas, siguiente: null };
    let ultimoProcesado = cur.ultimoCambioId;
    for (const e of entradas) {
      if (filas.length >= lote) {
        // Página llena a mitad del lote de cambios: la próxima retoma
        // desde la entrada anterior (esta aún no se procesó).
        return { filas, siguiente: { ...cur, ultimoCambioId: ultimoProcesado } };
      }
      ultimoProcesado = e.id ?? ultimoProcesado;
      if (e.tipo !== 'delete') continue;
      const ult = await seg.ultima(e.tabla, e.registroId);
      if (!ult || ult.id !== e.id || ult.tipo !== 'delete') continue;
      const viva = await db.table(e.tabla).get(e.registroId);
      if (viva !== undefined) continue;
      filas.push({
        tabla: e.tabla,
        id: e.registroId,
        datos: null,
        borrado: true,
        ts: e.ts,
        dispositivo: e.dispositivo,
      });
    }
    if (entradas.length < 100) return { filas, siguiente: null };
    cur = { ...cur, ultimoCambioId: ultimoProcesado };
  }
  return { filas, siguiente: cur };
}

/** El estado completo por páginas, en orden. */
export async function* iterarEstadoCompleto(
  ctx: ContextoSync,
  tamLote = 500
): AsyncGenerator<FilaRemota[], void, unknown> {
  let cursor: CursorEstadoCompleto | null = null;
  for (;;) {
    const pagina = await obtenerPaginaEstadoCompleto(ctx, cursor, tamLote);
    if (pagina.filas.length > 0) yield pagina.filas;
    cursor = pagina.siguiente;
    if (!cursor) break;
  }
}

/**
 * Número total de filas del estado completo (vivas + lápidas): para la
 * cabecera `cab` del WiFi sin cargar las filas. Las filas de `cambios`
 * son solo metadatos (sin el contenido de la fila), así que el conteo no
 * tiene el problema de memoria que se evita al paginar.
 */
export async function contarEstadoCompleto(ctx: ContextoSync): Promise<number> {
  const { db } = ctx;
  let total = 0;
  for (const tabla of TABLAS_SINCRONIZABLES) total += await db.table(tabla).count();
  const entradas = await db.table<Cambio, number>('cambios').toArray();
  const ultimaPorFila = new Map<string, Cambio>();
  for (const e of entradas) {
    const k = clave(e.tabla, e.registroId);
    const ant = ultimaPorFila.get(k);
    if (!ant || (e.id ?? 0) > (ant.id ?? 0)) ultimaPorFila.set(k, e);
  }
  const porTabla = new Map<string, string[]>();
  for (const e of ultimaPorFila.values()) {
    if (e.tipo !== 'delete') continue;
    const ids = porTabla.get(e.tabla);
    if (ids) ids.push(e.registroId);
    else porTabla.set(e.tabla, [e.registroId]);
  }
  for (const [tabla, ids] of porTabla) {
    const leidas = await db.table(tabla).bulkGet(ids);
    leidas.forEach((f) => {
      if (f === undefined) total++;
    });
  }
  return total;
}

/**
 * Cambios propios posteriores al cursor, con una entrada por fila (la última).
 * `hasta` es el nuevo cursor del emisor. Con `sinOrigen` se saltan los que
 * llegaron de ese transporte: no tiene sentido devolverlos al mismo sitio.
 */
export async function obtenerCambiosDesde(
  ctx: ContextoSync,
  desde: number,
  opciones: { sinOrigen?: string } = {}
): Promise<{ filas: FilaRemota[]; hasta: number }> {
  const { db, seg } = ctx;
  const entradas = await db.table<Cambio, number>('cambios').where('id').above(desde).toArray();

  const ultima = new Map<string, Cambio>();
  let hasta = desde;
  for (const e of entradas) {
    if (opciones.sinOrigen && e.origen === opciones.sinOrigen) continue;
    const k = clave(e.tabla, e.registroId);
    const anterior = ultima.get(k);
    if (!anterior || (e.id ?? 0) > (anterior.id ?? 0)) ultima.set(k, e);
    if ((e.id ?? 0) > hasta) hasta = e.id ?? hasta;
  }

  const filas: FilaRemota[] = [];
  // Precarga por tabla (3.6): antes cada fila costaba un get() + un
  // ultima() secuenciales; ahora son un bulkGet y una consulta por tabla.
  const porTabla = new Map<string, Cambio[]>();
  for (const e of ultima.values()) {
    if (e.tipo !== 'put') continue;
    const lista = porTabla.get(e.tabla);
    if (lista) lista.push(e);
    else porTabla.set(e.tabla, [e]);
  }
  const vivas = new Map<string, Record<string, unknown> | undefined>();
  const marcas = new Map<string, Cambio | undefined>();
  for (const [tabla, lista] of porTabla) {
    const ids = lista.map((e) => e.registroId);
    const leidas = await db.table(tabla).bulkGet(ids);
    lista.forEach((e, i) => vivas.set(clave(tabla, e.registroId), leidas[i] as Record<string, unknown> | undefined));
    const ult = await seg.ultimas(tabla, ids);
    for (const e of lista) marcas.set(clave(tabla, e.registroId), ult.get(e.registroId));
  }
  for (const e of ultima.values()) {
    if (e.tipo !== 'put') {
      // Borrado: viaja como lápida.
      filas.push({
        tabla: e.tabla,
        id: e.registroId,
        datos: null,
        borrado: true,
        ts: e.ts,
        dispositivo: e.dispositivo,
      });
      continue;
    }
    const fila = vivas.get(clave(e.tabla, e.registroId));
    if (fila) {
      // La fila puede tener después una versión aplicada desde otro dispositivo:
      // la marca que la describe es la de esa versión, no la de la entrada propia.
      const real = marcas.get(clave(e.tabla, e.registroId));
      filas.push({
        tabla: e.tabla,
        id: e.registroId,
        datos: fila,
        borrado: false,
        ts: real?.ts ?? e.ts,
        dispositivo: real?.dispositivo ?? e.dispositivo,
      });
    } else {
      // Fila que ya no existe: viaja como lápida.
      filas.push({
        tabla: e.tabla,
        id: e.registroId,
        datos: null,
        borrado: true,
        ts: e.ts,
        dispositivo: e.dispositivo,
      });
    }
  }
  return { filas, hasta };
}

/**
 * W-E2 (mínimo): tras aplicar ventas, comprobar que el contador
 * `cantidadVendida` de cada lote referenciado cubre el consumo total de
 * todas las ventas guardadas (no solo de la venta que acaba de llegar).
 * El LWW por fila puede dejar el contador por debajo del consumo real
 * cuando dos teléfonos venden offline del mismo lote: la fila del lote
 * que pierde se descarta entera y el consumo de la venta ganadora queda
 * sin reflejar. No se corrige el contador aquí (sin el historial de
 * deltas no se sabe cuánto falta: fusionarlo con max/suma inventaría
 * consumo), se avisa para que el usuario lo revise y lo corrija.
 * Un lote que aún no llegó no se puede comprobar y no avisa.
 */
async function avisarConsumosSinCubrir(db: Dexie, ventasAplicadas: FilaRemota[], avisos: string[]): Promise<void> {
  const referenciados = new Set<string>();
  for (const v of ventasAplicadas) {
    const datos = v.datos as Record<string, unknown> | null;
    if (!datos || datos.anulada) continue;
    const items = datos.items;
    if (!Array.isArray(items)) continue;
    for (const it of items as unknown[]) {
      if (!it || typeof it !== 'object' || (it as Record<string, unknown>).anulado) continue;
      const usos = (it as Record<string, unknown>).lotesUsados;
      if (!Array.isArray(usos)) continue;
      for (const u of usos as unknown[]) {
        if (u && typeof u === 'object' && typeof (u as Record<string, unknown>).loteId === 'string') {
          referenciados.add((u as Record<string, unknown>).loteId as string);
        }
      }
    }
  }
  if (referenciados.size === 0) return;
  const ids = [...referenciados];
  const lotes = await db.table('lotes').bulkGet(ids);
  const ventas = (await db.table('ventas').toArray()) as Record<string, unknown>[];
  const usoTotal = new Map<string, number>();
  for (const venta of ventas) {
    if (!venta || venta.anulada) continue;
    const items = venta.items;
    if (!Array.isArray(items)) continue;
    for (const it of items as Record<string, unknown>[]) {
      if (!it || typeof it !== 'object' || it.anulado) continue;
      const usos = it.lotesUsados;
      if (!Array.isArray(usos)) continue;
      for (const u of usos as Record<string, unknown>[]) {
        if (!u || typeof u !== 'object' || typeof u.loteId !== 'string') continue;
        const cant = typeof u.cantidad === 'number' ? u.cantidad : Number(u.cantidad);
        if (!isFinite(cant)) continue;
        usoTotal.set(u.loteId, (usoTotal.get(u.loteId) ?? 0) + cant);
      }
    }
  }
  ids.forEach((id, i) => {
    const lote = lotes[i] as Record<string, unknown> | undefined;
    if (!lote) return; // aún no llegó: no se puede comprobar
    const vendida = typeof lote.cantidadVendida === 'number' ? lote.cantidadVendida : Number(lote.cantidadVendida);
    const usado = usoTotal.get(id) ?? 0;
    if (!isFinite(vendida) || usado <= vendida + 1e-6) return;
    const nombre = typeof lote.productoNombre === 'string' && lote.productoNombre ? lote.productoNombre : id;
    avisos.push(
      `El lote de ${nombre} registra ${vendida} vendidos, pero las ventas suman ${usado}: el stock puede estar sobrevalorado por ventas hechas sin sincronizar en otro teléfono.`
    );
  });
}

/** Aplica filas remotas con la regla de conflicto. Ver cabecera del archivo. */
export async function aplicarRemotas(
  ctx: ContextoSync,
  filas: FilaRemota[],
  origen: string
): Promise<ResultadoAplicar> {
  const { db, seg } = ctx;
  const res: ResultadoAplicar = { aplicados: 0, ignorados: 0, descartes: 0, invalidos: 0, avisos: [], tablas: [] };
  const tocadas = new Set<string>();
  const cambios = db.table<Cambio, number>('cambios');
  const descartes = db.table<Descarte, number>('descartes');
  // Ventas aplicadas en este lote (W-E2): su consumo de lotes se verifica
  // al final, con el estado ya aplicado.
  const ventasAplicadas: FilaRemota[] = [];

  await db.transaction('rw', [...TABLAS_SINCRONIZABLES, 'cambios', 'descartes'], () =>
    seg.sinRegistrar(async () => {
      // Precarga por tabla (3.6): antes cada fila remota costaba un get() +
      // un ultima() secuenciales; ahora son un bulkGet y una consulta por
      // tabla al registro de cambios. Las escrituras siguen siendo por fila
      // porque dependen del resultado del conflicto de cada una.
      // Solo se precargan las filas válidas: una fila de una tabla que no
      // viaja no tiene almacén en esta transacción y su bulkGet la rompería
      // (el bucle las sigue contando como ignoradas, como antes).
      const porTabla = new Map<string, FilaRemota[]>();
      for (const f of filas) {
        if (!esValida(f)) continue;
        const lista = porTabla.get(f.tabla);
        if (lista) lista.push(f);
        else porTabla.set(f.tabla, [f]);
      }
      const locales = new Map<string, Record<string, unknown> | undefined>();
      const ultimas = new Map<string, Cambio | undefined>();
      for (const [tabla, lista] of porTabla) {
        const ids = [...new Set(lista.map((f) => f.id))];
        const leidas = await db.table(tabla).bulkGet(ids);
        ids.forEach((id, i) => locales.set(clave(tabla, id), leidas[i] as Record<string, unknown> | undefined));
        const ult = await seg.ultimas(tabla, ids);
        for (const id of ids) ultimas.set(clave(tabla, id), ult.get(id));
      }

      for (const f of filas) {
        if (!esValida(f)) {
          res.ignorados++;
          continue;
        }
        // Contenido hostil o corrupto: no se aplica; se guarda en
        // `descartes` con motivo 'remoto-invalido' para que quede rastro
        // (1.8). No se ofrece para restaurar desde la UI. W-E3: el
        // descarte dispara además un aviso visible (ver el final de esta
        // función): antes era silencioso y la media operación pasaba
        // desapercibida.
        // W-P3: una fila cuya marca ya está registrada aquí con ese mismo
        // `ts` es reconciliada (ts de fecha propia) y conserva la
        // tolerancia de 24 h; un cambio nuevo solo admite 5 min a futuro.
        const ultPrevia = ultimas.get(clave(f.tabla, f.id));
        const motivoInvalido = validarFilaRemota(f, { reconciliada: ultPrevia?.ts === f.ts });
        if (motivoInvalido) {
          await descartes.add({
            tabla: f.tabla,
            registroId: f.id,
            ts: Date.now(),
            origen,
            motivo: 'remoto-invalido',
            datos: { motivo: motivoInvalido, fila: f },
          });
          res.descartes++;
          res.invalidos++;
          continue;
        }
        seg.ver(f.ts);
        const tabla = db.table(f.tabla);
        const local = locales.get(clave(f.tabla, f.id));
        // `ultPrevia` ya se leyó arriba para la validación (W-P3); es la
        // misma entrada del registro de cambios.
        const ult = ultPrevia;
        const tsLocal = local ? (ult?.tipo === 'put' ? ult.ts : 0) : -1;
        const dispLocal = ult?.tipo === 'put' ? ult.dispositivo : seg.idDispositivo;

        if (!local) {
          // Hay lápida local: una fila que llegue solo entra si es más nueva que el borrado.
          if (ult?.tipo === 'delete' && !f.borrado && !ganaRemoto(f.ts, f.dispositivo, ult.ts, ult.dispositivo)) {
            res.ignorados++;
            continue;
          }
          if (f.borrado) {
            if (ult?.tipo !== 'delete') {
              // Se anota la lápida para que una copia vieja que llegue después no resucite la fila.
              const lapida = anotada(f, 'delete', origen);
              await cambios.add(lapida);
              ultimas.set(clave(f.tabla, f.id), lapida);
            }
            res.ignorados++;
            continue;
          }
          const datosNuevos = conDatos(f);
          await tabla.put(datosNuevos);
          const entradaNueva = anotada(f, 'put', origen);
          await cambios.add(entradaNueva);
          locales.set(clave(f.tabla, f.id), datosNuevos);
          ultimas.set(clave(f.tabla, f.id), entradaNueva);
          if (f.tabla === 'ventas') ventasAplicadas.push(f);
          res.aplicados++;
          tocadas.add(f.tabla);
          continue;
        }

        if (!ganaRemoto(f.ts, f.dispositivo, tsLocal, dispLocal)) {
          res.ignorados++;
          continue;
        }

        if (!f.borrado && mismoContenido(local, conDatos(f))) {
          // Mismo contenido: solo se anota la marca, sin tocar la fila ni alarmar con un descarte.
          if (ult?.tipo !== 'put' || ult.ts !== f.ts || ult.dispositivo !== f.dispositivo) {
            const entradaIgual = anotada(f, 'put', origen);
            await cambios.add(entradaIgual);
            ultimas.set(clave(f.tabla, f.id), entradaIgual);
          }
          res.ignorados++;
          continue;
        }

        await descartes.add({
          tabla: f.tabla,
          registroId: f.id,
          ts: Date.now(),
          origen,
          motivo: f.borrado ? 'borrado-remoto' : 'reemplazado',
          datos: local,
        });
        const datosFinales = f.borrado ? undefined : conDatos(f);
        if (f.borrado) await tabla.delete(f.id);
        else await tabla.put(datosFinales as Record<string, unknown>);
        const entradaFinal = anotada(f, f.borrado ? 'delete' : 'put', origen);
        await cambios.add(entradaFinal);
        locales.set(clave(f.tabla, f.id), datosFinales);
        ultimas.set(clave(f.tabla, f.id), entradaFinal);
        if (f.tabla === 'ventas' && !f.borrado) ventasAplicadas.push(f);
        res.aplicados++;
        res.descartes++;
        tocadas.add(f.tabla);
      }

      // W-E3 (mínimo): que el descarte por remoto inválido dispare un
      // aviso visible. Sin él, una fila inválida dejaba a sus hermanas
      // de la misma operación aplicadas (media operación) sin que nadie
      // se enterara salvo abriendo el panel WiFi.
      if (res.invalidos > 0) {
        res.avisos.push(
          res.invalidos === 1
            ? 'Se descartó 1 fila remota inválida sin aplicar: quedó guardada en descartes.'
            : `Se descartaron ${res.invalidos} filas remotas inválidas sin aplicar: quedaron guardadas en descartes.`
        );
      }
      // W-E2 (mínimo): avisar si una venta ganadora referencia lotes cuya
      // cantidadVendida no cubre el consumo total.
      if (ventasAplicadas.length > 0) {
        await avisarConsumosSinCubrir(db, ventasAplicadas, res.avisos);
      }
    })
  );

  res.tablas = [...tocadas];
  return res;
}
