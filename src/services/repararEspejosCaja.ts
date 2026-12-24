/**
 * Reparación de espejos movCaja (hallazgo leyes #7, robustez 2026-12-23).
 *
 * El libro cuenta el dinero por la FUENTE (el abono dentro del fiado,
 * el gasto que sale de caja) y salta su espejo en movCaja; la caja de
 * pantalla (`saldoCajaDe`) cuenta los espejos. Con el espejo ausente,
 * sin enlazar (`movId`) o con otro monto — datos viejos («abono viejo
 * sin movId», gasto sin espejo de respaldo antiguo) o un merge LWW por
 * filas que dejó la fuente sin su espejo — las dos cajas diferían.
 *
 * Por qué reparar espejos y no contar por fuente en pantalla: contar
 * por fuente obligaba a leer gastos+fiados dentro de `saldoCajaFresco`
 * (varias transacciones Dexie que lo llaman no incluyen esas tablas y
 * Dexie rechaza leer fuera del alcance), a recomponer el getter de
 * useCajaStore y el agregado de arranque, y a tocar cada validación de
 * caja. Reparar converge los datos al contrato que TODO el código ya
 * asume (corregirAbono crea el espejo que falta, GastoForm borra el
 * espejo al pasar a no-caja, el libro salta espejos enlazados) sin
 * cambiar ninguna fórmula.
 *
 * Seguridad para dinero real / OTA:
 * - Ids deterministas ya existentes (`mc-<abonoId>`, `mc-gasto-<id>`):
 *   dos teléfonos que reparan a la vez escriben la MISMA fila con el
 *   mismo contenido; el sync LWW no duplica espejos.
 * - La fuente manda: el espejo se crea/corrige con el monto, tipo y
 *   fecha de la fuente. No se toca la fuente salvo enlazar su `movId`
 *   (o desenlazarlo si el gasto ya no sale de caja). Nada de historia
 *   cerrada reescrita a ciegas: el libro YA contaba ese dinero en esa
 *   fecha; la foto de un arqueo pasado no se toca, solo la caja de
 *   pantalla alcanza al libro.
 * - Espejo legado sin enlace (concepto «Gasto: …» / «Abono de fiado: …»
 *   con misma fecha, monto y tipo, no reclamado por otra fuente): se
 *   enlaza en vez de crear un gemelo que duplicaría la caja.
 * - Duplicados: una fuente puede traer DOS espejos a la vez (enlazado
 *   + derivado, derivado + legado sin enlace, enlazado + legado, o un
 *   gasto fuera de caja con dos espejos vivos). Elegir uno y dejar el
 *   otro sumaba doble en `saldoCajaDe` para siempre: por fuente se
 *   retira TODO espejo candidato no elegido. La asignación es global
 *   y determinista (mismo orden en dos teléfonos: misma elección y
 *   mismos borrados, sin duplicar al sincronizar): primero eligen las
 *   fuentes de caja (enlazado > derivado), los legados se reservan
 *   para las fuentes que aún no tienen espejo (un legado que es el
 *   único espejo de OTRA fuente idéntica no se borra como duplicado
 *   de esta) y solo el legado sobrante tras esa reserva se retira.
 *   Un espejo elegido por otra fuente nunca se borra.
 * - Idempotente: con los espejos sanos el plan es vacío y no se
 *   escribe nada (ni filas ni cambios de sync).
 * - Una sola transacción Dexie con `cambios` en el alcance: o entra
 *   toda la reparación o no entra nada (apagón-safe), y cada fila
 *   reparada viaja por sync como cualquier escritura normal.
 * - Huérfanos (espejo cuya fuente ya no existe): no se tocan; libro y
 *   pantalla ya lo cuentan igual como ajuste de caja.
 * - Huella de verificación (z16 frente 3): tras verificar/reparar se
 *   guarda en `syncMeta` una huella local (conteos de las 3 tablas +
 *   máximo id de `cambios`). Si al arrancar la huella coincide, nada
 *   se escribió desde la última verificación — toda escritura de
 *   negocio, local o remota aplicada, deja entrada en `cambios` en
 *   su misma transacción — y se salta la lectura entera de
 *   gastos/fiados/movCaja. Si algo cambió, se verifica y repara
 *   como siempre antes de la primera sync. La huella es local (no
 *   viaja ni entra en respaldo) y solo avanza tras verificar con
 *   éxito dentro de la misma transacción: un apagón a mitad deja la
 *   huella vieja y el próximo arranque vuelve a verificar.
 */
