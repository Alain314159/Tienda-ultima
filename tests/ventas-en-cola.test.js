/**
 * Ventas en cola (Lote A5, requisito de Alain 2026-12-07: «N ventas en
 * cola, se pasarán solas»).
 *
 * `contarVentasEnCola` (src/sync/nube.ts) cuenta lo mismo que mandaría la
 * próxima subida, para que el número no mienta: ventas distintas con un
 * cambio `put` posterior al cursor de subida y que no llegó de la nube;
 * sin cursor (primera subida o re-subida tras vincularse), las ventas
 * vivas de este dispositivo.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { TiendaProDB, db } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { contarVentasEnCola, CLAVE_ENVIADO } from '../src/sync/nube';
import { useNubeStore } from '../src/stores/useNubeStore';

const A = new TiendaProDB('VentasEnColaA');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };

const venta = (id, dispositivo = 'dev_aaa', anulada = false) => ({
  id,
  fecha: '2026-12-07',
  items: [],
  total: 100,
  ganancia: 10,
  anulada,
  dispositivo,
});

beforeEach(async () => {
  await Promise.all([A.ventas.clear(), A.cambios.clear(), A.syncMeta.clear()]);
  await Promise.all([db.ventas.clear(), db.cambios.clear(), db.syncMeta.clear(), db.config.clear()]);
  setActivePinia(createPinia());
});
afterAll(async () => {
  await A.delete();
});

describe('contarVentasEnCola', () => {
  it('sin ventas ni cambios: 0', async () => {
    expect(await contarVentasEnCola(ctxA)).toBe(0);
  });

  it('sin cursor (primera subida): cuenta las ventas vivas de este dispositivo', async () => {
    await A.ventas.put(venta('v1'));
    await A.ventas.put(venta('v2'));
    await A.ventas.put(venta('v3', 'dev_aaa', true));
    await A.ventas.put(venta('v4', 'dev_zzz'));
    expect(await contarVentasEnCola(ctxA)).toBe(2);
  });

  it('sin cursor (primera subida): cuenta también las ventas viejas sin dispositivo', async () => {
    // R2 M3: las ventas creadas antes de que se guardara la marca no
    // tienen `dispositivo` y la primera subida las manda igual (todo el
    // estado local), así que también están en cola.
    await A.ventas.put(venta('v1'));
    await A.ventas.put(venta('v5', undefined));
    await A.ventas.put(venta('v6', undefined, true));
    await A.ventas.put(venta('v4', 'dev_zzz'));
    expect(await contarVentasEnCola(ctxA)).toBe(2);
  });

  it('incremental: solo lo posterior al cursor, una vez por venta', async () => {
    await A.syncMeta.put({ clave: CLAVE_ENVIADO, value: 10 });
    await A.cambios.bulkPut([
      { id: 9, tabla: 'ventas', registroId: 'v0', tipo: 'put', ts: 1, dispositivo: 'dev_aaa', propagar: 1 },
      { id: 11, tabla: 'ventas', registroId: 'v1', tipo: 'put', ts: 1, dispositivo: 'dev_aaa', propagar: 1 },
      { id: 12, tabla: 'ventas', registroId: 'v1', tipo: 'put', ts: 2, dispositivo: 'dev_aaa', propagar: 1 },
      { id: 13, tabla: 'ventas', registroId: 'v2', tipo: 'put', ts: 1, dispositivo: 'dev_aaa', propagar: 1 },
      { id: 16, tabla: 'productos', registroId: 'p1', tipo: 'put', ts: 1, dispositivo: 'dev_aaa', propagar: 1 },
    ]);
    expect(await contarVentasEnCola(ctxA)).toBe(2);
  });

  it('incremental: un borrado como último cambio no cuenta; lo de la nube tampoco', async () => {
    await A.syncMeta.put({ clave: CLAVE_ENVIADO, value: 10 });
    await A.cambios.bulkPut([
      { id: 11, tabla: 'ventas', registroId: 'v1', tipo: 'put', ts: 1, dispositivo: 'dev_aaa', propagar: 1 },
      { id: 12, tabla: 'ventas', registroId: 'v1', tipo: 'delete', ts: 2, dispositivo: 'dev_aaa', propagar: 1 },
      {
        id: 13,
        tabla: 'ventas',
        registroId: 'v2',
        tipo: 'put',
        ts: 1,
        dispositivo: 'dev_aaa',
        propagar: 1,
        origen: 'nube',
      },
    ]);
    expect(await contarVentasEnCola(ctxA)).toBe(0);
  });
});

describe('useNubeStore: ventasEnCola', () => {
  it('actualizarVentasEnCola lee la cola de la BD global', async () => {
    const nube = useNubeStore();
    expect(nube.ventasEnCola).toBe(0);
    await db.syncMeta.put({ clave: CLAVE_ENVIADO, value: 10 });
    await db.cambios.bulkPut([
      { id: 11, tabla: 'ventas', registroId: 'v1', tipo: 'put', ts: 1, dispositivo: 'dev_aaa', propagar: 1 },
      { id: 12, tabla: 'ventas', registroId: 'v2', tipo: 'put', ts: 1, dispositivo: 'dev_aaa', propagar: 1 },
    ]);
    await nube.actualizarVentasEnCola();
    expect(nube.ventasEnCola).toBe(2);
    await db.cambios.clear();
    await nube.actualizarVentasEnCola();
    expect(nube.ventasEnCola).toBe(0);
  });
});
