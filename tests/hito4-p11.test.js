/**
 * Tests del Lote A11-parcial (P11): abono limitado al saldo pendiente.
 *
 * Antes (bug): un abono de saldo + $0,005 se aceptaba por la tolerancia de
 * $0,01 pero el movCaja espejo se creaba con el monto completo, así que la
 * caja registraba más de lo que se abonaba; un abono mayor se rechazaba.
 * Ahora: el monto efectivo es min(monto, saldoPendiente) — si alguien abona
 * más de lo que debe, solo se registra hasta el saldo, el fiado queda
 * saldado y el ingreso en caja refleja el monto limitado, no el original.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { useCajaStore } from '../src/stores/useCajaStore';
import { useFiadosStore } from '../src/stores/useFiadosStore';

const AHORA = () => new Date().toISOString();

/** Siembra un fiado pendiente (total, abonado 0 por defecto). */
async function semillarFiado(total = 30, abonado = 0, id = 'f_p11') {
  const fiado = {
    id,
    ventaId: 'v_' + id,
    cliente: 'Juan Pérez',
    clienteId: null,
    total,
    abonado,
    saldoPendiente: total - abonado,
    fechaVenta: AHORA(),
    fechaVencimiento: null,
    estado: 'pendiente',
    abonos: [],
    actualizadoEn: Date.now(),
  };
  await db.fiados.put(fiado);
  return fiado;
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  await Promise.all([
    db.fiados.clear(),
    db.movCaja.clear(),
    db.asientos.clear(),
    db.cambios.clear(),
    db.clientes.clear(),
    db.config.clear(),
  ]);
});

describe('P11: abono limitado al saldo pendiente', () => {
  it('abono mayor que el saldo se limita y salda el fiado', async () => {
    const fiado = await semillarFiado();
    const store = useFiadosStore();

    const actualizado = await store.registrarAbono(fiado.id, 50);

    expect(actualizado.estado).toBe('pagado');
    expect(actualizado.abonado).toBe(30);
    expect(actualizado.saldoPendiente).toBe(0);
    expect(actualizado.abonos).toHaveLength(1);
    expect(actualizado.abonos[0].monto).toBe(30);
  });

  it('abono dentro de la tolerancia (saldo + $0,005) no deja de más en caja', async () => {
    const fiado = await semillarFiado();
    const store = useFiadosStore();

    // El caso exacto de la auditoría: antes el movCaja quedaba en 30,005.
    const actualizado = await store.registrarAbono(fiado.id, 30.005);

    expect(actualizado.estado).toBe('pagado');
    expect(actualizado.saldoPendiente).toBe(0);
    expect(actualizado.abonos[0].monto).toBe(30);

    const movs = await db.movCaja.toArray();
    expect(movs).toHaveLength(1);
    expect(movs[0].monto).toBe(30);
    expect(useCajaStore().saldoCaja).toBe(30);
  });

  it('abono exacto al saldo lo salda', async () => {
    const fiado = await semillarFiado();
    const store = useFiadosStore();

    const actualizado = await store.registrarAbono(fiado.id, 30);

    expect(actualizado.estado).toBe('pagado');
    expect(actualizado.abonado).toBe(30);
    expect(actualizado.saldoPendiente).toBe(0);
    expect(actualizado.abonos[0].monto).toBe(30);

    const movs = await db.movCaja.toArray();
    expect(movs).toHaveLength(1);
    expect(movs[0].monto).toBe(30);
    expect(useCajaStore().saldoCaja).toBe(30);
  });

  it('abono normal (menor que el saldo) sin cambios', async () => {
    const fiado = await semillarFiado();
    const store = useFiadosStore();

    const actualizado = await store.registrarAbono(fiado.id, 10);

    expect(actualizado.estado).toBe('pendiente');
    expect(actualizado.abonado).toBe(10);
    expect(actualizado.saldoPendiente).toBe(20);
    expect(actualizado.abonos[0].monto).toBe(10);

    const movs = await db.movCaja.toArray();
    expect(movs).toHaveLength(1);
    expect(movs[0].monto).toBe(10);
    expect(useCajaStore().saldoCaja).toBe(10);
  });

  it('la caja registra el monto limitado, no el original (abono parcial con saldo restante)', async () => {
    const fiado = await semillarFiado(30, 20); // saldo pendiente: 10
    const store = useFiadosStore();

    const actualizado = await store.registrarAbono(fiado.id, 25);

    expect(actualizado.estado).toBe('pagado');
    expect(actualizado.abonado).toBe(30);
    expect(actualizado.saldoPendiente).toBe(0);
    expect(actualizado.abonos[0].monto).toBe(10);
    // El movCaja espejo (enlazado por movId) lleva el monto limitado.
    const movs = await db.movCaja.toArray();
    expect(movs).toHaveLength(1);
    expect(movs[0].id).toBe(actualizado.abonos[0].movId);
    expect(movs[0].monto).toBe(10);
    expect(movs[0].tipo).toBe('ingreso');
    expect(useCajaStore().saldoCaja).toBe(10);
  });

  it('monto inválido sigue rechazándose y no toca caja ni fiado', async () => {
    const fiado = await semillarFiado();
    const store = useFiadosStore();

    await expect(store.registrarAbono(fiado.id, 0)).rejects.toThrow(/mayor que 0/);
    await expect(store.registrarAbono(fiado.id, -5)).rejects.toThrow(/mayor que 0/);

    const enDb = await db.fiados.get(fiado.id);
    expect(enDb.abonado).toBe(0);
    expect(enDb.saldoPendiente).toBe(30);
    expect(await db.movCaja.count()).toBe(0);
  });
});

describe('P11: rendimiento del flujo de abono', () => {
  it('la operación completa (limitar + guardar abono + reflejar en caja) queda por debajo de 100 ms', async () => {
    const store = useFiadosStore();
    // Calentamiento: la primera llamada paga el arranque perezoso
    // (Dexie/Pinia) y no se mide.
    const f0 = await semillarFiado(30, 0, 'f_p11_calentar');
    await store.registrarAbono(f0.id, 50);

    const tiempos = [];
    for (let i = 0; i < 5; i++) {
      const f = await semillarFiado(30, 0, 'f_p11_rend_' + i);
      const t0 = performance.now();
      await store.registrarAbono(f.id, 50);
      tiempos.push(performance.now() - t0);
      // La medición es del flujo real: abono limitado y caja reflejada.
      const enDb = await db.fiados.get(f.id);
      expect(enDb.estado).toBe('pagado');
      expect(enDb.abonado).toBe(30);
    }
    // MÍNIMO de 5 (no mediana ni un solo intento): bajo carga paralela
    // el planificador puede inflar una medición, pero nunca achicarla;
    // el mínimo aproxima el coste real de la operación. Una regresión
    // de verdad (I/O extra, regeneración completa dentro del abono)
    // infla también el mínimo y el test la caza igual.
    const mejor = Math.min(...tiempos);
    expect(mejor).toBeLessThan(100);
  });
});