import { db } from '../db';
import type { Fiado, Gasto, MovCaja } from '../types';
import { idMovDeAbono, idMovDeGasto } from './diarioIntencion';
import { n, m } from '../utils/numero';

export interface DatosEspejos {
  gastos: Gasto[];
  fiados: Fiado[];
  movCaja: MovCaja[];
}

export interface PlanReparacionEspejos {
  movCajaPoner: MovCaja[];
  movCajaBorrar: string[];
  gastosPoner: Gasto[];
  fiadosPoner: Fiado[];
  /** Fuentes cuyo espejo se creó, corrigió, enlazó o retiró. */
  reparados: number;
}

const planVacio = (): PlanReparacionEspejos => ({
  movCajaPoner: [],
  movCajaBorrar: [],
  gastosPoner: [],
  fiadosPoner: [],
  reparados: 0,
});

/** ¿El gasto sale de la caja física? Mismo criterio que el libro
 * (`cuentaHaberGasto`): solo `saleDeCaja === false` acredita fuera. */
const gastoSaleDeCaja = (g: Gasto): boolean => g.saleDeCaja !== false;

/**
 * Plan puro de reparación: qué filas poner/borrar para que cada abono
 * y cada gasto de caja tenga su espejo enlazado con su monto, y ningún
 * gasto fuera de caja conserve espejo. Sin efectos: el arranque lo
 * aplica a la BD y los tests lo aplican a datos en memoria.
 */
