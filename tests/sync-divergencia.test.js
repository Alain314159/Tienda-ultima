/**
 * Regresión zona E: sync que diverge creyendo estar al día.
 *
 * 1. Subida que pierde el LWW contra la nube: antes contaba como
 *    enviada, el cursor de bajada ya había pasado la ganadora y este
 *    teléfono se quedaba con la perdedora para siempre («Al día»).
 *    Ahora se detecta (filas - rechazadas - aceptadas), se re-baja
 *    desde cero en la misma vuelta y converge.
 * 2. Cursores heredables entre cuentas: entrar con otra cuenta tras
 *    cerrar sesión / caducar / reiniciar heredaba cursores ajenos.
 *    Ahora la marca de cuenta dueña se comprueba antes de cada vuelta.
 * 3. Cursor WiFi sin comprobar llegada: `fin` guardaba el cursor
 *    aunque faltaran lotes o cayeran filas inválidas. Ahora solo
 *    avanza si llegó todo lo anunciado y se aplicó.
 * 4. Indicador: con divergencia conocida nunca dice «Al día».
 * 5. Deshacer importación visible en Ajustes → Datos y seguridad.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: { name: 'DialogContent', template: '<div role="dialog" aria-modal="true"><slot /></div>' },
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});
vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { TiendaProDB, db } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { sincronizarNube } from '../src/sync/nube';
import { sincronizarPorCanal, cursorDe } from '../src/sync/enlace';
import { CanalPersistente } from '../src/sync/canalPersistente';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import { useNubeStore } from '../src/stores/useNubeStore';
import { useUIStore } from '../src/stores/useUIStore';
import SyncIndicador from '../src/components/SyncIndicador.vue';
import AjustesModal from '../src/components/AjustesModal.vue';
import AppIcon from '../src/components/AppIcon.vue';

/** Nube en memoria con el contrato real: detalle {aceptadas, rechazadas}, LWW (ts, dispositivo). */
function nubeFalsa() {
  const filas = new Map();
  let version = 0;
  return {
    async empujar(lote) {
      let aceptadas = 0;
      for (const f of lote) {
        const actual = filas.get(f.tabla + '|' + f.id);
        const gana = !actual || f.ts > actual.ts || (f.ts === actual.ts && f.dispositivo > actual.dispositivo);
        if (gana) {
          filas.set(f.tabla + '|' + f.id, { ...f, version: ++version });
          aceptadas++;
        }
      }
      return { aceptadas, rechazadas: [] };
    },
    async tirar(desde, limite) {
      return [...filas.values()]
        .filter((f) => f.version > desde)
        .sort((a, b) => a.version - b.version)
        .slice(0, limite);
    },
  };
}

const A = new TiendaProDB('SyncDivergenciaA');
const B = new TiendaProDB('SyncDivergenciaB');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_bbb' }) };

const limpiarCtx = async (ctx) => {
  for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
  await ctx.db.cambios.clear();
  await ctx.db.descartes.clear();
  await ctx.db.syncMeta.clear();
};

beforeEach(async () => {
  setActivePinia(createPinia());
  await Promise.all([limpiarCtx(ctxA), limpiarCtx(ctxB)]);
  await db.syncMeta.clear();
  await db.config.clear();
  await db.productos.clear();
  await db.cambios.clear();
  await db.descartes.clear();
});
afterAll(async () => {
  await Promise.all([A.delete(), B.delete()]);
});

