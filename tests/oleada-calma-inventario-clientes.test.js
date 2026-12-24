/**
 * Oleada calma inventario/clientes:
 * - Dinero dormido: existencia sin rotación con valor a costo y sugerencia.
 * - Límite de fiado: estado con margen/cerca/excedido (aviso, no bloqueo).
 * - CSV: vista previa sin escribir; al importar nace sin stock ni coste.
 * - Notas de producto/cliente + historial de cambios por registro.
 * - Cambio de teléfono guiado paso a paso.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { informeDineroDormido } from '../src/services/dineroDormido';
import { estadoLimiteCredito } from '../src/stores/useClientesStore';
import { vistaPreviaImportacionCSV, importarProductosCSV } from '../src/services/csv';
import { historialDeRegistro } from '../src/services/historialCambios';
import { PASOS_CAMBIO_TELEFONO } from '../src/services/cambioTelefono';
import HistorialCambiosRegistro from '../src/components/HistorialCambiosRegistro.vue';
import CambioTelefonoGuia from '../src/components/CambioTelefonoGuia.vue';

const DIA = 86400000;
const AHORA = new Date('2026-12-24T12:00:00Z').getTime();
const hace = (dias) => new Date(AHORA - dias * DIA).toISOString();

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  await Promise.all([db.productos.clear(), db.lotes.clear(), db.cambios.clear(), db.clientes.clear()]);
});

describe('dinero dormido', () => {
  it('suma valor a costo, ordena por valor y sugiere según antigüedad', () => {
    const informe = informeDineroDormido(
      [
        { id: 'p1', nombre: 'Aceite', precio: 100 },
        { id: 'p2', nombre: 'Yogur', precio: 25 },
        { id: 'p3', nombre: 'Arroz', precio: 50 },
        { id: 'p4', nombre: 'Viejo', precio: 10, archivado: true },
      ],
      [
        { id: 'l1', productoId: 'p1', cantidadInicial: 10, cantidadVendida: 2, costo: 60, fecha: hace(200) },
        { id: 'l2', productoId: 'p2', cantidadInicial: 4, cantidadVendida: 0, costo: 10, fecha: hace(70) },
        { id: 'l3', productoId: 'p3', cantidadInicial: 5, cantidadVendida: 1, costo: 20, fecha: hace(200) },
        { id: 'l4', productoId: 'p4', cantidadInicial: 9, cantidadVendida: 0, costo: 5, fecha: hace(300) },
      ],
      [
        {
          id: 'v1',
          fecha: hace(190),
          total: 100,
          ganancia: 40,
          items: [{ productoId: 'p1', nombre: 'Aceite', cantidad: 2, precio: 100, costo: 60, ganancia: 40 }],
        },
        {
          id: 'v2',
          fecha: hace(5),
          total: 50,
          ganancia: 30,
          items: [{ productoId: 'p3', nombre: 'Arroz', cantidad: 1, precio: 50, costo: 20, ganancia: 30 }],
        },
        {
          id: 'v3',
          fecha: hace(2),
          total: 25,
          ganancia: 15,
          anulada: true,
          items: [{ productoId: 'p2', nombre: 'Yogur', cantidad: 1, precio: 25, costo: 10, ganancia: 15 }],
        },
      ],
      { umbralDias: 60, ahora: AHORA }
    );
    expect(informe.productos.map((p) => p.nombre)).toEqual(['Aceite', 'Yogur']);
    expect(informe.productos[0].valorCosto).toBe(480);
    expect(informe.productos[0].diasSinVender).toBe(190);
    expect(informe.productos[0].sugerencia).toMatch(/bajar el precio/);
    expect(informe.productos[1].nuncaVendido).toBe(true);
    expect(informe.totalValorCosto).toBe(520);
  });

  it('sin existencia o con rotación reciente no entra', () => {
    const informe = informeDineroDormido(
      [{ id: 'p1', nombre: 'Aceite', precio: 100 }],
      [{ id: 'l1', productoId: 'p1', cantidadInicial: 2, cantidadVendida: 2, costo: 60, fecha: hace(200) }],
      [],
      { umbralDias: 60, ahora: AHORA }
    );
    expect(informe.productos).toEqual([]);
    expect(informe.totalValorCosto).toBe(0);
  });
});

describe('estado del límite de fiado', () => {
  it('sin límite, con margen, cerca y excedido', () => {
    expect(estadoLimiteCredito(500, null).estado).toBe('sin-limite');
    expect(estadoLimiteCredito(100, 1000)).toEqual({ estado: 'con-margen', margen: 900 });
    expect(estadoLimiteCredito(850, 1000)).toEqual({ estado: 'cerca', margen: 150 });
    expect(estadoLimiteCredito(1200, 1000)).toEqual({ estado: 'excedido', margen: -200 });
    expect(estadoLimiteCredito(1000, 1000).estado).toBe('cerca');
  });
});

describe('CSV con vista previa', () => {
  it('la vista previa no escribe y avisa duplicados, errores y costo/stock ignorado', async () => {
    await db.productos.put({ id: 'p0', nombre: 'Aceite', precio: 90, archivado: false });
    const previa = await vistaPreviaImportacionCSV(
      'nombre,precio,costo,stock,codigo,nota\nAceite,100,60,5,,\nCafé,50,20,3,7501,Proveedor de la esquina\n,10,0,0,,\n'
    );
    expect(previa.filas.map((f) => f.nombre)).toEqual(['Café']);
    expect(previa.filas[0].nota).toBe('Proveedor de la esquina');
    expect(previa.conCostoOStockIgnorado).toBe(1);
    expect(previa.errores.map((e) => e.linea)).toEqual([2, 4]);
    expect((await db.productos.toArray()).map((p) => p.nombre)).toEqual(['Aceite']);
  });

  it('al importar nace sin stock ni coste: no se crea lote', async () => {
    const r = await importarProductosCSV('nombre,precio,costo,stock,nota\nCafé,50,20,3,Nota interna\n');
    expect(r).toEqual({ creados: 1, errores: [] });
    const productos = await db.productos.toArray();
    expect(productos[0].nota).toBe('Nota interna');
    expect(await db.lotes.toArray()).toEqual([]);
  });
});

describe('historial de cambios por registro', () => {
  it('lee cambios del registro, más reciente primero, sin inventar campos', async () => {
    await db.cambios.bulkAdd([
      { tabla: 'productos', registroId: 'p1', tipo: 'put', ts: AHORA - DIA, dispositivo: 'd1', propagar: 1 },
      { tabla: 'productos', registroId: 'p1', tipo: 'put', ts: AHORA, dispositivo: 'd2', propagar: 0, origen: 'nube' },
      { tabla: 'clientes', registroId: 'p1', tipo: 'put', ts: AHORA, dispositivo: 'd1', propagar: 1 },
    ]);
    const r = await historialDeRegistro('productos', 'p1');
    expect(r.total).toBe(2);
    expect(r.entradas[0].texto).toBe('Cambios guardados');
    expect(r.entradas[0].detalle).toMatch(/otro teléfono.*nube/);
    expect(r.entradas[1].texto).toMatch(/primer guardado conocido/);
  });

  it('el componente lo muestra al abrirlo', async () => {
    await db.cambios.add({
      tabla: 'clientes',
      registroId: 'c1',
      tipo: 'put',
      ts: AHORA,
      dispositivo: 'd1',
      propagar: 1,
    });
    const w = mount(HistorialCambiosRegistro, { props: { tabla: 'clientes', registroId: 'c1' } });
    await w.find('details').trigger('toggle');
    // jsdom no pone open al disparar toggle: se fuerza el camino real.
    const details = w.find('details').element;
    details.open = true;
    await w.find('details').trigger('toggle');
    await flushPromises();
    expect(w.text()).toMatch(/Historial de cambios/);
    expect(w.text()).toMatch(/primer guardado conocido/);
    expect(w.text()).toMatch(/no qué campo cambió/);
  });
});

describe('cambio de teléfono guiado', () => {
  it('pasos en orden seguro: exportar y comprobar antes de importar y verificar', () => {
    const ids = PASOS_CAMBIO_TELEFONO.map((p) => p.id);
    expect(ids.indexOf('exportar')).toBeLessThan(ids.indexOf('comprobar'));
    expect(ids.indexOf('comprobar')).toBeLessThan(ids.indexOf('importar'));
    expect(ids.indexOf('importar')).toBeLessThan(ids.indexOf('verificar'));
    expect(PASOS_CAMBIO_TELEFONO.at(-1).detalle).toMatch(/No borres/);
  });

  it('la guía marca pasos, los recuerda y emite la acción del paso', async () => {
    const w = mount(CambioTelefonoGuia);
    expect(w.text()).toMatch(/Cambiar de teléfono sin perder la tienda/);
    await w.findAll('input[type="checkbox"]')[0].setValue(true);
    expect(w.text()).toMatch(/1 de 8 pasos/);
    const botones = w.findAll('button');
    await botones.find((b) => b.text().includes('comprobar la copia')).trigger('click');
    expect(w.emitted('accion')).toEqual([['comprobar']]);
    const w2 = mount(CambioTelefonoGuia);
    expect(w2.text()).toMatch(/1 de 8 pasos/);
  });
});
