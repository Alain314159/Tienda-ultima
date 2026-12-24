/**
 * Tests del registro multi-tienda (src/services/registroTiendas.ts) y de
 * su enganche en src/db.ts (oleada multi-tienda 2026-12-24, zona registro).
 *
 * Lo que se protege:
 * - La principal nace sobre `TiendaProDB` sin copiar ni mover filas ni
 *   claves históricas (estrenar multi-tienda no toca los datos de Alain).
 * - Crear/cambiar/renombrar/eliminar según el contrato de la pizarra,
 *   con la costura rol/matrizId validada y sin construir jerarquía.
 * - Un registro corrupto recupera a la principal sin apuntar jamás a
 *   una base ajena, rescatando las tiendas válidas que se puedan.
 * - Las claves locales de datos llevan sufijo por tienda y la principal
 *   conserva la histórica (`claveLocal` + auditoría exportada).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import Dexie from 'dexie';

import {
  CLAVE_REGISTRO_TIENDAS,
  CLAVES_LOCALES_POR_TIENDA,
  PREFIJOS_LOCALES_POR_TIENDA,
  cambiarTienda,
  claveLocal,
  crearTienda,
  esPrincipal,
  leerRegistro,
  nombreDbActiva,
  renombrarTienda,
  sembrarNombrePrincipalDesdeCfg,
  tiendaActiva,
  tiendaCargada,
} from '../src/services/registroTiendas';
import { eliminarTienda } from '../src/services/eliminarTienda';
import { TiendaProDB } from '../src/db';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('principal sin copiar', () => {
  it('sin registro siembra solo la principal sobre TiendaProDB y la deja activa', () => {
    const registro = leerRegistro();
    expect(registro.version).toBe(1);
    expect(registro.activaId).toBe('principal');
    expect(registro.tiendas).toHaveLength(1);
    expect(registro.tiendas[0]).toMatchObject({
      id: 'principal',
      dbNombre: 'TiendaProDB',
      rol: 'independiente',
    });
    expect(registro.tiendas[0].matrizId).toBeUndefined();
    expect(nombreDbActiva()).toBe('TiendaProDB');
    expect(tiendaActiva().id).toBe('principal');
    expect(esPrincipal()).toBe(true);
    // Queda persistido con la clave del contrato.
    expect(JSON.parse(localStorage.getItem(CLAVE_REGISTRO_TIENDAS))).toEqual(registro);
  });

  it('no copia filas ni crea otra base: los datos de TiendaProDB quedan donde estaban', async () => {
    const antes = new TiendaProDB('TiendaProDB');
    await antes.productos.put({ id: 'p1', nombre: 'Arroz', archivado: false });
    antes.close();
    localStorage.setItem('carritoPro', '[{"productoId":"p1"}]');

    leerRegistro();
    expect(nombreDbActiva()).toBe('TiendaProDB');

    const despues = new TiendaProDB(nombreDbActiva());
    expect(await despues.productos.count()).toBe(1);
    expect((await despues.productos.get('p1')).nombre).toBe('Arroz');
    despues.close();
    const bases = await Dexie.getDatabaseNames();
    expect(bases).toContain('TiendaProDB');
    expect(bases.filter((b) => b.startsWith('TiendaProDB-'))).toEqual([]);
    // La clave histórica del carrito no se renombra ni se mueve.
    expect(localStorage.getItem('carritoPro')).toBe('[{"productoId":"p1"}]');
    expect(claveLocal('carritoPro')).toBe('carritoPro');
  });

  it('leer dos veces no re-siembra ni cambia la creadaEn de la principal', () => {
    const primera = leerRegistro();
    const segunda = leerRegistro();
    expect(segunda).toEqual(primera);
  });
});

describe('crear, cambiar y renombrar', () => {
  it('crearTienda nace con uuid, base derivada y sin cambiar la activa', () => {
    const tienda = crearTienda('  Tienda B  ');
    expect(tienda.id).toMatch(UUID);
    expect(tienda.nombre).toBe('Tienda B');
    expect(tienda.dbNombre).toBe(`TiendaProDB-${tienda.id}`);
    expect(tienda.rol).toBe('independiente');
    expect(tienda.matrizId).toBeUndefined();
    expect(tiendaActiva().id).toBe('principal');
    expect(leerRegistro().tiendas.map((t) => t.id)).toEqual(['principal', tienda.id]);
  });

  it('crearTienda rechaza nombre vacío', () => {
    expect(() => crearTienda('   ')).toThrow();
    expect(leerRegistro().tiendas).toHaveLength(1);
  });

  it('cambiarTienda guarda la activa y recarga; esta pestaña sigue en la cargada hasta recargar', () => {
    const tienda = crearTienda('Tienda B');
    const recargar = vi.fn();
    cambiarTienda(tienda.id, recargar);
    expect(recargar).toHaveBeenCalledTimes(1);
    // El registro ya marca la nueva activa (la que abrirá la recarga)…
    expect(tiendaActiva().id).toBe(tienda.id);
    expect(nombreDbActiva()).toBe(`TiendaProDB-${tienda.id}`);
    // …pero esta carga sigue en la principal: identidad congelada
    // junto a la base (P1-1, dos pestañas).
    expect(esPrincipal()).toBe(true);
    expect(esPrincipal(tienda.id)).toBe(false);
    // Cambiar de vuelta a la cargada no recarga: restaura la activa.
    cambiarTienda('principal', recargar);
    expect(nombreDbActiva()).toBe('TiendaProDB');
    expect(recargar).toHaveBeenCalledTimes(1);
  });

  it('cambiar a la activa no recarga y cambiar a una inexistente lanza sin tocar nada', () => {
    const recargar = vi.fn();
    cambiarTienda('principal', recargar);
    expect(recargar).not.toHaveBeenCalled();
    expect(() => cambiarTienda('no-existe', recargar)).toThrow();
    expect(recargar).not.toHaveBeenCalled();
    expect(tiendaActiva().id).toBe('principal');
  });

  it('renombrarTienda actualiza el registro y rechaza vacíos e inexistentes', () => {
    const tienda = crearTienda('Tienda B');
    expect(renombrarTienda(tienda.id, 'Tienda del barrio').nombre).toBe('Tienda del barrio');
    expect(leerRegistro().tiendas.find((t) => t.id === tienda.id).nombre).toBe('Tienda del barrio');
    expect(() => renombrarTienda(tienda.id, ' ')).toThrow();
    expect(() => renombrarTienda('no-existe', 'X')).toThrow();
  });
});

describe('eliminar', () => {
  it('borra su base y sus claves con sufijo, sin tocar la principal', async () => {
    const tienda = crearTienda('Tienda B');
    const base = new TiendaProDB(tienda.dbNombre);
    await base.productos.put({ id: 'p9', nombre: 'Solo en B', archivado: false });
    base.close();
    localStorage.setItem(claveLocal('carritoPro', tienda.id), 'carrito-de-b');
    localStorage.setItem(`intencionPro:venta:${tienda.id}`, 'intencion-de-b');
    localStorage.setItem(`tp_reloj_sync:${tienda.dbNombre}`, '123');
    localStorage.setItem('carritoPro', 'carrito-de-la-principal');

    await eliminarTienda(tienda.id);

    expect(leerRegistro().tiendas.map((t) => t.id)).toEqual(['principal']);
    expect(await Dexie.getDatabaseNames()).not.toContain(tienda.dbNombre);
    expect(localStorage.getItem(claveLocal('carritoPro', tienda.id))).toBeNull();
    expect(localStorage.getItem(`intencionPro:venta:${tienda.id}`)).toBeNull();
    expect(localStorage.getItem(`tp_reloj_sync:${tienda.dbNombre}`)).toBeNull();
    expect(localStorage.getItem('carritoPro')).toBe('carrito-de-la-principal');
  });

  it('la principal no se elimina, ni la activa, ni una inexistente', async () => {
    const tienda = crearTienda('Tienda B');
    await expect(eliminarTienda('principal')).rejects.toThrow();
    await expect(eliminarTienda('no-existe')).rejects.toThrow();
    cambiarTienda(tienda.id, vi.fn());
    await expect(eliminarTienda(tienda.id)).rejects.toThrow();
    expect(leerRegistro().tiendas).toHaveLength(2);
  });
});

describe('registro corrupto recupera a principal', () => {
  it('JSON roto: renace solo la principal y queda reparado en disco', () => {
    localStorage.setItem(CLAVE_REGISTRO_TIENDAS, '{esto no es json');
    const registro = leerRegistro();
    expect(registro.activaId).toBe('principal');
    expect(registro.tiendas.map((t) => t.id)).toEqual(['principal']);
    expect(nombreDbActiva()).toBe('TiendaProDB');
    expect(JSON.parse(localStorage.getItem(CLAVE_REGISTRO_TIENDAS))).toEqual(registro);
  });

  it('versión desconocida o forma rara: principal', () => {
    localStorage.setItem(CLAVE_REGISTRO_TIENDAS, JSON.stringify({ version: 99, activaId: 'x', tiendas: [] }));
    expect(tiendaActiva().id).toBe('principal');
    localStorage.setItem(CLAVE_REGISTRO_TIENDAS, JSON.stringify(['no', 'es', 'registro']));
    expect(tiendaActiva().id).toBe('principal');
    expect(nombreDbActiva()).toBe('TiendaProDB');
  });

  it('activa fantasma: vuelve a principal pero rescata las tiendas válidas', () => {
    const tienda = crearTienda('Tienda B');
    const crudo = JSON.parse(localStorage.getItem(CLAVE_REGISTRO_TIENDAS));
    crudo.activaId = 'fantasma';
    localStorage.setItem(CLAVE_REGISTRO_TIENDAS, JSON.stringify(crudo));
    const registro = leerRegistro();
    expect(registro.activaId).toBe('principal');
    expect(registro.tiendas.map((t) => t.id)).toEqual(['principal', tienda.id]);
  });

  it('principal ausente se repone y un dbNombre manipulado no mezcla bases', () => {
    localStorage.setItem(
      CLAVE_REGISTRO_TIENDAS,
      JSON.stringify({
        version: 1,
        activaId: 'tienda-b',
        tiendas: [
          // Apunta a la base de la principal: debe corregirse a la derivada.
          { id: 'tienda-b', nombre: 'B', dbNombre: 'TiendaProDB', rol: 'independiente', creadaEn: 1700000000000 },
          { id: 'tienda-b', nombre: 'Duplicada', dbNombre: 'Otra', rol: 'independiente', creadaEn: 'x' },
          { id: 'con:colon', nombre: 'Mala', dbNombre: 'X', rol: 'independiente', creadaEn: 'x' },
          'basura',
        ],
      })
    );
    const registro = leerRegistro();
    expect(registro.tiendas.map((t) => t.id)).toEqual(['principal', 'tienda-b']);
    expect(registro.tiendas[1].dbNombre).toBe('TiendaProDB-tienda-b');
    expect(registro.tiendas[1].creadaEn).toBe(new Date(1700000000000).toISOString());
    expect(registro.activaId).toBe('tienda-b');
    expect(nombreDbActiva()).toBe('TiendaProDB-tienda-b');
  });
});

describe('costura rol/matrizId', () => {
  it('matriz y sucursal quedan registradas con su matrizId, sin herencia activa', () => {
    const matriz = crearTienda('Casa matriz', { rol: 'matriz' });
    const sucursal = crearTienda('Sucursal 1', { rol: 'sucursal', matrizId: matriz.id });
    expect(matriz.rol).toBe('matriz');
    expect(matriz.matrizId).toBeUndefined();
    expect(sucursal.rol).toBe('sucursal');
    expect(sucursal.matrizId).toBe(matriz.id);
    expect(leerRegistro().tiendas.find((t) => t.id === sucursal.id).matrizId).toBe(matriz.id);
  });

  it('combinaciones incoherentes se rechazan', () => {
    const independiente = crearTienda('Suelta');
    expect(() => crearTienda('Sin matriz', { rol: 'sucursal' })).toThrow();
    expect(() => crearTienda('Matriz fantasma', { rol: 'sucursal', matrizId: 'no-existe' })).toThrow();
    expect(() => crearTienda('De una independiente', { rol: 'sucursal', matrizId: independiente.id })).toThrow();
    expect(() => crearTienda('Independiente con matriz', { matrizId: independiente.id })).toThrow();
    expect(leerRegistro().tiendas).toHaveLength(2);
  });

  it('una matriz con sucursales no se elimina hasta borrar las sucursales', async () => {
    const matriz = crearTienda('Casa matriz', { rol: 'matriz' });
    const sucursal = crearTienda('Sucursal 1', { rol: 'sucursal', matrizId: matriz.id });
    await expect(eliminarTienda(matriz.id)).rejects.toThrow();
    await eliminarTienda(sucursal.id);
    await eliminarTienda(matriz.id);
    expect(leerRegistro().tiendas.map((t) => t.id)).toEqual(['principal']);
  });
});

describe('claves locales por tienda (auditoría)', () => {
  it('la principal conserva la clave histórica y las demás llevan sufijo con su id', () => {
    const tienda = crearTienda('Tienda B');
    for (const clave of CLAVES_LOCALES_POR_TIENDA) {
      expect(claveLocal(clave, 'principal')).toBe(clave);
      expect(claveLocal(clave, tienda.id)).toBe(`${clave}:${tienda.id}`);
    }
    for (const prefijo of PREFIJOS_LOCALES_POR_TIENDA) {
      expect(claveLocal(`${prefijo}venta`, tienda.id)).toBe(`${prefijo}venta:${tienda.id}`);
    }
    // Sin id explícito manda la cargada en esta pestaña: aunque otra
    // pestaña deje otra activa en el registro, las claves de esta
    // carga siguen siendo las de su base (P1-1).
    cambiarTienda(tienda.id, vi.fn());
    expect(claveLocal('carritoPro')).toBe('carritoPro');
  });

  it('la auditoría cubre los datos globales conocidos y no las claves del teléfono', () => {
    for (const clave of [
      'carritoPro',
      'esperaPro',
      'ventaEnCursoPro',
      'autosave_pendiente',
      'tp_pin_bloqueo',
      'tp_clave_respaldo_bloqueo',
      'tp-nube-sesion',
      'tp_nube_estado_auth',
      'tp_fallos_auth_v1',
      'tp-sesion-empleado',
      'tp-canal-persistente',
    ]) {
      expect(CLAVES_LOCALES_POR_TIENDA).toContain(clave);
    }
    for (const global of ['tp_dispositivo', 'tienda:ultima-seccion:v1', 'tiendaProHuboDatos', 'avisoEspacioFecha']) {
      expect(CLAVES_LOCALES_POR_TIENDA).not.toContain(global);
    }
    expect(PREFIJOS_LOCALES_POR_TIENDA).toContain('intencionPro:');
  });
});

describe('nombre de la principal desde la cfg (P2)', () => {
  it('siembra sobre la semilla por defecto y no pisa un nombre puesto', () => {
    leerRegistro();
    expect(leerRegistro().tiendas[0].nombre).toBe('Tienda Pro');
    expect(sembrarNombrePrincipalDesdeCfg('La Esquina')).toBe(true);
    expect(leerRegistro().tiendas[0].nombre).toBe('La Esquina');
    // La identidad cargada refresca el nombre por id.
    expect(tiendaCargada().nombre).toBe('La Esquina');
    // Ya no es la semilla: otra cfg no lo pisa.
    expect(sembrarNombrePrincipalDesdeCfg('Otro nombre')).toBe(false);
    expect(leerRegistro().tiendas[0].nombre).toBe('La Esquina');
  });

  it('no siembra si otra tienda ya usa ese nombre ni con la cfg por defecto', () => {
    leerRegistro();
    crearTienda('La Esquina');
    expect(sembrarNombrePrincipalDesdeCfg('La Esquina')).toBe(false);
    expect(sembrarNombrePrincipalDesdeCfg('Tienda Pro')).toBe(false);
    expect(sembrarNombrePrincipalDesdeCfg('')).toBe(false);
    expect(leerRegistro().tiendas[0].nombre).toBe('Tienda Pro');
  });
});