describe('subida que pierde contra la nube converge', () => {
  it('la perdedora no cuenta como enviada y la ganadora baja en la misma vuelta', async () => {
    const nube = nubeFalsa();
    await A.productos.put({ id: 'p1', nombre: 'Original', precio: 10 });
    await sincronizarNube(ctxA, nube);
    await sincronizarNube(ctxB, nube);
    // B edita y sube: la nube guarda la ganadora (versión posterior al
    // cursor de bajada de A).
    await B.productos.update('p1', { nombre: 'Ganadora de B' });
    await sincronizarNube(ctxB, nube);
    // A edita sin conexión con marca VIEJA (reloj atrasado): su subida
    // pierde el LWW en el servidor.
    await A.productos.update('p1', { nombre: 'Perdedora de A' });
    const cambio = await A.cambios.where('registroId').equals('p1').last();
    await A.cambios.update(cambio.id, { ts: 1 });

    const r = await sincronizarNube(ctxA, nube);
    expect(r.perdidas).toBe(1);
    expect(r.enviado).toBe(0);
    // Converge: A queda con la ganadora y la perdedora en descartes.
    expect((await A.productos.get('p1')).nombre).toBe('Ganadora de B');
    const descartes = await A.descartes.toArray();
    expect(descartes.some((d) => d.datos?.nombre === 'Perdedora de A')).toBe(true);
    // La siguiente vuelta ya no diverge ni re-baja nada.
    const r2 = await sincronizarNube(ctxA, nube);
    expect(r2.perdidas).toBe(0);
    expect(r2.aplicados).toBe(0);
  });

  it('re-bajada cortada a mitad: la marca hace repetirla en la siguiente vuelta', async () => {
    const nube = nubeFalsa();
    await B.productos.put({ id: 'p1', nombre: 'Ganadora de B', precio: 10 });
    await sincronizarNube(ctxB, nube);
    // A ya pasó la versión ganadora con su cursor y la re-bajada quedó
    // pendiente (se cortó): sin la marca no volvería a bajarla nunca.
    await A.syncMeta.put({ clave: 'nube_tirado_desde', value: 99 });
    await A.syncMeta.put({ clave: 'nube_rebajada_pendiente', value: 1 });
    const r = await sincronizarNube(ctxA, nube);
    expect(r.aplicados).toBe(1);
    expect((await A.productos.get('p1')).nombre).toBe('Ganadora de B');
    expect(await A.syncMeta.get('nube_rebajada_pendiente')).toBeUndefined();
  });
});

describe('cursores no heredables entre cuentas', () => {
  it('entrar con otra cuenta sin anterior en memoria resetea antes de sincronizar', { timeout: 90000 }, async () => {
    // Cursores y marcas de la cuenta anterior, como quedan tras cerrar
    // sesión a medias / caducar / reiniciar la app.
    await db.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    await db.syncMeta.bulkPut([
      { clave: 'nube_enviado_hasta', value: 99 },
      { clave: 'nube_tirado_desde', value: 99 },
      { clave: 'nube_estado_completo', value: { hasta: 99, cursor: null } },
      { clave: 'nube_cuarentena', value: { 'productos\u0000p9': { tabla: 'productos', id: 'p9', intentos: 3 } } },
      { clave: 'nube_cuenta_cursores', value: 'anterior@example.com' },
    ]);
    await db.config.put({ key: 'ultimaSyncNube', value: new Date().toISOString() });

    const nube = useNubeStore();
    nube.setSesion('nueva@example.com');
    const empujadas = [];
    const cliente = {
      empujar: vi.fn(async (filas) => {
        empujadas.push(...filas);
        return { aceptadas: filas.length, rechazadas: [] };
      }),
      tirar: vi.fn(async () => []),
    };
    expect(await nube.sincronizarAhora({ origen: 'manual', cliente })).toBe(true);
    // Sin reset, el cursor 99 habría dado p1 por enviado: no sube nada.
    expect(empujadas.some((f) => f.tabla === 'productos' && f.id === 'p1')).toBe(true);
    expect((await db.syncMeta.get('nube_cuenta_cursores'))?.value).toBe('nueva@example.com');
    expect(await db.syncMeta.get('nube_cuarentena')).toBeUndefined();
    expect(await db.syncMeta.get('nube_estado_completo')).toBeUndefined();
    expect((await db.syncMeta.get('nube_enviado_hasta'))?.value).toBeLessThan(99);
  });

  it('cambiar de cuenta con sesión en memoria borra todos los cursores y las marcas', async () => {
    const nube = useNubeStore();
    nube.setSesion('una@example.com');
    await nube.marcarExito();
    await db.syncMeta.bulkPut([
      { clave: 'nube_enviado_hasta', value: 7 },
      { clave: 'nube_tirado_desde', value: 7 },
      { clave: 'nube_estado_completo', value: { hasta: 7, cursor: null } },
      { clave: 'nube_cuarentena', value: { x: { tabla: 'productos', id: 'p1', intentos: 1 } } },
    ]);
    nube.setSesion('otra@example.com');
    await vi.waitFor(async () => {
      expect(await db.syncMeta.get('nube_enviado_hasta')).toBeUndefined();
      expect(await db.syncMeta.get('nube_tirado_desde')).toBeUndefined();
      expect(await db.syncMeta.get('nube_estado_completo')).toBeUndefined();
      expect(await db.syncMeta.get('nube_cuarentena')).toBeUndefined();
      expect((await db.syncMeta.get('nube_cuenta_cursores'))?.value).toBe('otra@example.com');
    });
    // La última sync era de la otra cuenta: no «Al día» heredado.
    expect(nube.ultimaSync).toBeNull();
    expect(nube.estado).not.toBe('al-dia');
  });
});

