/**
 * Identidad congelada al cargar (revisión multi-tienda 2026-12-24,
 * P1-1): dos pestañas simuladas.
 *
 * La base Dexie singleton nace con la tienda activa de ese instante y
 * no cambia hasta recargar. Todo lo que deriva de «en qué tienda
 * estoy» —export, importar la copia de otra tienda, qué copia es la
 * activa al restaurar todas, saludo WiFi, bloqueo de nube, tiempo
 * real y claves locales— deriva de esa identidad congelada, no de
 * releer el registro en cada uso: si otra pestaña cambia de tienda,
 * esta sigue en la suya.
 *
 * Simulación: esta pestaña cargó en la principal (imports estáticos).
 * «Otra pestaña» = dejar el registro con la sucursal activa. La
 * pestaña que cargó en la sucursal se simula con `vi.resetModules()`
 * y reimportando con la sucursal activa, que es lo que hace la
 * recarga al cambiar de tienda (mismo patrón que
 * multi-tienda-claves.test.js). Ese describe va el último: tras
 * resetModules, los módulos frescos son los de la otra pestaña.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';

import { db, TiendaProDB, seguimiento } from '../src/db';
import { guardarRegistro, leerRegistro, tiendaCargada, claveLocal } from '../src/services/registroTiendas';
import { datosDeStores } from '../src/stores/exportar';
import { esRespaldoDeOtraTienda, textoAvisoOtraTienda } from '../src/stores/backup/identidadTienda';
import { restaurarTodasLasTiendas } from '../src/stores/backup/multiTienda';
import { identidadTiendaActiva, motivoBloqueoNubeTienda } from '../src/sync/tiendaSync';
import { sincronizarPorCanal } from '../src/sync/enlace';
import { TiempoReal } from '../src/sync/tiempoReal';
import { TABLAS_RESPALDABLES } from '../src/tablasDatos';

const PRINCIPAL = {
  id: 'principal',
  nombre: 'Tienda principal',
  dbNombre: 'TiendaProDB',
  rol: 'independiente',
  creadaEn: '2026-12-24T00:00:00.000Z',
};
const SUCURSAL = {
  id: 'sucursal-1',
  nombre: 'Sucursal Centro',
  dbNombre: 'TiendaProDB-sucursal-1',
  rol: 'independiente',
  creadaEn: '2026-12-24T00:00:00.000Z',
};

const producto = (id, nombre) => ({ id, nombre, precio: 10, archivado: false });

function respaldoDe(tienda, productos) {
  const d = {
    version: tienda.id === 'principal' ? 17 : 18,
    fecha: new Date().toISOString(),
    tiendaId: tienda.id,
    tiendaNombre: tienda.nombre,
    tiendaRol: tienda.rol,
    cfg: { nombre: tienda.nombre },
    asientos: [],
  };
  for (const t of TABLAS_RESPALDABLES) d[t] = [];
  d.productos = productos;
  return d;
}

/** Otra pestaña cambió a la sucursal: el registro la marca activa. */
function otraPestanaEnSucursal() {
  guardarRegistro({ version: 1, activaId: 'sucursal-1', tiendas: [PRINCIPAL, SUCURSAL] });
}

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

afterEach(async () => {
  localStorage.clear();
  await Dexie.delete(SUCURSAL.dbNombre).catch(() => undefined);
});

