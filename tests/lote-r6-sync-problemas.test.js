/**
 * Lote r6 (B6 — Sync problemas): W-P1..W-P10.
 *
 * - W-P1: descartes paginados (`listarDescartesPagina`) y nombres de tabla
 *   para `turnos`/`fiados`; el listado vive también en «Nube y cuenta»
 *   (el componente se prueba en tests/lote-r6-componentes.test.js).
 * - W-P2: la pausa de sync tras restaurar vale también para WiFi (el
 *   aviso + botón de reanudar en SyncWifi se prueba montando el componente
 *   en tests/lote-r6-componentes.test.js).
 * - W-P3: aviso si el reloj local difiere del servidor (`medirDesfaseReloj`)
 *   y tolerancia a futuro de 5 min para cambios nuevos (24 h solo para
 *   filas reconciliadas con ts de fecha propia).
 * - W-P4: el vendor de QR rechaza con ERROR_QR_VENDOR (no reintento
 *   silencioso); el aviso de gráficos y de búsqueda se prueba en el
 *   navegador (tests/e2e-r6.spec.ts).
 * - W-P5: `aplicarActualizacion` recarga en `controllerchange` (tope 3 s).
 * - W-P6: captura de `beforeinstallprompt` e «Instalar app» (servicio +
 *   manifiesto, este último por contenido de archivo).
 * - W-P7: `validarEsquema` reutiliza `validarFilaRemota` (movCaja, arqueos,
 *   turnos, cierres, coherencia venta/cierre, cantidadVendida > inicial).
 * - W-P8: se rechaza un respaldo de versión futura (v16 actual).
 * - W-P9: fallos de emparejamiento por código/sala entre sesiones y vida
 *   de sala acortada.
 * - W-P10: el autosave «al salir» marca «pendiente» en localStorage y se
 *   completa al arrancar.
 */
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));
import 'fake-indexeddb/auto';
import { reactive } from 'vue';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';

import { db, VERSION_RESPALDO } from '../src/db';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, validarFilaRemota, TS_FUTURO_NUEVO_MS, TS_FUTURO_RECONCILIADO_MS } from '../src/sync/motor';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import {
  listarDescartesPagina,
  restaurarDescarte,
  sinReactividad,
  NOMBRES_TABLAS_DESCARTES,
  PAGINA_DESCARTES,
} from '../src/sync/descartes';
import { medirDesfaseReloj, avisoDesfaseReloj, formatearDesfase, UMBRAL_DESFASE_RELOJ_MS } from '../src/sync/reloj';
import {
  fallosAuth,
  fijarFallosAuth,
  registrarFalloAuth,
  limpiarFallosAuth,
  salaMuertaPorFallos,
  vidaSalaMs,
  MAX_FALLOS_SALA,
  VIDA_SALA_BASE_MS,
  VIDA_SALA_TRAS_FALLOS_MS,
} from '../src/sync/fallosAuth';
import { validarEsquema } from '../src/stores/backup/validarEsquema';
import { aplicarActualizacion, TOPE_RECARGA_UPDATE_MS } from '../src/services/actualizacion';
import {
  puedeInstalar,
  alBeforeInstallPrompt,
  instalarApp,
  _resetInstalacionParaTests,
} from '../src/services/instalacion';
import { useNubeStore } from '../src/stores/useNubeStore';
import { sincronizarPorCanal } from '../src/sync/enlace';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
import { toastMsg } from '../src/utils/toast';

// W-P10: BackupFolder mockeado (como en tests/autosave-atomico.test.js).
const mocksAutosave = vi.hoisted(() => ({
  backup: { guardar: vi.fn(async () => 'backup-test.json.gz'), rotar: vi.fn(async () => 0) },
}));
vi.mock('../src/services/backupFolder', () => ({
  BackupFolder: mocksAutosave.backup,
  esErrorCuota: () => false,
}));
vi.mock('../src/services/platform', () => ({ esNativo: () => false }));
vi.mock('@capacitor/app', () => ({ App: { addListener: vi.fn() } }));

import { Autosave, marcarPendienteAlSalir, hayPendienteAlSalir } from '../src/services/autosave';

const A = new TiendaProDB('R6SyncA');
const B = new TiendaProDB('R6SyncB');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };

