/**
 * Recortes sin decisión QUITAR 1 y 2 (2026-12-22), comportamiento:
 *
 * QUITAR 1 — `pasivos` y `auditorias` fuera de sync/validación/respaldo:
 * - No viajan (estado completo sin ellas), no se validan como filas
 *   remotas y una fila remota vieja de esas tablas se ignora sin
 *   aplicarse ni generar descarte.
 * - El respaldo nuevo no trae las claves; un respaldo viejo que las
 *   traiga (incluso con basura) se importa sin romper: se ignoran con
 *   aviso, no se restauran y las filas locales preexistentes de esas
 *   tablas NO se borran (ni al importar un respaldo nuevo sin claves).
 * - Las tablas Dexie se conservan (reversible si se decide conteo).
 * - Un cursor de estado completo guardado por la versión anterior
 *   (sin `v`, índices de la lista con pasivos/auditorias) reinicia el
 *   estado completo en vez de saltarse tablas.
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

describe('QUITAR 1: pasivos/auditorias fuera de sync', () => {
  it('no están en la lista sincronizable ni viajan ahora', () => {
    expect(TABLAS_SINCRONIZABLES).not.toContain('pasivos');
    expect(TABLAS_SINCRONIZABLES).not.toContain('auditorias');
    expect(viajaAhora('pasivos')).toBe(false);
    expect(viajaAhora('auditorias')).toBe(false);
  });

  it('las tablas Dexie se conservan (reversible)', () => {
    expect(db.pasivos).toBeTruthy();
    expect(db.auditorias).toBeTruthy();
  });

  it('el estado completo no las incluye aunque haya filas locales', async () => {
    await A.productos.put({ id: 'p1', nombre: 'Café', precio: 10 });
    await A.pasivos.put({ id: 'pas_1', fecha: '2026-10-01', acreedor: 'X', monto: 10, pagado: false });
    await A.auditorias.put({ id: 'aud_1', fechaInicio: '2026-10-02', estado: 'completada' });
    const completo = await obtenerEstadoCompleto(ctxA);
    expect(completo.map((f) => f.tabla)).toContain('productos');
    expect(completo.some((f) => f.tabla === 'pasivos' || f.tabla === 'auditorias')).toBe(false);
  });

  it('validarFilaRemota las rechaza como no sincronizables', () => {
    const fila = (tabla) => ({
      tabla,
      id: 'x1',
      datos: { id: 'x1', fecha: '2026-10-01', monto: 10 },
      borrado: false,
      ts: 1,
      dispositivo: 'dev_viejo',
    });
    expect(validarFilaRemota(fila('pasivos'))).toBe('tabla no sincronizable');
    expect(validarFilaRemota(fila('auditorias'))).toBe('tabla no sincronizable');
  });

  it('una fila remota vieja de pasivos/auditorias se ignora sin aplicarse ni descartarse', async () => {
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
    expect(res.aplicados).toBe(0);
    expect(res.ignorados).toBe(2);
    expect(res.descartes).toBe(0);
    expect(await A.pasivos.count()).toBe(0);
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
    // Cursor como lo guardaba la versión anterior: índice 15 era
    // `turnos` en la lista con pasivos/auditorias; en la lista nueva
    // apuntaría a otra tabla y se saltaría fiados/clientes.
    const cursorViejo = { tabla: 15, ultimoId: null, lapidas: false, ultimoCambioId: 0 };
    const pagina = await obtenerPaginaEstadoCompleto(ctxA, cursorViejo, 500);
    const tablas = pagina.filas.map((f) => f.tabla);
    expect(tablas).toContain('productos');
    expect(tablas).toContain('fiados');
  });
});

describe('QUITAR 1: pasivos/auditorias fuera del respaldo', () => {
  it('el respaldo nuevo no trae las claves aunque haya filas locales', async () => {
    await db.pasivos.put({ id: 'pas_1', fecha: '2026-10-01', acreedor: 'X', monto: 10, pagado: false });
    await db.auditorias.put({ id: 'aud_1', fechaInicio: '2026-10-02', estado: 'completada' });
    const snap = await datosDeStores();
    expect('pasivos' in snap).toBe(false);
    expect('auditorias' in snap).toBe(false);
  });

  it('tablasAusentes ya no las nombra (importar sin ellas no borra nada)', () => {
    const ausentes = tablasAusentes({ productos: [], ventas: [] });
    expect(ausentes).not.toContain('pasivos');
    expect(ausentes).not.toContain('auditorias');
  });

  it('validarEsquema acepta un respaldo viejo que las trae, con aviso, incluso con basura', () => {
    const viejo = {
      productos: [{ id: 'p1', nombre: 'Café', precio: 10 }],
      ventas: [],
      pasivos: [{ sinId: true }, { id: 'pas_1', fecha: 'basura', monto: -5 }],
      auditorias: 'no-es-un-array',
    };
    const v = validarEsquema(viejo);
    expect(v.ok).toBe(true);
    expect(v.avisos.join(' ')).toContain('"pasivos"');
    expect(v.avisos.join(' ')).toContain('ya no se restauran');
  });

  it('importar un respaldo viejo no rompe, no restaura esas filas y conserva las locales', async () => {
    await db.pasivos.put({ id: 'pas_local', fecha: '2026-10-01', acreedor: 'Local', monto: 1, pagado: false });
    await db.auditorias.put({ id: 'aud_local', fechaInicio: '2026-10-02', estado: 'local' });
    const b = useBackupStore();
    await b.importarData({
      productos: [{ id: 'p1', nombre: 'Café', precio: 10 }],
      ventas: [],
      pasivos: [{ id: 'pas_viejo', fecha: '2026-09-01', acreedor: 'Viejo', monto: 99, pagado: false }],
      auditorias: [{ id: 'aud_vieja', fechaInicio: '2026-09-02', estado: 'vieja' }],
    });
    // Lo del respaldo viejo no entró; lo local sigue intacto.
    expect(await db.pasivos.get('pas_viejo')).toBeUndefined();
    expect((await db.pasivos.get('pas_local'))?.acreedor).toBe('Local');
    expect(await db.auditorias.get('aud_vieja')).toBeUndefined();
    expect((await db.auditorias.get('aud_local'))?.estado).toBe('local');
    expect(await db.productos.get('p1')).toBeTruthy();
  });

  it('importar un respaldo nuevo sin las claves tampoco borra las filas locales', async () => {
    await db.pasivos.put({ id: 'pas_local', fecha: '2026-10-01', acreedor: 'Local', monto: 1, pagado: false });
    const b = useBackupStore();
    await b.importarData({ productos: [{ id: 'p1', nombre: 'Café', precio: 10 }], ventas: [] });
    expect((await db.pasivos.get('pas_local'))?.acreedor).toBe('Local');
  });
});

describe('QUITAR 2: compartir precios sin confirmación intermedia', () => {
  it('compartirPrecios abre el compartir del sistema directamente', async () => {
    const share = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    try {
      useProductosStore().productos = [{ id: 'p1', nombre: 'Café', precio: 100, archivado: false }];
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