describe('indicador nunca «Al día» si diverge', () => {
  it('vuelta parcial más reciente que la completa: Sync incompleta', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueno@example.com');
    await nube.marcarExito();
    nube.ultimaSyncParcial = new Date(Date.now() + 1000).toISOString();
    const w = mount(SyncIndicador, { props: { online: true } });
    await flushPromises();
    expect(w.attributes('data-estado')).toBe('parcial');
    expect(w.text()).toContain('Sync incompleta');
    expect(w.text()).not.toContain('Al día');
    expect(w.classes()).not.toContain('sync-ok');
    w.unmount();
  });

  it('cuarentena pendiente: Sync incompleta aunque la última completa sea reciente', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueno@example.com');
    await nube.marcarExito();
    // Cuarentena real en syncMeta: el indicador la relee al montar.
    await db.syncMeta.put({
      clave: 'nube_cuarentena',
      value: {
        'productos\u0000p1': {
          tabla: 'productos',
          id: 'p1',
          motivo: 'x',
          intentos: 3,
          ts: 1,
          dispositivo: 'd',
          desde: 1,
        },
      },
    });
    await nube.actualizarPendientesRevision();
    const w = mount(SyncIndicador, { props: { online: true } });
    await flushPromises();
    expect(w.attributes('data-estado')).toBe('parcial');
    expect(w.text()).not.toContain('Al día');
    w.unmount();
  });
});

/** Canal manual: el test alimenta mensajes y captura lo enviado. */
function canalManual() {
  let receptor = null;
  const enviados = [];
  return {
    canal: {
      abierto: Promise.resolve(),
      enviar: (texto) => enviados.push(JSON.parse(texto)),
      alRecibir: (fn) => {
        receptor = fn;
      },
      cerrar: () => undefined,
    },
    enviados,
    alimentar: (m) => receptor(JSON.stringify(m)),
  };
}
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