const limpiar = async (ctx) => {
  for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
  await ctx.db.cambios.clear();
  await ctx.db.descartes.clear();
  await ctx.db.syncMeta.clear();
};

beforeEach(async () => {
  setActivePinia(createPinia());
  await Promise.all([db.descartes.clear(), limpiar(ctxA), limpiar(ctxB)]);
  toastMsg.mockClear();
  _resetInstalacionParaTests();
  try {
    localStorage.clear();
  } catch {
    // happy-dom sin localStorage: los tests de fallos usan la memoria.
  }
});

afterEach(() => {
  vi.useRealTimers();
  try {
    useNubeStore().detenerSyncFondo();
  } catch {
    // Sin Pinia activa: nada que detener.
  }
});

afterAll(async () => {
  await A.delete();
  await B.delete();
});

const fila = (tabla, id, datos, extra = {}) => ({
  tabla,
  id,
  datos,
  borrado: false,
  ts: 1000,
  dispositivo: 'dev_zzz',
  ...extra,
});

describe('W-P1: descartes paginados', () => {
  it('NOMBRES_TABLAS incluye turnos y fiados', () => {
    expect(NOMBRES_TABLAS_DESCARTES.turnos).toBe('Turnos');
    expect(NOMBRES_TABLAS_DESCARTES.fiados).toBe('Fiados');
    expect(NOMBRES_TABLAS_DESCARTES.movCaja).toBe('Movimientos de caja');
  });

  it('pagina de 20 en 20 y no muestra los remoto-invalido (pero los cuenta)', async () => {
    const lotes = [];
    for (let i = 0; i < 25; i++) {
      lotes.push({
        tabla: 'ventas',
        registroId: 'v' + i,
        ts: 1000 + i,
        origen: 'nube',
        motivo: 'reemplazado',
        datos: {},
      });
    }
    lotes.push({ tabla: 'ventas', registroId: 'mala1', ts: 1, origen: 'nube', motivo: 'remoto-invalido', datos: {} });
    lotes.push({ tabla: 'ventas', registroId: 'mala2', ts: 2, origen: 'wifi:x', motivo: 'remoto-invalido', datos: {} });
    await db.descartes.bulkAdd(lotes);

    const p1 = await listarDescartesPagina();
    expect(p1.items).toHaveLength(PAGINA_DESCARTES);
    expect(p1.hayMas).toBe(true);
    expect(p1.invalidos).toBe(2);
    expect(p1.items.every((d) => d.motivo !== 'remoto-invalido')).toBe(true);
    // Los más nuevos primero.
    expect(p1.items[0].registroId).toBe('v24');

    const p2 = await listarDescartesPagina({ ultimoId: p1.ultimoId });
    expect(p2.items).toHaveLength(5);
    expect(p2.hayMas).toBe(false);
    expect(p2.invalidos).toBe(2);
    const todos = [...p1.items, ...p2.items].map((d) => d.registroId);
    expect(new Set(todos).size).toBe(25);

    const p3 = await listarDescartesPagina({ ultimoId: p2.ultimoId });
    expect(p3.items).toHaveLength(0);
    expect(p3.hayMas).toBe(false);
  });

  it('sin descartes devuelve página vacía', async () => {
    const p = await listarDescartesPagina();
    expect(p).toEqual({
      items: [],
      hayMas: false,
      ultimoId: null,
      invalidos: 0,
      rechazadosServidor: 0,
      fusionados: 0,
    });
  });

  it('restaurar funciona aunque los datos vengan reactivos (como desde el listado)', async () => {
    // El listado muestra los descartes desde un `ref`: los datos llegan
    // como proxy reactivo y un proxy no se puede guardar en IndexedDB.
    await db.descartes.add({
      tabla: 'ventas',
      registroId: 'v1',
      ts: 1,
      origen: 'nube',
      motivo: 'reemplazado',
      datos: {
        id: 'v1',
        fecha: '2026-12-07',
        total: 100,
        items: [{ nombre: 'Arroz', precio: 100, cantidad: 1, costo: 80 }],
      },
    });
    const guardado = await db.descartes.where('registroId').equals('v1').first();
    expect(await restaurarDescarte(reactive(guardado))).toEqual({ conservado: false });
    const v = await db.ventas.get('v1');
    expect(v).toBeTruthy();
    expect(v.items).toHaveLength(1);
    expect(v.items[0].nombre).toBe('Arroz');
    expect(await db.descartes.where('registroId').equals('v1').count()).toBe(0);
  });

  it('sinReactividad desenreda en profundidad y conserva las fechas', () => {
    const fecha = new Date('2026-12-07T10:00:00.000Z');
    const crudo = sinReactividad(reactive({ a: [{ b: 1 }], fecha }));
    expect(crudo.fecha).toBeInstanceOf(Date);
    expect(crudo.fecha.getTime()).toBe(fecha.getTime());
    expect(crudo.a[0].b).toBe(1);
  });
});