describe('esta pestaña cargó en la principal y otra cambió a la sucursal', () => {
  it('export, identidad, nube y claves siguen siendo de la principal', async () => {
    await db.productos.put(producto('p-principal', 'De la principal'));
    otraPestanaEnSucursal();

    expect(db.name).toBe('TiendaProDB');
    expect(tiendaCargada().id).toBe('principal');
    expect(claveLocal('carritoPro')).toBe('carritoPro');

    const copia = await datosDeStores();
    expect(copia.tiendaId).toBe('principal');
    expect(copia.tiendaNombre).toBe('Tienda principal');
    expect(copia.productos.map((p) => p.id)).toEqual(['p-principal']);

    // Importar la copia de la sucursal aquí sigue siendo «otra tienda»,
    // y el aviso nombra la cargada, no la activa de la otra pestaña.
    const copiaSucursal = respaldoDe(SUCURSAL, []);
    expect(esRespaldoDeOtraTienda(copiaSucursal)).toBe(true);
    expect(textoAvisoOtraTienda(copiaSucursal)).toContain('la tienda abierta ahora es «Tienda principal»');
    expect(esRespaldoDeOtraTienda(respaldoDe(PRINCIPAL, []))).toBe(false);

    // Saludo/bloqueo de nube: principal, sin bloqueo.
    expect(identidadTiendaActiva()).toEqual({ id: 'principal', nombre: 'Tienda principal' });
    expect(motivoBloqueoNubeTienda()).toBeNull();
  });

  it('el saludo WiFi declara la principal y rechaza a la sucursal con cero filas', async () => {
    await db.productos.put(producto('p-principal', 'De la principal'));
    otraPestanaEnSucursal();

    const receptores = [[], []];
    const holas = [[], []];
    const lado = (yo) => ({
      abierto: Promise.resolve(),
      enviar: (texto) => {
        const m = JSON.parse(texto);
        if (m.t === 'hola') holas[yo].push(m);
        setTimeout(() => {
          for (const f of receptores[1 - yo]) f(texto);
        }, 0);
      },
      alRecibir: (fn) => receptores[yo].push(fn),
      cerrar: () => {},
    });
    const otraBase = new TiendaProDB('DosPestanasOtra');
    const { instalarSeguimiento } = await import('../src/sync/seguimiento');
    const ctxOtra = { db: otraBase, seg: instalarSeguimiento(otraBase, { dispositivo: 'dev_otra' }) };
    try {
      const [ra, rb] = await Promise.allSettled([
        // Sin tienda inyectada: saluda con la cargada.
        sincronizarPorCanal({ db, seg: seguimiento }, lado(0)),
        sincronizarPorCanal(ctxOtra, lado(1), { tienda: { id: 'sucursal-1', nombre: 'Sucursal Centro' } }),
      ]);
      expect(holas[0][0].tiendaId).toBe('principal');
      expect(ra.status).toBe('rejected');
      expect(rb.status).toBe('rejected');
      expect(ra.reason.codigo).toBe('tiendas-distintas');
      expect(await otraBase.productos.count()).toBe(0);
    } finally {
      otraBase.close();
      await Dexie.delete('DosPestanasOtra');
    }
  });

  it('el tiempo real no se bloquea por la tienda de la otra pestaña', async () => {
    otraPestanaEnSucursal();
    const obtenerCliente = vi.fn(async () => ({}));
    const servicio = new TiempoReal({
      alCambio: () => {},
      obtenerCliente,
      obtenerTiendaId: async () => null,
    });
    await servicio.iniciar();
    // Pasó el cerrojo de tienda (principal cargada) y llegó a buscar
    // sesión: sin sesión queda en sin-sesion, no apagado por bloqueo.
    expect(obtenerCliente).toHaveBeenCalledTimes(1);
    expect(servicio.estado).toBe('sin-sesion');
  });

  it('restaurar todas trata como activa la cargada, no la activa del registro', async () => {
    await db.productos.put(producto('p-viejo', 'Viejo principal'));
    otraPestanaEnSucursal();
    const archivo = [
      respaldoDe(PRINCIPAL, [producto('p-nuevo', 'Nuevo principal')]),
      respaldoDe(SUCURSAL, [producto('p-suc', 'De la sucursal')]),
    ];
    const restauradas = await restaurarTodasLasTiendas(archivo, ref(false));
    expect(restauradas).toEqual([
      { tiendaId: 'principal', tiendaNombre: 'Tienda principal', creada: false, esActiva: true },
      { tiendaId: 'sucursal-1', tiendaNombre: 'Sucursal Centro', creada: false, esActiva: false },
    ]);
    expect((await db.productos.toArray()).map((p) => p.id)).toEqual(['p-nuevo']);
    const sucursal = new TiendaProDB(SUCURSAL.dbNombre);
    expect((await sucursal.productos.toArray()).map((p) => p.id)).toEqual(['p-suc']);
    sucursal.close();
    // El registro sigue marcando activa la sucursal (la otra pestaña):
    // restaurar no cambia de tienda.
    expect(leerRegistro().activaId).toBe('sucursal-1');
  });
});

describe('la otra pestaña cargó en la sucursal (recarga simulada)', () => {
  it('su identidad, export, nube y tiempo real son de la sucursal aunque el registro vuelva a principal', async () => {
    otraPestanaEnSucursal();
    vi.resetModules();
    const [dbMod, registroMod, exportarMod, identidadMod, tiendaSyncMod, tiempoRealMod] = await Promise.all([
      import('../src/db'),
      import('../src/services/registroTiendas'),
      import('../src/stores/exportar'),
      import('../src/stores/backup/identidadTienda'),
      import('../src/sync/tiendaSync'),
      import('../src/sync/tiempoReal'),
    ]);
    try {
      expect(dbMod.db.name).toBe(SUCURSAL.dbNombre);
      expect(registroMod.tiendaCargada().id).toBe('sucursal-1');
      await dbMod.db.productos.put(producto('p-suc', 'De la sucursal'));

      // La primera pestaña vuelve a dejar la principal activa.
      guardarRegistro({ version: 1, activaId: 'principal', tiendas: [PRINCIPAL, SUCURSAL] });

      expect(registroMod.tiendaCargada().id).toBe('sucursal-1');
      expect(registroMod.claveLocal('carritoPro')).toBe('carritoPro:sucursal-1');
      const copia = await exportarMod.datosDeStores();
      expect(copia.tiendaId).toBe('sucursal-1');
      expect(copia.version).toBe(18);
      expect(copia.productos.map((p) => p.id)).toEqual(['p-suc']);

      // La copia vieja sin identificar (principal) aquí es otra tienda.
      const vieja = respaldoDe(PRINCIPAL, []);
      delete vieja.tiendaId;
      expect(identidadMod.esRespaldoDeOtraTienda(vieja)).toBe(true);

      // Nube bloqueada para la sucursal cargada y tiempo real apagado
      // sin tocar la red, aunque el registro marque la principal.
      expect(tiendaSyncMod.identidadTiendaActiva()).toEqual({ id: 'sucursal-1', nombre: 'Sucursal Centro' });
      expect(tiendaSyncMod.motivoBloqueoNubeTienda()).toContain('Sucursal Centro todavía no se guarda en la nube');
      const obtenerCliente = vi.fn(async () => ({}));
      const servicio = new tiempoRealMod.TiempoReal({
        alCambio: () => {},
        obtenerCliente,
        obtenerTiendaId: async () => 'uid',
      });
      await servicio.iniciar();
      expect(servicio.estado).toBe('apagado');
      expect(obtenerCliente).not.toHaveBeenCalled();

      // Eliminar la cargada se rechaza aunque el registro marque otra activa.
      const eliminarMod = await import('../src/services/eliminarTienda');
      await expect(eliminarMod.eliminarTienda('sucursal-1')).rejects.toThrow(/Cambia a otra tienda/);
    } finally {
      dbMod.db.close();
    }
  });
});