export function planReparacionEspejos(datos: DatosEspejos): PlanReparacionEspejos {
  const plan = planVacio();
  const porId = new Map(datos.movCaja.map((mv) => [mv.id, mv]));
  // Espejos ya reclamados por una fuente (enlace o id derivado): un
  // legado sin enlace solo se adopta si nadie lo reclama.
  const reclamados = new Set<string>();
  for (const g of datos.gastos) {
    if (g.movId) reclamados.add(g.movId);
    reclamados.add(idMovDeGasto(g.id));
  }
  for (const f of datos.fiados) {
    for (const a of f.abonos || []) {
      if (a.movId) reclamados.add(a.movId);
      reclamados.add(idMovDeAbono(a.id));
    }
  }
  /**
   * Una fuente de dinero con su espejo esperado. La asignación
   * espejo↔fuente es global (ver cabecera): dos fuentes idénticas
   * compiten por los mismos legados y un duplicado de una puede ser
   * el único espejo de la otra.
   */
  interface Fuente {
    gasto?: Gasto;
    fiado?: Fiado;
    indiceAbono: number;
    /** false = gasto fuera de caja: no debe conservar espejo alguno. */
    enCaja: boolean;
    tipo: 'ingreso' | 'egreso';
    fecha: string;
    monto: number;
    concepto: string;
    conceptoOk: (concepto: string) => boolean;
    enlazadoId?: string | null | undefined;
    derivadoId: string;
    esperado: Omit<MovCaja, 'id'>;
    elegido?: MovCaja;
    reparada: boolean;
  }
  const fuentes: Fuente[] = [];
  for (const g of datos.gastos) {
    const monto = Math.max(0, m(n(g.monto)));
    const concepto = 'Gasto: ' + (g.categoria || '') + ' - ' + (g.concepto || '');
    fuentes.push({
      gasto: g,
      indiceAbono: -1,
      enCaja: gastoSaleDeCaja(g),
      tipo: 'egreso',
      fecha: g.fecha,
      monto,
      concepto,
      conceptoOk: (c) => c.startsWith('Gasto: '),
      enlazadoId: g.movId,
      derivadoId: idMovDeGasto(g.id),
      esperado: { fecha: g.fecha, tipo: 'egreso', monto, concepto, nota: g.nota || '' },
      reparada: false,
    });
  }
  for (const f of datos.fiados) {
    (f.abonos || []).forEach((a, indiceAbono) => {
      const monto = Math.max(0, m(n(a.monto)));
      const concepto = 'Abono de fiado: ' + (f.cliente || '');
      fuentes.push({
        fiado: f,
        indiceAbono,
        enCaja: true,
        tipo: 'ingreso',
        fecha: a.fecha,
        monto,
        concepto,
        conceptoOk: (c) => c === concepto,
        enlazadoId: a.movId,
        derivadoId: idMovDeAbono(a.id),
        esperado: {
          fecha: a.fecha,
          registradaEn: a.registradaEn || a.fecha,
          tipo: 'ingreso',
          monto,
          concepto,
          metodoPago: 'efectivo',
        },
        reparada: false,
      });
    });
  }

  /** Espejos elegidos por alguna fuente: nunca se borran como duplicado ajeno. */
  const elegidos = new Set<string>();
  const aBorrar = new Set<string>();
  const marcarBorrar = (fuente: Fuente, id: string): void => {
    if (elegidos.has(id) || aBorrar.has(id)) return;
    aBorrar.add(id);
    plan.movCajaBorrar.push(id);
    fuente.reparada = true;
  };
  const esCandidatoLegado = (fuente: Fuente, mv: MovCaja): boolean =>
    !reclamados.has(mv.id) &&
    !elegidos.has(mv.id) &&
    mv.tipo === fuente.tipo &&
    mv.fecha === fuente.fecha &&
    m(n(mv.monto)) === fuente.monto &&
    fuente.conceptoOk(mv.concepto || '');

  // Fase A: cada fuente de caja elige su espejo enlazado o derivado
  // (en ese orden, como siempre). Si otra fuente ya eligió esa fila
  // (enlace compartido por un merge), se pasa al siguiente candidato:
  // una fila no puede ser el espejo de dos fuentes.
  for (const fuente of fuentes) {
    if (!fuente.enCaja) continue;
    for (const id of [fuente.enlazadoId, fuente.derivadoId]) {
      if (!id || elegidos.has(id)) continue;
      const fila = porId.get(id);
      if (!fila) continue;
      fuente.elegido = fila;
      elegidos.add(fila.id);
      break;
    }
  }
  // Fase B: los legados sin enlace se reservan para las fuentes que
  // aún no tienen espejo, primero por concepto exacto y luego por el
  // criterio histórico («Gasto: …»). Así el legado que es el único
  // espejo de otra fuente idéntica se adopta ahí y no se retira como
  // duplicado de una fuente ya servida.
  for (const exacto of [true, false]) {
    for (const fuente of fuentes) {
      if (!fuente.enCaja || fuente.elegido) continue;
      const legado = datos.movCaja.find(
        (mv) => esCandidatoLegado(fuente, mv) && (!exacto || (mv.concepto || '') === fuente.concepto)
      );
      if (legado) {
        fuente.elegido = legado;
        elegidos.add(legado.id);
      }
    }
  }
  // Fase C: legado sobrante tras la reserva = duplicado de alguna
  // fuente que ya tiene espejo (o de un gasto fuera de caja): se
  // retira, porque si no suma doble en pantalla para siempre. Un
  // legado que no casa con ninguna fuente es huérfano y no se toca.
  for (const mv of datos.movCaja) {
    if (reclamados.has(mv.id) || elegidos.has(mv.id)) continue;
    const fuente = fuentes.find((f) => esCandidatoLegado(f, mv) && (!f.enCaja || f.elegido));
    if (fuente) marcarBorrar(fuente, mv.id);
  }

  /** Deja el espejo de una fuente como debe estar; true si hubo cambio. */
  const asegurarEspejo = (esperado: MovCaja, existente: MovCaja | undefined): boolean => {
    if (!existente) {
      plan.movCajaPoner.push(esperado);
      return true;
    }
    const corregido: MovCaja = {
      ...existente,
      fecha: esperado.fecha,
      tipo: esperado.tipo,
      monto: esperado.monto,
      concepto: existente.concepto || esperado.concepto,
      ...(esperado.registradaEn ? { registradaEn: esperado.registradaEn } : {}),
      ...(esperado.metodoPago ? { metodoPago: existente.metodoPago || esperado.metodoPago } : {}),
    };
    const cambia =
      corregido.fecha !== existente.fecha ||
      corregido.tipo !== existente.tipo ||
      m(n(corregido.monto)) !== m(n(existente.monto)) ||
      corregido.concepto !== existente.concepto ||
      corregido.registradaEn !== existente.registradaEn ||
      corregido.metodoPago !== existente.metodoPago;
    if (cambia) plan.movCajaPoner.push(corregido);
    return cambia;
  };

  // Fase D: por fuente, retirar todo candidato enlazado/derivado no
  // elegido (el legado sobrante ya cayó en la fase C), dejar el
  // elegido como manda la fuente y enlazar/desenlazar la fuente.
  const abonosCorregidos = new Map<Fiado, Fiado['abonos']>();
  for (const fuente of fuentes) {
    for (const id of [fuente.enlazadoId, fuente.derivadoId]) {
      if (!id || id === fuente.elegido?.id || !porId.has(id)) continue;
      // Fuera de caja con dos espejos (enlazado + derivado) o de caja
      // con enlazado + derivado: el no elegido sumaba doble. Si otra
      // fuente lo eligió, marcarBorrar lo respeta.
      marcarBorrar(fuente, id);
    }
    if (!fuente.enCaja) {
      // Fuera de caja: GastoForm borra el espejo al editar; si un
      // merge lo resucitó, la pantalla resta un dinero que el libro
      // acredita fuera. Sin espejo y sin enlace.
      if (fuente.gasto?.movId) {
        plan.gastosPoner.push({ ...fuente.gasto, movId: null });
        fuente.reparada = true;
      }
      continue;
    }
    let movId = fuente.elegido?.id;
    if (!movId) {
      movId = fuente.derivadoId;
      // El id derivado lo ocupa el espejo elegido de otra fuente
      // (enlace cruzado de un merge): crear encima pisaría ese espejo
      // ajeno legítimo. Id alternativo determinista: dos teléfonos
      // eligen el mismo y la segunda corrida ya lo trae enlazado.
      if (porId.has(movId)) {
        let sufijo = 2;
        while (porId.has(movId + '-' + sufijo) || elegidos.has(movId + '-' + sufijo)) sufijo++;
        movId = movId + '-' + sufijo;
      }
      elegidos.add(movId);
    }
    if (asegurarEspejo({ id: movId, ...fuente.esperado }, fuente.elegido)) fuente.reparada = true;
    if (fuente.gasto) {
      if (fuente.gasto.movId !== movId) {
        plan.gastosPoner.push({ ...fuente.gasto, movId });
        fuente.reparada = true;
      }
    } else if (fuente.fiado) {
      const abono = (fuente.fiado.abonos || [])[fuente.indiceAbono];
      if (abono && abono.movId !== movId) {
        let abonos = abonosCorregidos.get(fuente.fiado);
        if (!abonos) {
          abonos = [...(fuente.fiado.abonos || [])];
          abonosCorregidos.set(fuente.fiado, abonos);
        }
        abonos[fuente.indiceAbono] = { ...abono, movId };
        fuente.reparada = true;
      }
    }
  }
  for (const [fiado, abonos] of abonosCorregidos) plan.fiadosPoner.push({ ...fiado, abonos });
  plan.reparados = fuentes.filter((f) => f.reparada).length;

  return plan;
}

