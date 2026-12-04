/**
 * Tests de redacción de datos del negocio en los logs (1.11).
 *
 * El logger no persiste totales, ganancias, montos, precios, costos ni
 * nombres de productos: un archivo de log perdido no debe revelar la
 * contabilidad. La clave se conserva (se ve qué campo había) pero el valor
 * se redacta, también en objetos anidados.
 *
 * NOTA: tests/logger.test.js todavía afirma el comportamiento anterior
 * (`{total: 250}` en el log persistido) y falla con esta redacción: ese
 * test hay que actualizarlo, no la redacción.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';

import { Log } from '../src/services/logger';
import { sanitizarTextoLibre } from '../src/services/logger';

const HOY = new Date().toISOString().slice(0, 10);

function leido() {
  return localStorage.getItem('log_' + HOY) || '';
}

beforeEach(() => {
  localStorage.clear();
});

describe('Log no persiste datos del negocio', () => {
  it('redacta totales, ganancias y montos en eventos', async () => {
    await Log.init();
    Log.evento('venta-guardada', { id: 'v1', items: 3, total: 250, ganancia: 40 });
    Log.evento('compra-guardada', { producto: 'Café', cantidad: 2, costo: 30, total: 60 });
    await Log.flush();
    const out = leido();
    expect(out).toContain('venta-guardada');
    expect(out).toContain('{id: v1, items: [redactado], total: [redactado], ganancia: [redactado]}');
    expect(out).not.toContain('total: 250');
    expect(out).not.toContain('ganancia: 40');
    expect(out).not.toContain('Café');
    expect(out).not.toContain('costo: 30');
    expect(out).not.toContain('total: 60');
  });

  it('redacta precios y nombres de producto, también anidados', async () => {
    await Log.init();
    Log.info('detalle', { venta: { totalVentas: 100, items: [{ nombreProducto: 'Arroz', precio: 50 }] } });
    await Log.flush();
    const out = leido();
    expect(out).not.toContain('Arroz');
    expect(out).not.toContain('totalVentas: 100');
    expect(out).not.toContain('precio: 50');
    expect(out).toContain('[redactado]');
  });

  it('conserva los campos que no son datos del negocio', async () => {
    await Log.init();
    Log.evento('arranque', { codigo: 7, motivo: 'inicio', tabla: 'productos' });
    await Log.flush();
    const out = leido();
    expect(out).toContain('codigo: 7');
    expect(out).toContain('motivo: inicio');
    // 'tabla' no es sensible; 'productos' como VALOR no se redacta (solo claves)
    expect(out).toContain('tabla: productos');
  });

  it('sanea el texto libre de mensaje/message: nombre entre comillas e importes (P1-D)', async () => {
    await Log.init();
    // Los errores de validación del cobro interpolan el nombre del producto
    // entre comillas y los de caja el monto: ambos llegaban tal cual al log.
    Log.evento('venta-error', { mensaje: 'La cantidad de "Café" no es válida: debe ser mayor que 0' });
    Log.evento('vue-error', { message: 'Máximo $1,250.00', info: 'click handler' });
    Log.evento('compra-error', { mensaje: '"Arroz": No hay stock suficiente de este producto' });
    await Log.flush();
    const out = leido();
    expect(out).not.toContain('Café');
    expect(out).not.toContain('Arroz');
    expect(out).not.toContain('1,250.00');
    expect(out).toContain('mensaje: La cantidad de "[redactado]" no es válida: debe ser mayor que 0');
    expect(out).toContain('message: Máximo [redactado]');
    expect(out).toContain('info: click handler');
  });

  it('sanea el mensaje de los Error pasados como dato', async () => {
    await Log.init();
    Log.error('cobro falló', new Error('El precio de "Azúcar" no es válido: debe ser mayor que 0'));
    await Log.flush();
    const out = leido();
    expect(out).not.toContain('Azúcar');
    expect(out).toContain('Error: El precio de "[redactado]" no es válido');
  });

  it('sanitizarTextoLibre redacta comillas e importes y conserva el resto', () => {
    expect(sanitizarTextoLibre('La cantidad de "Café" no es válida')).toBe(
      'La cantidad de "[redactado]" no es válida'
    );
    expect(sanitizarTextoLibre('Máximo $1,250.00')).toBe('Máximo [redactado]');
    expect(sanitizarTextoLibre('Máximo 1250.5')).toBe('Máximo [redactado]');
    expect(sanitizarTextoLibre('Operacion "venta" tardo mas de 15s')).toBe(
      'Operacion "[redactado]" tardo mas de 15s'
    );
    // Números sin formato de dinero (conteos, códigos) se conservan.
    expect(sanitizarTextoLibre('HTTP 404 en 3 reintentos')).toBe('HTTP 404 en 3 reintentos');
  });
});
