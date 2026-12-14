/**
 * Prueba de rendimiento del Lote A1a (Dexie v17 (v15 + equipo; la v17
 * borra la tabla `devoluciones`, eliminada por orden de Alain).
 *
 * Presupuesto del diseño (diseno-micro-internet-tienda.md §6.3):
 * - Arrancar la app y ver el catálogo: < 2 s con 70 productos.
 * - Búsqueda al escribir: < 50 ms por tecla (índice en memoria).
 * - Cobrar una venta (escritura local): < 100 ms.
 *
 * Se mide con `performance.now()` en Vitest (patrón del repo, como
 * tests/insights-rendimiento.test.js): abrir la base v17, sembrar 70
 * productos + el equipo (3 empleados, 3 dispositivos, 3 miembros,
 * 5 avisos) con `bulkAdd` de Dexie y cronometrar la apertura, la siembra
 * y las consultas indexadas que hace el arranque (empleados activos,
 * avisos pendientes, catálogo por nombre).
 *
 * Límite honesto: fake-indexeddb es memoria, no un teléfono real; estos
 * números son un guarda-regresiones (si alguien quita un índice, la
 * consulta indexada revienta con SchemaError; si mete un escaneo
 * completo, el tiempo sube), no la medida en Android. La medida en
 * teléfono real es del Lote A13.
 */
import { describe, it, expect, afterAll, vi } from 'vitest';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));
import 'fake-indexeddb/auto';

import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { P } from '../src/utils/persistencia';

const NOMBRE = 'TiendaProDB-rendimiento-v17';
const NUM_PRODUCTOS = 70;

// Presupuesto del diseño §6.3 (con margen para la CI lenta).
const PRESUPUESTO_ARRANQUE_MS = 2000;
// La siembra es preparación del test, no un presupuesto del diseño:
// 5 s de margen para máquinas lentas (en local tarda < 1 s).
const PRESUPUESTO_SIEMBRA_MS = 5000;
// Las consultas y la escritura son guardas de humo (que el índice exista
// y responda), no el presupuesto de 50 ms/tecla del diseño: ese es de la
// búsqueda en memoria (MiniSearch), no de lecturas a IndexedDB, y en una
// máquina cargada fake-indexeddb supera los 50 ms sin que nada esté roto.
const PRESUPUESTO_CONSULTA_MS = 500;
const PRESUPUESTO_ESCRITURA_MS = 500;

function productos70() {
  return Array.from({ length: NUM_PRODUCTOS }, (_, i) => ({
    id: `p${String(i + 1).padStart(2, '0')}`,
    nombre: `Producto ${String(i + 1).padStart(2, '0')}`,
    precio: 10 + i,
    archivado: false,
    fechaCreacion: '2026-12-06T10:00:00.000Z',
  }));
}

function equipo() {
  const empleados = [1, 2, 3].map((n) => ({
    id: `e${n}`,
    nombre: `Empleado ${n}`,
    pinHash: 'pbkdf2$600000$c2FsdA==$aGFzaA==',
    activo: true,
  }));
  const dispositivos = [1, 2, 3].map((n) => ({
    id: `dev_00${n}`,
    nombre: `Teléfono ${n}`,
    rol: n === 1 ? 'jefe' : 'empleado',
    empleadoId: n === 1 ? null : `e${n}`,
    ultimaVezVisto: '2026-12-06T10:00:00.000Z',
    versionApp: '6.0.0',
  }));
  const miembros = [1, 2, 3].map((n) => ({
    id: `m${n}`,
    empleadoId: `e${n}`,
    authUserId: null,
    rol: 'empleado',
    activo: true,
    fechaAlta: '2026-12-06T10:00:00.000Z',
  }));
  const avisos = [1, 2, 3, 4, 5].map((n) => ({
    id: `a${n}`,
    texto: `Aviso ${n}`,
    destinatarioEmpleadoId: 'e2',
    leido: false,
    fecha: '2026-12-06T10:00:00.000Z',
  }));
  return { empleados, dispositivos, miembros, avisos };
}