describe('W-P3: reloj local contra servidor', () => {
  it('las tolerancias son 5 min para cambios nuevos y 24 h para reconciliados', () => {
    expect(TS_FUTURO_NUEVO_MS).toBe(5 * 60 * 1000);
    expect(TS_FUTURO_RECONCILIADO_MS).toBe(24 * 60 * 60 * 1000);
  });

  it('un cambio nuevo con el reloj 6 min adelantado se rechaza', () => {
    const f = fila(
      'gastos',
      'g1',
      { fecha: '2026-12-07', categoria: 'otros', concepto: 'Gasto', monto: 10 },
      { ts: Date.now() + 6 * 60 * 1000 }
    );
    expect(validarFilaRemota(f)).toBe('marca temporal en el futuro');
  });

  it('un cambio nuevo con el reloj 4 min adelantado se acepta', () => {
    const f = fila(
      'gastos',
      'g1',
      { fecha: '2026-12-07', categoria: 'otros', concepto: 'Gasto', monto: 10 },
      { ts: Date.now() + 4 * 60 * 1000 }
    );
    expect(validarFilaRemota(f)).toBe(null);
  });

  it('una fila reconciliada (ts de fecha propia) admite hasta 24 h', () => {
    const ts = Date.now() + 12 * 60 * 60 * 1000;
    const f = fila('gastos', 'g1', { fecha: '2026-12-07', categoria: 'otros', concepto: 'Gasto', monto: 10 }, { ts });
    expect(validarFilaRemota(f)).toBe('marca temporal en el futuro');
    expect(validarFilaRemota(f, { reconciliada: true })).toBe(null);
    const muyLejos = fila(
      'gastos',
      'g1',
      { fecha: '2026-12-07', categoria: 'otros', concepto: 'Gasto', monto: 10 },
      { ts: Date.now() + 25 * 60 * 60 * 1000 }
    );
    expect(validarFilaRemota(muyLejos, { reconciliada: true })).toBe('marca temporal en el futuro');
  });

  it('aplicarRemotas: una fila futura nueva se descarta; la reconciliada se aplica', async () => {
    const tsFuturo = Date.now() + 12 * 60 * 60 * 1000;
    const venta = (id) => ({
      tabla: 'ventas',
      id,
      datos: {
        id,
        fecha: new Date().toISOString(),
        total: 100,
        ganancia: 20,
        items: [{ nombre: 'Arroz', precio: 100, cantidad: 1, costo: 80 }],
      },
      borrado: false,
      ts: tsFuturo,
      dispositivo: 'dev_zzz',
    });
    // Sin registro previo: cambio nuevo con 12 h de futuro → inválido.
    const r1 = await aplicarRemotas(ctxA, [venta('v-nueva')], 'nube');
    expect(r1.invalidos).toBe(1);
    expect(r1.aplicados).toBe(0);
    // Con la marca ya registrada aquí (ts de fecha propia): reconciliada → se aplica.
    await A.cambios.add({
      tabla: 'ventas',
      registroId: 'v-vieja',
      tipo: 'put',
      ts: tsFuturo,
      dispositivo: 'dev_aaa',
      propagar: 1,
    });
    const r2 = await aplicarRemotas(ctxA, [venta('v-vieja')], 'nube');
    expect(r2.invalidos).toBe(0);
    expect(r2.aplicados).toBe(1);
    expect(await A.ventas.get('v-vieja')).toBeTruthy();
  });

  it('medirDesfaseReloj usa sync_latido y corrige por mitad del ida y vuelta', async () => {
    const ahora = Date.now();
    const cliente = {
      rpc: vi.fn(async () => ({ data: new Date(ahora + 12 * 60 * 60 * 1000).toISOString(), error: null })),
    };
    const medida = await medirDesfaseReloj(cliente);
    expect(medida).not.toBe(null);
    // 12 h de desfase, con un margen de 5 s por la medición.
    expect(Math.abs(medida.desfaseMs - 12 * 60 * 60 * 1000)).toBeLessThan(5000);
    expect(cliente.rpc).toHaveBeenCalledWith('sync_latido');
  });

  it('medirDesfaseReloj devuelve null si el latido falla y no hay fallback', async () => {
    const cliente = { rpc: vi.fn(async () => ({ data: null, error: { message: 'caído' } })) };
    expect(await medirDesfaseReloj(cliente)).toBe(null);
  });

  it('avisoDesfaseReloj: sin aviso hasta 5 min; con aviso dice hacia dónde', () => {
    expect(avisoDesfaseReloj(4 * 60 * 1000)).toBe(null);
    expect(avisoDesfaseReloj(-4 * 60 * 1000)).toBe(null);
    expect(avisoDesfaseReloj(UMBRAL_DESFASE_RELOJ_MS)).toBe(null);
    const aviso = avisoDesfaseReloj(12 * 60 * 60 * 1000);
    expect(aviso).toMatch(/atrasado/);
    expect(aviso).toMatch(/12 h/);
    expect(avisoDesfaseReloj(-45 * 60 * 1000)).toMatch(/adelantado/);
    expect(formatearDesfase(90 * 60 * 1000)).toBe('1 h 30 min');
    expect(formatearDesfase(7 * 60 * 1000)).toBe('7 min');
  });

  it('el store mide el desfase y expone el aviso para «Nube y cuenta»', async () => {
    const nube = useNubeStore();
    expect(nube.avisoReloj).toBe(null);
    const cliente = {
      rpc: vi.fn(async () => ({ data: new Date(Date.now() + 60 * 60 * 1000).toISOString(), error: null })),
    };
    await nube.medirRelojSiToca(cliente);
    expect(nube.desfaseRelojMs).not.toBe(null);
    expect(Math.abs(nube.desfaseRelojMs - 60 * 60 * 1000)).toBeLessThan(5000);
    expect(nube.avisoReloj).toMatch(/atrasado/);
    // La segunda medida antes de 30 min no vuelve a llamar al latido.
    await nube.medirRelojSiToca(cliente);
    expect(cliente.rpc).toHaveBeenCalledTimes(1);
  });
});

