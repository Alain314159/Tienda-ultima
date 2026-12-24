/**
 * Matriz de migraciones Dexie v1–v16 → versión actual, con datos
 * sembrados en la forma de cada era y aserción contable
 * (tanda 3 de robustez 2026-12-23, zona leyes).
 *
 * tests/db-esquema.test.js ya clava el esquema literal de las 17
 * versiones y prueba saltos puntuales (v10→v11, v11→v12, v12→v13,
 * v13→v14, v16→v17). Lo que faltaba es la matriz completa CON DATOS:
 * sembrar una base tal cual la dejaba cada versión (sin campos
 * posteriores: venta sin metodoPago, fiado sin clienteId, gasto con
 * espejo sin movId…) y comprobar que al abrir con el código actual el
 * dinero sigue cuadrando igual que antes de migrar — conteos, caja de
 * pantalla, caja del libro, stock y deuda — salvo las tablas que una
 * versión borra a propósito (tgQueue en v11, devoluciones en v17).
 *
 * Infraestructura: ESQUEMAS_POR_VERSION ya está exportado y
 * TiendaProDB acepta nombre, así que la matriz no necesita nada nuevo.
 * 16 aperturas en fake-indexeddb: segundos.
 *
 * Comandos (integración en workflows: zona config):
 *   npx vitest run tests/leyes-migraciones.test.js
 */
import { describe, it, expect, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import Dexie from 'dexie';

import { ESQUEMAS_POR_VERSION, TiendaProDB, VERSION_RESPALDO } from '../src/db';
import { saldoCajaDe } from '../src/services/saldoCaja';
import { generarAsientos, balanzaDeComprobacion, CUENTAS } from '../src/services/libroDiario';
import { saldoPendienteDe } from '../src/stores/useFiadosStore';
import { stockLote } from '../src/stores/useLotesStore';
import { m } from '../src/utils/numero';

const VERSION_ACTUAL = VERSION_RESPALDO;
const abiertas = [];

async function borrarBase(nombre) {
  for (const instancia of abiertas.splice(0)) {
    try {
      instancia.close();
    } catch {
      // Ya cerrada: no pasa nada.
    }
  }
  await new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(nombre);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('deleteDatabase bloqueado: ' + nombre));
  });
}

afterEach(async () => {
  // Cada test borra su base al final; esto solo cierra lo que quede
  // abierto si una aserción cortó a mitad.
  for (const instancia of abiertas.splice(0)) {
    try {
      instancia.close();
    } catch {
      // Ya cerrada.
    }
  }
});

/**
 * Filas de la forma de la era `version`: solo tablas que existían
 * entonces y sin campos que nacieron después. El dinero cuadra con el
 * contrato de producción de cada época (espejos enlazados cuando el
 * enlace existía; en la era pre-movId el espejo del gasto va por
 * concepto «Gasto: …», que es el fallback que el libro reconoce).
 */
