/**
 * Debounce del recálculo de avisos (4.3) con el motor recortado
 * (2026-12-22: stock bajo, fiados vencidos, caja sin cerrar).
 * `useInsightsStore` no recalcula en cada cambio: una vez por ventana
 * de debounce (250 ms) y como mucho cada 1 s en ráfagas (maxWait).
 * Temporizadores reales y esperas por polling (ver historial del
 * archivo: sleep fijo era flaky en CI).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

import { generarRecomendaciones } from '../src/insights';

vi.mock('../src/insights', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    generarRecomendaciones: vi.fn((...args) => real.generarRecomendaciones(...args)),
  };
});

import { useInsightsStore, INSIGHTS_DEBOUNCE_MS } from '../src/stores/useInsightsStore';
import { useFiadosStore } from '../src/stores/useFiadosStore';
import { useConfigStore } from '../src/stores/useConfigStore';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const QUIETO_MS = INSIGHTS_DEBOUNCE_MS + 50;

async function esperarHasta(cond, timeoutMs = 10000, descripcion = 'la condición') {
  const inicio = Date.now();
  for (;;) {
    if (cond()) return;
    if (Date.now() - inicio > timeoutMs) throw new Error('No se cumplió en ' + timeoutMs + ' ms: ' + descripcion);
    await sleep(50);
  }
}
async function esperarRecalculo(desde) {
  await esperarHasta(() => generarRecomendaciones.mock.calls.length > desde, 10000, 'el recálculo no corrió');
}
async function esperarEstable(timeoutMs = 5000) {
  const inicio = Date.now();
  let ultimo = generarRecomendaciones.mock.calls.length;
  let ultimoCambio = Date.now();
  for (;;) {
    await sleep(50);
    const conteo = generarRecomendaciones.mock.calls.length;
    if (conteo !== ultimo) {
      ultimo = conteo;
      ultimoCambio = Date.now();
    }
    if (Date.now() - ultimoCambio >= QUIETO_MS) return;
    if (Date.now() - inicio > timeoutMs) return;
  }
}

// Fiado vencido: dispara 'fiados-vencidos' (urgente) sin historial.
const fiadoVencido = (id) => ({
  id,
  ventaId: 'v-' + id,
  cliente: 'Cliente',
  total: 100,
  abonado: 0,
  saldoPendiente: 100,
  fechaVenta: '2020-01-01T12:00:00.000Z',
  fechaVencimiento: '2020-01-10',
  estado: 'pendiente',
  abonos: [],
});
const claves = (insights) => insights.recomendaciones.map((r) => r.clave);

function montarStores() {
  setActivePinia(createPinia());
  const config = useConfigStore();
  // Período recién empezado: el aviso de cierre no interfiere.
  config.cfg.periodoInicio = new Date().toISOString();
  const insights = useInsightsStore();
  const fiados = useFiadosStore();
  return { insights, fiados, config };
}

beforeEach(async () => {
  await esperarEstable();
});

describe('insights: debounce del recálculo', () => {
  it('un fiado vencido nuevo avisa tras la pausa, no al instante', async () => {
    const { insights, fiados } = montarStores();
    await esperarEstable();
    const antes = generarRecomendaciones.mock.calls.length;
    fiados.fiados.push(fiadoVencido('f1'));
    // Sin esperar: todavía no recalculó.
    expect(claves(insights)).not.toContain('fiados-vencidos');
    await esperarRecalculo(antes);
    await esperarHasta(() => claves(insights).includes('fiados-vencidos'));
    expect(insights.recomendacionesUrgentes).toBe(1);
  });

  it('muchos cambios seguidos provocan un solo recálculo', async () => {
    const { insights, fiados } = montarStores();
    await esperarEstable();
    const antes = generarRecomendaciones.mock.calls.length;
    for (let i = 0; i < 10; i++) fiados.fiados.push(fiadoVencido('f' + i));
    await esperarRecalculo(antes);
    await esperarEstable();
    expect(generarRecomendaciones.mock.calls.length).toBe(antes + 1);
    expect(insights.recomendaciones[0].titulo).toContain('10 fiados vencidos');
  });

  it('descartar un aviso lo filtra tras el recálculo', async () => {
    const { insights, fiados, config } = montarStores();
    fiados.fiados.push(fiadoVencido('f1'));
    await esperarHasta(() => claves(insights).includes('fiados-vencidos'));
    const antes = generarRecomendaciones.mock.calls.length;
    config.cfg.anomaliasDescartadas = ['fiados-vencidos'];
    await esperarRecalculo(antes);
    await esperarHasta(() => !claves(insights).includes('fiados-vencidos'));
    expect(insights.recomendacionesUrgentes).toBe(0);
  });
});