describe('W-P5: aplicarActualizacion', () => {
  function swFalso() {
    const listeners = {};
    return {
      listeners,
      sw: {
        getRegistration: vi.fn(async () => ({ waiting: { postMessage: vi.fn() } })),
        addEventListener: vi.fn((tipo, fn) => {
          listeners[tipo] = fn;
        }),
      },
    };
  }

  it('recarga cuando el SW nuevo toma el control, una sola vez', async () => {
    const { sw, listeners } = swFalso();
    const recargar = vi.fn();
    const p = aplicarActualizacion({
      serviceWorker: sw,
      recargar,
      esperar: () => new Promise((r) => setTimeout(r, 50)),
    });
    // Dar tiempo a que se registre el listener y se pida SKIP_WAITING.
    await new Promise((r) => setTimeout(r, 10));
    expect(sw.getRegistration).toHaveBeenCalled();
    listeners.controllerchange();
    listeners.controllerchange();
    await p;
    expect(recargar).toHaveBeenCalledTimes(1);
  });

  it('si controllerchange no llega, el tope de 3 s recarga igual', async () => {
    const { sw } = swFalso();
    const recargar = vi.fn();
    await aplicarActualizacion({
      serviceWorker: sw,
      recargar,
      topeMs: 5,
      esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
    });
    expect(recargar).toHaveBeenCalledTimes(1);
    expect(TOPE_RECARGA_UPDATE_MS).toBe(3000);
  });

  it('sin service worker recarga directo', async () => {
    const recargar = vi.fn();
    await aplicarActualizacion({ serviceWorker: null, recargar });
    expect(recargar).toHaveBeenCalledTimes(1);
  });
});

