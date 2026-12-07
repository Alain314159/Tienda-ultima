/**
 * Tests del conteo de billetes (#9, mercado 2):
 * - utils/billetes: suma por denominación, limpieza y conteo vacío.
 * - CalculadoraBilletes: la misma del cobro, ahora reutilizable: emite
 *   el total contado al cambiar cualquier denominación.
 * - hacerArqueo con billetes: guarda el desglose y el total contado;
 *   un conteo que no suma el total se rechaza; sin billetes el arqueo
 *   es el de antes.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { totalBilletes, conteoVacio, limpiarConteo, DENOMINACIONES } from '../src/utils/billetes';
import CalculadoraBilletes from '../src/components/CalculadoraBilletes.vue';
import { useCajaStore } from '../src/stores/useCajaStore';

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  await Promise.all([db.arqueos.clear(), db.movCaja.clear(), db.config.clear()]);
});

describe('utils/billetes', () => {
  it('suma el total por denominación', () => {
    expect(totalBilletes({ 1000: 2, 500: 1, 100: 3, 5: 2 })).toBe(2810);
    expect(totalBilletes({})).toBe(0);
    expect(totalBilletes(null)).toBe(0);
    expect(totalBilletes(undefined)).toBe(0);
    // Cantidades inválidas cuentan como 0, no rompen la suma.
    expect(totalBilletes({ 1000: 'dos', 500: -3, 100: Infinity })).toBe(0);
  });

  it('las denominaciones incluyen monedas de 1 y 5', () => {
    expect(DENOMINACIONES[0]).toBe(1);
    expect(DENOMINACIONES).toContain(5);
    expect(DENOMINACIONES).toContain(5000);
  });

  it('conteoVacio detecta el conteo sin billetes', () => {
    expect(conteoVacio({})).toBe(true);
    expect(conteoVacio({ 1000: 0 })).toBe(true);
    expect(conteoVacio(null)).toBe(true);
    expect(conteoVacio({ 1000: 1 })).toBe(false);
  });

  it('limpiarConteo deja solo denominaciones conocidas y cantidades enteras', () => {
    expect(limpiarConteo({ 1000: 2.7, 500: 1, 3: 5, 100: '0', 50: -1 })).toEqual({ 1000: 2, 500: 1 });
    expect(limpiarConteo(null)).toEqual({});
  });
});

describe('CalculadoraBilletes', () => {
  it('muestra el total contado y emite cambio al teclear', async () => {
    const wrapper = mount(CalculadoraBilletes, { props: { modelValue: { 1000: 1, 500: 0 } } });
    expect(wrapper.text()).toContain('1,000');
    const inputs = wrapper.findAll('input[type="number"]');
    expect(inputs.length).toBe(DENOMINACIONES.length);
    // Teclear 2 billetes de 1000 (índice de 1000 en DENOMINACIONES).
    const idx1000 = DENOMINACIONES.indexOf(1000);
    await inputs[idx1000].setValue('2');
    const emitidos = wrapper.emitted('update:modelValue');
    expect(emitidos).toBeTruthy();
    expect(emitidos[emitidos.length - 1][0]).toEqual({ 1000: 2, 500: 0 });
    const cambios = wrapper.emitted('cambio');
    expect(cambios[cambios.length - 1][0]).toBe(2000);
    // El botón +1 suma un billete de 500 (índice de 500 en DENOMINACIONES).
    const botones = wrapper.findAll('button.link-btn');
    expect(botones.length).toBe(DENOMINACIONES.length);
    await botones[DENOMINACIONES.indexOf(500)].trigger('click');
    const emitidos2 = wrapper.emitted('update:modelValue');
    expect(emitidos2[emitidos2.length - 1][0][500]).toBe(1);
  });
});

describe('hacerArqueo con billetes', () => {
  it('guarda el desglose y el total contado es el físico', async () => {
    const caja = useCajaStore();
    await caja.cargarTodo();
    const arq = await caja.hacerArqueo(2810, 2810, 'Cierre', { 1000: 2, 500: 1, 100: 3, 5: 2 });
    expect(arq.cajaFisica).toBe(2810);
    expect(arq.billetes).toEqual({ 1000: 2, 500: 1, 100: 3, 5: 2 });
    const guardado = await db.arqueos.get(arq.id);
    expect(guardado.billetes).toEqual({ 1000: 2, 500: 1, 100: 3, 5: 2 });
  });

  it('un conteo que no suma el total se rechaza y no deja arqueo', async () => {
    const caja = useCajaStore();
    await caja.cargarTodo();
    await expect(caja.hacerArqueo(2800, 2800, '', { 1000: 2, 500: 1 })).rejects.toThrow('suma');
    expect(await db.arqueos.count()).toBe(0);
  });

  it('sin billetes el arqueo es el de antes (sin desglose)', async () => {
    const caja = useCajaStore();
    await caja.cargarTodo();
    const arq = await caja.hacerArqueo(100, 100, '');
    expect(arq.billetes).toBeUndefined();
  });
});