describe('cursor WiFi solo avanza si llegó todo', () => {
  it('fin con filas que faltan: falla sin guardar cursor ni confirmar', async () => {
    const { canal, enviados, alimentar } = canalManual();
    const sesion = sincronizarPorCanal(ctxB, canal, { sinActividadMs: 5000 });
    const rechazo = expect(sesion).rejects.toThrow('recepcion-incompleta');
    await pausa(10);
    alimentar({ t: 'hola', dispositivo: 'dev_aaa' });
    await pausa(10);
    alimentar({ t: 'cab', filas: 2, hasta: 5 });
    alimentar({
      t: 'lote',
      n: 0,
      filas: [
        {
          tabla: 'productos',
          id: 'p1',
          datos: { id: 'p1', nombre: 'Uno', precio: 10 },
          borrado: false,
          ts: Date.now(),
          dispositivo: 'dev_aaa',
        },
      ],
    });
    await pausa(10);
    alimentar({ t: 'fin' });
    await rechazo;
    expect(await B.syncMeta.get(cursorDe('dev_aaa'))).toBeUndefined();
    expect(enviados.some((m) => m.t === 'fin-ok')).toBe(false);
  });

  it('estado completo: una fila que aparece tras contar no rompe la igualdad con cab', async () => {
    // Integración seguridad×sync: en la sync bidireccional real, la fila
    // del par puede aplicarse entre contarEstadoCompleto e iterar las
    // páginas. Antes viajaba una fila más de las anunciadas en `cab` y
    // el receptor cortaba con recepcion-incompleta (visto bajo carga
    // paralela en wifi-emparejamiento). El emisor recorta a lo anunciado;
    // la fila nueva tiene cambio posterior a `hasta` y viaja en el
    // incremental siguiente.
    await B.productos.put({ id: 'p1', nombre: 'Uno', precio: 10 });
    const { canal, enviados, alimentar } = canalManual();
    const sesion = sincronizarPorCanal(ctxB, canal, { sinActividadMs: 5000, filasPorLote: 1 });
    await pausa(10);
    alimentar({ t: 'hola', dispositivo: 'dev_aaa' });
    await pausa(10);
    alimentar({ t: 'pide', desde: -1 });
    // Espera a la cabecera y al primer lote (página de 1): el emisor
    // queda esperando el ack, momento exacto para que aparezca p2.
    for (let i = 0; i < 100 && !enviados.some((m) => m.t === 'lote'); i++) await pausa(10);
    const cab = enviados.find((m) => m.t === 'cab');
    expect(cab.filas).toBe(1);
    await B.productos.put({ id: 'p2', nombre: 'Dos', precio: 20 });
    alimentar({ t: 'ack', n: 0 });
    for (let i = 0; i < 100 && !enviados.some((m) => m.t === 'fin'); i++) await pausa(10);
    const filasEnviadas = enviados.filter((m) => m.t === 'lote').reduce((s, m) => s + m.filas.length, 0);
    expect(filasEnviadas).toBe(cab.filas);
    // p2 no se pierde: su cambio es posterior al `hasta` anunciado.
    const cambioP2 = await B.cambios.where('registroId').equals('p2').last();
    expect(cambioP2.id).toBeGreaterThan(cab.hasta);
    // Cierre limpio de la sesión: el par anuncia estado vacío y confirma.
    alimentar({ t: 'cab', filas: 0, hasta: 0 });
    alimentar({ t: 'fin' });
    alimentar({ t: 'fin-ok' });
    const r = await sesion;
    expect(r.enviado).toBe(1);
  });

  it('fila inválida: la sesión cierra pero el cursor no avanza y se avisa', async () => {
    const { canal, alimentar } = canalManual();
    const sesion = sincronizarPorCanal(ctxB, canal, { sinActividadMs: 5000 });
    await pausa(10);
    alimentar({ t: 'hola', dispositivo: 'dev_aaa' });
    await pausa(10);
    // El otro pide lo mío: emito mi estado (vacío) y luego recibo lo suyo.
    alimentar({ t: 'pide', desde: -1 });
    await pausa(20);
    alimentar({ t: 'cab', filas: 1, hasta: 5 });
    alimentar({
      t: 'lote',
      n: 0,
      filas: [
        {
          tabla: 'productos',
          id: 'px',
          datos: { id: 'px', nombre: 'Malo', precio: -5 },
          borrado: false,
          ts: Date.now(),
          dispositivo: 'dev_aaa',
        },
      ],
    });
    await pausa(10);
    alimentar({ t: 'fin' });
    await pausa(10);
    alimentar({ t: 'fin-ok' });
    const r = await sesion;
    expect(r.invalidos).toBe(1);
    expect(r.cursorAvanzado).toBe(false);
    expect(r.avisos.join(' ')).toContain('no se marcó como recibido');
    expect(await B.syncMeta.get(cursorDe('dev_aaa'))).toBeUndefined();
    expect(await B.productos.get('px')).toBeUndefined();
  });

  it('canal persistente: delta inválido no guarda cursor ni manda ack; el válido sí', async () => {
    const { canal, enviados, alimentar } = canalManual();
    const persistente = new CanalPersistente({
      ctx: ctxB,
      nombre: 'B',
      rol: 'empleado',
      abrirCanal: async () => canal,
      latidoMs: 100000,
      presenciaMs: 100000,
      almacen: null,
      anuncio: null,
    });
    persistente.iniciar();
    await vi.waitFor(() => expect(persistente.estado).toBe('conectado'));
    alimentar({
      t: 'delta',
      de: 'dev_aaa',
      hasta: 7,
      filas: [
        {
          tabla: 'productos',
          id: 'px',
          datos: { id: 'px', nombre: 'Malo', precio: -5 },
          borrado: false,
          ts: Date.now(),
          dispositivo: 'dev_aaa',
        },
      ],
    });
    await pausa(30);
    expect(enviados.some((m) => m.t === 'delta-ack')).toBe(false);
    expect(await B.syncMeta.get(cursorDe('dev_aaa'))).toBeUndefined();

    alimentar({
      t: 'delta',
      de: 'dev_aaa',
      hasta: 8,
      filas: [
        {
          tabla: 'productos',
          id: 'p1',
          datos: { id: 'p1', nombre: 'Uno', precio: 10 },
          borrado: false,
          ts: Date.now(),
          dispositivo: 'dev_aaa',
        },
      ],
    });
    await vi.waitFor(async () => {
      expect((await B.syncMeta.get(cursorDe('dev_aaa')))?.value).toBe(8);
    });
    expect(enviados.some((m) => m.t === 'delta-ack' && m.hasta === 8)).toBe(true);
    persistente.detener();
  });
});