describe('W-P6: instalación de la app', () => {
  function eventoFalso(outcome) {
    const e = new Event('beforeinstallprompt');
    e.preventDefault();
    return Object.assign(e, {
      prompt: vi.fn(async () => undefined),
      userChoice: Promise.resolve({ outcome, platform: 'web' }),
    });
  }

  it('captura beforeinstallprompt y ofrece instalar', async () => {
    expect(puedeInstalar.value).toBe(false);
    const e = eventoFalso('accepted');
    alBeforeInstallPrompt(e);
    expect(puedeInstalar.value).toBe(true);
    expect(await instalarApp()).toBe(true);
    expect(e.prompt).toHaveBeenCalled();
    expect(puedeInstalar.value).toBe(false);
  });

  it('si el usuario descarta, no se instala y el botón desaparece', async () => {
    alBeforeInstallPrompt(eventoFalso('dismissed'));
    expect(await instalarApp()).toBe(false);
    expect(puedeInstalar.value).toBe(false);
  });

  it('sin evento guardado no hay nada que instalar', async () => {
    expect(await instalarApp()).toBe(false);
  });

  it('el manifiesto tiene theme_color #15803d, maskable dedicado y screenshots', () => {
    const config = readFileSync('vite.config.ts', 'utf8');
    expect(config).toContain("theme_color: '#15803d'");
    expect(config).toContain('icon-maskable-512.png');
    expect(config).toContain("purpose: 'maskable'");
    expect(config).toContain('screenshots/inicio-540.png');
    expect(config).toContain('screenshots/ventas-540.png');
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain('content="#15803d"');
    expect(html).not.toContain('#2196F3');
  });
});

