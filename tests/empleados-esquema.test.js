/**
 * Tests del esquema v15: tablas de equipo (Lote A1a).
 *
 * - La v15 es la v14 + solo las 4 tablas nuevas (contrato de composición
 *   de src/db.ts): `empleados`, `dispositivos`, `miembros`, `avisos`.
 * - Migración real v14→v15: una base v14 gana los 4 stores vacíos y sus
 *   datos sobreviven.
 * - Las 4 tablas están en TABLAS_SINCRONIZABLES y el seguimiento registra
 *   sus escrituras en `cambios` (sin eso no viajarían por ningún camino).
 * - `validarFilaRemota` acepta filas válidas de las 4 tablas y rechaza
 *   las inválidas (las entradas en ESPEC_TABLAS de src/sync/motor.ts son
 *   lo que las hace sincronizables de verdad: sin ellas, el motor
 *   rechazaría cada fila remota como 'tabla sin especificación').
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import Dexie from 'dexie';

import { db, ESQUEMAS_POR_VERSION, TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { validarFilaRemota } from '../src/sync/motor';
import { TABLAS_SINCRONIZABLES, ES_SYNC } from '../src/sync/tipos';
import { P } from '../src/utils/persistencia';

const TABLAS_EQUIPO = ['empleados', 'dispositivos', 'miembros', 'avisos'];

// Sin índices booleanos: IndexedDB no acepta booleanos como clave (la
// consulta revienta con DataError y la escritura deja el índice vacío en
// silencio). `activo`/`leido` se filtran en JS tras acotar por índice de
// texto, como hace la app con `ventas.anulada`.
const V15_ESPERADA = {
  empleados: 'id, nombre',
  dispositivos: 'id, rol, empleadoId, ultimaVezVisto',
  miembros: 'id, empleadoId, authUserId',
  avisos: 'id, destinatarioEmpleadoId, fecha',
};

describe('Dexie v15: solo añade las 4 tablas de equipo', () => {
  it('la v15 es la v14 + empleados/dispositivos/miembros/avisos, nada más', () => {
    expect(ESQUEMAS_POR_VERSION[15]).toEqual({ ...ESQUEMAS_POR_VERSION[14], ...V15_ESPERADA });
    for (const tabla of Object.keys(ESQUEMAS_POR_VERSION[14])) {
      expect(ESQUEMAS_POR_VERSION[15][tabla], `v15 cambia la tabla ${tabla}`).toBe(ESQUEMAS_POR_VERSION[14][tabla]);
    }
  });

  it('las 4 tablas son sincronizables (viajan por local y por nube)', () => {
    for (const tabla of TABLAS_EQUIPO) {
      expect(TABLAS_SINCRONIZABLES).toContain(tabla);
      expect(ES_SYNC.has(tabla)).toBe(true);
    }
    expect(TABLAS_SINCRONIZABLES).toHaveLength(20); // 22 − pasivos/auditorias (recorte 2026-12-22) // + clientes (oleada 1, punto 2)
  });

  it('la base abre en versión 16 con los 4 stores', async () => {
    await db.open();
    expect(db.verno).toBe(17);
    const stores = Array.from(db.backendDB().objectStoreNames);
    for (const tabla of TABLAS_EQUIPO) expect(stores).toContain(tabla);
  });
});

describe('migración v14 → v17: se crean las 4 tablas de equipo y los datos sobreviven', () => {
  const NOMBRE = 'TiendaProDB-migracion-v14-v17';
  let v14;
  let v17;

  async function borrarBase() {
    for (const instancia of [v14, v17]) {
      if (instancia) {
        try {
          await instancia.close();
        } catch {
          // Ya cerrada: no pasa nada.
        }
      }
    }
    v14 = undefined;
    v17 = undefined;
    await new Promise((resolve, reject) => {
      const req = indexedDB.deleteDatabase(NOMBRE);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('deleteDatabase bloqueado'));
    });
  }

  afterEach(async () => {
    await borrarBase();
  });

  it('una base v14 con datos abre en v17 con los 4 stores vacíos y los datos intactos', async () => {
    // 1. Base como la deja una v14 real (esquema v14, sin tablas de equipo).
    v14 = new Dexie(NOMBRE);
    v14.version(14).stores(ESQUEMAS_POR_VERSION[14]);
    await v14.open();
    expect(v14.verno).toBe(14);
    for (const tabla of TABLAS_EQUIPO) {
      expect(Array.from(v14.backendDB().objectStoreNames)).not.toContain(tabla);
    }
    await v14.table('productos').add({ id: 'p1', nombre: 'Leche', precio: 10, archivado: false });
    await v14.table('ventas').add({
      id: 'v1',
      fecha: '2026-11-01T10:00:00.000Z',
      total: 250,
      anulada: false,
    });
    await v14.close();

    // 2. Abrir con el esquema actual (v17): Dexie migra 14→15→16→17 y crea las 4 tablas.
    v17 = new TiendaProDB(NOMBRE);
    await v17.open();
    expect(v17.verno).toBe(17);
    for (const tabla of TABLAS_EQUIPO) {
      expect(Array.from(v17.backendDB().objectStoreNames)).toContain(tabla);
      expect(await v17.table(tabla).toArray()).toEqual([]);
    }

    // 3. Los datos de las demás tablas sobreviven intactos.
    expect(await v17.productos.get('p1')).toMatchObject({ nombre: 'Leche', precio: 10 });
    expect(await v17.ventas.get('v1')).toMatchObject({ total: 250 });

    // 4. Las tablas nuevas aceptan escrituras y sus índices responden.
    await v17.empleados.add({
      id: 'e1',
      nombre: 'Ana',
      pinHash: 'pbkdf2$600000$c2FsdA==$aGFzaA==',
      activo: true,
    });
    expect(await v17.empleados.where('nombre').equals('Ana').count()).toBe(1);
    // `activo` es booleano: no se consulta por índice (DataError), se filtra en JS.
    expect((await v17.empleados.toArray()).filter((e) => e.activo)).toHaveLength(1);

    await v17.dispositivos.add({
      id: 'dev_aaa',
      nombre: 'Teléfono de Ana',
      rol: 'empleado',
      empleadoId: 'e1',
      ultimaVezVisto: '2026-12-06T10:00:00.000Z',
      versionApp: '6.0.0',
    });
    expect(await v17.dispositivos.where('empleadoId').equals('e1').count()).toBe(1);
    expect(await v17.dispositivos.where('rol').equals('empleado').count()).toBe(1);

    await v17.miembros.add({
      id: 'm1',
      empleadoId: 'e1',
      authUserId: null,
      rol: 'empleado',
      activo: true,
      fechaAlta: '2026-12-06T10:00:00.000Z',
    });
    expect(await v17.miembros.where('empleadoId').equals('e1').count()).toBe(1);
    expect((await v17.miembros.toArray()).filter((m) => m.activo)).toHaveLength(1);

    await v17.avisos.add({
      id: 'a1',
      texto: 'Cierra a las 6',
      destinatarioEmpleadoId: 'e1',
      leido: false,
      fecha: '2026-12-06T10:00:00.000Z',
    });
    // Avisos pendientes de un empleado: se acota por destinatario (índice)
    // y `leido` se filtra en JS (booleano, sin índice).
    const pendientes = () =>
      v17.avisos
        .where('destinatarioEmpleadoId')
        .equals('e1')
        .filter((a) => !a.leido)
        .count();
    expect(await pendientes()).toBe(1);
    await v17.avisos.update('a1', { leido: true });
    expect(await pendientes()).toBe(0);
    expect(await v17.avisos.where('destinatarioEmpleadoId').equals('e1').count()).toBe(1);
  });
});

describe('las tablas de equipo se registran en `cambios` al escribir', () => {
  const NOMBRE = 'TiendaProDB-equipo-cambios';
  let base;
  let seg;

  beforeEach(async () => {
    base = new TiendaProDB(NOMBRE);
    seg = instalarSeguimiento(base, { dispositivo: 'dev_test' });
    await base.open();
  });

  afterEach(async () => {
    if (base) {
      try {
        await base.close();
      } catch {
        // Ya cerrada.
      }
    }
    base = undefined;
    await new Promise((resolve, reject) => {
      const req = indexedDB.deleteDatabase(NOMBRE);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('deleteDatabase bloqueado'));
    });
  });

  it('cada escritura en las 4 tablas deja su entrada en `cambios` con este dispositivo', async () => {
    await P(base.empleados, { id: 'e1', nombre: 'Ana', pinHash: 'pbkdf2$600000$x$h', activo: true });
    await P(base.dispositivos, {
      id: 'dev_test',
      nombre: 'Teléfono de Ana',
      rol: 'empleado',
      empleadoId: 'e1',
      ultimaVezVisto: '2026-12-06T10:00:00.000Z',
    });
    await P(base.miembros, {
      id: 'm1',
      empleadoId: 'e1',
      authUserId: null,
      rol: 'empleado',
      activo: true,
      fechaAlta: '2026-12-06T10:00:00.000Z',
    });
    await P(base.avisos, {
      id: 'a1',
      texto: 'Cierra a las 6',
      destinatarioEmpleadoId: 'e1',
      leido: false,
      fecha: '2026-12-06T10:00:00.000Z',
    });

    for (const tabla of TABLAS_EQUIPO) {
      const entradas = await base.cambios.where('tabla').equals(tabla).toArray();
      expect(entradas.length, `sin entrada en cambios para ${tabla}`).toBeGreaterThanOrEqual(1);
      expect(entradas[0].dispositivo).toBe('dev_test');
      expect(entradas[0].propagar).toBe(1);
    }
    expect(seg.idDispositivo).toBe('dev_test');
  });
});

describe('validarFilaRemota: filas de equipo', () => {
  const fila = (tabla, id, datos, extra = {}) => ({
    tabla,
    id,
    datos,
    borrado: false,
    ts: 1000,
    dispositivo: 'dev_zzz',
    ...extra,
  });

  it('acepta filas válidas de las 4 tablas', () => {
    expect(
      validarFilaRemota(
        fila('empleados', 'e1', { id: 'e1', nombre: 'Ana', pinHash: 'pbkdf2$600000$x$h', activo: true })
      )
    ).toBe(null);
    expect(
      validarFilaRemota(
        fila('dispositivos', 'dev_aaa', {
          id: 'dev_aaa',
          nombre: 'Teléfono de Ana',
          rol: 'empleado',
          empleadoId: 'e1',
          ultimaVezVisto: '2026-12-06T10:00:00.000Z',
        })
      )
    ).toBe(null);
    expect(
      validarFilaRemota(
        fila('miembros', 'm1', {
          id: 'm1',
          empleadoId: 'e1',
          authUserId: null,
          rol: 'empleado',
          activo: true,
          fechaAlta: '2026-12-06T10:00:00.000Z',
        })
      )
    ).toBe(null);
    expect(
      validarFilaRemota(
        fila('avisos', 'a1', {
          id: 'a1',
          texto: 'Cierra a las 6',
          destinatarioEmpleadoId: 'e1',
          leido: false,
          fecha: '2026-12-06T10:00:00.000Z',
        })
      )
    ).toBe(null);
  });

  it('rechaza un empleado sin nombre y un aviso con fecha fuera de rango', () => {
    expect(validarFilaRemota(fila('empleados', 'e1', { id: 'e1', nombre: '  ', pinHash: 'x', activo: true }))).toMatch(
      /nombre/
    );
    expect(
      validarFilaRemota(
        fila('avisos', 'a1', {
          id: 'a1',
          texto: 'Hola',
          destinatarioEmpleadoId: 'e1',
          leido: false,
          fecha: '1990-01-01',
        })
      )
    ).toMatch(/fecha/);
    expect(
      validarFilaRemota(
        fila('empleados', 'e1', {
          id: 'e1',
          nombre: 'Ana',
          pinHash: 'x',
          activo: true,
          caducidadCredencial: 'no-es-fecha',
        })
      )
    ).toMatch(/fecha/);
  });
});
