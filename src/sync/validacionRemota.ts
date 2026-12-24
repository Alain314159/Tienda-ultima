/**
 * Validación de filas remotas (C-M3, lote r16; puertas tanda 1).
 *
 * Parte del viejo `sync/motor.ts`: qué filas remotas se aceptan y
 * cuáles se rechazan. Puro: no toca IndexedDB ni la red. `motor.ts`
 * lo importa y lo re-exporta para que los consumidores no cambien.
 *
 * Parse-una-vez: la estructura (obligatorios, tipos estrictos, enums,
 * topes, claves desconocidas preservadas) la valida el núcleo
 * compartido `src/schemas/frontera.ts` (zod/mini) y devuelve los datos
 * ya normalizados; aquí quedan la marca temporal y las coherencias
 * entre campos, que ninguna librería conoce, operando sobre el dato
 * ya parseado (sin `Number()` defensivo: `true`/`[]` ya no cuelan).
 */
import { ES_SYNC } from './tipos';
import type { FilaRemota } from './tipos';
import { parsearDatosFila } from '../schemas/frontera';

/**
 * Marca lógica máxima aceptable para un cambio NUEVO: ahora + 5 min
 * (W-P3). Antes era 24 h para todo: un teléfono con el reloj adelantado
 * ganaba cada conflicto hasta que el otro escribiera algo (ping-pong de
 * ganadores según quién escribió último, no según qué es más nuevo).
 * 24 h solo queda para filas reconciliadas, cuya marca viene de fecha
 * propia (ver `parsearFilaRemota` y `aplicarRemotas`).
 */
export const TS_FUTURO_NUEVO_MS = 5 * 60 * 1000;
/** Tolerancia a futuro solo para filas reconciliadas con ts de fecha propia. */
export const TS_FUTURO_RECONCILIADO_MS = 24 * 60 * 60 * 1000;

/** Número ya parseado (o null si el campo opcional no viene / viene vacío). */
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Milisegundos de una fecha ya parseada; null si no viene. */
const fechaMs = (v: unknown): number | null => {
  if (typeof v !== 'string' || !v) return null;
  const t = new Date(v).getTime();
  return isNaN(t) ? null : t;
};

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

/**
 * Coherencia entre campos (P1-B) sobre la fila ya parseada: relaciones
 * que se pueden verificar desde la propia fila, sin leer el resto de
 * la BD. Cada check solo se aplica cuando los campos que necesita
 * están presentes (los obligatorios ya los exigió la frontera; los
 * opcionales de un check pueden faltar en filas viejas). La tolerancia
 * (0,01, más 0,001 por ítem en ventas) cubre el redondeo a 4 decimales
 * de `m()`.
 *
 * Lo que NO se comprueba, a propósito: que los ítems de una venta
 * referencien un producto que exista. Una venta puede llegar ANTES que
 * la fila de su producto (las ventanas bajan en orden de versión, no
 * por dependencias); rechazarla perdería ventas válidas.
 */