describe('W-P7: validarEsquema reutiliza validarFilaRemota', () => {
  const base = { productos: [{ id: 'p1', nombre: 'X', precio: 10 }] };

  it('rechaza movCaja con monto negativo', () => {
    const r = validarEsquema({
      ...base,
      movCaja: [{ id: 'm1', fecha: '2026-12-07', tipo: 'salida', concepto: 'X', monto: -5 }],
    });
    expect(r.ok).toBe(false);
    expect(r.errores.join(' ')).toMatch(/movCaja/);
  });

  it('rechaza arqueo con cajaFísica negativa y con billetes que no cuadran', () => {
    const r1 = validarEsquema({
      ...base,
      arqueos: [{ id: 'a1', fecha: '2026-12-07', cajaFisica: -1, cajaSistema: 0 }],
    });
    expect(r1.ok).toBe(false);
    expect(r1.errores.join(' ')).toMatch(/arqueos/);
    const r2 = validarEsquema({
      ...base,
      arqueos: [{ id: 'a1', fecha: '2026-12-07', cajaFisica: 500, cajaSistema: 500, billetes: { 1000: 1 } }],
    });
    expect(r2.ok).toBe(false);
    expect(r2.errores.join(' ')).toMatch(/billetes incoherente/);
    // El mismo arqueo con billetes que cuadran pasa.
    const r3 = validarEsquema({
      ...base,
      arqueos: [{ id: 'a1', fecha: '2026-12-07', cajaFisica: 1000, cajaSistema: 1000, billetes: { 1000: 1 } }],
    });
    expect(r3.ok).toBe(true);
  });

  it('rechaza turno con diferencia incoherente y acepta uno abierto', () => {
    const r = validarEsquema({
      ...base,
      turnos: [
        {
          id: 't1',
          fechaApertura: '2026-12-07T08:00:00.000Z',
          fechaCierre: '2026-12-07T18:00:00.000Z',
          estado: 'cerrado',
          efectivoInicial: 0,
          efectivoEsperado: 90,
          efectivoContado: 100,
          diferencia: 5,
        },
      ],
    });
    expect(r.ok).toBe(false);
    expect(r.errores.join(' ')).toMatch(/turnos/);
    expect(r.errores.join(' ')).toMatch(/diferencia incoherente/);
    const abierto = validarEsquema({
      ...base,
      turnos: [{ id: 't1', fechaApertura: '2026-12-07T08:00:00.000Z', estado: 'abierto', efectivoInicial: 0 }],
    });
    expect(abierto.ok).toBe(true);
  });

  it('rechaza cierre con ganancia bruta incoherente; con sobrantes cuadra', () => {
    const malo = validarEsquema({
      ...base,
      cierres: [
        {
          id: 'c1',
          fechaCierre: '2026-12-07',
          periodoInicio: '2026-12-01',
          periodoFin: '2026-12-07',
          ventas: 100,
          cogs: 40,
          gananciaBruta: 50,
          gastos: 0,
          mermas: 0,
          ganancia: 50,
        },
      ],
    });
    expect(malo.ok).toBe(false);
    expect(malo.errores.join(' ')).toMatch(/ganancia bruta incoherente/);
    // La ganancia suma sobrantes y ajustes de arqueo (cerrarPeriodo, C1/E10).
    const bueno = validarEsquema({
      ...base,
      cierres: [
        {
          id: 'c1',
          fechaCierre: '2026-12-07',
          periodoInicio: '2026-12-01',
          periodoFin: '2026-12-07',
          ventas: 100,
          cogs: 40,
          gananciaBruta: 60,
          gastos: 10,
          mermas: 0,
          sobrantes: 5,
          ajustesArqueo: 0,
          ganancia: 55,
        },
      ],
    });
    expect(bueno.ok).toBe(true);
    const periodoMal = validarEsquema({
      ...base,
      cierres: [
        {
          id: 'c1',
          fechaCierre: '2026-12-07',
          periodoInicio: '2026-12-07',
          periodoFin: '2026-12-01',
          ventas: 0,
          cogs: 0,
          gananciaBruta: 0,
          gastos: 0,
          mermas: 0,
          ganancia: 0,
        },
      ],
    });
    expect(periodoMal.ok).toBe(false);
    expect(periodoMal.errores.join(' ')).toMatch(/periodoFin anterior/);
  });

  it('rechaza venta con total incoherente y lote con vendida mayor que inicial', () => {
    const venta = validarEsquema({
      ...base,
      ventas: [
        {
          id: 'v1',
          fecha: '2026-12-07',
          total: 150,
          ganancia: 20,
          items: [{ nombre: 'Arroz', precio: 100, cantidad: 2, costo: 80 }],
        },
      ],
    });
    expect(venta.ok).toBe(false);
    expect(venta.errores.join(' ')).toMatch(/total incoherente/);
    const lote = validarEsquema({
      ...base,
      lotes: [{ id: 'l1', productoId: 'p1', fecha: '2026-12-07', cantidadInicial: 10, cantidadVendida: 11, costo: 5 }],
    });
    expect(lote.ok).toBe(false);
    expect(lote.errores.join(' ')).toMatch(/cantidad vendida mayor/);
    // Venta y lote coherentes pasan.
    const bueno = validarEsquema({
      ...base,
      ventas: [
        {
          id: 'v1',
          fecha: '2026-12-07',
          total: 200,
          ganancia: 40,
          items: [{ nombre: 'Arroz', precio: 100, cantidad: 2, costo: 80 }],
        },
      ],
      lotes: [{ id: 'l1', productoId: 'p1', fecha: '2026-12-07', cantidadInicial: 10, cantidadVendida: 4, costo: 5 }],
    });
    expect(bueno.ok).toBe(true);
  });
});

describe('W-P8: respaldo de versión futura', () => {
  it('VERSION_RESPALDO es la versión actual del esquema (v17)', () => {
    expect(VERSION_RESPALDO).toBe(17);
  });

  it('rechaza versión futura y acepta la actual', () => {
    const futuro = validarEsquema({ productos: [{ id: 'p1', nombre: 'X', precio: 10 }], version: 18 });
    expect(futuro.ok).toBe(false);
    expect(futuro.errores.join(' ')).toMatch(/versión futura/);
    expect(futuro.errores.join(' ')).toMatch(/v18/);
    expect(validarEsquema({ productos: [{ id: 'p1', nombre: 'X', precio: 10 }], version: 17 }).ok).toBe(true);
    expect(validarEsquema({ productos: [{ id: 'p1', nombre: 'X', precio: 10 }], version: 16 }).ok).toBe(true);
  });

  it('RESPALDOS.md dice v17 (y SEGURIDAD.md también)', () => {
    expect(readFileSync('docs/RESPALDOS.md', 'utf8')).toContain('versión 17');
    expect(readFileSync('docs/RESPALDOS.md', 'utf8')).not.toContain('versión 11');
    expect(readFileSync('docs/SEGURIDAD.md', 'utf8')).toContain('formato v17');
  });
});

