/**
 * Fusión semántica de filas que el LWW por fila entera pierde
 * (frente dos teléfonos, z13/z14/z17 y 50-frentes 31/8/9).
 *
 * El motor resuelve conflictos por fila completa: gana la marca
 * (ts, dispositivo) mayor y la otra versión va a `descartes`. Eso
 * basta para campos sueltos, pero dos gestos concurrentes sobre la
 * MISMA fila se pisan:
 *
 * - Fiados: cada teléfono cobra un abono distinto sin conexión. La
 *   fila ganadora no trae el abono perdedor, pero su espejo de caja
 *   (`movCaja`) sí viaja como fila propia: la caja suma el dinero y
 *   el fiado sigue debiéndolo. La fusión une los abonos por id (y
 *   las prórrogas) y recalcula abonado/saldo/estado, así el dinero
 *   cuadra: abonos + exceso = suma de espejos de caja. El exceso
 *   sobre el total va a `abonosExceso` para que la fila fusionada
 *   pase la validación remota de siempre (OTA mixta, frente 31).
 * - Lotes: `cantidadVendida` es un contador. Dos ventas offline del
 *   mismo lote dejan el contador del ganador por debajo del consumo
 *   real y el stock resucita (se vende dos veces lo mismo). Tras
 *   aplicar, el contador solo SUBE: hasta cubrir el consumo
 *   registrado (ventas no anuladas + mermas con `lotesUsados`), sin
 *   pasar de `cantidadInicial`. Solo baja cuando un registro lo
 *   explica (venta anulada o ítem anulado/devuelto que usaba el
 *   lote): una anulación hecha en el otro teléfono sí restaura.
 *
 * Módulo puro: no toca IndexedDB; el motor escribe el resultado.
 */
import { m, n, q } from '../utils/numero';
import { restoSaldado } from '../utils/dinero';

type Fila = Record<string, unknown>;

function listaDe(fila: Fila, campo: string): Fila[] {
  const v = fila[campo];
  return Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Fila[]) : [];
}

/** Clave de unión: el id; sin id, el contenido (no inventa identidad). */
function claveUnion(x: Fila): string {
  return typeof x.id === 'string' && x.id ? 'id:' + x.id : 'json:' + JSON.stringify(x);
}

/**
 * Unión por id de dos listas del mismo registro: en los ids
 * compartidos manda la versión de la fila ganadora (una corrección
 * o anulación de abono viaja con su fila); los exclusivos de la
 * perdedora se conservan. Orden determinista (fecha, id) para que
 * los dos teléfonos lleguen al mismo contenido y no haya ping-pong.
 */
function unirPorId(ganadora: Fila[], perdedora: Fila[]): Fila[] {
  const porClave = new Map<string, Fila>();
  for (const x of perdedora) porClave.set(claveUnion(x), x);
  for (const x of ganadora) porClave.set(claveUnion(x), x);
  return [...porClave.values()].sort((a, b) => {
    const fa = String(a.registradaEn || a.fecha || '');
    const fb = String(b.registradaEn || b.fecha || '');
    if (fa !== fb) return fa < fb ? -1 : 1;
    const ia = String(a.id || '');
    const ib = String(b.id || '');
    return ia < ib ? -1 : ia > ib ? 1 : 0;
  });
}

export interface FusionFiado {
  fila: Fila;
  /** Abonos que solo traía la versión perdedora (se habrían perdido). */
  abonosRescatados: number;
  /** Lo cobrado por encima del total entre los dos teléfonos. */
  sobrepago: number;
}

/**
 * Abonos lógicos de una versión: `abonos + abonosExceso` agrupados
 * por `origenId ?? id` sumando montos. Un abono partido en una
 * fusión anterior (parte en `abonos`, resto en exceso) vuelve a
 * ser uno solo: la fusión es idempotente y conmutativa.
 */
function abonosLogicos(fila: Fila): Map<string, Fila> {
  const porOrigen = new Map<string, Fila>();
  for (const a of [...listaDe(fila, 'abonos'), ...listaDe(fila, 'abonosExceso')]) {
    const origen = typeof a.origenId === 'string' && a.origenId ? a.origenId : String(a.id || '');
    const previo = porOrigen.get(origen);
    if (!previo) {
      const { origenId: _o, montoOriginal: _m, ...limpio } = a;
      porOrigen.set(origen, { ...limpio, id: origen });
    } else {
      previo.monto = m(n(previo.monto) + n(a.monto));
      // La parte de `abonos` (sin origenId) manda en los demás campos.
      if (!a.origenId) {
        const { origenId: _o, montoOriginal: _m, ...limpio } = a;
        porOrigen.set(origen, { ...limpio, id: origen, monto: previo.monto });
      }
    }
  }
  return porOrigen;
}

