/**
 * Tests del store de backup: validarEsquema / importarData (la vía de
 * supervivencia de datos de la app) y cargarCfg (persistencia de config).
 *
 * Regresiones cubiertas:
 * - Raíz array de un respaldo escapaba del typeof 'object' (error confuso).
 * - cfg.value se REEMPLAZABA (spread) tras capturar la referencia →
 *   referencias huérfanas (App.vue, storeToRefs) y pérdida de cambios.
 * - Valor corrupto de cfg en BD (string/array) contaminaba el objeto vivo.
 * - Import inválido NO debe borrar los datos existentes.
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { useBackupStore } from '../src/stores/useBackupStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { db } from '../src/db';
import { guardarIntencion, leerIntencion, claveIntencion } from '../src/services/diarioIntencion';

beforeEach(() => {
  setActivePinia(createPinia());
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('validarEsquema', () => {
  it('rechaza raíz null o primitiva', () => {
    const b = useBackupStore();
    for (const mala of [null, undefined, 42, 'texto', true]) {
      const r = b.validarEsquema(mala);
      expect(r.ok).toBe(false);
      expect(r.errores[0]).toContain('no es un objeto valido');
    }
  });

  it('rechaza un array como raíz (regresión: typeof array === "object")', () => {
    const b = useBackupStore();
    const r = b.validarEsquema([{ id: 'x' }]);
    expect(r.ok).toBe(false);
    expect(r.errores).toContain('El archivo no es un objeto valido');
  });

  it('rechaza si faltan productos y ventas (no parece un respaldo)', () => {
    const b = useBackupStore();
    const r = b.validarEsquema({ compras: [{ id: 'c1' }] });
    expect(r.ok).toBe(false);
    expect(r.errores.join(' ')).toContain('Falta productos y ventas');
  });

  it('rechaza cfg que no es un objeto plano', () => {
    const b = useBackupStore();
    for (const cfgMala of ['x', 7, [{ a: 1 }]]) {
      const r = b.validarEsquema({ productos: [{ id: 'p1', nombre: 'X', precio: 10 }], cfg: cfgMala });
      expect(r.ok).toBe(false);
      expect(r.errores.join(' ')).toContain('"cfg" no es un objeto');
    }
    // cfg ausente o objeto válido: sin ese error
    expect(b.validarEsquema({ productos: [{ id: 'p1', nombre: 'X', precio: 10 }] }).ok).toBe(true);
    expect(b.validarEsquema({ productos: [], cfg: { nombre: 'X' } }).ok).toBe(true);
  });

  it('rechaza tablas que no son array e items sin id', () => {
    const b = useBackupStore();
    const r = b.validarEsquema({ productos: 'no-array', ventas: [{ total: 5 }] });
    expect(r.ok).toBe(false);
    expect(r.errores.join(' ')).toContain('"productos" no es un array');
    expect(r.errores.join(' ')).toContain('item(s) sin id');
  });

  it('rechaza respaldos mayores a 50MB', () => {
    const b = useBackupStore();
    const r = b.validarEsquema({
      productos: [{ id: 'p1', nota: 'a'.repeat(51 * 1024 * 1024) }],
    });
    expect(r.ok).toBe(false);
    expect(r.errores.join(' ')).toContain('demasiado grande');
  });

  it('acepta un respaldo mínimo válido y avisa versiones antiguas', () => {
    const b = useBackupStore();
    const ok = b.validarEsquema({ productos: [{ id: 'p1', nombre: 'X', precio: 10 }], version: 9 });
    expect(ok.ok).toBe(true);
    expect(ok.errores).toHaveLength(0);

    const viejo = b.validarEsquema({ productos: [{ id: 'p1', nombre: 'X', precio: 10 }], version: 4 });
    expect(viejo.ok).toBe(true);
    expect(viejo.avisos.join(' ')).toContain('version antigua');
  });
});

describe('importarData', () => {
  it('restaura datos válidos y recarga los stores', async () => {
    const b = useBackupStore();
    await b.importarData({
      productos: [{ id: 'p_1', nombre: 'Café', precio: 25 }],
      ventas: [
        {
          id: 'v_1',
          fecha: new Date().toISOString(),
          items: [{ productoId: 'p_1', nombre: 'Café', cantidad: 1, precio: 25, costo: 10, ganancia: 15 }],
          total: 25,
          ganancia: 15,
        },
      ],
    });
    const productos = useProductosStore();
    expect(await db.productos.get('p_1')).toBeTruthy();
    expect(productos.productos.some((p) => p.id === 'p_1')).toBe(true);
  });

  it('avisa al shell de que los datos ya están (apaga el aviso de pérdida)', async () => {
    // (a) 2026-12-09: el detector de pérdida solo corre al arrancar; si
    // el aviso ya estaba visible, la importación lo dejaba obsoleto.
    const eventos = [];
    const espia = vi.spyOn(window, 'dispatchEvent').mockImplementation((e) => {
      eventos.push(e.type);
      return true;
    });
    try {
      const b = useBackupStore();
      await b.importarData({
        productos: [{ id: 'p_1', nombre: 'Café', precio: 25 }],
        ventas: [],
      });
      expect(eventos).toContain('datos:restaurados');
    } finally {
      espia.mockRestore();
    }
  });

  it('una importación fallida NO avisa de datos restaurados', async () => {
    const eventos = [];
    const espia = vi.spyOn(window, 'dispatchEvent').mockImplementation((e) => {
      eventos.push(e.type);
      return true;
    });
    try {
      const b = useBackupStore();
      await expect(b.importarData({ compras: 'basura' })).rejects.toThrow('Datos invalidos');
      expect(eventos).not.toContain('datos:restaurados');
    } finally {
      espia.mockRestore();
    }
  });

  it('aplica la cfg del respaldo SIN romper la referencia capturada (regresión huérfana)', async () => {
    const configStore = useConfigStore();
    const cfgViva = configStore.cfg; // referencia capturada como hace App.vue/storeToRefs
    const b = useBackupStore();
    await b.importarData({
      productos: [{ id: 'p_1', nombre: 'X', precio: 10 }],
      cfg: { nombre: 'Tienda Del Sol', tema: 'dark' },
    });
    expect(configStore.cfg.nombre).toBe('Tienda Del Sol');
    expect(configStore.cfg.tema).toBe('dark');
    // La MISMA identidad: si el store reemplazó el objeto, esta referencia
    // quedó huérfana y los cambios posteriores no se persistirían.
    expect(cfgViva).toBe(configStore.cfg);
    // Un cambio a través de la referencia capturada debe verse en el store
    cfgViva.tema = 'light';
    expect(configStore.cfg.tema).toBe('light');
  });

  it('datos inválidos → error y NO borra los datos existentes', async () => {
    // Sembrar un producto real
    await db.productos.put({ id: 'p_real', nombre: 'Leche', precio: 10 });
    const b = useBackupStore();
    await expect(b.importarData({ compras: 'basura' })).rejects.toThrow('Datos invalidos');
    // El dato original sigue intacto
    expect(await db.productos.get('p_real')).toBeTruthy();
  });

  it('rollback automático si la transacción falla a mitad', async () => {
    await db.productos.put({ id: 'p_real', nombre: 'Leche', precio: 10 });
    const b = useBackupStore();
    // OJO: importarData usa db.table(t), que es una instancia DISTINTA a
    // db.productos (dos wrappers del mismo IDB). Espiar la que se usa.
    const spy = vi.spyOn(db.table('productos'), 'bulkPut').mockRejectedValueOnce(new Error('boom'));
    // items: [] — desde la auditoría red-team, validarEsquema exige que toda
    // venta traiga items como array (una venta sin items reventaba el render);
    // ronda 3: también nombre en productos y fecha en ventas (datos hostiles)
    await expect(
      b.importarData({
        productos: [{ id: 'p_nuevo', nombre: 'Nuevo', precio: 10 }],
        ventas: [
          {
            id: 'v_1',
            fecha: new Date().toISOString(),
            items: [{ nombre: 'Nuevo', precio: 10, cantidad: 1, costo: 5 }],
            total: 10,
            ganancia: 5,
          },
        ],
      })
    ).rejects.toThrow('Tus datos quedaron como estaban');
    expect(spy).toHaveBeenCalled();
    // El snapshot pre-import se restauró: el producto original sigue y el nuevo no entró
    expect(await db.productos.get('p_real')).toBeTruthy();
    expect(await db.productos.get('p_nuevo')).toBeFalsy();
  });

  it('diario de intención: se purga tras importar bien y se conserva si hay rollback', async () => {
    const sembrarIntenciones = () => {
      guardarIntencion(claveIntencion('gasto'), {
        tipo: 'gasto',
        id: 'g_viejo',
        huella: '[]',
        ts: Date.now(),
        resumen: 'el gasto viejo',
      });
      guardarIntencion(claveIntencion('venta'), {
        tipo: 'venta',
        id: 'v_vieja',
        huella: '[]',
        ts: Date.now(),
        resumen: 'la venta vieja',
      });
    };
    const b = useBackupStore();

    // Rollback: los datos quedan como estaban, el diario también.
    sembrarIntenciones();
    await db.productos.put({ id: 'p_real', nombre: 'Leche', precio: 10 });
    vi.spyOn(db.table('productos'), 'bulkPut').mockRejectedValueOnce(new Error('boom'));
    await expect(
      b.importarData({ productos: [{ id: 'p_nuevo', nombre: 'Nuevo', precio: 10 }], ventas: [] })
    ).rejects.toThrow('Tus datos quedaron como estaban');
    expect(leerIntencion(claveIntencion('gasto'))?.id).toBe('g_viejo');
    expect(leerIntencion(claveIntencion('venta'))?.id).toBe('v_vieja');

    // Importación exitosa: otra tienda, otro diario.
    await b.importarData({ productos: [{ id: 'p_nuevo', nombre: 'Nuevo', precio: 10 }], ventas: [] });
    expect(leerIntencion(claveIntencion('gasto'))).toBeNull();
    expect(leerIntencion(claveIntencion('venta'))).toBeNull();
  });
});

describe('importarData: pasivos revive en el respaldo y auditorías sigue fuera (oleada calma 2026-12-24)', () => {
  it('datosDeStores incluye pasivos y un respaldo que los trae los restaura; auditorías se ignora', async () => {
    const b = useBackupStore();
    // Sembrar directamente en Dexie (pasivos revive con store propio; auditorías sigue dormida)
    await db.pasivos.put({
      id: 'pas_1',
      fecha: '2026-10-01T12:00:00.000Z',
      acreedor: 'Suplidor X',
      monto: 5000,
      pagado: false,
      vencimiento: '2026-11-01',
    });
    await db.auditorias.put({ id: 'aud_1', fechaInicio: '2026-10-02T09:00:00.000Z', estado: 'completada' });
    await db.productos.put({ id: 'p_1', nombre: 'Café', precio: 10 });

    const { datosDeStores } = await import('../src/stores/exportar');
    const snap = await datosDeStores();
    expect(snap.pasivos.map((p) => p.id)).toEqual(['pas_1']);
    expect('auditorias' in snap).toBe(false);
    // Los asientos NO se exportan: se reconstruyen desde las tablas de origen
    expect(snap.asientos).toEqual([]);

    // Respaldo con pasivos: se restauran como el resto de tablas (la
    // fila vieja sin tipo pasa la frontera). Auditorías se sigue
    // ignorando y la local se conserva intacta.
    await b.importarData({
      ...snap,
      pasivos: [{ id: 'pas_viejo', fecha: '2026-09-01', acreedor: 'Viejo', monto: 1, pagado: false }],
      auditorias: [{ id: 'aud_vieja', fechaInicio: '2026-09-02', estado: 'vieja' }],
    });
    expect((await db.pasivos.get('pas_viejo'))?.acreedor).toBe('Viejo');
    expect(await db.pasivos.get('pas_1')).toBeUndefined();
    expect(await db.auditorias.get('aud_vieja')).toBeUndefined();
    expect((await db.auditorias.get('aud_1'))?.estado).toBe('completada');
    expect(await db.productos.get('p_1')).toBeTruthy();
  });

  it('un respaldo sin pasivos (copia vieja) no los nombra como borrados y al importar los conserva', async () => {
    await db.pasivos.put({
      id: 'pas_local',
      fecha: '2026-10-01T12:00:00.000Z',
      acreedor: 'Local',
      monto: 10,
      pagado: false,
    });
    const { tablasAusentes } = await import('../src/stores/importacion');
    expect(tablasAusentes({ productos: [], ventas: [] })).not.toContain('pasivos');
    const b = useBackupStore();
    await b.importarData({ productos: [{ id: 'p_1', nombre: 'X', precio: 10 }], ventas: [] });
    expect((await db.pasivos.get('pas_local'))?.acreedor).toBe('Local');
  });
});

describe('cargarCfg', () => {
  it('mezcla la cfg guardada sobre los defaults sin perder claves', async () => {
    const configStore = useConfigStore();
    await db.config.put({ key: 'cfg', value: { nombre: 'La Bodega', umbralBackupDias: 3 } });
    await configStore.cargarCfg();
    expect(configStore.cfg.nombre).toBe('La Bodega');
    expect(configStore.cfg.umbralBackupDias).toBe(3);
    // Defaults intactos para claves no guardadas
    expect(configStore.cfg.stockMinDefault).toBe(5);
    expect(configStore.cfg.mostrarSplash).toBe(true);
  });

  it('mantiene viva la referencia capturada (regresión del fix crítico)', async () => {
    const configStore = useConfigStore();
    const cfgViva = configStore.cfg;
    await db.config.put({ key: 'cfg', value: { nombre: 'Otra' } });
    await configStore.cargarCfg();
    expect(cfgViva).toBe(configStore.cfg);
    expect(cfgViva.nombre).toBe('Otra');
    // toggleTema muta cfg.value: con la referencia rota el watch de App.vue
    // seguiría mirando el objeto viejo
    configStore.toggleTema();
    expect(cfgViva.tema).toBe('dark');
    const guardada = await db.config.get('cfg');
    expect(guardada.value.tema).toBe('dark');
  });

  it('valor corrupto (string) en BD → no rompe ni contamina cfg', async () => {
    const configStore = useConfigStore();
    await db.config.put({ key: 'cfg', value: 'chatarra' });
    await expect(configStore.cargarCfg()).resolves.toBeUndefined();
    expect(configStore.cfg.nombre).toBe('Tienda Pro'); // default
    expect(Object.keys(configStore.cfg).some((k) => /^\d+$/.test(k))).toBe(false);
  });

  it('valor corrupto (array) en BD → no rompe ni contamina cfg', async () => {
    const configStore = useConfigStore();
    await db.config.put({ key: 'cfg', value: [{ nombre: 'X' }] });
    await expect(configStore.cargarCfg()).resolves.toBeUndefined();
    expect(configStore.cfg.nombre).toBe('Tienda Pro');
    expect(configStore.cfg[0]).toBeUndefined();
  });
});
