/**
 * Multi-tienda, zona UI (2026-12-24): sección Tiendas en Ajustes y
 * selector de la barra.
 *
 * - Con 1 tienda: menú de 6 filas como siempre y entrada discreta a
 *   Tiendas; sin selector destacado.
 * - Con >1: fila destacada con la activa nombrada, lista con la
 *   activa marcada y cambio en 2 toques (menú → tienda) con recarga.
 * - Crear con nombre en diálogo, renombrar (la activa sincroniza la
 *   configuración) y eliminar no principal con confirmación fuerte
 *   (alcance + escribir el nombre) y PIN si está activo.
 * - La principal nunca ofrece eliminar.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import AppIcon from '../src/components/AppIcon.vue';
import AjustesModal from '../src/components/AjustesModal.vue';
import {
  leerRegistro,
  tiendaActiva,
  nombreDbActiva,
  crearTienda,
  renombrarTienda,
  esPrincipal,
} from '../src/services/registroTiendas';
import { eliminarTienda } from '../src/services/eliminarTienda';

// Mismo stub passthrough de reka-ui que ajustes-estructura.test.js:
// el Dialog real no renderiza su contenido en happy-dom.
vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: passthrough('DialogContent'),
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

const CLAVE = 'tiendaPro:registroTiendas';
let recargar;

function sembrarRegistro(tiendas, activaId = 'principal') {
  localStorage.setItem(CLAVE, JSON.stringify({ version: 1, activaId, tiendas }));
}

function principal(nombre = 'Tienda principal') {
  return {
    id: 'principal',
    nombre,
    dbNombre: 'TiendaProDB',
    rol: 'independiente',
    creadaEn: '2026-12-24T00:00:00.000Z',
  };
}

function otra(id = 'sucursal-1', nombre = 'Sucursal Centro') {
  return {
    id,
    nombre,
    dbNombre: 'TiendaProDB-' + id,
    rol: 'independiente',
    creadaEn: '2026-12-24T00:00:00.000Z',
  };
}

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
  window.Notification = Object.assign(vi.fn(), {
    permission: 'granted',
    requestPermission: vi.fn().mockResolvedValue('granted'),
  });
  recargar = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
  const config = useConfigStore();
  config.cfg.nombre = 'Tienda Pro';
  config.cfg.pin = '';
  config.cfg.pinActivo = false;
});

afterEach(() => {
  recargar?.mockRestore();
});

function montarAjustes() {
  const ui = useUIStore();
  ui.ajustesAbierto = true;
  return mount(AjustesModal, {
    props: { otraPestana: false },
    global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
  });
}

async function abrirTiendas(w) {
  const fila = w.find('[data-menu="tiendas"]');
  expect(fila.exists(), 'no existe la entrada a Tiendas').toBe(true);
  await fila.trigger('click');
  await flushPromises();
  const seccion = w.find('[data-seccion="tiendas"]');
  expect(seccion.exists(), 'no se abrió la sección Tiendas').toBe(true);
  return seccion;
}

/** Responde el prompt abierto (crear/renombrar/escribir nombre/PIN). */
async function responderPrompt(valor) {
  const ui = useUIStore();
  expect(ui.prompt.activo, 'no hay prompt abierto').toBe(true);
  ui.prompt.value = valor;
  ui.okPrompt();
  await flushPromises();
}

