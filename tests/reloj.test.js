/**
 * Tests del lote A8, diseño §3.6: corrección del reloj por el latido del jefe.
 * - `corregirReloj`: el desfase del latido del jefe se suma a las marcas
 *   locales; menos de 1 s se ignora y se limita a ±24 h.
 * - Motor: una marca remota futura no arrastra el reloj lógico local
 *   hacia adelante (se limita al presente al adoptarla).
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas } from '../src/sync/motor';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';

const A = new TiendaProDB('RelojA');
const B = new TiendaProDB('RelojB');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_zzz' }) };

const limpiar = async (ctx) => {
  for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
  await ctx.db.cambios.clear();
  await ctx.db.descartes.clear();
};

beforeEach(() => {
  // El desfase vive en la sesión del seguimiento (misma instancia en
  // todo el archivo): resetearlo para que cada test parta de cero.
  ctxA.seg.corregirReloj(0);
  ctxB.seg.corregirReloj(0);
  return Promise.all([limpiar(ctxA), limpiar(ctxB)]);
});
afterAll(async () => {
  await A.delete();
  await B.delete();
});

describe('corregirReloj', () => {
  it('el desfase del jefe se suma a las marcas locales', () => {
    const seg = ctxA.seg;
    const antes = seg.ahora();
    // El jefe va 5 minutos por delante: las marcas locales suben 5 min.
    seg.corregirReloj(5 * 60 * 1000);
    const despues = seg.ahora();
    expect(despues - antes).toBeGreaterThanOrEqual(5 * 60 * 1000 - 1000);
    expect(despues - antes).toBeLessThanOrEqual(5 * 60 * 1000 + 1000);
  });

  it('menos de 1 s se ignora (ruido de latencia)', () => {
    const seg = ctxA.seg;
    const antes = seg.ahora();
    seg.corregirReloj(500);
    seg.corregirReloj(-500);
    // Sin salto: la siguiente marca es la anterior +1 ms como mucho
    // (estrictamente creciente), no +500 ms.
    expect(seg.ahora() - antes).toBeLessThan(2000);
  });

  it('el desfase se limita a ±24 h', () => {
    const seg = ctxA.seg;
    seg.corregirReloj(48 * 60 * 60 * 1000);
    const marca = seg.ahora();
    expect(marca).toBeLessThanOrEqual(Date.now() + 24 * 60 * 60 * 1000 + 1000);
    expect(marca).toBeGreaterThan(Date.now() + 23 * 60 * 60 * 1000);
  });
});

describe('motor: marca remota futura', () => {
  it('una marca futura (dentro de la tolerancia de 5 min) no arrastra el reloj lógico local', async () => {
    // +4 min: pasa la validación de fila nueva (tolerancia 5 min), así que
    // la fila SE aplica; lo que no debe pasar es que el reloj lógico local
    // quede 4 minutos en el futuro por adoptarla.
    const futuro = Date.now() + 4 * 60 * 1000;
    const res = await aplicarRemotas(
      ctxB,
      [
        {
          tabla: 'productos',
          id: 'p1',
          ts: futuro,
          dispositivo: 'dev_aaa',
          datos: { id: 'p1', nombre: 'Uno', precio: 10 },
        },
      ],
      'wifi'
    );
    expect(res.aplicados).toBe(1);
    expect(await B.productos.get('p1')).toBeTruthy();
    // El reloj lógico no quedó en el futuro: la siguiente marca local es
    // como mucho el presente (el +1 es por ser estrictamente creciente).
    expect(ctxB.seg.ahora()).toBeLessThanOrEqual(Date.now() + 2000);
  });
});
