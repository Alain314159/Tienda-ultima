/**
 * Lote r7 (B7 — Sync mejoras): W-M1..W-M6.
 *
 * - W-M1: sin regla runtimeCaching de Google Fonts en vite.config.ts.
 * - W-M2: datosDeStores() lee directamente de Dexie, no de los stores.
 * - W-M3: la vuelta de fondo confirma conectividad real (latido
 *   sync_latido) y trata su fallo como «sin conexión», no como error.
 * - W-M4: restaurar un descarte conserva la versión reemplazada.
 * - W-M5: el banner de actualización tiene «Actualizar más tarde»
 *   (comportamiento en navegador: tests/e2e-r7.spec.ts).
 * - W-M6: el QR se dibuja con corrección de errores 'M'.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import QRCode from 'qrcode';

import { db } from '../src/db';
import { datosDeStores } from '../src/stores/exportar';
import { restaurarDescarte } from '../src/sync/descartes';
import { confirmarLatido, estadoRedLocal, hayConectividadReal } from '../src/sync/conectividad';
import { leerQr } from '../src/sync/qr';
import { useNubeStore } from '../src/stores/useNubeStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useCierresStore } from '../src/stores/useCierresStore';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
import { toastMsg } from '../src/utils/toast';

let onLineOriginal;

beforeEach(async () => {
  setActivePinia(createPinia());
  onLineOriginal = Object.getOwnPropertyDescriptor(window.navigator, 'onLine');
  await Promise.all([db.config.clear(), db.productos.clear(), db.cierres.clear()]);
  toastMsg.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  try {
    const nube = useNubeStore();
    nube.detenerSyncFondo();
  } catch {
    // Sin Pinia activa en algún test: nada que detener.
  }
  try {
    if (onLineOriginal) Object.defineProperty(window.navigator, 'onLine', onLineOriginal);
    else delete window.navigator.onLine;
  } catch {
    // happy-dom: onLine puede no ser reconfigurable; no es crítico.
  }
});

function ponerOffline() {
  Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
}

/** Convierte los módulos del QR en píxeles RGBA, como los entregaría una cámara. */
function pixeles(qr, margen = 4, escala = 4) {
  const lado = (qr.modules.size + margen * 2) * escala;
  const data = new Uint8ClampedArray(lado * lado * 4).fill(255);
  for (let y = 0; y < lado; y++) {
    for (let x = 0; x < lado; x++) {
      const f = Math.floor(y / escala) - margen;
      const c = Math.floor(x / escala) - margen;
      if (f >= 0 && c >= 0 && f < qr.modules.size && c < qr.modules.size && qr.modules.get(f, c)) {
        const i = (y * lado + x) * 4;
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
      }
    }
  }
  return { data, width: lado, height: lado };
}

describe('W-M1: sin regla de Google Fonts en el SW', () => {
  it('vite.config.ts no menciona Google Fonts y conserva la caché de vendors', () => {
    const cfg = readFileSync('vite.config.ts', 'utf8');
    expect(cfg).not.toContain('google-fonts-cache');
    expect(cfg).not.toContain('fonts.googleapis');
    expect(cfg).not.toContain('fonts.gstatic');
    expect(cfg).toContain('vendor-bajo-demanda');
  });
});

describe('W-M2: datosDeStores lee de Dexie, no de los stores', () => {
  it('un fallo de carga en memoria no vacía el respaldo', async () => {
    await db.productos.put({ id: 'p_1', nombre: 'Café' });
    await db.cierres.put({ id: 'c_1', fecha: '2026-12-06T10:00:00.000Z', total: 100 });
    // Simular el bug: los stores quedaron vacíos porque su cargador tragó el error.
    useProductosStore().productos = [];
    useCierresStore().cierres = [];

    const snap = await datosDeStores();
    expect(snap.productos).toHaveLength(1);
    expect(snap.productos[0].nombre).toBe('Café');
    expect(snap.cierres).toHaveLength(1);
  });

  it('las tablas diferidas salen aunque ningún store las haya cargado', async () => {
    await db.arqueos.put({ id: 'a_1', fecha: '2026-12-06T10:00:00.000Z', total: 50 });
    await db.distribuciones.put({ id: 'd_1', fecha: '2026-12-06T10:00:00.000Z', total: 10 });
    const snap = await datosDeStores();
    expect(snap.arqueos).toHaveLength(1);
    expect(snap.distribuciones).toHaveLength(1);
  });

  it('la cfg sale de Dexie sin el PIN', async () => {
    await db.config.put({
      key: 'cfg',
      value: { nombre: 'Mi Tienda', tema: 'dark', pin: 'pbkdf2$hash', pinActivo: true },
    });
    const snap = await datosDeStores();
    expect(snap.cfg.nombre).toBe('Mi Tienda');
    expect(snap.cfg).not.toHaveProperty('pin');
    expect(snap.cfg).not.toHaveProperty('pinActivo');
    expect(JSON.stringify(snap)).not.toContain('pbkdf2');
  });

  it('sin cfg guardada el respaldo lleva cfg vacía (no rompe)', async () => {
    const snap = await datosDeStores();
    expect(snap.version).toBe(16);
    expect(snap.cfg).toEqual({});
    expect(Array.isArray(snap.productos)).toBe(true);
  });
});