/**
 * Fusiona dos versiones del mismo fiado. Los campos sueltos salen
 * de la ganadora LWW; los abonos lógicos se unen por id y los
 * derivados se recalculan desde la unión, nunca se copian. En un
 * id compartido manda la versión anulada (corregir a 0 en un
 * teléfono no resucita por el abono concurrente del otro); si no,
 * la de la fila ganadora (corrección de monto).
 *
 * Asignación con tope (frente 31): los abonos llenan `abonos[]`
 * hasta el total y el exceso va a `abonosExceso[]`, de modo que
 * `abonado = suma(abonos) ≤ total` y la fila pasa la validación
 * remota de siempre sin relajarla: un teléfono sin actualizar la
 * acepta y ve saldo 0. El dinero del exceso ya entró en caja por
 * su espejo; queda a favor del cliente.
 */
export function fusionarFiado(local: Fila, remoto: Fila, remotoGana: boolean): FusionFiado {
  const ganadora = remotoGana ? remoto : local;
  const perdedora = remotoGana ? local : remoto;
  const logicosGanadora = abonosLogicos(ganadora);
  const logicos = new Map(logicosGanadora);
  let abonosRescatados = 0;
  for (const [id, abono] of abonosLogicos(perdedora)) {
    const compartido = logicos.get(id);
    if (!compartido) {
      logicos.set(id, abono);
      abonosRescatados++;
    } else if (abono.anulado && !compartido.anulado) {
      logicos.set(id, abono);
    }
  }
  const ordenados = [...logicos.values()].sort((a, b) => {
    const fa = String(a.registradaEn || a.fecha || '');
    const fb = String(b.registradaEn || b.fecha || '');
    if (fa !== fb) return fa < fb ? -1 : 1;
    const ia = String(a.id || '');
    const ib = String(b.id || '');
    return ia < ib ? -1 : ia > ib ? 1 : 0;
  });
  const prorrogas = unirPorId(listaDe(ganadora, 'prorrogas'), listaDe(perdedora, 'prorrogas'));

  const total = n(ganadora.total);
  const abonos: Fila[] = [];
  const abonosExceso: Fila[] = [];
  let acumulado = 0;
  for (const abono of ordenados) {
    const monto = n(abono.monto);
    if (monto <= 0 || acumulado + monto <= total + 1e-9) {
      abonos.push(abono);
      acumulado = m(acumulado + Math.max(monto, 0));
    } else if (acumulado < total) {
      const cabe = m(total - acumulado);
      abonos.push({ ...abono, monto: cabe, montoOriginal: monto });
      abonosExceso.push({ ...abono, id: String(abono.id) + '~x', origenId: String(abono.id), monto: m(monto - cabe) });
      acumulado = total;
    } else {
      abonosExceso.push({ ...abono, id: String(abono.id) + '~x', origenId: String(abono.id) });
    }
  }
  const abonado = m(abonos.reduce((s, a) => s + n(a.monto), 0));
  const sobrepago = m(abonosExceso.reduce((s, a) => s + n(a.monto), 0));
  const resto = m(total - abonado);
  const saldado = restoSaldado(resto);

  const fila: Fila = {
    ...ganadora,
    abonos,
    abonado,
    saldoPendiente: saldado ? 0 : resto,
    estado: saldado ? 'pagado' : 'pendiente',
  };
  if (abonosExceso.length > 0) fila.abonosExceso = abonosExceso;
  else delete fila.abonosExceso;
  if (prorrogas.length > 0) {
    fila.prorrogas = prorrogas;
    // El vencimiento vigente es el de la última prórroga conocida,
    // venga del teléfono que venga.
    const ultima = prorrogas[prorrogas.length - 1] as Fila;
    if (typeof ultima.despues === 'string' && ultima.despues) fila.fechaVencimiento = ultima.despues;
  }
  // Huecos de identidad: si la ganadora no enlaza cliente, la otra sí.
  for (const campo of ['clienteId', 'cliente']) {
    if ((fila[campo] === undefined || fila[campo] === null || fila[campo] === '') && perdedora[campo]) {
      fila[campo] = perdedora[campo];
    }
  }
  // Quién cobró el último abono conocido (informativo, como el store).
  const ultimoAbono = ordenados[ordenados.length - 1];
  if (ultimoAbono) {
    if (typeof ultimoAbono.cobradoPor === 'string' && ultimoAbono.cobradoPor) fila.cobradoPor = ultimoAbono.cobradoPor;
    if (typeof ultimoAbono.dispositivo === 'string' && ultimoAbono.dispositivo) {
      fila.dispositivo = ultimoAbono.dispositivo;
    }
  }
  const actualizado = Math.max(n(local.actualizadoEn), n(remoto.actualizadoEn));
  if (actualizado > 0) fila.actualizadoEn = actualizado;
  return { fila, abonosRescatados, sobrepago };
}

