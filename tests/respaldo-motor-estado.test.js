/**
 * Motor de respaldo (zona RESPALDO-MOTOR): estado para UI y retención.
 *
 * - Copia fuera: solo apaga el recordatorio la sync reciente o el export
 *   compartido; la copia local y el export a Documents no cuentan.
 * - Pendientes de revisión: cuarentena + descartes sin doble conteo.
 * - Retención por niveles hoy/ayer/semana/mes en vez de 30 seguidas.
 * - Guarda anti-vacío mirando el campo real (`cfg.nombre`).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import {
  estadoCopiaFueraDe,
  leerEstadoCopiaFuera,
  registrarExportCompartido,
  CLAVE_ULTIMA_SYNC_NUBE,
} from '../src/services/copiaFuera';
import { leerEstadoPendientesRevision } from '../src/sync/estadoRevision';
import { CLAVE_CUARENTENA } from '../src/sync/cuarentenaNube';
import { seleccionarRetencion, fechaDeBackup } from '../src/services/backupFolder';
import { snapshotVacioPeligroso, tiendaConfigurada } from '../src/services/respaldoVacio';
import { useBackupStore } from '../src/stores/useBackupStore';
import { useNubeStore } from '../src/stores/useNubeStore';

const AHORA = new Date('2026-12-22T12:00:00').getTime();
const haceDias = (d) => new Date(AHORA - d * 86400000).toISOString();

beforeEach(async () => {
  setActivePinia(createPinia());
  await Promise.all([db.config.clear(), db.descartes.clear(), db.syncMeta.clear()]);
});

describe('copia fuera: estado puro', () => {
  it('sin sync ni export compartido: nunca hubo copia fuera y el recordatorio vence', () => {
    const e = estadoCopiaFueraDe(null, null, { ahora: AHORA });
    expect(e.ultimaCopiaFuera).toBeNull();
    expect(e.via).toBeNull();
    expect(e.diasSinCopiaFuera).toBeNull();
    expect(e.recordatorioVencido).toBe(true);
  });

  it('sync reciente apaga el recordatorio; sync vieja no', () => {
    const reciente = estadoCopiaFueraDe(haceDias(2), null, { ahora: AHORA });
    expect(reciente.via).toBe('sync');
    expect(reciente.diasSinCopiaFuera).toBe(2);
    expect(reciente.recordatorioVencido).toBe(false);

    const vieja = estadoCopiaFueraDe(haceDias(8), null, { ahora: AHORA });
    expect(vieja.recordatorioVencido).toBe(true);
    // Con umbral 7, el día 7 aún no vence; vence el 8 (criterio histórico).
    expect(estadoCopiaFueraDe(haceDias(7), null, { ahora: AHORA }).recordatorioVencido).toBe(false);
  });

  it('export compartido reciente también apaga; gana la vía más reciente', () => {
    const e = estadoCopiaFueraDe(haceDias(20), haceDias(1), { ahora: AHORA });
    expect(e.via).toBe('export-compartido');
    expect(e.ultimaCopiaFuera).toBe(haceDias(1));
    expect(e.recordatorioVencido).toBe(false);

    const alReves = estadoCopiaFueraDe(haceDias(1), haceDias(20), { ahora: AHORA });
    expect(alReves.via).toBe('sync');
  });

  it('fechas inválidas se ignoran en vez de contar como copia', () => {
    const e = estadoCopiaFueraDe('no-es-fecha', '', { ahora: AHORA });
    expect(e.ultimaCopiaFuera).toBeNull();
    expect(e.recordatorioVencido).toBe(true);
  });
});

describe('copia fuera: persistencia y gancho para la zona UI', () => {
  it('la copia local y el export a Documents NO cuentan como copia fuera', async () => {
    await db.config.put({ key: 'backupAuto', value: { version: 17 }, fecha: new Date().toISOString() });
    await db.config.put({ key: 'cfg', value: { nombre: 'Mi Tienda', ultimoExport: new Date().toISOString() } });
    const e = await leerEstadoCopiaFuera();
    expect(e.ultimaCopiaFuera).toBeNull();
    expect(e.recordatorioVencido).toBe(true);
  });

  it('registrarExportCompartido deja la marca y el store la expone', async () => {
    const store = useBackupStore();
    expect((await store.actualizarEstadoCopiaFuera()).ultimaCopiaFuera).toBeNull();
    const estado = await store.registrarExportCompartido();
    expect(estado.via).toBe('export-compartido');
    expect(estado.recordatorioVencido).toBe(false);
    expect(store.estadoCopiaFuera.via).toBe('export-compartido');
  });

  it('la sync persistida por el store de nube cuenta como copia fuera', async () => {
    await db.config.put({ key: CLAVE_ULTIMA_SYNC_NUBE, value: new Date().toISOString() });
    const e = await leerEstadoCopiaFuera();
    expect(e.via).toBe('sync');
    expect(e.recordatorioVencido).toBe(false);
    await registrarExportCompartido(haceDias(30));
    // La sync sigue siendo la más reciente: registrar un compartido viejo
    // no retrasa la última copia fuera.
    expect((await leerEstadoCopiaFuera()).via).toBe('sync');
  });
});

describe('pendientes de revisión (badge)', () => {
  it('sin cuarentena ni descartes: total 0, sin badge', async () => {
    const e = await leerEstadoPendientesRevision();
    expect(e.totalParaBadge).toBe(0);
  });

  it('cuenta cuarentena y descartes sin doble conteo del rechazado', async () => {
    await db.syncMeta.put({
      clave: CLAVE_CUARENTENA,
      value: {
        'fiados\u0000f1': {
          tabla: 'fiados',
          id: 'f1',
          motivo: 'inválido',
          intentos: 3,
          ts: 1,
          dispositivo: 'd',
          desde: 1,
        },
        'ventas\u0000v1': {
          tabla: 'ventas',
          id: 'v1',
          motivo: 'inválido',
          intentos: 1,
          ts: 2,
          dispositivo: 'd',
          desde: 2,
        },
        rota: { tabla: 42 },
      },
    });
    await db.descartes.bulkAdd([
      { tabla: 'ventas', registroId: 'v9', ts: 1, origen: 'nube', motivo: 'reemplazado', datos: {} },
      { tabla: 'productos', registroId: 'p9', ts: 2, origen: 'nube', motivo: 'remoto-invalido', datos: {} },
      { tabla: 'clientes', registroId: 'c9', ts: 3, origen: 'nube', motivo: 'fusionado-cliente', datos: {} },
      // Rastro de la fila en cuarentena: no suma aparte.
      { tabla: 'fiados', registroId: 'f1', ts: 4, origen: 'nube', motivo: 'rechazado-servidor', datos: {} },
    ]);
    const e = await leerEstadoPendientesRevision();
    expect(e.cuarentena).toBe(2);
    expect(e.descartesRestaurables).toBe(1);
    expect(e.descartesInvalidos).toBe(1);
    expect(e.descartesFusionados).toBe(1);
    expect(e.descartesRechazadosServidor).toBe(1);
    expect(e.totalParaBadge).toBe(5);

    const nube = useNubeStore();
    await nube.actualizarPendientesRevision();
    expect(nube.pendientesRevision.totalParaBadge).toBe(5);
  });
});

describe('retención por niveles', () => {
  const nombre = (fecha, hora = '100000') => `backup-${fecha}-${hora}.json.gz`;
  const archivo = (fecha, hora) => ({ name: nombre(fecha, hora) });

  it('fechaDeBackup lee nombres con y sin segundos', () => {
    expect(fechaDeBackup({ name: 'backup-2026-12-22-101530.json.gz' }).getHours()).toBe(10);
    expect(fechaDeBackup({ name: 'backup-2026-12-22-1015.json.gz' }).getMinutes()).toBe(15);
    expect(fechaDeBackup({ name: 'mi-copia.json.gz' })).toBeNull();
    expect(fechaDeBackup({ name: 'x.json.gz', fecha: '2026-12-01T10:00:00.000Z' })).toBeInstanceOf(Date);
  });

  it('30 copias de hoy no expulsan la de la semana ni la del mes', () => {
    const archivos = [];
    for (let i = 0; i < 30; i++) archivos.push(archivo('2026-12-22', '10' + String(i).padStart(2, '0') + '00'));
    archivos.push(archivo('2026-12-21')); // ayer
    archivos.push(archivo('2026-12-15')); // hace una semana
    archivos.push(archivo('2026-11-22')); // hace un mes
    const { conservar, borrar } = seleccionarRetencion(archivos, 30);
    expect(conservar).toContain(nombre('2026-12-21'));
    expect(conservar).toContain(nombre('2026-12-15'));
    expect(conservar).toContain(nombre('2026-11-22'));
    // De hoy solo quedan las 5 más recientes.
    expect(conservar.filter((n) => n.includes('2026-12-22'))).toHaveLength(5);
    expect(borrar.length).toBe(archivos.length - conservar.length);
  });

  it('una por día la última semana, una por semana y una por mes', () => {
    const archivos = [
      archivo('2026-12-22'),
      archivo('2026-12-21', '090000'),
      archivo('2026-12-21', '180000'), // ayer: caben 2
      archivo('2026-12-20', '090000'),
      archivo('2026-12-20', '180000'), // anteayer: solo la última
      archivo('2026-12-10', '090000'),
      archivo('2026-12-11', '090000'), // misma semana que el 10: solo la última
      archivo('2026-10-05'),
      archivo('2026-10-20'), // mismo mes: solo la última
      archivo('2025-01-15'), // más de 12 meses: fuera
    ];
    const { conservar, borrar } = seleccionarRetencion(archivos, 30);
    expect(conservar).toContain(nombre('2026-12-21', '090000'));
    expect(conservar).toContain(nombre('2026-12-20', '180000'));
    expect(borrar).toContain(nombre('2026-12-20', '090000'));
    expect(conservar).toContain(nombre('2026-12-11', '090000'));
    expect(borrar).toContain(nombre('2026-12-10', '090000'));
    expect(conservar).toContain(nombre('2026-10-20'));
    expect(borrar).toContain(nombre('2026-10-05'));
    expect(borrar).toContain(nombre('2025-01-15'));
  });

  it('sin fecha reconocible se conserva, salvo presión del tope', () => {
    const archivos = [archivo('2026-12-22'), { name: 'copia-manual.json.gz' }];
    expect(seleccionarRetencion(archivos, 30).conservar).toContain('copia-manual.json.gz');
    const conTope = seleccionarRetencion(archivos, 1);
    expect(conTope.conservar).toEqual([nombre('2026-12-22')]);
    expect(conTope.borrar).toEqual(['copia-manual.json.gz']);
  });

  it('la copia más reciente siempre se conserva', () => {
    const archivos = [archivo('2020-01-01'), archivo('2020-01-02')];
    const { conservar } = seleccionarRetencion(archivos, 30);
    expect(conservar).toContain(nombre('2020-01-02'));
  });
});

describe('guarda anti-vacío: campo real', () => {
  const vacio = (cfg) => ({ cfg, productos: [], ventas: [], compras: [] });

  it('cfg.nombre (real) dispara la guarda aunque el legacy esté vacío', () => {
    expect(tiendaConfigurada({ nombre: 'Mi Tienda', nombreTienda: '' })).toBe(true);
    expect(snapshotVacioPeligroso(vacio({ nombre: 'Mi Tienda', nombreTienda: '' }))).toBe(true);
  });

  it('sin nombre real ni legacy no hay tienda configurada', () => {
    expect(tiendaConfigurada({ nombre: '', nombreTienda: '' })).toBe(false);
    expect(tiendaConfigurada({})).toBe(false);
    expect(tiendaConfigurada(null)).toBe(false);
    expect(snapshotVacioPeligroso(vacio({}))).toBe(false);
  });

  it('con datos no hay peligro aunque haya nombre', () => {
    const conDatos = { cfg: { nombre: 'Mi Tienda' }, productos: [{ id: 'p1' }] };
    expect(snapshotVacioPeligroso(conDatos)).toBe(false);
  });
});
