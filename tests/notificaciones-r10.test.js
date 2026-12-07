/**
 * Tests REN-M1 (lote r10): `iniciarChequeos()` con guarda.
 *
 * Regresión cubierta:
 * - Una segunda llamada a `iniciarChequeos()` creaba un segundo
 *   intervalo sin limpiar el primero (el primero quedaba perdido,
 *   con dos chequeos cada 5 min).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { useNotificacionesStore } from '../src/stores/useNotificacionesStore';

beforeEach(() => {
  setActivePinia(createPinia());
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('REN-M1 iniciarChequeos con guarda', () => {
  it('dos llamadas seguidas crean un solo intervalo', async () => {
    const store = useNotificacionesStore();
    const spyInterval = vi.spyOn(globalThis, 'setInterval');
    store.iniciarChequeos();
    store.iniciarChequeos();
    // happy-dom no tiene requestIdleCallback: el fallback es setTimeout 200.
    await vi.advanceTimersByTimeAsync(500);
    expect(spyInterval).toHaveBeenCalledTimes(1);
    expect(spyInterval).toHaveBeenCalledWith(expect.any(Function), 5 * 60 * 1000);
    store.detenerChequeos();
  });

  it('tras detenerChequeos se puede iniciar de nuevo', async () => {
    const store = useNotificacionesStore();
    const spyInterval = vi.spyOn(globalThis, 'setInterval');
    store.iniciarChequeos();
    await vi.advanceTimersByTimeAsync(500);
    expect(spyInterval).toHaveBeenCalledTimes(1);
    store.detenerChequeos();
    store.iniciarChequeos();
    await vi.advanceTimersByTimeAsync(500);
    expect(spyInterval).toHaveBeenCalledTimes(2);
    store.detenerChequeos();
  });
});