export interface FusionPasivo {
  fila: Fila;
  /** Pagos que solo traía la versión perdedora (se habrían perdido). */
  pagosRescatados: number;
  /** Lo pagado por encima del total entre los dos teléfonos. */
  sobrepago: number;
  /**
   * Recurrente: ciclos cubiertos en los dos teléfonos (dos pagos, o
   * pago en uno y salto en el otro) que el dueño aún no revisó.
   * Claves del aviso ya guardadas en la fila (`avisoCicloDuplicado`,
   * separadas por `;` si son varios ciclos); null si no hay
   * duplicado sin revisar.
   */
  avisoCicloDuplicado?: string | null;
}

/** Ciclos cubiertos de una versión, con rastro legado sintetizado. */
function ciclosDe(fila: Fila): Fila[] {
  const ciclos = listaDe(fila, 'ciclosCubiertos').filter(
    (c) => typeof c.ciclo === 'string' && (c.accion === 'pagado' || c.accion === 'saltado')
  );
  // Fila anterior al historial: el último ciclo con su gasto es el
  // único rastro. Si la acción no consta y hay gasto, fue un pago.
  const ultimo = typeof fila.ultimoCiclo === 'string' ? fila.ultimoCiclo.slice(0, 10) : '';
  if (ultimo && !ciclos.some((c) => c.ciclo === ultimo)) {
    const accion = fila.ultimoCicloAccion === 'saltado' ? 'saltado' : fila.ultimoGastoId ? 'pagado' : null;
    if (accion) {
      ciclos.push({
        ciclo: ultimo,
        accion,
        gastoId: accion === 'pagado' ? (fila.ultimoGastoId as string) : null,
      });
    }
  }
  return ciclos;
}

/** Claves de aviso de ciclo duplicado guardadas en un campo (`;`). */
function clavesAvisoCiclo(valor: unknown): string[] {
  return typeof valor === 'string'
    ? valor
        .split(';')
        .map((c) => c.trim())
        .filter(Boolean)
    : [];
}

/** Claves ordenadas por ciclo y luego por clave: mismo texto en ambos teléfonos. */
function ordenarClavesAviso(claves: Iterable<string>): string[] {
  return [...new Set(claves)].sort((a, b) => {
    const ca = a.split('|')[0] ?? '';
    const cb = b.split('|')[0] ?? '';
    return ca < cb ? -1 : ca > cb ? 1 : a < b ? -1 : a > b ? 1 : 0;
  });
}

/**
 * Fusiona dos versiones de un gasto fijo. El LWW por fila perdía el
 * gesto del otro teléfono: si ambos pagaron el mismo ciclo sin
 * conexión, quedaban dos gastos de caja por un solo alquiler y
 * nadie avisaba. Aquí los ciclos cubiertos se unen, el vencimiento
 * no retrocede y TODOS los ciclos cubiertos dos veces quedan
 * marcados en la fila (`avisoCicloDuplicado`, claves separadas por
 * `;`) para avisar en sync y en Proveedores hasta que el dueño los
 * revise: guardar solo el último escondía los duplicados anteriores
 * (segunda revisión). Un aviso ya guardado sobrevive aunque su ciclo
 * salga del historial acotado, y las claves revisadas de ambos
 * teléfonos se unen para no reavisar lo ya revisado. No se borra
 * ningún gasto: puede que de verdad se pagara dos veces, y eso lo
 * decide el dueño en Caja.
 */
