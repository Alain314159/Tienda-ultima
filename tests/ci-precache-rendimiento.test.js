/**
 * Zona CI-PRECACHE-RENDIMIENTO (SIMPLIFICAR 16 + QUITAR 3 y 4 del
 * informe «Tienda Pro para una sola persona», 2026-12-22):
 * - E2E una vez por PR: e2e.yml sin trigger pull_request propio
 *   (queda llamado desde ci.yml; en push, desde deploy.yml).
 * - timeout-minutes en todo job que ejecuta (runs-on).
 * - Benches con comando: script `bench` en package.json.
 * - OTA y CSV (PapaParse) fuera del precache web, con caché runtime;
 *   QR/jsQR SIGUEN en el precache (decisión pendiente, no tocar).
 * - Lista de Ventas capada a 20 como la de Compras.
 * - Backup de arranque programado en idle tras el primer pintado
 *   (programarTrasPrimerPintado), no en el camino crítico.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useUIStore } from '../src/stores/useUIStore';
import { programarTrasPrimerPintado } from '../src/composables/useArranqueApp';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const workflow = (nombre) => parse(leer(join('.github', 'workflows', nombre)));

describe('E2E una vez por PR (QUITAR 3)', () => {
  it('e2e.yml no tiene trigger pull_request propio', () => {
    const doc = workflow('e2e.yml');
    expect(Object.keys(doc.on)).not.toContain('pull_request');
    expect(Object.keys(doc.on)).toContain('workflow_call');
    expect(Object.keys(doc.on)).toContain('workflow_dispatch');
  });

  it('ci.yml (PR) y deploy.yml (push) siguen llamando a e2e.yml', () => {
    expect(workflow('ci.yml').jobs.e2e.uses).toBe('./.github/workflows/e2e.yml');
    expect(workflow('deploy.yml').jobs.e2e.uses).toBe('./.github/workflows/e2e.yml');
    expect(Object.keys(workflow('ci.yml').on)).toContain('pull_request');
  });

  it('todo job que ejecuta tiene timeout-minutes', () => {
    const archivos = readdirSync(join(ROOT, '.github', 'workflows')).filter((f) => f.endsWith('.yml'));
    expect(archivos.length).toBeGreaterThan(0);
    for (const archivo of archivos) {
      const doc = workflow(archivo);
      for (const [nombre, job] of Object.entries(doc.jobs)) {
        if (job['runs-on']) {
          expect(job['timeout-minutes'], `${archivo}:${nombre}`).toBeGreaterThan(0);
        }
      }
    }
  });
});

describe('benches con comando (QUITAR 4)', () => {
  it('package.json tiene script bench que corre los *.bench.*', () => {
    const pkg = JSON.parse(leer('package.json'));
    expect(pkg.scripts.bench).toContain('vitest bench');
    const benches = readdirSync(join(ROOT, 'tests')).filter((f) => f.includes('.bench.'));
    expect(benches.length).toBe(10);
  });
});

describe('precache web (SIMPLIFICAR 16)', () => {
  const vite = leer('vite.config.ts');

  it('OTA y CSV fuera del precache, con caché runtime', () => {
    expect(vite).toContain("'assets/ota-*.js'");
    expect(vite).toContain("'assets/csv-*.js'");
    // La regla runtimeCaching los cachea tras la primera descarga.
    expect(vite).toMatch(/chart-vendor\|ota\|csv/);
  });

  it('QR/jsQR siguen en el precache (decisión pendiente)', () => {
    expect(vite).not.toContain("'assets/qr-vendor-*.js'");
    expect(vite).not.toContain("'assets/jsqr-vendor-*.js'");
  });

  it('Inventario importa el CSV dinámico, no estático', () => {
    const vista = leer('src/views/InventarioView.vue');
    expect(vista).not.toContain("from '../services/csv'");
    expect(vista).toContain("await import('../services/csv')");
  });
});

describe('lista de Ventas capada como Compras (20)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    await Promise.all([db.productos.clear(), db.lotes.clear(), db.ventas.clear(), db.config.clear()]);
    setActivePinia(createPinia());
  });

  it('con 25 productos con stock solo lista 20; buscar acota igual', async () => {
    for (let i = 1; i <= 25; i++) {
      await db.productos.put({ id: 'p_' + i, nombre: 'Producto ' + i, precio: 10, archivado: false });
      await db.lotes.put({
        id: 'l_' + i,
        productoId: 'p_' + i,
        cantidadInicial: 5,
        cantidadVendida: 0,
        costo: 5,
        fecha: new Date().toISOString(),
      });
    }
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    const ventas = useVentasStore();
    expect(ventas.listaVenta).toHaveLength(20);
    // La búsqueda sigue encontrando más allá del tope sin buscar.
    useUIStore().busqVenta = 'Producto 25';
    expect(ventas.listaVenta.map((p) => p.id)).toEqual(['p_25']);
  });
});

describe('backup de arranque en idle (programarTrasPrimerPintado)', () => {
  const idleOriginal = window.requestIdleCallback;

  afterEach(() => {
    window.requestIdleCallback = idleOriginal;
    vi.useRealTimers();
  });

  it('no ejecuta en el acto: programa en idle con timeout de 5 s', () => {
    let programado = null;
    let opciones = null;
    window.requestIdleCallback = (cb, opts) => {
      programado = cb;
      opciones = opts;
      return 1;
    };
    const cb = vi.fn();
    programarTrasPrimerPintado(cb);
    expect(cb).not.toHaveBeenCalled();
    expect(opciones).toEqual({ timeout: 5000 });
    programado();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('sin requestIdleCallback cae a setTimeout (200 ms)', () => {
    vi.useFakeTimers();
    window.requestIdleCallback = undefined;
    const cb = vi.fn();
    programarTrasPrimerPintado(cb);
    expect(cb).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
