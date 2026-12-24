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
 * - Idempotente: con los espejos sanos el plan es vacío y no se
 *   escribe nada (ni filas ni cambios de sync).
 * - Una sola transacción Dexie con `cambios` en el alcance: o entra
 *   toda la reparación o no entra nada (apagón-safe), y cada fila
 *   reparada viaja por sync como cualquier escritura normal.
 * - Huérfanos (espejo cuya fuente ya no existe): no se tocan; libro y
 *   pantalla ya lo cuentan igual como ajuste de caja.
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
  const adoptados = new Set<string>();

  const buscarLegado = (
    tipo: 'ingreso' | 'egreso',
    fecha: string,
    monto: number,
    conceptoOk: (concepto: string) => boolean
  ): MovCaja | undefined =>
    datos.movCaja.find(
      (mv) =>
        !reclamados.has(mv.id) &&
        !adoptados.has(mv.id) &&
        mv.tipo === tipo &&
        mv.fecha === fecha &&
        m(n(mv.monto)) === monto &&
        conceptoOk(mv.concepto || '')
    );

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

  for (const g of datos.gastos) {
    const monto = Math.max(0, m(n(g.monto)));
    const concepto = 'Gasto: ' + (g.categoria || '') + ' - ' + (g.concepto || '');
    if (!gastoSaleDeCaja(g)) {
      // Fuera de caja con espejo: GastoForm lo borra al editar; si un
      // merge lo resucitó, la pantalla resta un dinero que el libro
      // acredita fuera. Se retira el espejo enlazado/derivado/legado.
      const espejo =
        (g.movId ? porId.get(g.movId) : undefined) ||
        porId.get(idMovDeGasto(g.id)) ||
        buscarLegado('egreso', g.fecha, monto, (c) => c.startsWith('Gasto: '));
      if (espejo) {
        adoptados.add(espejo.id);
        plan.movCajaBorrar.push(espejo.id);
        plan.reparados++;
      }
      if (g.movId) {
        plan.gastosPoner.push({ ...g, movId: null });
        if (!espejo) plan.reparados++;
      }
      continue;
    }
    const enlazado = g.movId ? porId.get(g.movId) : undefined;
    const derivado = porId.get(idMovDeGasto(g.id));
    const legado =
      !enlazado && !derivado ? buscarLegado('egreso', g.fecha, monto, (c) => c.startsWith('Gasto: ')) : undefined;
    const espejo = enlazado || derivado || legado;
    if (legado) adoptados.add(legado.id);
    const movId = espejo ? espejo.id : idMovDeGasto(g.id);
    const cambioEspejo = asegurarEspejo(
      { id: movId, fecha: g.fecha, tipo: 'egreso', monto, concepto, nota: g.nota || '' },
      espejo
    );
    const cambioEnlace = g.movId !== movId;
    if (cambioEnlace) plan.gastosPoner.push({ ...g, movId });
    if (cambioEspejo || cambioEnlace) plan.reparados++;
  }

  for (const f of datos.fiados) {
    let fiadoCorregido: Fiado | null = null;
    const abonos = (f.abonos || []).map((a) => {
      const monto = Math.max(0, m(n(a.monto)));
      const concepto = 'Abono de fiado: ' + (f.cliente || '');
      const enlazado = a.movId ? porId.get(a.movId) : undefined;
      const derivado = porId.get(idMovDeAbono(a.id));
      const legado =
        !enlazado && !derivado ? buscarLegado('ingreso', a.fecha, monto, (c) => c === concepto) : undefined;
      const espejo = enlazado || derivado || legado;
      if (legado) adoptados.add(legado.id);
      const movId = espejo ? espejo.id : idMovDeAbono(a.id);
      const cambioEspejo = asegurarEspejo(
        {
          id: movId,
          fecha: a.fecha,
          registradaEn: a.registradaEn || a.fecha,
          tipo: 'ingreso',
          monto,
          concepto,
          metodoPago: 'efectivo',
        },
        espejo
      );
      const cambioEnlace = a.movId !== movId;
      if (cambioEspejo || cambioEnlace) plan.reparados++;
      if (!cambioEnlace) return a;
      fiadoCorregido = f;
      return { ...a, movId };
    });
    if (fiadoCorregido) plan.fiadosPoner.push({ ...f, abonos });
  }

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
 * Reparación al arrancar: lee gastos/fiados/movCaja, planifica y, solo
 * si hay algo roto, lo escribe en una transacción (con `cambios` en el
 * alcance para que el gancho de seguimiento registre cada fila y viaje
 * por sync). Devuelve cuántas fuentes se repararon; 0 = no se escribió
 * nada. Si la BD no se puede leer, lanza y el arranque sigue (la caja
 * queda como estaba hasta el próximo arranque).
 */
export async function repararEspejosCaja(): Promise<number> {
  return db.transaction('rw', [db.gastos, db.fiados, db.movCaja, db.cambios], async () => {
    const [gastos, fiados, movCaja] = await Promise.all([
      db.gastos.toArray(),
      db.fiados.toArray(),
      db.movCaja.toArray(),
    ]);
    const plan = planReparacionEspejos({ gastos, fiados, movCaja });
    if (plan.reparados === 0) return 0;
    for (const mv of plan.movCajaPoner) await db.movCaja.put(mv);
    for (const id of plan.movCajaBorrar) await db.movCaja.delete(id);
    for (const g of plan.gastosPoner) await db.gastos.put(g);
    for (const f of plan.fiadosPoner) await db.fiados.put(f);
    return plan.reparados;
  });
}