describe('deshacer importación visible en Ajustes → Datos y seguridad', () => {
  it('con copia previa guardada sale el botón con texto serio y pide confirmación', async () => {
    await db.config.put({
      key: 'preImportBackup',
      value: { version: 17, fecha: '', cfg: {}, productos: [], ventas: [] },
      fecha: '2026-12-23T10:00:00.000Z',
    });
    const ui = useUIStore();
    ui.ajustesAbierto = true;
    const w = mount(AjustesModal, {
      props: { otraPestana: false },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    await w.find('[data-menu="datos"]').trigger('click');
    await flushPromises();
    const boton = w.find('[data-accion="deshacer-importacion"]');
    expect(boton.exists()).toBe(true);
    expect(boton.text()).toContain('Deshacer la última importación');
    const texto = w.find('[data-deshacer-importacion]').text();
    expect(texto).toContain('reemplaza todos los datos actuales');
    expect(texto).toContain('se pierde');
    // Pulsarlo no restaura nada sin confirmar: abre la confirmación.
    await boton.trigger('click');
    await flushPromises();
    expect(ui.confirm.activo).toBe(true);
    expect(ui.confirm.titulo).toBe('Deshacer importación');
    w.unmount();
  });

  it('sin copia previa no se ofrece deshacer nada', async () => {
    const ui = useUIStore();
    ui.ajustesAbierto = true;
    const w = mount(AjustesModal, {
      props: { otraPestana: false },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    await w.find('[data-menu="datos"]').trigger('click');
    await flushPromises();
    expect(w.find('[data-accion="deshacer-importacion"]').exists()).toBe(false);
    w.unmount();
  });
});
