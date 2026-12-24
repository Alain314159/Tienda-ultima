/**
 * Regresión auditoría 2026-12-17, zona datos (#4–#8):
 * borrar todo, aviso de clientes ausentes, equipo en respaldo saneado,
 * integridad referencial y purga de descartes.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { db } from '../src/db';
import { borrarTodosLosDatos, useBackupStore } from '../src/stores/useBackupStore';
import { tablasAusentes } from '../src/stores/importacion';
import { datosDeStores } from '../src/stores/exportar';
import { validarEsquema } from '../src/stores/backup/validarEsquema';
import { purgarDescartes } from '../src/sync/descartes';

beforeEach(async () => {
  setActivePinia(createPinia());
  for (const t of db.tables) await t.clear();
});

describe('#4 borrar todo', () => {
  it('vacía TODAS las tablas, incluidas clientes/equipo/cambios/descartes/syncMeta', async () => {
    await db.clientes.put({ id: 'c1', nombre: 'María', creadoEn: 1700000000000 });
    await db.empleados.put({ id: 'e1', nombre: 'Ana', pinHash: 'x', activo: true });
    await db.auditorias.put({ id: 'a1' });
    await db.cambios.add({ tabla: 'ventas', registroId: 'v1', tipo: 'delete', ts: 1, dispositivo: 'd', propagar: 1 });
    await db.descartes.add({
      tabla: 'ventas',
      registroId: 'v1',
      ts: 1,
      origen: 'local',
      motivo: 'reemplazado',
      datos: {},
    });
    await db.syncMeta.put({ clave: 'cursor', value: 9 });
    await db.config.put({ key: 'cfg', value: { nombre: 'X' } });
    await borrarTodosLosDatos();
    for (const t of db.tables) expect(await t.count(), t.name).toBe(0);
  });
});

describe('#5 aviso de tablas ausentes', () => {
  it('nombra clientes y equipo cuando faltan', () => {
    const ausentes = tablasAusentes({ productos: [], ventas: [] });
    expect(ausentes).toContain('clientes');
    expect(ausentes).toContain('empleados');
    expect(tablasAusentes({ clientes: [] })).not.toContain('clientes');
  });
});

describe('#6 equipo en respaldo', () => {
  it('exporta equipo sin hashes e importar lo reemplaza sin mezclar', async () => {
    await db.empleados.put({
      id: 'e1',
      nombre: 'Ana',
      pinHash: 'pbkdf2$secreto',
      claveHash: 'pbkdf2$otro',
      activo: true,
    });
    await db.miembros.put({
      id: 'm1',
      empleadoId: 'e1',
      authUserId: null,
      rol: 'empleado',
      activo: true,
      fechaAlta: '2026-12-01',
    });
    const data = await datosDeStores();
    expect(data.empleados).toHaveLength(1);
    expect(data.empleados[0].pinHash).toBe('');
    expect(data.empleados[0].claveHash).toBeNull();
    expect(JSON.stringify(data)).not.toContain('pbkdf2$secreto');
    expect(data.miembros).toHaveLength(1);

    // Importar un respaldo sin equipo deja el equipo vacío, no mezclado.
    const store = useBackupStore();
    await store.importarData({ version: 17, fecha: '', cfg: {}, productos: [], ventas: [] });
    expect(await db.empleados.count()).toBe(0);
    expect(await db.miembros.count()).toBe(0);
  });
});

describe('#7 integridad referencial', () => {
  const base = {
    version: 17,
    productos: [{ id: 'p1', nombre: 'Ron', precio: 10 }],
    ventas: [
      {
        id: 'v1',
        fecha: '2026-12-01',
        items: [{ productoId: 'p1', nombre: 'Ron', cantidad: 1, precio: 10, costo: 5, ganancia: 5 }],
        total: 10,
        ganancia: 5,
      },
    ],
    lotes: [{ id: 'l1', productoId: 'p1', cantidadInicial: 5, cantidadVendida: 0, costo: 5, fecha: '2026-12-01' }],
    clientes: [{ id: 'c1', nombre: 'María', creadoEn: 1700000000000 }],
    fiados: [
      {
        id: 'f1',
        ventaId: 'v1',
        cliente: 'María',
        clienteId: 'c1',
        total: 10,
        abonado: 0,
        saldoPendiente: 10,
        fechaVenta: '2026-12-01',
        estado: 'pendiente',
        abonos: [],
      },
    ],
  };
  it('acepta respaldo íntegro y venta rápida sin producto', () => {
    expect(validarEsquema(base).ok).toBe(true);
    const rapida = structuredClone(base);
    rapida.ventas[0].items[0].productoId = 'rapida_1';
    rapida.ventas[0].items[0].ventaRapida = true;
    expect(validarEsquema(rapida).ok).toBe(true);
  });
  it('rechaza FK huérfanas', () => {
    for (const mutar of [
      (d) => {
        d.lotes[0].productoId = 'no-existe';
      },
      (d) => {
        d.fiados[0].ventaId = 'no-existe';
      },
      (d) => {
        d.fiados[0].clienteId = 'no-existe';
      },
      (d) => {
        d.ventas[0].items[0].productoId = 'no-existe';
      },
    ]) {
      const d = structuredClone(base);
      mutar(d);
      const v = validarEsquema(d);
      expect(v.ok).toBe(false);
      expect(v.errores.join(' ')).toMatch(/huérfana|inexistente/);
    }
  });
});

describe('#8 purga de descartes', () => {
  it('borra viejos y excedentes, conserva recientes', async () => {
    const ahora = Date.now();
    const dia = 24 * 60 * 60 * 1000;
    await db.descartes.bulkAdd([
      {
        tabla: 'ventas',
        registroId: 'viejo',
        ts: ahora - 100 * dia,
        origen: 'local',
        motivo: 'reemplazado',
        datos: {},
      },
      { tabla: 'ventas', registroId: 'nuevo1', ts: ahora - dia, origen: 'local', motivo: 'reemplazado', datos: {} },
      { tabla: 'ventas', registroId: 'nuevo2', ts: ahora, origen: 'local', motivo: 'reemplazado', datos: {} },
    ]);
    expect(await purgarDescartes(db, { ahora })).toBe(1);
    expect(await db.descartes.count()).toBe(2);
    expect(await purgarDescartes(db, { ahora, maxCantidad: 1 })).toBe(1);
    const quedan = await db.descartes.toArray();
    expect(quedan[0].registroId).toBe('nuevo2');
  });
});