describe('registroTiendas (contrato asumido por la UI)', () => {
  it('sin registro siembra la principal con la base histórica', () => {
    const registro = leerRegistro();
    expect(registro.version).toBe(1);
    expect(registro.activaId).toBe('principal');
    expect(registro.tiendas).toHaveLength(1);
    expect(tiendaActiva().dbNombre).toBe('TiendaProDB');
    expect(nombreDbActiva()).toBe('TiendaProDB');
    expect(esPrincipal()).toBe(true);
  });

  it('crear usa id nuevo y base TiendaProDB-<id>, sin cambiar la activa', () => {
    leerRegistro();
    const creada = crearTienda('Sucursal Centro');
    expect(creada.id).not.toBe('principal');
    expect(creada.dbNombre).toBe('TiendaProDB-' + creada.id);
    expect(leerRegistro().activaId).toBe('principal');
    expect(() => crearTienda('sucursal centro')).toThrow(/Ya hay una tienda/);
    expect(() => crearTienda('   ')).toThrow(/Escribe un nombre/);
  });

  it('renombrar y eliminar protegen la principal', async () => {
    leerRegistro();
    const creada = crearTienda('Sucursal Centro');
    renombrarTienda(creada.id, 'Sucursal Norte');
    expect(leerRegistro().tiendas.find((t) => t.id === creada.id).nombre).toBe('Sucursal Norte');
    await expect(eliminarTienda('principal')).rejects.toThrow(/principal no se puede eliminar/);
    await eliminarTienda(creada.id);
    expect(leerRegistro().tiendas).toHaveLength(1);
  });
});

describe('Ajustes → Tiendas con una sola tienda', () => {
  it('menú de 6 filas y entrada discreta, sin selector destacado', async () => {
    sembrarRegistro([principal()]);
    const w = montarAjustes();
    expect(w.findAll('.ajustes-menu-row')).toHaveLength(6);
    const discreta = w.find('[data-menu="tiendas"]');
    expect(discreta.exists()).toBe(true);
    expect(discreta.classes()).toContain('ajustes-menu-discreta');
    expect(discreta.classes()).not.toContain('ajustes-menu-row');
    expect(discreta.text()).toContain('Crear otra tienda');
    w.unmount();
  });

  it('la lista marca la activa, no ofrece eliminar la principal y ofrece crear', async () => {
    sembrarRegistro([principal()]);
    const w = montarAjustes();
    const seccion = await abrirTiendas(w);
    const filas = seccion.findAll('[data-tienda]');
    expect(filas).toHaveLength(1);
    expect(filas[0].attributes('aria-current')).toBe('true');
    expect(seccion.text()).toContain('Activa');
    expect(seccion.find('[data-eliminar="principal"]').exists()).toBe(false);
    expect(seccion.find('[data-accion="crear-tienda"]').exists()).toBe(true);
    w.unmount();
  });
});