function fusionarRecurrente(local: Fila, remoto: Fila, remotoGana: boolean): FusionPasivo {
  const ganadora = remotoGana ? remoto : local;
  const perdedora = remotoGana ? local : remoto;
  const porClave = new Map<string, Fila>();
  for (const c of [...ciclosDe(perdedora), ...ciclosDe(ganadora)]) {
    porClave.set(String(c.ciclo) + '|' + String(c.accion) + '|' + String(c.gastoId || ''), c);
  }
  const ciclos = [...porClave.values()].sort((a, b) =>
    String(a.ciclo) < String(b.ciclo) ? -1 : String(a.ciclo) > String(b.ciclo) ? 1 : 0
  );
  // Duplicados: cada ciclo con dos pagos distintos, o pagado y
  // saltado, aporta su clave. Se conservan TODAS, no solo la última.
  const clavesDuplicadas = new Set<string>();
  const porCiclo = new Map<string, Fila[]>();
  for (const c of ciclos) {
    const arr = porCiclo.get(String(c.ciclo)) ?? [];
    arr.push(c);
    porCiclo.set(String(c.ciclo), arr);
  }
  for (const [ciclo, arr] of porCiclo) {
    const gastos = [...new Set(arr.filter((c) => c.accion === 'pagado').map((c) => String(c.gastoId || '')))].filter(
      Boolean
    );
    const saltado = arr.some((c) => c.accion === 'saltado');
    if (gastos.length > 1) clavesDuplicadas.add(ciclo + '|' + gastos.sort().join(','));
    else if (gastos.length === 1 && saltado) clavesDuplicadas.add(ciclo + '|pagado+saltado');
  }
  // Avisos ya guardados en cualquiera de las dos versiones: un ciclo
  // duplicado cuyo rastro salió del historial acotado sigue sin
  // revisar y no se pierde en la fusión.
  for (const fila of [local, remoto]) {
    for (const clave of clavesAvisoCiclo(fila.avisoCicloDuplicado)) clavesDuplicadas.add(clave);
  }
  const clavesRevisadas = new Set([
    ...clavesAvisoCiclo(ganadora.cicloDuplicadoRevisado),
    ...clavesAvisoCiclo(perdedora.cicloDuplicadoRevisado),
  ]);
  const sinRevisar = ordenarClavesAviso([...clavesDuplicadas].filter((c) => !clavesRevisadas.has(c)));
  const aviso = sinRevisar.length > 0 ? sinRevisar.join(';') : null;
  const revisado = clavesRevisadas.size > 0 ? ordenarClavesAviso(clavesRevisadas).join(';') : null;
  const ultimo = ciclos[ciclos.length - 1];
  const vencimientos = [ganadora.vencimiento, perdedora.vencimiento].filter(
    (v): v is string => typeof v === 'string' && v.length >= 10
  );
  const fila: Fila = {
    ...ganadora,
    ciclosCubiertos: ciclos.slice(-24),
    ...(ultimo
      ? {
          ultimoCiclo: String(ultimo.ciclo),
          ultimoCicloAccion: String(ultimo.accion),
          ultimoGastoId: ultimo.accion === 'pagado' ? (ultimo.gastoId ?? null) : null,
        }
      : {}),
    ...(vencimientos.length ? { vencimiento: vencimientos.sort()[vencimientos.length - 1] } : {}),
    avisoCicloDuplicado: aviso,
    ...(revisado ? { cicloDuplicadoRevisado: revisado } : {}),
  };
  return { fila, pagosRescatados: 0, sobrepago: 0, avisoCicloDuplicado: aviso };
}

/**
 * Fusiona dos versiones de una deuda a proveedor (oleada calma
 * 2026-12-24): mismo problema que el fiado — cada teléfono paga un
 * parcial distinto sin conexión y el LWW por fila perdería un pago
 * cuyo espejo de caja sí viajó. Los pagos se unen por id y los
 * derivados se recalculan; el sobrepago queda en `pagos` con saldo 0
 * (la validación remota de pasivos lo acepta: el dinero salió).
 * En gastos recurrentes los ciclos cubiertos se unen y el ciclo
 * cubierto en los dos teléfonos se marca para avisar (ver
 * fusionarRecurrente).
 */