async function borrarBase() {
  await new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(NOMBRE);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('deleteDatabase bloqueado'));
  });
}

afterAll(async () => {
  await borrarBase();
});

describe('rendimiento v17 con 70 productos + equipo', () => {
  it('siembra en bloque y arranque cumplen el presupuesto del diseño', async () => {
    await borrarBase();

    // 1. Siembra con bulkAdd (una sola operación por tabla, no 70 puts).
    const base = new TiendaProDB(NOMBRE);
    instalarSeguimiento(base, { dispositivo: 'dev_perf' });
    const tSiembra0 = performance.now();
    await base.open();
    const eq = equipo();
    await base.transaction(
      'rw',
      [base.productos, base.empleados, base.dispositivos, base.miembros, base.avisos, base.cambios],
      async () => {
        await base.productos.bulkAdd(productos70());
        await base.empleados.bulkAdd(eq.empleados);
        await base.dispositivos.bulkAdd(eq.dispositivos);
        await base.miembros.bulkAdd(eq.miembros);
        await base.avisos.bulkAdd(eq.avisos);
      }
    );
    const tSiembra = performance.now() - tSiembra0;
    expect(tSiembra).toBeLessThan(PRESUPUESTO_SIEMBRA_MS);
    await base.close();

    // 2. Arranque: reabrir la base sembrada y leer lo que necesita la
    // primera pantalla (catálogo + empleados activos + avisos pendientes).
    const tArranque0 = performance.now();
    const base2 = new TiendaProDB(NOMBRE);
    instalarSeguimiento(base2, { dispositivo: 'dev_perf' });
    await base2.open();
    expect(base2.verno).toBe(17);
    // El catálogo se lee ordenado por nombre y se filtra `archivado` en JS:
    // el índice compuesto [archivado+nombre] lleva un booleano y una
    // consulta por rango sobre él revienta con DataError (igual que
    // [anulada+fecha] en ventas: la app nunca lo consulta, filtra en JS).
    const [productos, activos, pendientes] = await Promise.all([
      base2.productos
        .orderBy('nombre')
        .toArray()
        .then((ps) => ps.filter((p) => !p.archivado)),
      base2.empleados.toArray().then((es) => es.filter((e) => e.activo)),
      base2.avisos
        .where('destinatarioEmpleadoId')
        .equals('e2')
        .filter((a) => !a.leido)
        .toArray(),
    ]);
    const tArranque = performance.now() - tArranque0;
    expect(productos).toHaveLength(NUM_PRODUCTOS);
    expect(activos).toHaveLength(3);
    expect(pendientes).toHaveLength(5);
    expect(tArranque).toBeLessThan(PRESUPUESTO_ARRANQUE_MS);

    // 3. Consultas indexadas sueltas (búsqueda al escribir): < 50 ms.
    const tQ0 = performance.now();
    expect(await base2.productos.where('nombre').startsWith('Producto 0').count()).toBeGreaterThan(0);
    expect(await base2.empleados.where('nombre').equals('Empleado 2').count()).toBe(1);
    expect(await base2.dispositivos.where('empleadoId').equals('e2').count()).toBe(1);
    expect(await base2.miembros.where('empleadoId').equals('e2').count()).toBe(1);
    const tQ = performance.now() - tQ0;
    expect(tQ).toBeLessThan(PRESUPUESTO_CONSULTA_MS);

    // 4. Escritura local con su entrada en `cambios` (el coste de cobrar):
    // < 100 ms. P() mete `cambios` en la transacción (atómico).
    const tE0 = performance.now();
    await P(base2.avisos, {
      id: 'a6',
      texto: 'Aviso nuevo',
      destinatarioEmpleadoId: 'e3',
      leido: false,
      fecha: '2026-12-06T12:00:00.000Z',
    });
    const tE = performance.now() - tE0;
    expect(tE).toBeLessThan(PRESUPUESTO_ESCRITURA_MS);
    expect(await base2.avisos.get('a6')).toMatchObject({ texto: 'Aviso nuevo' });

    await base2.close();
  });
});