describe('W-M3: latido de conectividad real', () => {
  it('confirmarLatido: true si el servidor responde, false si hay error', async () => {
    expect(await confirmarLatido({ rpc: async () => ({ error: null }) })).toBe(true);
    expect(await confirmarLatido({ rpc: async () => ({ error: { message: 'nope' } }) })).toBe(false);
    expect(
      await confirmarLatido({
        rpc: async () => {
          throw new TypeError('Failed to fetch');
        },
      })
    ).toBe(false);
  });

  it('confirmarLatido: false si expira el tope, true si no se puede comprobar', async () => {
    expect(await confirmarLatido({ rpc: () => new Promise(() => {}) }, 20)).toBe(false);
    // Cliente sin rpc (falso de tests): no bloquear la vuelta por no poder verificar.
    expect(await confirmarLatido({})).toBe(true);
  });

  it('estadoRedLocal cae a navigator.onLine cuando el plugin no responde', async () => {
    expect(await estadoRedLocal()).toBe(true);
    ponerOffline();
    expect(await estadoRedLocal()).toBe(false);
  });

  it('hayConectividadReal es false sin red antes de tocar Supabase', async () => {
    ponerOffline();
    await expect(hayConectividadReal({ clienteSupabase: { rpc: vi.fn() } })).resolves.toBe(false);
  });

  it('vuelta de fondo sin latido: sin-nada, sin error y sin toast', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    const r = await nube.vueltaFondo({ forzar: true, verificarConectividad: async () => false });
    expect(r).toBe('sin-nada');
    expect(nube.ultimoError).toBeNull();
    expect(nube.estado.value).not.toBe('error');
    expect(toastMsg).not.toHaveBeenCalled();
  });

  it('vuelta de fondo sin sesión guardada: ni latido ni intento de restaurar', async () => {
    window.localStorage.removeItem('tp-nube-sesion');
    const nube = useNubeStore();
    const verificar = vi.fn(async () => true);
    const r = await nube.vueltaFondo({ forzar: true, verificarConectividad: verificar });
    expect(r).toBe('sin-nada');
    expect(verificar).not.toHaveBeenCalled();
    expect(nube.ultimoError).toBeNull();
  });

  it('vuelta de fondo con latido: la vuelta corre y sincroniza', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await db.productos.put({ id: 'p1', nombre: 'Uno' });
    const cliente = {
      empujar: vi.fn(async () => 1),
      tirar: vi.fn(async () => []),
    };
    nube.iniciarSyncFondo({
      cliente,
      intervaloMs: 60000,
      esperaPrimeraVueltaMs: 0,
      verificarConectividad: async () => true,
    });
    // Esperar al resultado (marcarExito), no solo a que empujar arranque:
    // entre empujar y ultimaSync hay tirar + Dexie, y bajo carga el
    // waitFor de empujar resuelve antes de que la vuelta termine (flake CI).
    await vi.waitFor(() => expect(nube.ultimaSync).toBeTruthy(), { timeout: 5000 });
    expect(cliente.empujar).toHaveBeenCalled();
    expect(nube.ultimoError).toBeNull();
    nube.detenerSyncFondo();
  });
});

