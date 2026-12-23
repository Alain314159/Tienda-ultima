/**
 * Validación de filas remotas (C-M3, lote r16).
 *
 * Parte del viejo `sync/motor.ts`: qué filas remotas se aceptan y
 * cuáles se rechazan (esquema por tabla, marcas de tiempo a futuro,
 * regla de conflicto). Puro: no toca IndexedDB ni la red. `motor.ts`
 * lo importa y lo re-exporta para que los consumidores no cambien.
 */
import { ES_SYNC } from './tipos';
import type { FilaRemota } from './tipos';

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
  lotes: { fechas: ['fecha', 'registradaEn'], noNeg: ['cantidadInicial', 'cantidadVendida', 'costo'] },
  ventas: { fechas: ['fecha', 'fechaAnulacion'], noNeg: ['total', 'recibido', 'vuelto'], finitos: ['ganancia'] },
  compras: { fechas: ['fecha', 'fechaAnulacion', 'registradaEn'], noNeg: ['cantidad', 'costo', 'total'] },
  ajustes: { fechas: ['fecha'], finitos: ['cantidad'], noNeg: ['costoPerdida'] },
  // `cajaFisica`/`cajaSistema` no pueden ser negativos; `faltanteSobrante`
  // sí (es la diferencia: faltante − / sobrante +). `billetes` se comprueba
  // en la coherencia de abajo (W-P7): cada conteo >= 0 y la suma tiene que
  // ser el total contado, como exige hacerArqueo al guardar.
  arqueos: { fechas: ['fecha'], noNeg: ['cajaSistema', 'cajaFisica'], finitos: ['faltanteSobrante'] },
  movCaja: { fechas: ['fecha', 'registradaEn'], noNeg: ['monto'] },
  cierres: {
    fechas: ['fechaCierre', 'periodoInicio', 'periodoFin', 'fecha', 'deshechoEn'],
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
  fiados: {
    fechas: ['fechaVenta', 'fechaVencimiento'],
    noNeg: ['total', 'abonado', 'saldoPendiente'],
  },
  // Clientes (oleada 1, punto 2): directorio de deudores que ahora viaja.
  // `limiteCredito` vacío/0 = sin límite; negativo no tiene sentido.
  clientes: { fechas: ['creadoEn'], noNeg: ['limiteCredito'], nombreObligatorio: true },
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
  if (f.tabla === 'clientes') {
    // El cliente nace siempre con nombre (es la clave de fusión): sin
    // nombre no hay directorio que valga. Teléfono y notas son texto
    // opcional; un tipo raro ahí rompería la ficha y el WhatsApp.
    if (typeof datos.nombre !== 'string' || !datos.nombre.trim()) return 'cliente sin nombre';
    if (datos.telefono !== undefined && datos.telefono !== null && typeof datos.telefono !== 'string') {
      return 'teléfono de cliente inválido';
    }
    if (datos.notas !== undefined && datos.notas !== null && typeof datos.notas !== 'string') {
      return 'notas de cliente inválidas';
    }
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
    // Rastro de corrección del costo (oleada 2): si viaja, tiene que
    // ser una lista de antes/después numéricos; un rastro roto no
    // puede entrar y luego pintarse como historia falsa.
    if (datos.correcciones !== undefined && datos.correcciones !== null) {
      if (!Array.isArray(datos.correcciones)) return 'correcciones de compra inválidas';
      for (const corr of datos.correcciones as unknown[]) {
        if (!corr || typeof corr !== 'object') return 'corrección de compra inválida';
        const c = corr as Record<string, unknown>;
        if (!esNoNegativo(c.antesTotal) || !esNoNegativo(c.despuesTotal)) return 'corrección de compra inválida';
        if (c.motivo !== undefined && typeof c.motivo !== 'string') return 'corrección de compra inválida';
      }
    }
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
    // Oleada 2: marcas de deshecho/descartado. Si vienen con un tipo
    // raro, la fila no se acepta: un deshecho ilegible dejaría el
    // período del otro teléfono avanzado sin cierre que sume.
    for (const campo of ['descartadoPorSolape', 'deshechoMotivo']) {
      const v = datos[campo];
      if (v !== undefined && v !== null && typeof v !== 'string') return `${campo} inválido en cierre`;
    }
  }
  if (f.tabla === 'gastos') {
    // Oleada 2: aporte vinculado de bolsillo y rastro de correcciones.
    const aporteId = datos.aporteId;
    if (aporteId !== undefined && aporteId !== null && typeof aporteId !== 'string')
      return 'aporteId inválido en gasto';
    if (datos.correcciones !== undefined && datos.correcciones !== null && !Array.isArray(datos.correcciones)) {
      return 'correcciones inválidas en gasto';
    }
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
  // Campos nuevos oleada 2 (P3): enlaces y sellos que viajan entre
  // teléfonos. Un tipo raro ahí rompería la reconciliación de
  // conversiones, el par de traspaso o el rastro de correcciones.
  if (f.tabla === 'capital' || f.tabla === 'retiros' || f.tabla === 'compras') {
    const textos =
      f.tabla === 'capital'
        ? ['gastoId', 'traspasoId']
        : f.tabla === 'retiros'
          ? ['grupoId', 'traspasoId', 'origenGastoId', 'origenGastoConcepto', 'origenGastoConversion']
          : ['origenGastoId', 'origenGastoConcepto', 'origenGastoConversion'];
    for (const campo of textos) {
      const v = datos[campo];
      if (v !== undefined && v !== null && typeof v !== 'string') return `${campo} inválido en ${f.tabla}`;
    }
    const booleano = f.tabla === 'compras' ? 'anulada' : 'anulado';
    if (datos[booleano] !== undefined && datos[booleano] !== null && typeof datos[booleano] !== 'boolean') {
      return `${booleano} inválido en ${f.tabla}`;
    }
    if (f.tabla !== 'compras' && datos.correcciones !== undefined && datos.correcciones !== null) {
      if (!Array.isArray(datos.correcciones)) return `correcciones inválidas en ${f.tabla}`;
      for (const corr of datos.correcciones as unknown[]) {
        if (!corr || typeof corr !== 'object') return `corrección inválida en ${f.tabla}`;
        const c = corr as Record<string, unknown>;
        for (const campo of ['antesMonto', 'despuesMonto', 'antesTotal', 'despuesTotal']) {
          if (c[campo] !== undefined && !esNoNegativo(c[campo])) return `corrección inválida en ${f.tabla}`;
        }
        if (c.motivo !== undefined && typeof c.motivo !== 'string') return `corrección inválida en ${f.tabla}`;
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
        // Doble fecha (oleada 2): registradaEn opcional (copias viejas
        // no lo traen), pero si viene tiene que ser una fecha válida.
        if (!fechaEnRango(ab.registradaEn)) return 'abono de fiado con fecha de registro inválida';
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