/** Aplica el plan a datos en memoria (la ley de conservación lo usa
 * para afirmar pantalla === libro tras reparar, sin tocar la BD). */
export function repararEspejosEnDatos(datos: DatosEspejos): DatosEspejos {
  const plan = planReparacionEspejos(datos);
  const borrar = new Set(plan.movCajaBorrar);
  const movPorId = new Map(datos.movCaja.filter((mv) => !borrar.has(mv.id)).map((mv) => [mv.id, mv]));
  for (const mv of plan.movCajaPoner) movPorId.set(mv.id, mv);
  const gastoPorId = new Map(plan.gastosPoner.map((g) => [g.id, g]));
  const fiadoPorId = new Map(plan.fiadosPoner.map((f) => [f.id, f]));
  return {
    gastos: datos.gastos.map((g) => gastoPorId.get(g.id) || g),
    fiados: datos.fiados.map((f) => fiadoPorId.get(f.id) || f),
    movCaja: [...movPorId.values()],
  };
}

/**
 * Reparación al arrancar: si la huella guardada coincide, no lee
 * nada (ver cabecera). Si no, lee gastos/fiados/movCaja, planifica
 * y, solo si hay algo roto, lo escribe en una transacción (con
 * `cambios` en el alcance para que el gancho de seguimiento
 * registre cada fila y viaje por sync). Devuelve cuántas fuentes
 * se repararon; 0 = ningún espejo roto (solo se actualiza la huella
 * local en `syncMeta`, sin filas de negocio ni entradas de sync).
 * Si la BD no se puede leer, lanza y el arranque sigue (la caja
 * queda como estaba hasta el próximo arranque).
 */