describe('W-M4: restaurar un descarte conserva la versión reemplazada', () => {
  it('la versión puesta queda como descarte nuevo y la restaurada entra', async () => {
    await db.productos.put({ id: 'p_1', nombre: 'Nuevo' });
    const idDescarte = await db.descartes.add({
      tabla: 'productos',
      registroId: 'p_1',
      ts: 1000,
      origen: 'remoto',
      motivo: 'remoto-gana',
      datos: { nombre: 'Viejo' },
    });
    const { conservado } = await restaurarDescarte({
      id: idDescarte,
      tabla: 'productos',
      registroId: 'p_1',
      ts: 1000,
      origen: 'remoto',
      motivo: 'remoto-gana',
      datos: { nombre: 'Viejo' },
    });
    expect(conservado).toBe(true);
    expect((await db.productos.get('p_1')).nombre).toBe('Viejo');
    const restantes = await db.descartes.toArray();
    expect(restantes).toHaveLength(1);
    expect(restantes[0].motivo).toBe('reemplazado-al-restaurar');
    expect(restantes[0].registroId).toBe('p_1');
    expect(restantes[0].datos.nombre).toBe('Nuevo');
    // La restauración es una escritura local: nace su entrada en `cambios`.
    const cambios = await db.cambios.filter((c) => c.tabla === 'productos' && c.registroId === 'p_1').toArray();
    expect(cambios.length).toBeGreaterThan(0);
  });

  it('sin versión puesta no se crea descarte nuevo', async () => {
    const idDescarte = await db.descartes.add({
      tabla: 'productos',
      registroId: 'p_9',
      ts: 1000,
      origen: 'remoto',
      motivo: 'borrado-remoto',
      datos: { nombre: 'Rescatado' },
    });
    const { conservado } = await restaurarDescarte({
      id: idDescarte,
      tabla: 'productos',
      registroId: 'p_9',
      ts: 1000,
      origen: 'remoto',
      motivo: 'borrado-remoto',
      datos: { nombre: 'Rescatado' },
    });
    expect(conservado).toBe(false);
    expect((await db.productos.get('p_9')).nombre).toBe('Rescatado');
    expect(await db.descartes.toArray()).toHaveLength(0);
  });

  it('versión idéntica a la puesta: no se duplica el descarte', async () => {
    await db.productos.put({ id: 'p_1', nombre: 'Igual' });
    const idDescarte = await db.descartes.add({
      tabla: 'productos',
      registroId: 'p_1',
      ts: 1000,
      origen: 'remoto',
      motivo: 'remoto-gana',
      datos: { nombre: 'Igual' },
    });
    const { conservado } = await restaurarDescarte({
      id: idDescarte,
      tabla: 'productos',
      registroId: 'p_1',
      ts: 1000,
      origen: 'remoto',
      motivo: 'remoto-gana',
      datos: { nombre: 'Igual' },
    });
    expect(conservado).toBe(false);
    expect(await db.descartes.toArray()).toHaveLength(0);
  });
});

describe('W-M5: banner de actualización con «más tarde»', () => {
  it('App.vue ofrece Actualizar ahora y Actualizar más tarde (sin recarga en caliente)', () => {
    const app = readFileSync('src/App.vue', 'utf8');
    expect(app).toContain('Actualizar más tarde');
    expect(app).toContain('Actualizar ahora');
    expect(app).toContain('function posponerUpdate()');
    // El banner ya no es un div clicable que recarga al tocarlo en cualquier punto.
    expect(app).not.toContain('class="banner upd no-print" @click="aplicarUpdate"');
  });
});

describe('W-M6: QR con corrección de errores M', () => {
  it('qrACanvas dibuja con corrección M (no L)', async () => {
    const { NIVEL_CORRECCION_QR } = await import('../src/sync/qr');
    expect(NIVEL_CORRECCION_QR).toBe('M');
    const qr = readFileSync('src/sync/qr.ts', 'utf8');
    expect(qr).toContain('errorCorrectionLevel: NIVEL_CORRECCION_QR');
    expect(qr).not.toContain("errorCorrectionLevel: 'L'");
  });

  it('un QR en M se lee de vuelta con jsQR (el lector de la app)', async () => {
    const codigo = 'TP1CO-ENLACE-DE-PRUEBA-12345';
    const qr = QRCode.create(codigo, { errorCorrectionLevel: 'M' });
    expect(await leerQr(pixeles(qr))).toBe(codigo);
  });
});
