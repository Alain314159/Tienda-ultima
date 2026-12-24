/**
 * Recortes sin decisión QUITAR 1 y 2 (2026-12-22), comportamiento:
 *
 * QUITAR 1 — `pasivos` y `auditorias` fuera de sync/validación/respaldo
 * (2026-12-22), revertido para `pasivos` en la oleada calma
 * 2026-12-24 (cuentas por pagar a proveedores y gastos recurrentes):
 * - `pasivos` vuelve a viajar, validarse y respaldarse; `auditorias`
 *   sigue fuera: no viaja, su fila remota se ignora sin descarte y un
 *   respaldo que la traiga se importa sin restaurarla ni borrar la
 *   local.
 * - Un cursor de estado completo de otra versión (sin `v` o v2, con
 *   índices de otra lista) reinicia el estado completo en vez de
 *   saltarse tablas.
 *
 * QUITAR 2 — compartir precios sin confirmación intermedia (el arqueo
 * sin confirmación se prueba en reportes-ui, el gasto sin interruptor
 * en gastos-ui y el deudor sin botón en w5-simplicidad).
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { db, TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, obtenerEstadoCompleto, obtenerPaginaEstadoCompleto } from '../src/sync/motor';
import { validarFilaRemota } from '../src/sync/validacionRemota';
import { TABLAS_SINCRONIZABLES, viajaAhora } from '../src/sync/tipos';
import { datosDeStores } from '../src/stores/exportar';
import { validarEsquema } from '../src/stores/backup/validarEsquema';
import { tablasAusentes } from '../src/stores/importacion';
import { useBackupStore } from '../src/stores/useBackupStore';
import { useCompartir } from '../src/composables/useCompartir';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useUIStore } from '../src/stores/useUIStore';

const A = new TiendaProDB('RecortesSyncA');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_recortes' }) };

afterAll(async () => {
  await A.delete();
});

beforeEach(async () => {
  setActivePinia(createPinia());
  for (const t of [...TABLAS_SINCRONIZABLES, 'pasivos', 'auditorias']) await A.table(t).clear();
  await A.cambios.clear();
  await A.descartes.clear();
  await Promise.all([db.pasivos.clear(), db.auditorias.clear(), db.productos.clear(), db.ventas.clear()]);
});

describe('pasivos revive en sync y auditorias sigue fuera (oleada calma 2026-12-24)', () => {
  it('pasivos está en la lista sincronizable y viaja; auditorias no', () => {
    expect(TABLAS_SINCRONIZABLES).toContain('pasivos');
    expect(TABLAS_SINCRONIZABLES).not.toContain('auditorias');
    expect(viajaAhora('pasivos')).toBe(true);
    expect(viajaAhora('auditorias')).toBe(false);
  });

  it('las tablas Dexie se conservan (reversible)', () => {
    expect(db.pasivos).toBeTruthy();
    expect(db.auditorias).toBeTruthy();
  });

  it('el estado completo incluye pasivos y no auditorias', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Café', precio: 10 });
    await A.pasivos.put({ id: 'pas_1', fecha: '2026-10-01', acreedor: 'X', monto: 10, pagado: false });
    await A.auditorias.put({ id: 'aud_1', fechaInicio: '2026-10-02', estado: 'completada' });
    const completo = await obtenerEstadoCompleto(ctxA);
    expect(completo.map((f) => f.tabla)).toContain('productos');
    expect(completo.some((f) => f.tabla === 'pasivos')).toBe(true);
    expect(completo.some((f) => f.tabla === 'auditorias')).toBe(false);
  });

  it('validarFilaRemota acepta pasivos (con acreedor) y rechaza auditorias', () => {
    const fila = (tabla, datos) => ({
      tabla,
      id: 'x1',
      datos,
      borrado: false,
      ts: 1,
      dispositivo: 'dev_viejo',
    });
    expect(
      validarFilaRemota(fila('pasivos', { id: 'x1', fecha: '2026-10-01', acreedor: 'X', monto: 10, pagado: false }))
    ).toBeNull();
    expect(validarFilaRemota(fila('auditorias', { id: 'x1', fecha: '2026-10-01', monto: 10 }))).toBe(
      'tabla no sincronizable'
    );
  });

  it('una fila remota de pasivos se aplica y una de auditorias se ignora sin descarte', async () => {
    const res = await aplicarRemotas(
      ctxA,
      [
        {
          tabla: 'pasivos',
          id: 'pas_remoto',
          datos: { id: 'pas_remoto', fecha: '2026-10-01', acreedor: 'X', monto: 10, pagado: false },
          borrado: false,
          ts: Date.now(),
          dispositivo: 'dev_viejo',
        },
        {
          tabla: 'auditorias',
          id: 'aud_remota',
          datos: { id: 'aud_remota', fechaInicio: '2026-10-02', estado: 'completada' },
          borrado: false,
          ts: Date.now(),
          dispositivo: 'dev_viejo',
        },
      ],
      'nube'
    );
    expect(res.aplicados).toBe(1);
    expect(res.ignorados).toBe(1);
    expect(res.descartes).toBe(0);
    expect(await A.pasivos.count()).toBe(1);
    expect(await A.auditorias.count()).toBe(0);
  });

  it('un cursor guardado sin versión (índices viejos) reinicia el estado completo', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Café', precio: 10 });
    await A.fiados.put({
      id: 'f1',
      cliente: 'María',
      fechaVenta: '2026-10-01',
      total: 10,
      abonado: 0,
      saldoPendiente: 10,
      estado: 'pendiente',
      abonos: [],
    });
    // Cursor de otra versión (sin v o v2): su índice de tabla es de
    // otra lista y apuntaría a otra tabla, saltándose filas.
    const cursorViejo = { v: 2, tabla: 15, ultimoId: null, lapidas: false, ultimoCambioId: 0 };
    const pagina = await obtenerPaginaEstadoCompleto(ctxA, cursorViejo, 500);
    const tablas = pagina.filas.map((f) => f.tabla);
    expect(tablas).toContain('productos');
    expect(tablas).toContain('fiados');
  });
});

describe('pasivos revive en el respaldo y auditorias sigue fuera (oleada calma)', () => {
  it('el respaldo trae pasivos y no auditorias', async () => {
    await db.pasivos.put({ id: 'pas_1', fecha: '2026-10-01', acreedor: 'X', monto: 10, pagado: false });
    await db.auditorias.put({ id: 'aud_1', fechaInicio: '2026-10-02', estado: 'completada' });
    const snap = await datosDeStores();
    expect(snap.pasivos.map((x) => x.id)).toEqual(['pas_1']);
    expect('auditorias' in snap).toBe(false);
  });

  it('tablasAusentes no nombra pasivos (copia vieja los conserva) ni auditorias', () => {
    const ausentes = tablasAusentes({ productos: [], ventas: [] });
    expect(ausentes).not.toContain('pasivos');
    expect(ausentes).not.toContain('auditorias');
  });

  it('validarEsquema valida pasivos como el resto y solo avisa de auditorias', () => {
    const viejo = {
      productos: [{ id: 'p1', nombre: 'Café', precio: 10 }],
      ventas: [],
      pasivos: [{ id: 'pas_1', fecha: '2026-10-01', acreedor: 'X', monto: 10, pagado: false }],
      auditorias: 'no-es-un-array',
    };
    const v = validarEsquema(viejo);
    expect(v.ok).toBe(true);
    expect(v.avisos.join(' ')).toContain('"auditorias"');
    expect(v.avisos.join(' ')).toContain('ya no se restauran');
    const conBasura = validarEsquema({ ...viejo, pasivos: [{ sinId: true }] });
    expect(conBasura.ok).toBe(false);
  });

  it('importar restaura pasivos y conserva la auditoría local sin restaurar la del archivo', async () => {
    await db.pasivos.put({ id: 'pas_local', fecha: '2026-10-01', acreedor: 'Local', monto: 1, pagado: false });
    await db.auditorias.put({ id: 'aud_local', fechaInicio: '2026-10-02', estado: 'local' });
    const b = useBackupStore();
    await b.importarData({
      productos: [{ id: 'p1', nombre: 'Café', precio: 10 }],
      ventas: [],
      pasivos: [{ id: 'pas_viejo', fecha: '2026-09-01', acreedor: 'Viejo', monto: 99, pagado: false }],
      auditorias: [{ id: 'aud_vieja', fechaInicio: '2026-09-02', estado: 'vieja' }],
    });
    // Pasivos del archivo entró y sustituyó al local; auditorías no.
    expect((await db.pasivos.get('pas_viejo'))?.acreedor).toBe('Viejo');
    expect(await db.pasivos.get('pas_local')).toBeUndefined();
    expect(await db.auditorias.get('aud_vieja')).toBeUndefined();
    expect((await db.auditorias.get('aud_local'))?.estado).toBe('local');
    expect(await db.productos.get('p1')).toBeTruthy();
  });

  it('importar sin pasivos (copia vieja) los conserva y conserva auditorías locales', async () => {
    await db.pasivos.put({ id: 'pas_local', fecha: '2026-10-01', acreedor: 'Local', monto: 1, pagado: false });
    await db.auditorias.put({ id: 'aud_local', fechaInicio: '2026-10-02', estado: 'local' });
    const b = useBackupStore();
    await b.importarData({ productos: [{ id: 'p1', nombre: 'Café', precio: 10 }], ventas: [] });
    expect((await db.pasivos.get('pas_local'))?.acreedor).toBe('Local');
    expect((await db.auditorias.get('aud_local'))?.estado).toBe('local');
  });
});

describe('QUITAR 2: compartir precios sin confirmación intermedia', () => {
  it('compartirPrecios abre el compartir del sistema directamente', async () => {
    const share = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    try {
      await db.productos.put({ id: 'p1', nombre: 'Café', precio: 100, archivado: false });
      await useProductosStore().cargarProductos();
      const { compartirPrecios } = useCompartir();
      await compartirPrecios();
      expect(share).toHaveBeenCalledTimes(1);
      expect(share.mock.calls[0][0].text).toContain('Café');
      // Sin diálogo de confirmación de la app de por medio.
      expect(useUIStore().confirm.activo).toBe(false);
    } finally {
      delete navigator.share;
    }
  });
});