function filasDeEra(version) {
  const tablas = new Set(Object.keys(ESQUEMAS_POR_VERSION[version]).filter((t) => ESQUEMAS_POR_VERSION[version][t]));
  const filas = {};
  const poner = (tabla, fila) => {
    if (!tablas.has(tabla)) return;
    (filas[tabla] ||= []).push(fila);
  };

  poner('config', { key: 'cfg', value: { capitalInicial: 1000, nombreTienda: 'Tienda' } });
  poner('productos', { id: 'p1', nombre: 'Leche', precio: 25, costo: 10, archivado: false });
  poner('productos', { id: 'p2', nombre: 'Pan', precio: 12.5, costo: 6, archivado: false });
  // Compra + lote: entraron 20, se vendieron 7 (venta v1) y 2 de merma.
  poner('compras', {
    id: 'c1',
    fecha: '2026-01-01T10:00:00.000Z',
    productoId: 'p1',
    productoNombre: 'Leche',
    cantidad: 20,
    costo: 10,
    total: 200,
  });
  poner('lotes', {
    id: 'l1',
    productoId: 'p1',
    cantidadInicial: 20,
    cantidadVendida: 9,
    costo: 10,
    fecha: '2026-01-01T10:00:00.000Z',
    compraId: 'c1',
  });
  // Venta vieja sin metodoPago (= efectivo) y, desde que existe el
  // campo en la práctica, una fiada con su fiado (v13+).
  poner('ventas', {
    id: 'v1',
    fecha: '2026-01-02T10:00:00.000Z',
    total: 175,
    ganancia: 105,
    anulada: false,
    items: [
      {
        productoId: 'p1',
        cantidad: 7,
        precio: 25,
        costo: 70,
        lotesUsados: [{ loteId: 'l1', cantidad: 7, costo: 10 }],
      },
    ],
  });
  poner('ventas', {
    id: 'v-anulada',
    fecha: '2026-01-02T11:00:00.000Z',
    total: 50,
    ganancia: 20,
    anulada: true,
    items: [{ productoId: 'p2', cantidad: 4, precio: 12.5, costo: 24 }],
  });
  if (version >= 13) {
    poner('ventas', {
      id: 'v-fiada',
      fecha: '2026-01-03T10:00:00.000Z',
      total: 100,
      ganancia: 40,
      anulada: false,
      metodoPago: 'fiado',
      items: [{ productoId: 'p2', cantidad: 8, precio: 12.5, costo: 60 }],
    });
    // Fiado de su era: sin clienteId antes de la v14.
    const fiado = {
      id: 'f1',
      ventaId: 'v-fiada',
      cliente: 'María',
      total: 100,
      abonado: 40,
      saldoPendiente: 60,
      fechaVenta: '2026-01-03T10:00:00.000Z',
      fechaVencimiento: null,
      estado: 'pendiente',
      abonos: [{ id: 'ab1', fecha: '2026-01-04T10:00:00.000Z', monto: 40, movId: 'mc-abono' }],
    };
    if (version >= 14) fiado.clienteId = 'cli1';
    poner('fiados', fiado);
    poner('movCaja', {
      id: 'mc-abono',
      fecha: '2026-01-04T10:00:00.000Z',
      tipo: 'ingreso',
      monto: 40,
      concepto: 'Abono de fiado: María',
      metodoPago: 'efectivo',
    });
  }
  if (version >= 14) {
    poner('clientes', { id: 'cli1', nombre: 'María', creadoEn: 1767225600000 });
  }
  // Gasto (v2+) con su espejo de caja enlazado.
  poner('gastos', {
    id: 'g1',
    fecha: '2026-01-05T10:00:00.000Z',
    categoria: 'servicios',
    concepto: 'luz',
    monto: 30,
    metodoPago: 'efectivo',
    saleDeCaja: true,
    movId: 'mc-gasto',
  });
  if (version >= 2) {
    poner('movCaja', {
      id: 'mc-gasto',
      fecha: '2026-01-05T10:00:00.000Z',
      tipo: 'egreso',
      monto: 30,
      concepto: 'Gasto: luz',
      metodoPago: 'efectivo',
    });
  }
  // Ajuste de arqueo suelto y merma con costo.
  poner('movCaja', {
    id: 'mc-arqueo',
    fecha: '2026-01-06T10:00:00.000Z',
    tipo: 'ingreso',
    monto: 5,
    concepto: 'Ajuste de arqueo',
  });
  poner('ajustes', {
    id: 'aj1',
    fecha: '2026-01-06T11:00:00.000Z',
    productoId: 'p1',
    productoNombre: 'Leche',
    cantidad: -2,
    costoPerdida: 20,
    motivo: 'rotura',
    lotesUsados: [{ loteId: 'l1', cantidad: 2, costo: 10 }],
  });
  poner('capital', { id: 'ap1', fecha: '2026-01-07T10:00:00.000Z', monto: 300, nota: '' });
  poner('retiros', {
    id: 'r1',
    fecha: '2026-01-08T10:00:00.000Z',
    monto: 80,
    concepto: 'retiro',
    tipoRetiro: 'ganancia',
  });
  poner('socios', {
    id: 's1',
    nombre: 'Socio',
    porcentaje: 100,
    aporte: 200,
    fecha: '2026-01-01T09:00:00.000Z',
    activo: true,
  });
  // Tablas que una versión posterior borra a propósito.
  poner('tgQueue', { id: 'q1', estado: 'pendiente', ts: 1, motivo: 'auto' });
  poner('devoluciones', {
    id: 'd1',
    ventaId: 'v1',
    fecha: '2026-01-09T10:00:00.000Z',
    items: [],
    monto: 25,
    costoDevuelto: 10,
    motivo: 'Producto defectuoso',
    realizadoPor: 'jefe',
  });
  return filas;
}

