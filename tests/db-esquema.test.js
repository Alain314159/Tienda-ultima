/**
 * Tests de la composición del esquema Dexie (4.5, src/db.ts).
 *
 * El esquema por versión se compone como base + overrides; el esquema
 * EFECTIVO de cada versión debe ser idéntico al que había antes de la
 * composición. Los literales de aquí son la transcripción exacta del
 * db.ts anterior (commit ee9f469): si la composición cambia un índice o
 * una tabla en cualquier versión, este test lo caza.
 *
 * Además se verifica la forma de la base migrada: versión 17, tablas
 * de la v17 presentes y tgQueue ausente (borrada de verdad en la v11
 * con `tgQueue: null`; la v10 solo la había omitido del esquema) y
 * `devoluciones` ausente (borrada de verdad en la v17 con
 * `devoluciones: null`: la sección Devoluciones se eliminó el
 * 2026-12-07 por orden de Alain).
 * Y la migración real v10→v11: una base v10 con el store tgQueue
 * (heredado de la v7-v9) queda sin ese store y sus datos sobreviven;
 * y la migración v11→v12: una base v11 gana la tabla `turnos` vacía y
 * sus datos sobreviven. La migración v14→v15 (tablas de equipo) vive
 * en tests/empleados-esquema.test.js; la v15→v16 (tabla `devoluciones`)
 * se verifica en este archivo (la base migrada abre en v16 y luego en v17); la
 * v16→v17 (borrado de `devoluciones`) también se verifica aquí.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import Dexie from 'dexie';

import { db, ESQUEMAS_POR_VERSION, TiendaProDB } from '../src/db';

const V1 = {
  productos: 'id, nombre, archivado',
  lotes: 'id, productoId, compraId, fecha',
  ventas: 'id, fecha, anulada',
  compras: 'id, productoId, fecha',
  ajustes: 'id, productoId, fecha',
  arqueos: 'id, fecha',
  movCaja: 'id, fecha, tipo',
  cierres: 'id, fechaCierre',
  capital: 'id, fecha',
  retiros: 'id, fecha',
  socios: 'id, nombre, aporte, porcentaje, fecha, activo',
  distribuciones: 'id, fecha, montoTotal, socioId, monto, concepto',
  config: 'key',
};

const V2 = { ...V1, gastos: 'id, fecha, categoria' };

const V3 = { ...V2, asientos: 'id, fecha, refTipo, refId, cuentaDebe, cuentaHaber' };

const V4 = { ...V3, pasivos: 'id, fecha, acreedor, pagado, vencimiento' };

const V5 = { ...V4, auditorias: 'id, fechaInicio, estado' };

const V6 = {
  ...V5,
  productos: 'id, nombre, archivado, [archivado+nombre]',
  lotes: 'id, productoId, compraId, fecha, [productoId+fecha]',
  ventas: 'id, fecha, anulada, [anulada+fecha]',
  compras: 'id, productoId, fecha, [productoId+fecha]',
  ajustes: 'id, productoId, fecha, [productoId+fecha]',
  movCaja: 'id, fecha, tipo, [tipo+fecha]',
  capital: 'id, fecha, socioId',
  gastos: 'id, fecha, categoria, [categoria+fecha]',
};

const V7 = { ...V6, tgQueue: 'id, estado, ts' };

const V8 = { ...V7, tgQueue: 'id, estado, ts, motivo' };

const V9 = {
  ...V8,
  cambios: '++id, tabla, registroId, [tabla+registroId], ts, propagar',
  descartes: '++id, tabla, registroId, ts',
  syncMeta: 'clave',
};

const { tgQueue: _tgQueue, ...V10 } = V9;

// v11: igual que la v10 pero con `tgQueue: null`, que borra el store.
const V11 = { ...V10, tgQueue: null };

// v12: igual que la v11 pero con la tabla `turnos` (cuadre por turno).
const V12 = { ...V11, turnos: 'id, fechaApertura, estado, [estado+fechaApertura]' };

// v13: igual que la v12 pero con la tabla `fiados` (ventas a crédito).
const V13 = {
  ...V12,
  fiados: 'id, ventaId, cliente, estado, fechaVenta, fechaVencimiento, [estado+fechaVenta]',
};

// v14: igual que la v13 pero con la tabla `clientes` (directorio de
// deudores) y el índice `clienteId` en fiados.
const V14 = {
  ...V13,
  clientes: 'id, nombre, creadoEn',
  fiados: 'id, ventaId, cliente, clienteId, estado, fechaVenta, fechaVencimiento, [estado+fechaVenta]',
};

// v15: igual que la v14 pero con las tablas de equipo (Lote A1a):
// `empleados`, `dispositivos`, `miembros` y `avisos`.
const V15 = {
  ...V14,
  empleados: 'id, nombre',
  dispositivos: 'id, rol, empleadoId, ultimaVezVisto',
  miembros: 'id, empleadoId, authUserId',
  avisos: 'id, destinatarioEmpleadoId, fecha',
};

// v16: igual que la v15 pero con la tabla `devoluciones` (lote N3,
// falta #1 del segundo informe de mercado).
const V16 = {
  ...V15,
  devoluciones: 'id, ventaId, fecha, [ventaId+fecha]',
};

// v17: igual que la v16 pero con `devoluciones: null`, que borra el
// store (sección Devoluciones eliminada por orden de Alain, 2026-12-07:
// devolver es anular con motivo «Devolución del cliente»).
const V17 = { ...V16, devoluciones: null };

const ESPERADO = {
  1: V1,
  2: V2,
  3: V3,
  4: V4,
  5: V5,
  6: V6,
  7: V7,
  8: V8,
  9: V9,
  10: V10,
  11: V11,
  12: V12,
  13: V13,
  14: V14,
  15: V15,
  16: V16,
  17: V17,
};

describe('ESQUEMAS_POR_VERSION: el esquema efectivo no cambió', () => {
  it('las 17 versiones existen y coinciden con el esquema literal anterior', () => {
    expect(
      Object.keys(ESQUEMAS_POR_VERSION)
        .map(Number)
        .sort((a, b) => a - b)
    ).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
    for (const [v, esquema] of Object.entries(ESPERADO)) {
      expect(ESQUEMAS_POR_VERSION[Number(v)]).toEqual(esquema);
    }
  });

  it('cada versión solo añade/cambia respecto a la anterior (ninguna tabla se pierde)', () => {
    for (let v = 2; v <= 17; v++) {
      const anterior = ESQUEMAS_POR_VERSION[v - 1];
      const actual = ESQUEMAS_POR_VERSION[v];
      for (const tabla of Object.keys(anterior)) {
        // La única tabla que una versión posterior puede quitar es tgQueue:
        // omitida en la v10 (Telegram retirado) y borrada con `null` en
        // la v11; el resto se hereda (la v6 cambia los ÍNDICES de varias
        // tablas, pero ninguna tabla desaparece). La v17 es la segunda
        // excepción: borra `devoluciones` con `null` (sección eliminada
        // por orden de Alain, 2026-12-07).
        if (v === 10 && tabla === 'tgQueue') continue;
        if (v === 17 && tabla === 'devoluciones') continue;
        expect(actual[tabla], `v${v} pierde la tabla ${tabla}`).toBeDefined();
      }
    }
    expect(ESQUEMAS_POR_VERSION[10].tgQueue).toBeUndefined();
    expect(ESQUEMAS_POR_VERSION[11].tgQueue).toBeNull();
    expect(ESQUEMAS_POR_VERSION[9].tgQueue).toBe('id, estado, ts, motivo');
    expect(ESQUEMAS_POR_VERSION[17].devoluciones).toBeNull();
    expect(ESQUEMAS_POR_VERSION[16].devoluciones).toBe('id, ventaId, fecha, [ventaId+fecha]');
    // La v11 no toca nada más: es la v10 + `tgQueue: null`.
    expect(ESQUEMAS_POR_VERSION[11]).toEqual({ ...ESQUEMAS_POR_VERSION[10], tgQueue: null });
    // La v12 no toca nada más: es la v11 + la tabla `turnos`.
    expect(ESQUEMAS_POR_VERSION[12]).toEqual({
      ...ESQUEMAS_POR_VERSION[11],
      turnos: 'id, fechaApertura, estado, [estado+fechaApertura]',
    });
    // La v13 no toca nada más: es la v12 + la tabla `fiados`.
    expect(ESQUEMAS_POR_VERSION[13]).toEqual({
      ...ESQUEMAS_POR_VERSION[12],
      fiados: 'id, ventaId, cliente, estado, fechaVenta, fechaVencimiento, [estado+fechaVenta]',
    });
    // La v14 no toca nada más: es la v13 + la tabla `clientes` y el
    // índice `clienteId` en fiados.
    expect(ESQUEMAS_POR_VERSION[14]).toEqual({
      ...ESQUEMAS_POR_VERSION[13],
      clientes: 'id, nombre, creadoEn',
      fiados: 'id, ventaId, cliente, clienteId, estado, fechaVenta, fechaVencimiento, [estado+fechaVenta]',
    });
    // La v15 no toca nada más: es la v14 + las tablas de equipo.
    expect(ESQUEMAS_POR_VERSION[15]).toEqual({
      ...ESQUEMAS_POR_VERSION[14],
      empleados: 'id, nombre',
      dispositivos: 'id, rol, empleadoId, ultimaVezVisto',
      miembros: 'id, empleadoId, authUserId',
      avisos: 'id, destinatarioEmpleadoId, fecha',
    });
    // La v16 no toca nada más: es la v15 + la tabla `devoluciones`.
    expect(ESQUEMAS_POR_VERSION[16]).toEqual({
      ...ESQUEMAS_POR_VERSION[15],
      devoluciones: 'id, ventaId, fecha, [ventaId+fecha]',
    });
    // La v17 no toca nada más: es la v16 + `devoluciones: null`.
    expect(ESQUEMAS_POR_VERSION[17]).toEqual({
      ...ESQUEMAS_POR_VERSION[16],
      devoluciones: null,
    });
  });
});

describe('base migrada a v17', () => {
  beforeEach(async () => {
    await db.open();
  });

  it('la base abre en versión 17 con los stores de la v17', async () => {
    expect(db.verno).toBe(17);
    // db.tables incluye los objetos Table de TODAS las versiones (Dexie
    // los conserva aunque el store ya no exista): lo que decide es la
    // lista de object stores real de la base abierta.
    const stores = Array.from(db.backendDB().objectStoreNames).sort();
    for (const tabla of [
      'ajustes',
      'arqueos',
      'asientos',
      'auditorias',
      'cambios',
      'capital',
      'cierres',
      'compras',
      'config',
      'descartes',
      'distribuciones',
      'gastos',
      'lotes',
      'movCaja',
      'pasivos',
      'productos',
      'retiros',
      'socios',
      'syncMeta',
      'turnos',
      'fiados',
      'clientes',
      'empleados',
      'dispositivos',
      'miembros',
      'avisos',
      'ventas',
    ]) {
      expect(stores).toContain(tabla);
    }
    // La v11 borra tgQueue de verdad con `tgQueue: null`: la v10 solo la
    // omitió del esquema y el store vacío seguía existiendo (en Dexie
    // omitir una tabla no la borra).
    expect(stores).not.toContain('tgQueue');
    // La v17 borra `devoluciones` de verdad con `devoluciones: null`
    // (la sección se eliminó por orden de Alain, 2026-12-07).
    expect(stores).not.toContain('devoluciones');
  });

  it('los índices compuestos de la v6 están declarados en el esquema', async () => {
    const indicesVentas = db.ventas.schema.indexes.map((i) => i.name);
    expect(indicesVentas).toContain('[anulada+fecha]');
    const indicesProductos = db.productos.schema.indexes.map((i) => i.name);
    expect(indicesProductos).toContain('[archivado+nombre]');
    const indicesCambios = db.cambios.schema.indexes.map((i) => i.name);
    expect(indicesCambios).toContain('[tabla+registroId]');
    // La tabla de sync existe y acepta escrituras con id autoincremental.
    const id = await db.cambios.add({ tabla: 'ventas', registroId: 'v1', ts: 1, propagar: 1 });
    expect(typeof id).toBe('number');
    await db.cambios.clear();
  });
});

describe('migración v10 → v12: tgQueue se borra de verdad', () => {
  const NOMBRE = 'TiendaProDB-migracion-v10-v11';
  let v10;
  let v11;

  async function borrarBase() {
    for (const instancia of [v10, v11]) {
      if (instancia) {
        try {
          await instancia.close();
        } catch {
          // Ya cerrada: no pasa nada.
        }
      }
    }
    v10 = undefined;
    v11 = undefined;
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

  it('una base v10 con el store tgQueue queda sin ese store tras abrir con v17 y los datos sobreviven', async () => {
    // 1. Base como la deja una v10 real: esquema v10 + store tgQueue
    // heredado de la v7-v9 (la v10 lo omitió del esquema pero no lo borró).
    v10 = new Dexie(NOMBRE);
    v10.version(10).stores({ ...ESQUEMAS_POR_VERSION[10], tgQueue: 'id, estado, ts, motivo' });
    await v10.open();
    expect(v10.verno).toBe(10);
    expect(Array.from(v10.backendDB().objectStoreNames)).toContain('tgQueue');
    await v10.table('productos').add({ id: 'p1', nombre: 'Leche', precio: 10, archivado: false });
    await v10.table('ventas').add({
      id: 'v1',
      fecha: '2026-11-01T10:00:00.000Z',
      total: 250,
      anulada: false,
    });
    await v10.table('tgQueue').add({ id: 'q1', estado: 'pendiente', ts: 1, motivo: 'auto' });
    await v10.close();

    // 2. Abrir con el esquema actual (v17): Dexie migra 10→11→12→13→14→15→16→17 y el
    // `tgQueue: null` borra el object store; además aparecen `turnos`, `fiados` y `clientes` (y `devoluciones` ya no existe: la v17 lo borra).
    v11 = new TiendaProDB(NOMBRE);
    await v11.open();
    expect(v11.verno).toBe(17);
    expect(Array.from(v11.backendDB().objectStoreNames)).not.toContain('tgQueue');
    expect(Array.from(v11.backendDB().objectStoreNames)).toContain('turnos');
    expect(Array.from(v11.backendDB().objectStoreNames)).toContain('fiados');
    expect(Array.from(v11.backendDB().objectStoreNames)).toContain('clientes');
    expect(Array.from(v11.backendDB().objectStoreNames)).not.toContain('devoluciones');

    // 3. Los datos de las demás tablas sobreviven intactos.
    expect(await v11.productos.get('p1')).toMatchObject({ nombre: 'Leche', precio: 10 });
    expect(await v11.ventas.get('v1')).toMatchObject({ total: 250 });
  });
});

describe('migración v11 → v12: se crea la tabla turnos y los datos sobreviven', () => {
  const NOMBRE = 'TiendaProDB-migracion-v11-v12';
  let v11;
  let v12;

  async function borrarBase() {
    for (const instancia of [v11, v12]) {
      if (instancia) {
        try {
          await instancia.close();
        } catch {
          // Ya cerrada: no pasa nada.
        }
      }
    }
    v11 = undefined;
    v12 = undefined;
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

  it('una base v11 con datos abre en v12 con el store turnos vacío y los datos intactos', async () => {
    // 1. Base como la deja una v11 real (esquema v11, sin turnos).
    v11 = new Dexie(NOMBRE);
    v11.version(11).stores(ESQUEMAS_POR_VERSION[11]);
    await v11.open();
    expect(v11.verno).toBe(11);
    expect(Array.from(v11.backendDB().objectStoreNames)).not.toContain('turnos');
    await v11.table('productos').add({ id: 'p1', nombre: 'Leche', precio: 10, archivado: false });
    await v11.table('ventas').add({
      id: 'v1',
      fecha: '2026-11-01T10:00:00.000Z',
      total: 250,
      anulada: false,
    });
    await v11.close();

    // 2. Abrir con el esquema actual (v17): Dexie migra 11→12→13→14→15→16→17 y crea `turnos`, `fiados` y `clientes` (y borra `devoluciones`).
    v12 = new TiendaProDB(NOMBRE);
    await v12.open();
    expect(v12.verno).toBe(17);
    expect(Array.from(v12.backendDB().objectStoreNames)).toContain('turnos');
    expect(Array.from(v12.backendDB().objectStoreNames)).toContain('fiados');
    expect(Array.from(v12.backendDB().objectStoreNames)).toContain('clientes');
    expect(Array.from(v12.backendDB().objectStoreNames)).not.toContain('devoluciones');
    expect(await v12.turnos.toArray()).toEqual([]);
    expect(await v12.fiados.toArray()).toEqual([]);
    expect(await v12.clientes.toArray()).toEqual([]);

    // 3. Los datos de las demás tablas sobreviven intactos.
    expect(await v12.productos.get('p1')).toMatchObject({ nombre: 'Leche', precio: 10 });
    expect(await v12.ventas.get('v1')).toMatchObject({ total: 250 });

    // 4. La tabla nueva acepta escrituras (índices de estado y fecha).
    await v12.turnos.add({
      id: 't1',
      fechaApertura: '2026-11-28T10:00:00.000Z',
      estado: 'abierto',
      efectivoInicial: 1000,
    });
    expect(await v12.turnos.where('estado').equals('abierto').count()).toBe(1);
  });
});

describe('migración v12 → v13: se crea la tabla fiados y los datos sobreviven', () => {
  const NOMBRE = 'TiendaProDB-migracion-v12-v13';
  let v12;
  let v13;

  async function borrarBase() {
    for (const instancia of [v12, v13]) {
      if (instancia) {
        try {
          await instancia.close();
        } catch {
          // Ya cerrada: no pasa nada.
        }
      }
    }
    v12 = undefined;
    v13 = undefined;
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

  it('una base v12 con datos abre en v13 con el store fiados vacío y los datos intactos', async () => {
    // 1. Base como la deja una v12 real (esquema v12, sin fiados).
    v12 = new Dexie(NOMBRE);
    v12.version(12).stores(ESQUEMAS_POR_VERSION[12]);
    await v12.open();
    expect(v12.verno).toBe(12);
    expect(Array.from(v12.backendDB().objectStoreNames)).not.toContain('fiados');
    await v12.table('productos').add({ id: 'p1', nombre: 'Leche', precio: 10, archivado: false });
    await v12.table('ventas').add({
      id: 'v1',
      fecha: '2026-11-01T10:00:00.000Z',
      total: 250,
      anulada: false,
    });
    await v12.close();

    // 2. Abrir con el esquema actual (v17): Dexie migra 12→13→14→15→16→17 y crea `fiados` y `clientes` (y borra `devoluciones`).
    v13 = new TiendaProDB(NOMBRE);
    await v13.open();
    expect(v13.verno).toBe(17);
    expect(Array.from(v13.backendDB().objectStoreNames)).toContain('fiados');
    expect(Array.from(v13.backendDB().objectStoreNames)).toContain('clientes');
    expect(await v13.fiados.toArray()).toEqual([]);
    expect(await v13.clientes.toArray()).toEqual([]);

    // 3. Los datos de las demás tablas sobreviven intactos.
    expect(await v13.productos.get('p1')).toMatchObject({ nombre: 'Leche', precio: 10 });
    expect(await v13.ventas.get('v1')).toMatchObject({ total: 250 });

    // 4. La tabla nueva acepta escrituras (índices de estado, cliente y fecha).
    await v13.fiados.add({
      id: 'f1',
      ventaId: 'v1',
      cliente: 'Juan',
      total: 250,
      abonado: 0,
      saldoPendiente: 250,
      fechaVenta: '2026-11-01T10:00:00.000Z',
      fechaVencimiento: null,
      estado: 'pendiente',
      abonos: [],
    });
    expect(await v13.fiados.where('estado').equals('pendiente').count()).toBe(1);
    expect(await v13.fiados.where('cliente').equals('Juan').count()).toBe(1);
    expect(await v13.fiados.where('ventaId').equals('v1').count()).toBe(1);
  });
});

describe('migración v13 → v14: se crea la tabla clientes y los datos sobreviven', () => {
  const NOMBRE = 'TiendaProDB-migracion-v13-v14';
  let v13;
  let v14;

  async function borrarBase() {
    for (const instancia of [v13, v14]) {
      if (instancia) {
        try {
          await instancia.close();
        } catch {
          // Ya cerrada: no pasa nada.
        }
      }
    }
    v13 = undefined;
    v14 = undefined;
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

  it('una base v13 con fiados viejos abre en v14 con el store clientes vacío y los fiados intactos', async () => {
    // 1. Base como la deja una v13 real (esquema v13, sin clientes) con
    // un fiado viejo sin clienteId.
    v13 = new Dexie(NOMBRE);
    v13.version(13).stores(ESQUEMAS_POR_VERSION[13]);
    await v13.open();
    expect(v13.verno).toBe(13);
    expect(Array.from(v13.backendDB().objectStoreNames)).not.toContain('clientes');
    await v13.table('productos').add({ id: 'p1', nombre: 'Leche', precio: 10, archivado: false });
    await v13.table('fiados').add({
      id: 'f1',
      ventaId: 'v1',
      cliente: 'María',
      total: 250,
      abonado: 0,
      saldoPendiente: 250,
      fechaVenta: '2026-11-01T10:00:00.000Z',
      fechaVencimiento: null,
      estado: 'pendiente',
      abonos: [],
    });
    await v13.close();

    // 2. Abrir con el esquema actual (v17): Dexie migra 13→14→15→16→17 y crea `clientes` (y borra `devoluciones`).
    v14 = new TiendaProDB(NOMBRE);
    await v14.open();
    expect(v14.verno).toBe(17);
    expect(Array.from(v14.backendDB().objectStoreNames)).toContain('clientes');
    expect(await v14.clientes.toArray()).toEqual([]);

    // 3. Los datos de las demás tablas sobreviven intactos (el fiado
    // viejo sigue sin clienteId: lo liga la migración del store, no Dexie).
    expect(await v14.productos.get('p1')).toMatchObject({ nombre: 'Leche', precio: 10 });
    const fiado = await v14.fiados.get('f1');
    expect(fiado).toMatchObject({ cliente: 'María', total: 250, saldoPendiente: 250 });
    expect(fiado.clienteId).toBeUndefined();

    // 4. La tabla nueva acepta escrituras (índice de nombre) y el
    // índice `clienteId` de fiados localiza los fiados de un cliente.
    await v14.clientes.add({ id: 'c1', nombre: 'María', creadoEn: Date.now() });
    expect(await v14.clientes.where('nombre').equals('María').count()).toBe(1);
    await v14.fiados.put({ ...fiado, clienteId: 'c1' });
    expect(await v14.fiados.where('clienteId').equals('c1').count()).toBe(1);
  });
});

describe('migración v16 → v17: se borra la tabla devoluciones y los datos sobreviven', () => {
  const NOMBRE = 'TiendaProDB-migracion-v16-v17';
  let v16;
  let v17;

  async function borrarBase() {
    for (const instancia of [v16, v17]) {
      if (instancia) {
        try {
          await instancia.close();
        } catch {
          // Ya cerrada: no pasa nada.
        }
      }
    }
    v16 = undefined;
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

  it('una base v16 con una devolución abre en v17 sin el store devoluciones y los demás datos intactos', async () => {
    // 1. Base como la deja una v16 real (esquema v16, con devoluciones).
    v16 = new Dexie(NOMBRE);
    v16.version(16).stores(ESQUEMAS_POR_VERSION[16]);
    await v16.open();
    expect(v16.verno).toBe(16);
    expect(Array.from(v16.backendDB().objectStoreNames)).toContain('devoluciones');
    await v16.table('productos').add({ id: 'p1', nombre: 'Leche', precio: 10, archivado: false });
    await v16.table('ventas').add({
      id: 'v1',
      fecha: '2026-11-01T10:00:00.000Z',
      total: 250,
      anulada: false,
    });
    await v16.table('devoluciones').add({
      id: 'd1',
      ventaId: 'v1',
      fecha: '2026-11-02T10:00:00.000Z',
      items: [],
      monto: 100,
      costoDevuelto: 60,
      motivo: 'Producto defectuoso',
      realizadoPor: 'jefe',
    });
    await v16.close();

    // 2. Abrir con el esquema actual (v17): Dexie migra 16→17 y el
    // `devoluciones: null` borra el object store con sus filas.
    v17 = new TiendaProDB(NOMBRE);
    await v17.open();
    expect(v17.verno).toBe(17);
    expect(Array.from(v17.backendDB().objectStoreNames)).not.toContain('devoluciones');

    // 3. Los datos de las demás tablas sobreviven intactos.
    expect(await v17.productos.get('p1')).toMatchObject({ nombre: 'Leche', precio: 10 });
    expect(await v17.ventas.get('v1')).toMatchObject({ total: 250 });
  });
});