describe('Ajustes → Tiendas con varias tiendas', () => {
  it('fila destacada con la activa nombrada y cambio en 2 toques con recarga', async () => {
    sembrarRegistro([principal(), otra()]);
    useConfigStore().cfg.nombre = 'La Esquina';
    const w = montarAjustes();
    const fila = w.find('[data-menu="tiendas"]');
    expect(fila.classes()).toContain('ajustes-menu-row');
    expect(fila.text()).toContain('Activa: La Esquina');
    expect(fila.text()).toContain('2 tiendas');

    // Toque 1: abrir Tiendas. Toque 2: la otra tienda.
    const seccion = await abrirTiendas(w);
    expect(seccion.findAll('[data-tienda]')).toHaveLength(2);
    expect(seccion.find('[data-tienda="principal"]').attributes('aria-current')).toBe('true');
    await seccion.find('[data-tienda="sucursal-1"]').trigger('click');
    await flushPromises();
    expect(leerRegistro().activaId).toBe('sucursal-1');
    expect(recargar).toHaveBeenCalledTimes(1);
    w.unmount();
  });

  it('tocar la tienda ya activa no cambia ni recarga', async () => {
    sembrarRegistro([principal(), otra()]);
    const w = montarAjustes();
    const seccion = await abrirTiendas(w);
    await seccion.find('[data-tienda="principal"]').trigger('click');
    await flushPromises();
    expect(leerRegistro().activaId).toBe('principal');
    expect(recargar).not.toHaveBeenCalled();
    w.unmount();
  });

  it('crear pide el nombre en diálogo y ofrece cambiar a la nueva', async () => {
    sembrarRegistro([principal()]);
    const w = montarAjustes();
    const seccion = await abrirTiendas(w);
    await seccion.find('[data-accion="crear-tienda"]').trigger('click');
    await flushPromises();
    const ui = useUIStore();
    expect(ui.prompt.titulo).toBe('Crear tienda');
    await responderPrompt('Sucursal Centro');
    const registro = leerRegistro();
    expect(registro.tiendas).toHaveLength(2);
    expect(registro.tiendas[1].nombre).toBe('Sucursal Centro');
    expect(registro.activaId).toBe('principal');
    // Ofrece cambiar ahora; al aceptar, cambia y recarga.
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toBe('Tienda creada');
    ui.okConfirm();
    await flushPromises();
    expect(leerRegistro().activaId).toBe(registro.tiendas[1].id);
    expect(recargar).toHaveBeenCalledTimes(1);
    w.unmount();
  });

  it('crear con nombre repetido no crea nada', async () => {
    sembrarRegistro([principal(), otra()]);
    const w = montarAjustes();
    const seccion = await abrirTiendas(w);
    await seccion.find('[data-accion="crear-tienda"]').trigger('click');
    await flushPromises();
    await responderPrompt('Sucursal Centro');
    expect(leerRegistro().tiendas).toHaveLength(2);
    expect(useUIStore().confirm.activo).toBe(false);
    w.unmount();
  });

  it('renombrar otra tienda y renombrar la activa sincroniza la configuración', async () => {
    sembrarRegistro([principal(), otra()]);
    const w = montarAjustes();
    const seccion = await abrirTiendas(w);

    await seccion.find('[data-renombrar="sucursal-1"]').trigger('click');
    await flushPromises();
    expect(useUIStore().prompt.value).toBe('Sucursal Centro');
    await responderPrompt('Sucursal Norte');
    expect(leerRegistro().tiendas.find((t) => t.id === 'sucursal-1').nombre).toBe('Sucursal Norte');

    await seccion.find('[data-renombrar="principal"]').trigger('click');
    await flushPromises();
    await responderPrompt('La Esquina');
    expect(leerRegistro().tiendas.find((t) => t.id === 'principal').nombre).toBe('La Esquina');
    expect(useConfigStore().cfg.nombre).toBe('La Esquina');
    w.unmount();
  });

  it('eliminar exige alcance + escribir el nombre exacto (sin PIN no pide PIN)', async () => {
    sembrarRegistro([principal(), otra()]);
    const w = montarAjustes();
    const seccion = await abrirTiendas(w);
    const ui = useUIStore();

    await seccion.find('[data-eliminar="sucursal-1"]').trigger('click');
    await flushPromises();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.msg).toContain('No se puede deshacer');
    ui.okConfirm();
    await flushPromises();
    expect(ui.prompt.titulo).toBe('Confirmar eliminación');

    // Nombre que no coincide: no se elimina nada.
    await responderPrompt('Otra cosa');
    expect(leerRegistro().tiendas).toHaveLength(2);

    await seccion.find('[data-eliminar="sucursal-1"]').trigger('click');
    await flushPromises();
    ui.okConfirm();
    await flushPromises();
    await responderPrompt('Sucursal Centro');
    // Eliminar borra base y copias con imports dinámicos: se espera a
    // que termine de verdad, no a un flush.
    await vi.waitFor(() => expect(leerRegistro().tiendas).toHaveLength(1));
    expect(recargar).not.toHaveBeenCalled();
    w.unmount();
  });

  it('eliminar con PIN activo pide el PIN y solo elimina si es correcto', async () => {
    sembrarRegistro([principal(), otra()]);
    const config = useConfigStore();
    config.cfg.pin = '1234';
    config.cfg.pinActivo = true;
    const w = montarAjustes();
    const seccion = await abrirTiendas(w);
    const ui = useUIStore();

    async function intentarEliminar(pin) {
      await seccion.find('[data-eliminar="sucursal-1"]').trigger('click');
      await flushPromises();
      ui.okConfirm();
      await flushPromises();
      await responderPrompt('Sucursal Centro');
      expect(ui.prompt.activo).toBe(true);
      expect(ui.prompt.titulo).toBe('PIN de seguridad');
      await responderPrompt(pin);
      await flushPromises();
    }

    await intentarEliminar('9999');
    expect(leerRegistro().tiendas).toHaveLength(2);

    await intentarEliminar('1234');
    await vi.waitFor(() => expect(leerRegistro().tiendas).toHaveLength(1));
    w.unmount();
  });

  it('eliminar la tienda activa en otra pestaña no la borra; la cargada aquí es la principal', async () => {
    // Esta pestaña cargó en la principal; el registro marca activa la
    // sucursal porque otra pestaña cambió a ella (P1-1). La lista
    // marca la cargada y eliminar la de la otra pestaña se rechaza
    // sin prometer un borrado que dejaría esa pestaña sin base.
    sembrarRegistro([principal(), otra()], 'sucursal-1');
    const w = montarAjustes();
    const seccion = await abrirTiendas(w);
    const ui = useUIStore();
    expect(seccion.find('[data-tienda="principal"]').attributes('aria-current')).toBe('true');
    await seccion.find('[data-eliminar="sucursal-1"]').trigger('click');
    await flushPromises();
    expect(ui.confirm.activo).toBe(false);
    expect(leerRegistro().tiendas).toHaveLength(2);
    // Tocar la cargada restaura la activa sin recargar.
    await seccion.find('[data-tienda="principal"]').trigger('click');
    await flushPromises();
    expect(leerRegistro().activaId).toBe('principal');
    expect(recargar).not.toHaveBeenCalled();
    w.unmount();
  });

  it('respaldo ofrece copia de todas las tiendas solo con varias, cifrada y sin cifrar', async () => {
    const { useBackupStore } = await import('../src/stores/useBackupStore');
    sembrarRegistro([principal(), otra()]);
    const w = montarAjustes();
    await w.find('[data-menu="datos"]').trigger('click');
    await flushPromises();
    const boton = w.find('[data-accion="exportar-todas"]');
    expect(boton.exists()).toBe(true);
    expect(boton.text()).toContain('todas las tiendas');
    await boton.trigger('click');
    await flushPromises();
    const backup = useBackupStore();
    const todas = vi.spyOn(backup, 'exportarTodas').mockResolvedValue(undefined);
    const todasCifrado = vi.spyOn(backup, 'exportarTodasCifrado').mockResolvedValue(undefined);
    await w.find('[data-accion="exportar-todas-plano"]').trigger('click');
    await flushPromises();
    expect(todas).toHaveBeenCalledTimes(1);
    expect(todasCifrado).not.toHaveBeenCalled();
    await w.find('[data-accion="exportar-todas"]').trigger('click');
    await flushPromises();
    await w.find('[data-accion="exportar-todas-cifrado"]').trigger('click');
    await flushPromises();
    expect(todasCifrado).toHaveBeenCalledTimes(1);
    w.unmount();

    // Con una sola tienda no se ofrece: sería la misma copia.
    sembrarRegistro([principal()]);
    useUIStore().ajustesSeccion = null;
    const w2 = montarAjustes();
    await w2.find('[data-menu="datos"]').trigger('click');
    await flushPromises();
    expect(w2.find('[data-accion="exportar-todas"]').exists()).toBe(false);
    w2.unmount();
  });
});

describe('selector de tiendas en la barra (superficie)', () => {
  it('App muestra el selector solo con varias tiendas y abre Ajustes → Tiendas', () => {
    const app = readFileSync('src/App.vue', 'utf8');
    expect(app).toContain('data-accion="selector-tiendas"');
    expect(app).toContain('hayVariasTiendas && !modoEmpleadoEfectivo');
    expect(app).toContain("ui.ajustesSeccion = 'tiendas'");
    expect(app).toContain('nombreTiendaVisible');
  });

  it('el selector no usa brillos (sin glow)', () => {
    const css = readFileSync('src/styles/base.css', 'utf8');
    const bloque = css.slice(css.indexOf('.selector-tiendas {'), css.indexOf('.selector-tiendas:hover'));
    expect(bloque).not.toContain('box-shadow');
    expect(bloque).not.toContain('text-shadow');
    expect(bloque).not.toContain('filter');
  });
});