/** Proyección contable de unas filas: lo que la migración no puede mover. */
function proyeccion(filas) {
  const datos = {
    capitalInicial: filas.config?.[0]?.value?.capitalInicial ?? 0,
    capital: filas.capital || [],
    socios: filas.socios || [],
    ventas: filas.ventas || [],
    compras: filas.compras || [],
    gastos: filas.gastos || [],
    retiros: filas.retiros || [],
    movCaja: filas.movCaja || [],
    ajustes: filas.ajustes || [],
    lotes: filas.lotes || [],
    fiados: filas.fiados || [],
  };
  const asientos = generarAsientos(datos);
  const balanza = balanzaDeComprobacion(asientos);
  return {
    caja: saldoCajaDe(datos),
    cajaLibro: balanza.find((f) => f.cuenta === CUENTAS.CAJA)?.saldo ?? 0,
    debe: m(balanza.reduce((s, f) => s + f.debe, 0)),
    haber: m(balanza.reduce((s, f) => s + f.haber, 0)),
    stock: m((filas.lotes || []).reduce((s, l) => s + stockLote(l), 0)),
    deuda: m((filas.fiados || []).reduce((s, f) => s + saldoPendienteDe(f), 0)),
    ventasVivas: m((filas.ventas || []).filter((v) => !v.anulada).reduce((s, v) => s + v.total, 0)),
    comprasVivas: m((filas.compras || []).filter((c) => !c.anulada).reduce((s, c) => s + c.total, 0)),
  };
}

describe(`matriz de migraciones v1–v${VERSION_ACTUAL - 1} → v${VERSION_ACTUAL} con datos de cada era`, () => {
  for (let version = 1; version < VERSION_ACTUAL; version++) {
    it(`una base v${version} sembrada abre en v${VERSION_ACTUAL} y el dinero cuadra igual que antes`, async () => {
      const nombre = `TiendaProDB-leyes-migracion-v${version}`;
      await borrarBase(nombre).catch(() => {});
      try {
        const filas = filasDeEra(version);
        const antes = proyeccion(filas);
        // La foto sembrada ya cuadra antes de migrar (si no, el test
        // estaría midiendo su propia semilla, no la migración).
        expect(antes.cajaLibro, `v${version}: caja del libro antes`).toBe(antes.caja);
        expect(antes.debe, `v${version}: debe = haber antes`).toBe(antes.haber);

        // 1. Base tal cual la dejaba esa versión. La v10 real heredaba
        // el store tgQueue de la v7–v9 (la v10 lo omitió del esquema
        // sin borrarlo): se siembra igual para probar el borrado v11.
        const vieja = new Dexie(nombre);
        abiertas.push(vieja);
        const esquemaViejo = { ...ESQUEMAS_POR_VERSION[version] };
        if (version === 10) esquemaViejo.tgQueue = 'id, estado, ts, motivo';
        vieja.version(version).stores(esquemaViejo);
        await vieja.open();
        expect(vieja.verno).toBe(version);
        for (const [tabla, filasTabla] of Object.entries(filas)) {
          if (version === 10 && tabla === 'tgQueue') {
            await vieja.table('tgQueue').bulkAdd([{ id: 'q1', estado: 'pendiente', ts: 1, motivo: 'auto' }]);
          } else {
            await vieja.table(tabla).bulkAdd(filasTabla);
          }
        }
        vieja.close();

        // 2. Abrir con el código actual: Dexie migra en orden.
        const nueva = new TiendaProDB(nombre);
        abiertas.push(nueva);
        await nueva.open();
        expect(nueva.verno).toBe(VERSION_ACTUAL);
        const stores = Array.from(nueva.backendDB().objectStoreNames);
        // Borradas a propósito en su versión: no resucitan.
        expect(stores).not.toContain('tgQueue');
        expect(stores).not.toContain('devoluciones');

        // 3. Conteos por tabla: todo lo sembrado sobrevive, salvo las
        // tablas borradas a propósito.
        const filasDespues = {};
        for (const tabla of Object.keys(ESQUEMAS_POR_VERSION[VERSION_ACTUAL])) {
          if (!ESQUEMAS_POR_VERSION[VERSION_ACTUAL][tabla]) continue;
          filasDespues[tabla] = await nueva.table(tabla).toArray();
          const sembradas = tabla === 'tgQueue' || tabla === 'devoluciones' ? 0 : (filas[tabla] || []).length;
          expect(filasDespues[tabla].length, `v${version}: conteo de ${tabla}`).toBe(sembradas);
        }

        // 4. Aserción contable: la proyección es idéntica antes y
        // después (caja, libro, stock, deuda, ventas/compras vivas).
        const despues = proyeccion(filasDespues);
        expect(despues, `v${version}: proyección contable tras migrar`).toEqual(antes);

        // 5. Las filas llegan intactas en lo que importa al dinero.
        const venta = filasDespues.ventas.find((v) => v.id === 'v1');
        expect(venta.total).toBe(175);
        expect(venta.metodoPago).toBeUndefined();
        if (version >= 13 && version < 14) {
          const fiado = filasDespues.fiados.find((f) => f.id === 'f1');
          expect(fiado.clienteId).toBeUndefined();
          expect(saldoPendienteDe(fiado)).toBe(60);
        }
        nueva.close();
      } finally {
        await borrarBase(nombre).catch(() => {});
      }
    });
  }
});
