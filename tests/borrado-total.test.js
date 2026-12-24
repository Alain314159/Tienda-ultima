/**
 * Oleada 1, pieza 13 (frente 26): «Borrar todo de este teléfono» borra
 * de verdad o dice la verdad.
 *
 * Antes solo vaciaba Dexie: la sesión de nube quedaba viva y la sync
 * repoblaba la tienda; las copias de la carpeta quedaban sin decirlo.
 * Ahora: sesión local cerrada sin red (signOut que falla no bloquea),
 * purga de claves, copias conservadas por defecto o borradas por
 * elección expresa, bandera reanudable tras apagón y guarda que impide
 * que una vuelta de sync repueble mientras se borra.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises } from '@vue/test-utils';

import { db, TiendaProDB } from '../src/db';
import Dexie from 'dexie';
import { guardarRegistro, leerRegistro } from '../src/services/registroTiendas';
import {
  borrarTodoDelTelefono,
  limpiarTodasLasTablas,
  terminarBorradoPendiente,
  borradoPendiente,
  estaBorrandoTodo,
  CLAVE_BORRADO_EN_CURSO,
} from '../src/services/borradoTotal';
import { useBackupStore } from '../src/stores/useBackupStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useNubeStore } from '../src/stores/useNubeStore';
import { debeAvisarPerdidaDatos, registrarQueHayDatos } from '../src/utils/avisoPerdidaDatos';

async function sembrar() {
  await db.productos.put({ id: 'p1', nombre: 'Aceite', precio: 200, archivado: false, stockMinimo: 5 });
  await db.config.put({ key: 'cfg', value: { nombre: 'Mi tienda', pinActivo: true, pin: 'hash' } });
  await db.config.put({ key: 'ultimaSyncNube', value: new Date().toISOString() });
  await db.config.put({
    key: 'backupsWeb',
    value: [
      { nombre: 'backup-2026-12-22-210500.json.gz', fecha: '2026-12-22T21:05:00.000Z', sobre: { cifrado: true } },
    ],
  });
  await db.config.put({ key: 'backupAuto', value: { cifrado: true }, fecha: '2026-12-22T21:05:00.000Z' });
  await db.syncMeta.put({ clave: 'nube_enviado_hasta', value: 12 });
  localStorage.setItem('tp-nube-sesion', '{"access_token":"x"}');
  localStorage.setItem('tp-nube-alta-empleado', '{"access_token":"y"}');
  localStorage.setItem('tp-sesion-empleado', '{"usuario":"luis"}');
  localStorage.setItem('tp-canal-persistente', '[]');
  localStorage.setItem('syncPausada', 'true');
  localStorage.setItem('tp_pin_bloqueo', '{"fallos":3}');
  localStorage.setItem('carritoPro', '[]');
  localStorage.setItem('log_2026-12-22', 'log viejo');
  localStorage.setItem('tp-empleado-bloqueo:luis', '{"fallos":2}');
  localStorage.setItem('autosave_clave_dispositivo', 'clave-dispositivo');
  localStorage.setItem('autosave_salt_pin', 'sal-pin');
}

describe('borrarTodoDelTelefono', () => {
  beforeEach(async () => {
    setActivePinia(createPinia());
    localStorage.clear();
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('conservando copias: sesión cerrada, datos fuera, copias y su clave quedan', async () => {
    await sembrar();
    const signOut = vi.fn(async () => {});
    const r = await borrarTodoDelTelefono({ signOutRemoto: signOut });

    expect(r.habiaSesion).toBe(true);
    expect(r.copiasBorradas).toBe(0);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(await db.productos.count()).toBe(0);
    expect(await db.config.get('cfg')).toBeUndefined();
    expect(await db.config.get('ultimaSyncNube')).toBeUndefined();
    expect(await db.syncMeta.count()).toBe(0);
    // La sesión no puede repoblar: ya no está.
    expect(localStorage.getItem('tp-nube-sesion')).toBeNull();
    expect(localStorage.getItem('tp-nube-alta-empleado')).toBeNull();
    expect(localStorage.getItem('tp-sesion-empleado')).toBeNull();
    expect(localStorage.getItem('tp-canal-persistente')).toBeNull();
    expect(localStorage.getItem('syncPausada')).toBeNull();
    expect(localStorage.getItem('tp_pin_bloqueo')).toBeNull();
    expect(localStorage.getItem('carritoPro')).toBeNull();
    expect(localStorage.getItem('log_2026-12-22')).toBeNull();
    expect(localStorage.getItem('tp-empleado-bloqueo:luis')).toBeNull();
    // Copias conservadas con lo que las abre.
    expect((await db.config.get('backupsWeb'))?.value).toHaveLength(1);
    expect(await db.config.get('backupAuto')).toBeDefined();
    expect(localStorage.getItem('autosave_clave_dispositivo')).toBe('clave-dispositivo');
    expect(localStorage.getItem('autosave_salt_pin')).toBe('sal-pin');
    expect(localStorage.getItem(CLAVE_BORRADO_EN_CURSO)).toBeNull();
    expect(estaBorrandoTodo()).toBe(false);
  });

  it('borrando también las copias: caen la carpeta web y las claves que las abren', async () => {
    await sembrar();
    const r = await borrarTodoDelTelefono({ borrarRespaldos: true, sinSignOutRemoto: true });
    expect(r.copiasBorradas).toBe(1);
    expect(await db.config.get('backupsWeb')).toBeUndefined();
    expect(await db.config.get('backupAuto')).toBeUndefined();
    expect(localStorage.getItem('autosave_clave_dispositivo')).toBeNull();
    expect(localStorage.getItem('autosave_salt_pin')).toBeNull();
    expect(await db.productos.count()).toBe(0);
  });

  it('P1-2: un fallo entre vaciar y re-insertar no pierde las copias conservadas (misma transacción)', async () => {
    await sembrar();
    // Apagón simulado en el peor punto: la re-inserción de las copias
    // rescatadas falla tras el vaciado. Fuera de transacción las
    // copias se perdían; dentro, todo se revierte y nada se pierde.
    const bulkPut = vi.spyOn(db.config, 'bulkPut').mockRejectedValueOnce(new Error('apagón simulado'));
    await expect(limpiarTodasLasTablas(['backupsWeb', 'backupAuto'])).rejects.toThrow('apagón simulado');
    bulkPut.mockRestore();
    expect((await db.config.get('backupsWeb'))?.value).toHaveLength(1);
    expect(await db.config.get('backupAuto')).toBeDefined();
    // La reversión es total: ni siquiera los datos se vaciaron a medias.
    expect(await db.productos.count()).toBe(1);
    // Y el reintento (bandera reanudable) completa el borrado con copias.
    await limpiarTodasLasTablas(['backupsWeb', 'backupAuto']);
    expect(await db.productos.count()).toBe(0);
    expect((await db.config.get('backupsWeb'))?.value).toHaveLength(1);
    expect(await db.config.get('backupAuto')).toBeDefined();
  });

  it('P2-5: borrar todo y recargar no avisa «datos perdidos» (marcador purgado)', async () => {
    await sembrar();
    registrarQueHayDatos();
    expect(debeAvisarPerdidaDatos()).toBe(true);
    await borrarTodoDelTelefono({ sinSignOutRemoto: true });
    expect(localStorage.getItem('tiendaProHuboDatos')).toBeNull();
    // Lo que ve el arranque tras la recarga: tienda vacía sin evidencia.
    expect(debeAvisarPerdidaDatos()).toBe(false);
  });

  it('sin red: un signOut que lanza no impide borrar', async () => {
    await sembrar();
    const r = await borrarTodoDelTelefono({
      signOutRemoto: async () => {
        throw new Error('Network Error');
      },
    });
    expect(r.habiaSesion).toBe(true);
    expect(await db.productos.count()).toBe(0);
    expect(localStorage.getItem('tp-nube-sesion')).toBeNull();
  });

  it('bandera pendiente (apagón a mitad): el arranque termina el borrado', async () => {
    await sembrar();
    localStorage.setItem(CLAVE_BORRADO_EN_CURSO, JSON.stringify({ borrarRespaldos: false }));
    expect(borradoPendiente()).toEqual({ borrarRespaldos: false, alcance: 'tienda', tiendaId: 'principal' });
    expect(estaBorrandoTodo()).toBe(true);

    expect(await terminarBorradoPendiente({ sinSignOutRemoto: true })).toBe(true);
    expect(await db.productos.count()).toBe(0);
    expect(localStorage.getItem('tp-nube-sesion')).toBeNull();
    expect((await db.config.get('backupsWeb'))?.value).toHaveLength(1);
    expect(localStorage.getItem(CLAVE_BORRADO_EN_CURSO)).toBeNull();
    // Idempotente: sin bandera no hay nada que terminar, y borrar dos
    // veces seguidas no rompe.
    expect(await terminarBorradoPendiente({ sinSignOutRemoto: true })).toBe(false);
    await borrarTodoDelTelefono({ sinSignOutRemoto: true });
    expect(await db.productos.count()).toBe(0);
  });

  it('con el borrado en curso ninguna vuelta de sync corre (no repuebla)', async () => {
    await sembrar();
    localStorage.setItem(CLAVE_BORRADO_EN_CURSO, JSON.stringify({ borrarRespaldos: false }));
    const nube = useNubeStore();
    nube.setSesion('dueno@example.com');
    const cliente = { empujar: vi.fn(async () => ({ aceptadas: 0, rechazadas: [] })), tirar: vi.fn(async () => []) };
    expect(await nube.sincronizarAhora({ cliente })).toBe(false);
    expect(cliente.empujar).not.toHaveBeenCalled();
    expect(cliente.tirar).not.toHaveBeenCalled();
    expect(await nube.vueltaFondo({ forzar: true })).toBe('sin-nada');
  });
});

describe('flujo en Ajustes: consecuencias honestas y elección de copias', () => {
  beforeEach(async () => {
    setActivePinia(createPinia());
    localStorage.clear();
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('dice que la nube no se borra, conserva copias por defecto y exige BORRAR', async () => {
    await sembrar();
    // Sin PIN en memoria: pedirPin ejecuta directo (la guarda con PIN
    // ya la cubre pin-ui.test.js).
    const backup = useBackupStore();
    const ui = useUIStore();
    backup.borrarTodo();
    await flushPromises();

    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toBe('Borrar todo de este teléfono');
    expect(ui.confirm.msg).toContain('Tu tienda en la nube NO se borra');
    expect(ui.confirm.msg).toContain('volverá a bajar');
    expect(ui.confirm.msg).toContain('1 copia automática guardada');
    expect(ui.confirm.textoOk).toContain('Conservar las copias');
    expect(ui.confirm.textoExtra).toContain('Borrar también esas copias');
    expect(await db.productos.count()).toBe(1);

    ui.okConfirm();
    await flushPromises();
    expect(ui.prompt.activo).toBe(true);
    ui.prompt.value = 'BORRAR';
    ui.okPrompt();
    await flushPromises();
    // La ejecución para la sync (import dinámico) antes de borrar.
    for (let i = 0; i < 50 && (await db.productos.count()) > 0; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(await db.productos.count()).toBe(0);
    expect(localStorage.getItem('tp-nube-sesion')).toBeNull();
    expect((await db.config.get('backupsWeb'))?.value).toHaveLength(1);
    // Bandera hasta el reinicio: el arranque repite y la quita.
    expect(localStorage.getItem(CLAVE_BORRADO_EN_CURSO)).not.toBeNull();
    expect(await terminarBorradoPendiente({ sinSignOutRemoto: true })).toBe(true);
    expect(localStorage.getItem(CLAVE_BORRADO_EN_CURSO)).toBeNull();
    expect(await db.productos.count()).toBe(0);
  });
});

describe('alcance multi-tienda (P1-3)', () => {
  const SUCURSAL = {
    id: 'sucursal-1',
    nombre: 'Sucursal Centro',
    dbNombre: 'TiendaProDB-sucursal-1',
    rol: 'independiente',
    creadaEn: '2026-12-24T00:00:00.000Z',
  };
  const PRINCIPAL = {
    id: 'principal',
    nombre: 'Tienda principal',
    dbNombre: 'TiendaProDB',
    rol: 'independiente',
    creadaEn: '2026-12-24T00:00:00.000Z',
  };

  async function sembrarDosTiendas() {
    await sembrar();
    guardarRegistro({ version: 1, activaId: 'principal', tiendas: [PRINCIPAL, SUCURSAL] });
    const sucursal = new TiendaProDB(SUCURSAL.dbNombre);
    await sucursal.productos.put({ id: 'p-suc', nombre: 'De la sucursal', precio: 5, archivado: false });
    await sucursal.config.put({
      key: 'backupsWeb',
      value: [
        {
          nombre: 'backup-2026-12-24-100000-sucursal-1.json.gz',
          fecha: '2026-12-24T10:00:00.000Z',
          sobre: { cifrado: true },
        },
      ],
    });
    await sucursal.config.put({ key: 'backupAuto', value: { cifrado: true }, fecha: '2026-12-24T10:00:00.000Z' });
    sucursal.close();
    localStorage.setItem('carritoPro:sucursal-1', 'carrito-sucursal');
    localStorage.setItem('tp-nube-sesion:sucursal-1', '{"access_token":"s"}');
    localStorage.setItem('tp_dispositivo', 'dev-1');
  }

  async function productoSucursal() {
    const sucursal = new TiendaProDB(SUCURSAL.dbNombre);
    try {
      return await sucursal.productos.get('p-suc');
    } finally {
      sucursal.close();
    }
  }

  beforeEach(async () => {
    setActivePinia(createPinia());
    localStorage.clear();
    await Promise.all(db.tables.map((t) => t.clear()));
    await Dexie.delete(SUCURSAL.dbNombre);
  });

  it('alcance una tienda borrando copias: la otra tienda, sus copias y la clave quedan', async () => {
    await sembrarDosTiendas();
    const r = await borrarTodoDelTelefono({ alcance: 'tienda', borrarRespaldos: true, sinSignOutRemoto: true });

    expect(r.alcance).toBe('tienda');
    expect(r.tiendasBorradas).toEqual(['principal']);
    expect(await db.productos.count()).toBe(0);
    expect(await db.config.get('backupsWeb')).toBeUndefined();
    // La sucursal entera queda: datos, copias web y claves locales.
    expect(await productoSucursal()).toBeDefined();
    const sucursal = new TiendaProDB(SUCURSAL.dbNombre);
    expect((await sucursal.config.get('backupsWeb'))?.value).toHaveLength(1);
    expect(await sucursal.config.get('backupAuto')).toBeDefined();
    sucursal.close();
    expect(localStorage.getItem('carritoPro:sucursal-1')).toBe('carrito-sucursal');
    expect(localStorage.getItem('tp-nube-sesion:sucursal-1')).not.toBeNull();
    // La clave que abre las copias de la sucursal y la identidad del
    // dispositivo no caen con alcance de una tienda.
    expect(localStorage.getItem('autosave_clave_dispositivo')).toBe('clave-dispositivo');
    expect(localStorage.getItem('autosave_salt_pin')).toBe('sal-pin');
    expect(localStorage.getItem('tp_dispositivo')).toBe('dev-1');
    expect(leerRegistro().tiendas.map((t) => t.id)).toEqual(['principal', 'sucursal-1']);
  });

  it('alcance todas borrando copias: caen todas las bases, copias, clave y registro queda en principal', async () => {
    await sembrarDosTiendas();
    const r = await borrarTodoDelTelefono({ alcance: 'todas', borrarRespaldos: true, sinSignOutRemoto: true });

    expect(r.tiendasBorradas).toEqual(['principal', 'sucursal-1']);
    expect(r.copiasBorradas).toBeGreaterThanOrEqual(2);
    expect(await db.productos.count()).toBe(0);
    expect(await productoSucursal()).toBeUndefined();
    const sucursal = new TiendaProDB(SUCURSAL.dbNombre);
    expect(await sucursal.config.get('backupsWeb')).toBeUndefined();
    sucursal.close();
    expect(localStorage.getItem('carritoPro:sucursal-1')).toBeNull();
    expect(localStorage.getItem('tp-nube-sesion:sucursal-1')).toBeNull();
    expect(localStorage.getItem('autosave_clave_dispositivo')).toBeNull();
    expect(localStorage.getItem('autosave_salt_pin')).toBeNull();
    expect(localStorage.getItem('tp_dispositivo')).toBeNull();
    const registro = leerRegistro();
    expect(registro.tiendas.map((t) => t.id)).toEqual(['principal']);
    expect(registro.activaId).toBe('principal');
  });

  it('alcance todas conservando copias: las copias de cada tienda se rescatan en su base', async () => {
    await sembrarDosTiendas();
    await borrarTodoDelTelefono({ alcance: 'todas', borrarRespaldos: false, sinSignOutRemoto: true });
    expect(await db.productos.count()).toBe(0);
    expect(await productoSucursal()).toBeUndefined();
    expect((await db.config.get('backupsWeb'))?.value).toHaveLength(1);
    const sucursal = new TiendaProDB(SUCURSAL.dbNombre);
    expect((await sucursal.config.get('backupsWeb'))?.value).toHaveLength(1);
    expect(await sucursal.config.get('backupAuto')).toBeDefined();
    sucursal.close();
    expect(localStorage.getItem('autosave_clave_dispositivo')).toBe('clave-dispositivo');
  });

  it('bandera pendiente con tiendaId: al reanudar borra esa tienda, no la cargada', async () => {
    await sembrarDosTiendas();
    localStorage.setItem(
      CLAVE_BORRADO_EN_CURSO,
      JSON.stringify({ borrarRespaldos: false, alcance: 'tienda', tiendaId: 'sucursal-1' })
    );
    expect(borradoPendiente()).toEqual({ borrarRespaldos: false, alcance: 'tienda', tiendaId: 'sucursal-1' });

    expect(await terminarBorradoPendiente({ sinSignOutRemoto: true })).toBe(true);
    // La sucursal quedó vacía y la cargada (principal) intacta.
    expect(await productoSucursal()).toBeUndefined();
    expect(await db.productos.count()).toBe(1);
    expect(localStorage.getItem('carritoPro:sucursal-1')).toBeNull();
    expect(localStorage.getItem(CLAVE_BORRADO_EN_CURSO)).toBeNull();
  });

  it('flujo en Ajustes con varias tiendas: elige alcance y solo borra la abierta', async () => {
    await sembrarDosTiendas();
    const backup = useBackupStore();
    const ui = useUIStore();
    backup.borrarTodo();
    await flushPromises();

    // Primero el alcance, con las dos opciones nombradas.
    expect(ui.confirm.titulo).toBe('Borrar todo de este teléfono');
    expect(ui.confirm.msg).toContain('2 tiendas');
    expect(ui.confirm.textoOk).toContain('Solo');
    expect(ui.confirm.textoExtra).toBe('Todas las tiendas');
    ui.okConfirm();
    await flushPromises();

    // Consecuencias del alcance elegido: la otra tienda no se toca.
    expect(ui.confirm.msg).toContain('Las demás tiendas y sus copias no se tocan');
    expect(ui.confirm.textoOk).toContain('Conservar las copias');
    ui.okConfirm();
    await flushPromises();
    expect(ui.prompt.activo).toBe(true);
    ui.prompt.value = 'BORRAR';
    ui.okPrompt();
    for (let i = 0; i < 50 && (await db.productos.count()) > 0; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(await db.productos.count()).toBe(0);
    expect(await productoSucursal()).toBeDefined();
    // Bandera con alcance y tienda hasta el reinicio.
    expect(borradoPendiente()).toEqual({ borrarRespaldos: false, alcance: 'tienda', tiendaId: 'principal' });
    expect(await terminarBorradoPendiente({ sinSignOutRemoto: true })).toBe(true);
    expect(await productoSucursal()).toBeDefined();
  });
});