function coherencia(tabla: string, datos: Record<string, unknown>): string | null {
  if (tabla === 'lotes') {
    const inicial = num(datos.cantidadInicial);
    const vendida = num(datos.cantidadVendida);
    if (inicial !== null && vendida !== null && vendida > inicial + 1e-6) {
      return 'cantidad vendida mayor que la inicial';
    }
  }
  if (tabla === 'ventas') {
    const activos = (datos.items as Record<string, unknown>[]).filter((it) => !it.anulado);
    // Con devoluciones, los ítems bajan a lo que queda vendido y el
    // total/ganancia originales se reconstruyen sumando el rastro.
    const devs = Array.isArray(datos.devoluciones) ? (datos.devoluciones as Record<string, unknown>[]) : [];
    const devuelto = devs.reduce((s, d) => s + (num(d.totalDevuelto) ?? 0), 0);
    const gananciaDevuelta = devs.reduce((s, d) => s + (num(d.gananciaRevertida) ?? 0), 0);
    const total = num(datos.total);
    if (total !== null) {
      const suma = sumaItems(activos, (it) => {
        const precio = num(it.precio);
        const cantidad = num(it.cantidad);
        return precio === null || cantidad === null ? null : precio * cantidad;
      });
      if (suma !== null && Math.abs(total - (suma + devuelto)) > 0.01 + 0.001 * activos.length) {
        return 'total incoherente con los ítems';
      }
    }
    const ganancia = num(datos.ganancia);
    if (ganancia !== null) {
      const suma = sumaItems(activos, (it) => num(it.ganancia));
      if (suma !== null && Math.abs(ganancia - (suma + gananciaDevuelta)) > 0.01 + 0.001 * activos.length) {
        return 'ganancia incoherente con los ítems';
      }
    }
  }
  if (tabla === 'compras') {
    const total = num(datos.total);
    const cantidad = num(datos.cantidad);
    const costo = num(datos.costo);
    if (total !== null && cantidad !== null && costo !== null && Math.abs(total - cantidad * costo) > 0.01) {
      return 'total incoherente con cantidad y costo';
    }
  }
  if (tabla === 'cierres') {
    const ventas = num(datos.ventas) ?? num(datos.totalVentas);
    const cogs = num(datos.cogs);
    const bruta = num(datos.gananciaBruta);
    if (ventas !== null && cogs !== null && bruta !== null && Math.abs(bruta - (ventas - cogs)) > 0.01) {
      return 'ganancia bruta incoherente con ventas y cogs';
    }
    const gastos = num(datos.gastos);
    const mermas = num(datos.mermas);
    const ganancia = num(datos.ganancia);
    // La ganancia del cierre suma ajustes de arqueo y resta las
    // diferencias de cobro (falta confirmada). Los sobrantes de
    // inventario solo sumaban en cierres anteriores al frente 44:
    // los nuevos llevan sobrantesEnGanancia=false y su ganancia no
    // los incluye (sin esta distinción el otro teléfono rechazaba
    // todo cierre nuevo con sobrantes como incoherente). Ausentes
    // = 0 / época anterior (cierres viejos).
    const sobrantes = datos.sobrantesEnGanancia === false ? 0 : (num(datos.sobrantes) ?? 0);
    // Cierres nuevos traen el aporte de ajustes ya calculado (mermas
    // en negativo, sobrantes 0, compensatorios con su aporte): la
    // fórmula usa ese término en vez de −mermas + sobrantes.
    const aporteAjustes = num(datos.aporteAjustes);
    const ajustesArqueo = num(datos.ajustesArqueo) ?? 0;
    const diferenciasCobro = num(datos.diferenciasCobro) ?? 0;
    if (
      bruta !== null &&
      gastos !== null &&
      mermas !== null &&
      ganancia !== null &&
      Math.abs(
        ganancia -
          (bruta -
            gastos +
            (aporteAjustes !== null ? aporteAjustes : -mermas + sobrantes) +
            ajustesArqueo -
            diferenciasCobro)
      ) > 0.01
    ) {
      return 'ganancia incoherente con bruta, gastos y mermas';
    }
    const inicio = fechaMs(datos.periodoInicio);
    const fin = fechaMs(datos.periodoFin);
    if (inicio !== null && fin !== null && fin < inicio) return 'periodoFin anterior a periodoInicio';
  }
  if (tabla === 'arqueos' && datos.billetes && typeof datos.billetes === 'object') {
    // Billetes (W-P7): el conteo por denominación suma el total contado
    // (`cajaFisica`), como exige hacerArqueo al guardar. La forma
    // (denominación canónica, conteo entero) ya la validó la frontera.
    let suma = 0;
    for (const [denom, conteo] of Object.entries(datos.billetes as Record<string, unknown>)) {
      suma += Number(denom) * (num(conteo) ?? 0);
    }
    const fisica = num(datos.cajaFisica);
    if (fisica !== null && Math.abs(suma - fisica) > 0.01) {
      return 'conteo de billetes incoherente con cajaFisica';
    }
  }
  if (tabla === 'turnos') {
    if (datos.estado === 'cerrado' && !fechaMs(datos.fechaCierre)) {
      return 'turno cerrado sin fechaCierre';
    }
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
  if (tabla === 'distribuciones') {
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
  if (tabla === 'fiados') {
    const total = num(datos.total);
    const abonado = num(datos.abonado);
    const saldo = num(datos.saldoPendiente);
    if (total !== null && abonado !== null && abonado > total + 0.01) {
      return 'abonado mayor que el total';
    }
    if (total !== null && abonado !== null && saldo !== null && Math.abs(saldo - (total - abonado)) > 0.01) {
      return 'saldo pendiente incoherente con total y abonado';
    }
    // El estado se deriva del saldo al escribir (registrarAbono): un
    // «pagado» con saldo o un «pendiente» saldado es una fila editada.
    if (saldo !== null && datos.estado === 'pagado' && saldo > 0.01) {
      return 'fiado pagado con saldo pendiente';
    }
    if (saldo !== null && datos.estado === 'pendiente' && saldo <= 0.01 && total !== null && total > 0) {
      return 'fiado pendiente sin saldo';
    }
    if (Array.isArray(datos.abonos)) {
      let suma = 0;
      for (const a of datos.abonos as Record<string, unknown>[]) {
        const mAb = num(a.monto);
        if (mAb !== null) suma += mAb;
      }
      if (abonado !== null && Math.abs(suma - abonado) > 0.01) {
        return 'suma de abonos incoherente con abonado';
      }
    }
  }
  if (tabla === 'pasivos' && datos.tipo !== 'recurrente') {
    // Deuda a proveedor: pagadoTotal/saldo son copias derivadas de
    // pagos[] (como abonado/saldo en fiados). El sobrepago entre dos
    // teléfonos SÍ se acepta (pagadoTotal > monto, saldo 0): el dinero
    // salió de caja por su espejo y rechazar la fila lo escondería.
    const monto = num(datos.monto);
    const pagadoTotal = num(datos.pagadoTotal);
    const saldo = num(datos.saldoPendiente);
    if (Array.isArray(datos.pagos)) {
      let suma = 0;
      for (const p of datos.pagos as Record<string, unknown>[]) {
        const mPago = num(p.monto);
        if (mPago !== null) suma += mPago;
      }
      if (pagadoTotal !== null && Math.abs(suma - pagadoTotal) > 0.01) {
        return 'suma de pagos incoherente con pagadoTotal';
      }
      if (monto !== null && saldo !== null && Math.abs(saldo - Math.max(0, monto - suma)) > 0.01) {
        return 'saldo pendiente incoherente con monto y pagos';
      }
    }
  }
  return null;
}

export type ResultadoParseoFila =
  { ok: true; fila: FilaRemota } | { ok: false; motivo: string; tabla?: string | undefined; id?: string | undefined };

/**
 * Parsea una fila remota cruda (unknown de nube/WiFi/respaldo) una sola
 * vez: sobre (tabla/id/ts/dispositivo/borrado con tipos estrictos — un
 * `borrado: 'false'` ya no borra), datos por la frontera y coherencias.
 * Nunca lanza: lo inválido devuelve motivo para que el motor lo mande
 * a cuarentena sin tumbar el lote.
 *
 * `opciones.reconciliada` (W-P3): la fila ya está registrada aquí con
 * esa misma marca, así que conserva la tolerancia histórica de 24 h a
 * futuro; un cambio nuevo solo admite 5 min. `omitirFuturo` lo usa el
 * motor, que primero parsea todo el lote y comprueba el futuro dentro
 * de la transacción, cuando ya sabe qué filas son reconciliadas.
 */
export function parsearFilaRemota(
  cruda: unknown,
  opciones: { reconciliada?: boolean; omitirFuturo?: boolean } = {}
): ResultadoParseoFila {
  if (!cruda || typeof cruda !== 'object' || Array.isArray(cruda)) {
    return { ok: false, motivo: 'fila remota inválida' };
  }
  const f = cruda as Record<string, unknown>;
  const tabla = typeof f.tabla === 'string' ? f.tabla : undefined;
  const id = typeof f.id === 'string' && f.id ? f.id : undefined;
  if (!tabla || !ES_SYNC.has(tabla)) return { ok: false, motivo: 'tabla no sincronizable', tabla, id };
  if (!id || id.length > 256) return { ok: false, motivo: 'id inválido', tabla, id };
  if (typeof f.ts !== 'number' || !Number.isFinite(f.ts) || f.ts < 0) {
    return { ok: false, motivo: 'marca temporal inválida', tabla, id };
  }
  if (!opciones.omitirFuturo) {
    const futuroMaxMs = opciones.reconciliada ? TS_FUTURO_RECONCILIADO_MS : TS_FUTURO_NUEVO_MS;
    if (f.ts > Date.now() + futuroMaxMs) return { ok: false, motivo: 'marca temporal en el futuro', tabla, id };
  }
  if (typeof f.dispositivo !== 'string' || f.dispositivo.length > 256) {
    return { ok: false, motivo: 'dispositivo inválido', tabla, id };
  }
  if (f.ts !== 0 && !f.dispositivo) return { ok: false, motivo: 'dispositivo vacío con marca temporal', tabla, id };
  // Ausente = no borrado (sobre viejo/interno); presente con otro tipo
  // ('false', 1) se rechaza: antes un texto truthy borraba la fila.
  if (f.borrado !== undefined && typeof f.borrado !== 'boolean') {
    return { ok: false, motivo: 'borrado inválido', tabla, id };
  }
  if (f.borrado) {
    // La lápida solo necesita tabla, id y marca válidos.
    return { ok: true, fila: { tabla, id, datos: null, borrado: true, ts: f.ts, dispositivo: f.dispositivo } };
  }
  const parseo = parsearDatosFila(tabla, f.datos);
  if (!parseo.ok) return { ok: false, motivo: parseo.motivo, tabla, id };
  const datos = parseo.datos;
  // La fila trae su propio id dentro de `datos`: si dice ser otra fila,
  // es incoherente. Sin `id` en datos no se puede comprobar.
  if ('id' in datos && datos.id !== id) return { ok: false, motivo: 'id incoherente con la fila', tabla, id };
  const motivo = coherencia(tabla, datos);
  if (motivo) return { ok: false, motivo, tabla, id };
  return { ok: true, fila: { tabla, id, datos, borrado: false, ts: f.ts, dispositivo: f.dispositivo } };
}

/**
 * Valida el contenido de una fila remota. Devuelve el motivo o null si
 * es válida. Compatibilidad para consumidores que solo necesitan el
 * veredicto; quien aplica usa `parsearFilaRemota` y guarda el dato
 * parseado, no el crudo.
 */
export function validarFilaRemota(f: FilaRemota, opciones: { reconciliada?: boolean } = {}): string | null {
  const r = parsearFilaRemota(f, opciones);
  return r.ok ? null : r.motivo;
}