const CLAVE_HUELLA_ESPEJOS = 'espejos_huella_v1';

interface HuellaEspejos {
  gastos: number;
  fiados: number;
  movCaja: number;
  maxCambio: number;
}

async function huellaActual(): Promise<HuellaEspejos> {
  const [gastos, fiados, movCaja, ultimoCambio] = await Promise.all([
    db.gastos.count(),
    db.fiados.count(),
    db.movCaja.count(),
    db.cambios.orderBy('id').last(),
  ]);
  return { gastos, fiados, movCaja, maxCambio: ultimoCambio?.id ?? 0 };
}

function esHuella(v: unknown): v is HuellaEspejos {
  if (!v || typeof v !== 'object') return false;
  const h = v as Record<string, unknown>;
  return ['gastos', 'fiados', 'movCaja', 'maxCambio'].every(
    (k) => typeof h[k] === 'number' && Number.isFinite(h[k] as number)
  );
}

export async function repararEspejosCaja(): Promise<number> {
  return db.transaction('rw', [db.gastos, db.fiados, db.movCaja, db.cambios, db.syncMeta], async () => {
    const huella = await huellaActual();
    const guardada = (await db.syncMeta.get(CLAVE_HUELLA_ESPEJOS))?.value;
    if (
      esHuella(guardada) &&
      guardada.gastos === huella.gastos &&
      guardada.fiados === huella.fiados &&
      guardada.movCaja === huella.movCaja &&
      guardada.maxCambio === huella.maxCambio
    ) {
      return 0;
    }
    const [gastos, fiados, movCaja] = await Promise.all([
      db.gastos.toArray(),
      db.fiados.toArray(),
      db.movCaja.toArray(),
    ]);
    const plan = planReparacionEspejos({ gastos, fiados, movCaja });
    if (plan.reparados > 0) {
      for (const mv of plan.movCajaPoner) await db.movCaja.put(mv);
      for (const id of plan.movCajaBorrar) await db.movCaja.delete(id);
      for (const g of plan.gastosPoner) await db.gastos.put(g);
      for (const f of plan.fiadosPoner) await db.fiados.put(f);
    }
    // La huella que se guarda es la de DESPUÉS de reparar (conteos y
    // entradas de cambios que la propia reparación creó), leída en
    // la misma transacción: el próximo arranque sin escrituras la
    // encuentra igual y no relee las 3 tablas.
    await db.syncMeta.put({ clave: CLAVE_HUELLA_ESPEJOS, value: await huellaActual() });
    return plan.reparados;
  });
}