describe('W-P9: fallos de emparejamiento entre sesiones', () => {
  it('cuenta fallos por código y los limpia', () => {
    const codigo = '123456';
    expect(fallosAuth(codigo)).toBe(0);
    expect(registrarFalloAuth(codigo)).toBe(1);
    expect(registrarFalloAuth(codigo)).toBe(2);
    expect(fallosAuth(codigo)).toBe(2);
    expect(fallosAuth('654321')).toBe(0);
    limpiarFallosAuth(codigo);
    expect(fallosAuth(codigo)).toBe(0);
    fijarFallosAuth(codigo, 2);
    expect(fallosAuth(codigo)).toBe(2);
    fijarFallosAuth(codigo, 0);
    expect(fallosAuth(codigo)).toBe(0);
  });

  it('la sala muere a los 3 fallos y vive menos tras 2', () => {
    expect(MAX_FALLOS_SALA).toBe(3);
    expect(vidaSalaMs('000001')).toBe(VIDA_SALA_BASE_MS);
    fijarFallosAuth('000001', 1);
    expect(vidaSalaMs('000001')).toBe(VIDA_SALA_BASE_MS);
    expect(salaMuertaPorFallos('000001')).toBe(false);
    fijarFallosAuth('000001', 2);
    expect(vidaSalaMs('000001')).toBe(VIDA_SALA_TRAS_FALLOS_MS);
    fijarFallosAuth('000001', 3);
    expect(salaMuertaPorFallos('000001')).toBe(true);
  });

  it('el enlace suma fallos previos: con 2 acumulados, un código malo bloquea la sala', async () => {
    const receptores = [[], []];
    const lado = (yo) => ({
      abierto: Promise.resolve(),
      enviar: (texto) => {
        setTimeout(() => {
          for (const f of receptores[1 - yo]) f(texto);
        }, 0);
      },
      alRecibir: (fn) => {
        receptores[yo].push(fn);
      },
      cerrar: () => undefined,
    });
    const avisados = [];
    const creador = sincronizarPorCanal(ctxA, lado(0), {
      sinActividadMs: 5000,
      esperaConexionMs: 5000,
      esperarAuth: () => Promise.resolve(),
      auth: { esperado: '123456', fallosPrevios: 2, alFalloAuth: (n) => avisados.push(n) },
    });
    const union = sincronizarPorCanal(ctxB, lado(1), {
      sinActividadMs: 5000,
      esperaConexionMs: 5000,
      auth: { enviar: '000000' },
    });
    const [rCreador, rUnion] = await Promise.allSettled([creador, union]);
    expect(rCreador.status).toBe('rejected');
    expect(rCreador.reason.message).toBe('codigo-emparejamiento-bloqueado');
    expect(rUnion.status).toBe('rejected');
    expect(rUnion.reason.message).toBe('codigo-emparejamiento-incorrecto');
    expect(avisados).toEqual([3]);
  });

  it('la doc ya no miente sobre STUN y dice que el límite es por sala', () => {
    const doc = readFileSync('docs/SINCRONIZACION.md', 'utf8');
    expect(doc).not.toContain('sin STUN/TURN (solo red local)');
    expect(doc).toContain('stun.l.google.com:19302');
    expect(doc).toContain('3 códigos incorrectos por sala');
  });
});

describe('W-P10: autosave al salir es best-effort con marca pendiente', () => {
  it('marcar pendiente deja la marca y verificarAlArrancar la completa', async () => {
    await Autosave.init({ getData: () => ({ version: 1 }) });
    expect(hayPendienteAlSalir()).toBe(false);
    marcarPendienteAlSalir();
    expect(hayPendienteAlSalir()).toBe(true);
    await Autosave.verificarAlArrancar();
    expect(mocksAutosave.backup.guardar).toHaveBeenCalled();
    expect(hayPendienteAlSalir()).toBe(false);
  });

  it('RESPALDOS.md documenta el autosave al salir como best-effort', () => {
    expect(readFileSync('docs/RESPALDOS.md', 'utf8')).toMatch(/best-effort/);
  });
});