export function fusionarPasivo(local: Fila, remoto: Fila, remotoGana: boolean): FusionPasivo {
  const ganadora = remotoGana ? remoto : local;
  const perdedora = remotoGana ? local : remoto;
  if (ganadora.tipo === 'recurrente' || perdedora.tipo === 'recurrente') {
    return fusionarRecurrente(local, remoto, remotoGana);
  }
  const pagosGanadora = listaDe(ganadora, 'pagos');
  const idsGanadora = new Set(pagosGanadora.map(claveUnion));
  const pagos = unirPorId(pagosGanadora, listaDe(perdedora, 'pagos'));
  const pagosRescatados = pagos.filter((p) => !idsGanadora.has(claveUnion(p))).length;
  const pagadoTotal = m(pagos.reduce((s, p) => s + n(p.monto), 0));
  const monto = n(ganadora.monto);
  const fila: Fila = {
    ...ganadora,
    pagos,
    pagadoTotal,
    saldoPendiente: m(Math.max(0, monto - pagadoTotal)),
    pagado: monto > 0 && pagadoTotal >= monto - 0.005,
  };
  // El gasto devengado vinculado no se pierde si la ganadora no lo trae.
  if (!fila.gastoId && perdedora.gastoId) fila.gastoId = perdedora.gastoId;
  return { fila, pagosRescatados, sobrepago: m(Math.max(0, pagadoTotal - monto)) };
}

export interface ConsumoLote {
  /** Consumo que los registros respaldan: ventas vivas + mermas. */
  consumo: number;
  /**
   * Hay una venta anulada o un ítem anulado que usaba el lote: una
   * bajada del contador puede ser esa restauración, no una pérdida.
   */
  bajadaExplicada: boolean;
}

/**
 * Consumo registrado por lote desde las filas que lo documentan.
 * Ventas anuladas e ítems anulados no consumen (su stock se
 * restauró) pero explican una bajada; las mermas (ajustes
 * negativos con `lotesUsados`) consumen igual que una venta.
 */
export function consumoRegistradoLotes(ventas: Fila[], ajustes: Fila[]): Map<string, ConsumoLote> {
  const porLote = new Map<string, ConsumoLote>();
  const de = (loteId: string): ConsumoLote => {
    let c = porLote.get(loteId);
    if (!c) porLote.set(loteId, (c = { consumo: 0, bajadaExplicada: false }));
    return c;
  };
  const usosDe = (x: Fila): Fila[] => listaDe(x, 'lotesUsados');
  for (const venta of ventas) {
    if (!venta || typeof venta !== 'object') continue;
    // Incluidas las marcadas sin-stock y las resueltas por el jefe
    // (frente 08): consumieron el contador al cobrar y resolver el
    // conflicto no lo restaura; excluirlas resucitaría stock.
    for (const item of listaDe(venta, 'items')) {
      const restaurado = Boolean(venta.anulada || item.anulado);
      for (const uso of usosDe(item)) {
        if (typeof uso.loteId !== 'string' || !uso.loteId) continue;
        const c = de(uso.loteId);
        if (restaurado) c.bajadaExplicada = true;
        else c.consumo = q(c.consumo + n(uso.cantidad));
      }
    }
  }
  for (const ajuste of ajustes) {
    if (!ajuste || typeof ajuste !== 'object' || n(ajuste.cantidad) >= 0) continue;
    for (const uso of usosDe(ajuste)) {
      if (typeof uso.loteId !== 'string' || !uso.loteId) continue;
      const c = de(uso.loteId);
      c.consumo = q(c.consumo + n(uso.cantidad));
    }
  }
  return porLote;
}

/**
 * Contador que debe quedar tras sincronizar: solo sube.
 * - Nunca por debajo del consumo registrado (ventas concurrentes
 *   de los dos teléfonos suman aunque la fila del lote pierda).
 * - Nunca por debajo del contador que ya había en este teléfono,
 *   salvo bajada explicada por una anulación/devolución registrada.
 * - Nunca por encima de `cantidadInicial`: el exceso es venta sin
 *   stock (la marca el resolutor de conflictos), y un contador
 *   mayor que el inicial sería rechazado por el otro teléfono.
 */
export function contadorLoteTrasSync(
  lote: Fila,
  contadorPrevioLocal: number | null,
  consumo: ConsumoLote | undefined
): number {
  const inicial = n(lote.cantidadInicial);
  let objetivo = Math.max(n(lote.cantidadVendida), consumo?.consumo ?? 0);
  if (contadorPrevioLocal !== null && !consumo?.bajadaExplicada) {
    objetivo = Math.max(objetivo, contadorPrevioLocal);
  }
  return q(Math.min(Math.max(objetivo, 0), Math.max(inicial, 0)));
}
