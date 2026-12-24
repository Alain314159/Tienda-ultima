/**
 * Tests del conteo físico guiado (frente 44): sesión local
 * recuperable tecleando lo contado (ciego por defecto), orden de
 * anaquel local, revisión con diferencias/dinero, aplicar
 * idempotente por producto (apagón, doble toque, sync parcial),
 * huella de movimientos (venta durante el conteo vs venta offline
 * anterior que llega por sync, otro conteo, reloj futuro), costo
 * del sobrante visible y nunca 0 en silencio, período cruzado, PIN
 * al aplicar, corregir desde la sesión con el rastro existente y el
 * paso contable previo: el sobrante no suma ganancia hasta venderse
 * (ganancia del período, acumulada fresca, foto de cierre, cuadre y
 * resultado del libro de acuerdo; el asiento se queda y Sobrantes
 * va aparte en el patrimonio). `auditorias` sigue fuera de sync y
 * respaldo; la verdad aplicada viaja en `ajustes`.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import { TABLAS_DATOS } from '../src/tablasDatos';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useAjustesStore } from '../src/stores/useAjustesStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useGastosStore } from '../src/stores/useGastosStore';
import { gananciasAcumuladasFrescas } from '../src/services/ganancias';
import { generarAsientos, CUENTAS } from '../src/services/libroDiarioGeneracion';
import { balanceGeneral } from '../src/services/libroDiarioConsultas';
import { patrimonioDesdeDatos } from '../src/services/patrimonioHoy';
import { validarFilaRemota } from '../src/sync/validacionRemota';
import {
  aplicarConteo,
  actualizarEntradaRevision,
  crearBorradorConteo,
  descartarBorradorConteo,
  guardarBorradorConteo,
  idAjusteConteo,
  idLoteConteo,
  leerBorradorConteo,
  leerDatosConteo,
  moverEnOrdenConteo,
  ordenarParaConteo,
  progresoConteo,
  registrarContado,
  resumenConteoAplicado,
  revisarConteo,
} from '../src/services/conteo';
import AppIcon from '../src/components/AppIcon.vue';
import ConteoSesion from '../src/components/ConteoSesion.vue';

const DIA = 86400000;
const hace = (dias) => new Date(Date.now() - dias * DIA).toISOString();
const HORA_CONTEO = () => new Date(Date.now() - 3600000).toISOString(); // hace 1 h

async function cargarTodo() {
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  await useAjustesStore().cargarAjustes();
  await useVentasStore().cargarVentas();
  await useGastosStore().cargarGastos();
}

async function fijarPeriodo(inicio) {
  useConfigStore().cfg.periodoInicio = inicio;
  const previa = (await db.config.get('cfg'))?.value || {};
  await db.config.put({ key: 'cfg', value: { ...previa, periodoInicio: inicio } });
}

/**
 * Café 20 (10 @ $1 viejo + 10 @ $3 nuevo), Azúcar 5 @ $2,
 * Sal sin existencia (producto recién creado, nace sin stock).
 */
async function sembrarBase() {
  await db.productos.bulkPut([
    { id: 'p-cafe', nombre: 'Café', precio: 10, unidad: 'und', archivado: false, stockMinimo: 5 },
    { id: 'p-azucar', nombre: 'Azúcar', precio: 8, unidad: 'und', archivado: false, stockMinimo: 5 },
    { id: 'p-sal', nombre: 'Sal', precio: 4, unidad: 'und', archivado: false, stockMinimo: 5 },
    { id: 'p-arch', nombre: 'Archivado', precio: 1, unidad: 'und', archivado: true, stockMinimo: 5 },
  ]);
  await db.lotes.bulkPut([
    {
      id: 'l-cafe-a',
      productoId: 'p-cafe',
      productoNombre: 'Café',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 1,
      fecha: hace(50),
    },
    {
      id: 'l-cafe-b',
      productoId: 'p-cafe',
      productoNombre: 'Café',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 3,
      fecha: hace(40),
    },
    {
      id: 'l-azucar',
      productoId: 'p-azucar',
      productoNombre: 'Azúcar',
      cantidadInicial: 5,
      cantidadVendida: 0,
      costo: 2,
      fecha: hace(30),
    },
  ]);
  await fijarPeriodo(hace(20));
  await cargarTodo();
}

async function nuevoBorrador(sesionId = 'sesion-1') {
  const datos = await leerDatosConteo();
  const borrador = crearBorradorConteo({
    productos: datos.productos,
    lotes: datos.lotes,
    periodoInicio: useConfigStore().periodoInicio,
    sesionId,
  });
  await guardarBorradorConteo(borrador);
  return borrador;
}

const registrar = (datos) => useAjustesStore().registrarAjuste(datos);
const stock = async (productoId) =>
  (await db.lotes.where('productoId').equals(productoId).toArray()).reduce(
    (s, l) => s + (l.cantidadInicial - l.cantidadVendida),
    0
  );

beforeEach(async () => {
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.compras.clear(),
    db.ajustes.clear(),
    db.config.clear(),
    db.cierres.clear(),
    db.gastos.clear(),
    db.movCaja.clear(),
    db.capital.clear(),
    db.retiros.clear(),
    db.socios.clear(),
    db.asientos.clear(),
    db.cambios.clear(),
    db.auditorias.clear(),
  ]);
  setActivePinia(createPinia());
  localStorage.clear();
});

afterAll(() => {
  vi.restoreAllMocks();
});

describe('orden de anaquel y borrador local', () => {
  it('con existencia primero (alfabético), sin existencia al final, archivados fuera; el orden guardado manda', async () => {
    await sembrarBase();
    const datos = await leerDatosConteo();
    expect(ordenarParaConteo(datos.productos, datos.lotes)).toEqual(['p-azucar', 'p-cafe', 'p-sal']);
    expect(ordenarParaConteo(datos.productos, datos.lotes, ['p-cafe', 'p-azucar', 'p-sal'])).toEqual([
      'p-cafe',
      'p-azucar',
      'p-sal',
    ]);
  });

  it('reordenar guarda el orden local sin tocar la fila del producto ni generar cambios de sync', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    const productoAntes = await db.productos.get('p-cafe');
    await db.cambios.clear();
    await moverEnOrdenConteo(borrador, 'p-cafe', -1);
    expect(borrador.orden).toEqual(['p-cafe', 'p-azucar', 'p-sal']);
    expect(await db.productos.get('p-cafe')).toEqual(productoAntes);
    expect(await db.cambios.where('tabla').equals('productos').count()).toBe(0);
    // El orden aprendido se reutiliza en la sesión siguiente.
    const datos = await leerDatosConteo();
    const { leerOrdenAnaquel } = await import('../src/services/conteo');
    expect(ordenarParaConteo(datos.productos, datos.lotes, await leerOrdenAnaquel())).toEqual([
      'p-cafe',
      'p-azucar',
      'p-sal',
    ]);
  });

  it('pausa: teclear, cerrar y reabrir deja el borrador intacto con progreso; descartar no escribe ajustes', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-cafe', 18, HORA_CONTEO());
    const releido = await leerBorradorConteo();
    expect(releido.sesionId).toBe('sesion-1');
    expect(releido.entradas['p-cafe']).toMatchObject({ contado: 18, esperado: 20 });
    expect(progresoConteo(releido)).toEqual({ total: 3, contados: 1, pendientes: 2 });
    await descartarBorradorConteo();
    expect(await leerBorradorConteo()).toBeNull();
    expect(await db.ajustes.count()).toBe(0);
  });

  it('auditorias sigue fuera de sync y respaldo; el borrador vive en config local', () => {
    const auditorias = TABLAS_DATOS.find((t) => t.nombre === 'auditorias');
    expect(auditorias.sincronizable).toBe(false);
    expect(auditorias.respaldable).toBe(false);
    const ajustes = TABLAS_DATOS.find((t) => t.nombre === 'ajustes');
    expect(ajustes.sincronizable).toBe(true);
    expect(ajustes.respaldable).toBe(true);
  });
});

describe('aplicar: diferencias, dinero y rastro', () => {
  it('faltante a FIFO y sobrante con lote determinista; resumen reconstruible desde los ajustes', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-cafe', 17, HORA_CONTEO()); // faltan 3 @ FIFO $1
    await registrarContado(borrador, 'p-azucar', 7, HORA_CONTEO()); // sobran 2, costo precargado $2
    // p-sal sin contar: no se le toca nada.
    const datos = await leerDatosConteo();
    const revision = revisarConteo(borrador, datos);
    expect(revision).toMatchObject({
      faltanUnidades: 3,
      sobranUnidades: 2,
      valorFaltante: 3,
      valorSobrante: 4,
      sinContar: 1,
    });
    const filaAzucar = revision.filas.find((f) => f.productoId === 'p-azucar');
    expect(filaAzucar.costoSugerido).toBe(2);
    expect(filaAzucar.costoUnitario).toBe(2);

    const r = await aplicarConteo(borrador, registrar);
    expect(r.aplicados).toHaveLength(2);
    expect(r).toMatchObject({ faltanUnidades: 3, sobranUnidades: 2, valorFaltante: 3, valorSobrante: 4, restantes: 1 });
    expect(await stock('p-cafe')).toBe(17);
    expect(await stock('p-azucar')).toBe(7);
    expect(await stock('p-sal')).toBe(0);

    const ajusteCafe = await db.ajustes.get(idAjusteConteo('sesion-1', 'p-cafe'));
    expect(ajusteCafe).toMatchObject({
      cantidad: -3,
      motivo: 'faltante-conteo',
      costoPerdida: 3,
      conteoId: 'sesion-1',
      esperado: 20,
      contado: 17,
    });
    const ajusteAzucar = await db.ajustes.get(idAjusteConteo('sesion-1', 'p-azucar'));
    expect(ajusteAzucar).toMatchObject({
      cantidad: 2,
      motivo: 'sobrante-conteo',
      conteoId: 'sesion-1',
      esperado: 5,
      contado: 7,
    });
    const lote = await db.lotes.get(idLoteConteo('sesion-1', 'p-azucar'));
    expect(lote).toMatchObject({ compraId: 'aj-' + ajusteAzucar.id, cantidadInicial: 2, costo: 2 });

    // El ajuste con campos de conteo viaja por sync (validación remota).
    expect(
      validarFilaRemota({
        tabla: 'ajustes',
        id: ajusteCafe.id,
        ts: Date.now(),
        dispositivo: 'dev_x',
        datos: ajusteCafe,
      })
    ).toBeNull();

    // Resumen desde los ajustes, sin borrador de por medio.
    const resumen = await resumenConteoAplicado('sesion-1');
    expect(resumen).toMatchObject({ faltanUnidades: 3, sobranUnidades: 2, valorFaltante: 3, valorSobrante: 4 });
    // El borrador se queda solo con el pendiente.
    const releido = await leerBorradorConteo();
    expect(releido.orden).toEqual(['p-sal']);
  });

  it('contar sin diferencias no escribe ajuste; diferencia ≤0,001 en por peso tampoco', async () => {
    await sembrarBase();
    await db.productos.put({
      id: 'p-queso',
      nombre: 'Queso',
      precio: 50,
      unidad: 'kg',
      porPeso: true,
      archivado: false,
    });
    await db.lotes.put({
      id: 'l-queso',
      productoId: 'p-queso',
      cantidadInicial: 2.5,
      cantidadVendida: 0,
      costo: 20,
      fecha: hace(10),
    });
    await cargarTodo();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-cafe', 20, HORA_CONTEO());
    await registrarContado(borrador, 'p-queso', 2.5005, HORA_CONTEO());
    const r = await aplicarConteo(borrador, registrar);
    expect(r.aplicados).toHaveLength(0);
    expect(await db.ajustes.count()).toBe(0);
  });

  it('sobrante desde stock 0 (producto recién creado) entra con costo tecleado', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-sal', 6, HORA_CONTEO());
    // Sin lote previo no hay costo que precargar: vacío bloquea.
    let r = await aplicarConteo(borrador, registrar);
    expect(r.aplicados).toHaveLength(0);
    expect(r.bloqueados).toMatchObject([{ productoId: 'p-sal', razon: 'falta-costo' }]);
    expect(await stock('p-sal')).toBe(0);
    await actualizarEntradaRevision(borrador, 'p-sal', { costoUnitario: 1.5 });
    r = await aplicarConteo(borrador, registrar);
    expect(r.aplicados).toHaveLength(1);
    expect(await stock('p-sal')).toBe(6);
    expect(r.sesionCerrada).toBe(false); // quedan café y azúcar sin contar
  });

  it('«sin costo» explícito aplica con valor 0; vacío nunca vale 0 en silencio', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-sal', 4, HORA_CONTEO());
    await actualizarEntradaRevision(borrador, 'p-sal', { sinCosto: true });
    const r = await aplicarConteo(borrador, registrar);
    expect(r.aplicados).toMatchObject([{ productoId: 'p-sal', valor: 0 }]);
    const lote = await db.lotes.get(idLoteConteo('sesion-1', 'p-sal'));
    expect(lote.costo).toBe(0);
  });

  it('faltante que ya no cabe bloquea solo ese producto; el resto aplica y el borrador conserva el bloqueado', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-cafe', 5, HORA_CONTEO()); // faltan 15
    await registrarContado(borrador, 'p-azucar', 4, HORA_CONTEO()); // falta 1
    // Después de contar se venden 10 de café: quedan 10, el faltante de 15 ya no cabe.
    const lote = await db.lotes.get('l-cafe-a');
    await db.lotes.put({ ...lote, cantidadVendida: 10 });
    await db.ventas.put({
      id: 'v-despues',
      fecha: new Date().toISOString(),
      items: [{ productoId: 'p-cafe', nombre: 'Café', cantidad: 10, precio: 10, costo: 10, ganancia: 90 }],
      total: 100,
      ganancia: 90,
    });
    const r = await aplicarConteo(borrador, registrar);
    expect(r.aplicados.map((a) => a.productoId)).toEqual(['p-azucar']);
    expect(r.bloqueados).toMatchObject([{ productoId: 'p-cafe', razon: 'sin-existencia' }]);
    expect(await stock('p-cafe')).toBe(10);
    expect(await stock('p-azucar')).toBe(4);
    const releido = await leerBorradorConteo();
    expect(releido.orden).toEqual(['p-cafe', 'p-sal']);
    expect(releido.entradas['p-cafe'].contado).toBe(5);
  });

  it('diferencia desproporcionada se marca para recontar antes de aplicar', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-cafe', 290, HORA_CONTEO()); // un 290 por 29
    const revision = revisarConteo(borrador, await leerDatosConteo());
    const fila = revision.filas.find((f) => f.productoId === 'p-cafe');
    expect(fila.desproporcionada).toBe(true);
    expect(fila.estado).toBe('diferencia'); // marca, no bloquea: decide el dueño
  });
});

describe('idempotencia: apagón, doble toque y sync parcial', () => {
  it('apagón a mitad de aplicar: al reanudar cada producto se ajusta una sola vez', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-cafe', 17, HORA_CONTEO());
    await registrarContado(borrador, 'p-azucar', 7, HORA_CONTEO());
    await registrarContado(borrador, 'p-sal', 2, HORA_CONTEO());
    await actualizarEntradaRevision(borrador, 'p-sal', { costoUnitario: 1 });
    // Corte simulado: el segundo producto revienta como si se apagara.
    let llamadas = 0;
    const registrarConCorte = async (datos) => {
      llamadas++;
      if (llamadas === 2) throw new Error('apagón simulado');
      return registrar(datos);
    };
    await expect(aplicarConteo(borrador, registrarConCorte)).rejects.toThrow('apagón simulado');
    // El borrador sigue entero en disco: nada se perdió.
    const releido = await leerBorradorConteo();
    expect(Object.keys(releido.entradas)).toHaveLength(3);
    const r = await aplicarConteo(releido, registrar);
    expect(r.sesionCerrada).toBe(true);
    expect(await leerBorradorConteo()).toBeNull();
    expect(await db.ajustes.count()).toBe(3);
    expect(await stock('p-cafe')).toBe(17);
    expect(await stock('p-azucar')).toBe(7);
    expect(await stock('p-sal')).toBe(2);
  });

  it('aplicar la sesión entera dos veces (y en paralelo) deja stock y ajustes como una vez', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-cafe', 17, HORA_CONTEO());
    await registrarContado(borrador, 'p-azucar', 7, HORA_CONTEO());
    await registrarContado(borrador, 'p-sal', 0, HORA_CONTEO());
    // Doble toque: dos aplicaciones a la vez con el mismo borrador.
    const copia = JSON.parse(JSON.stringify(borrador));
    await Promise.all([aplicarConteo(borrador, registrar), aplicarConteo(copia, registrar)]);
    expect(await db.ajustes.count()).toBe(2);
    expect(await stock('p-cafe')).toBe(17);
    expect(await stock('p-azucar')).toBe(7);
    // Y otra vez después, con el borrador viejo en memoria.
    const r = await aplicarConteo(copia, registrar);
    expect(r.aplicados).toHaveLength(0);
    expect(await db.ajustes.count()).toBe(2);
    expect(await stock('p-cafe')).toBe(17);
    expect(await stock('p-azucar')).toBe(7);
  });

  it('ajuste presente sin su lote (sync parcial): se repara el lote sin duplicar stock', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-azucar', 7, HORA_CONTEO());
    // Llegó el ajuste del otro teléfono pero no su lote.
    await db.ajustes.put({
      id: idAjusteConteo('sesion-1', 'p-azucar'),
      fecha: new Date().toISOString(),
      productoId: 'p-azucar',
      productoNombre: 'Azúcar',
      cantidad: 2,
      motivo: 'sobrante-conteo',
      costoPerdida: 0,
      conteoId: 'sesion-1',
      esperado: 5,
      contado: 7,
    });
    expect(await stock('p-azucar')).toBe(5);
    const r = await aplicarConteo(borrador, registrar);
    expect(r.aplicados).toHaveLength(0); // ya aplicado: no se reaplica
    // La revisión lo da por aplicado; la reparación del lote ocurre al
    // registrar con el id determinista (reanudar y aplicar).
    const directo = await registrar({
      productoId: 'p-azucar',
      productoNombre: 'Azúcar',
      cantidad: 2,
      motivo: 'sobrante-conteo',
      costoUnitario: 2,
      id: idAjusteConteo('sesion-1', 'p-azucar'),
      loteId: idLoteConteo('sesion-1', 'p-azucar'),
      conteoId: 'sesion-1',
      esperado: 5,
      contado: 7,
    });
    expect(directo.yaExistia).toBe(true);
    expect(await stock('p-azucar')).toBe(7);
    expect(await db.ajustes.count()).toBe(1);
    const lote = await db.lotes.get(idLoteConteo('sesion-1', 'p-azucar'));
    expect(lote).toMatchObject({
      cantidadInicial: 2,
      costo: 2,
      compraId: 'aj-' + idAjusteConteo('sesion-1', 'p-azucar'),
    });
  });
});

describe('huella: ventas durante el conteo y movimientos tardíos', () => {
  it('venta durante el conteo (fecha posterior): el delta cae sobre el stock actual, sin recontar', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-cafe', 17, HORA_CONTEO()); // faltan 3
    // Se venden 2 después de contar: stock 18, al aplicar quedan 15
    // (17 contados − 2 vendidos), no se resucita nada.
    const lote = await db.lotes.get('l-cafe-a');
    await db.lotes.put({ ...lote, cantidadVendida: 2 });
    await db.ventas.put({
      id: 'v-durante',
      fecha: new Date().toISOString(),
      items: [{ productoId: 'p-cafe', nombre: 'Café', cantidad: 2, precio: 10, costo: 2, ganancia: 18 }],
      total: 20,
      ganancia: 18,
    });
    const revision = revisarConteo(borrador, await leerDatosConteo());
    expect(revision.filas.find((f) => f.productoId === 'p-cafe').estado).toBe('diferencia');
    const r = await aplicarConteo(borrador, registrar);
    expect(r.aplicados).toHaveLength(1);
    expect(await stock('p-cafe')).toBe(15);
  });

  it('venta offline con fecha anterior que aparece después de contar: marcada para recontar, no aplicada', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-cafe', 17, HORA_CONTEO());
    // Llega por sync una venta de ayer que la app no conocía al contar.
    await db.ventas.put({
      id: 'v-ayer',
      fecha: hace(1),
      items: [{ productoId: 'p-cafe', nombre: 'Café', cantidad: 3, precio: 10, costo: 3, ganancia: 27 }],
      total: 30,
      ganancia: 27,
    });
    const revision = revisarConteo(borrador, await leerDatosConteo());
    expect(revision.filas.find((f) => f.productoId === 'p-cafe').estado).toBe('cambiado');
    const r = await aplicarConteo(borrador, registrar);
    expect(r.aplicados).toHaveLength(0);
    expect(r.bloqueados).toMatchObject([{ productoId: 'p-cafe', razon: 'cambiado' }]);
    expect(await db.ajustes.count()).toBe(0);
    expect((await leerBorradorConteo()).entradas['p-cafe'].contado).toBe(17);
  });

  it('ajuste de otro conteo sobre el mismo producto marca para recontar', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-cafe', 17, HORA_CONTEO());
    // Otro teléfono contó y aplicó después (fecha posterior): aun así
    // no se pisan en silencio.
    await db.ajustes.put({
      id: idAjusteConteo('otra-sesion', 'p-cafe'),
      fecha: new Date().toISOString(),
      productoId: 'p-cafe',
      productoNombre: 'Café',
      cantidad: -3,
      motivo: 'faltante-conteo',
      costoPerdida: 3,
      conteoId: 'otra-sesion',
      esperado: 20,
      contado: 17,
    });
    const revision = revisarConteo(borrador, await leerDatosConteo());
    expect(revision.filas.find((f) => f.productoId === 'p-cafe').estado).toBe('cambiado');
  });

  it('movimiento con fecha futura (reloj ajeno mal) marca para recontar', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-cafe', 17, HORA_CONTEO());
    await db.ventas.put({
      id: 'v-futura',
      fecha: new Date(Date.now() + DIA).toISOString(),
      items: [{ productoId: 'p-cafe', nombre: 'Café', cantidad: 1, precio: 10, costo: 1, ganancia: 9 }],
      total: 10,
      ganancia: 9,
    });
    const revision = revisarConteo(borrador, await leerDatosConteo());
    expect(revision.filas.find((f) => f.productoId === 'p-cafe').estado).toBe('cambiado');
  });
});

describe('período cruzado', () => {
  it('avisa y no aplica sin confirmar; confirmado cae en el período actual, nunca fecha atrás', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-cafe', 17, HORA_CONTEO());
    // Cierre de período mientras se contaba.
    const nuevoInicio = new Date(Date.now() - 60000).toISOString();
    await fijarPeriodo(nuevoInicio);
    await expect(aplicarConteo(borrador, registrar)).rejects.toMatchObject({ codigo: 'periodo-cambio' });
    expect(await db.ajustes.count()).toBe(0);
    const r = await aplicarConteo(borrador, registrar, { confirmadoPeriodoActual: true });
    expect(r.aplicados).toHaveLength(1);
    const ajuste = await db.ajustes.get(idAjusteConteo('sesion-1', 'p-cafe'));
    expect(ajuste.fecha >= nuevoInicio).toBe(true);
  });
});

describe('paso contable: el sobrante no es ganancia hasta venderlo', () => {
  it('ganancia del período, acumulada fresca, foto de cierre y libro de acuerdo; al vender suma precio − costo', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-azucar', 7, HORA_CONTEO()); // sobran 2 @ $2 = $4
    await aplicarConteo(borrador, registrar);
    await cargarTodo();

    // Al entrar no suma ganancia retirable por ninguna vía.
    expect(useCierresStore().sobrantesPeriodo).toBe(4); // dato informativo
    expect(useCierresStore().gananciaNetaPeriodo).toBe(0);
    expect(await gananciasAcumuladasFrescas()).toBe(0);
    const foto = await useCierresStore().prepararCierre();
    expect(foto.sobrantes).toBe(4);
    expect(foto.ganancia).toBe(0);

    // Libro: el asiento se queda (inventario cuadra con los lotes),
    // Sobrantes va aparte en el patrimonio y fuera del resultado.
    const asientos = generarAsientos({
      capitalInicial: 0,
      ventas: [],
      compras: [],
      gastos: [],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: await db.ajustes.toArray(),
      lotes: await db.lotes.toArray(),
      fiados: [],
    });
    const asientoSobrante = asientos.find((a) => a.cuentaHaber === CUENTAS.SOBRANTES);
    expect(asientoSobrante).toMatchObject({ cuentaDebe: CUENTAS.INVENTARIO, monto: 4 });
    const bg = balanceGeneral(asientos);
    expect(bg.resultado).toBe(0);
    expect(bg.sobrantes).toBe(4);
    expect(bg.cuadra).toBe(true);

    const patrimonio = patrimonioDesdeDatos({
      capitalInicial: 0,
      ventas: [],
      compras: [],
      gastos: [],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: await db.ajustes.toArray(),
      lotes: await db.lotes.toArray(),
      fiados: [],
    });
    expect(patrimonio.ganado).toBe(0);
    expect(patrimonio.sobrantes).toBe(4);
    expect(patrimonio.pusiste + patrimonio.ganado + patrimonio.sobrantes - patrimonio.sacaste).toBe(
      patrimonio.bg.totalPatrimonio
    );

    // Al vender el sobrante (2 @ precio $8, costo $2) la ganancia es
    // precio − costo = $12, no el precio entero ni el doble conteo.
    const loteSobrante = await db.lotes.get(idLoteConteo('sesion-1', 'p-azucar'));
    await db.lotes.put({ ...loteSobrante, cantidadVendida: 2 });
    await db.ventas.put({
      id: 'v-sobrante',
      fecha: new Date().toISOString(),
      items: [
        {
          productoId: 'p-azucar',
          nombre: 'Azúcar',
          cantidad: 2,
          precio: 8,
          costo: 4,
          ganancia: 12,
          lotesUsados: [{ loteId: loteSobrante.id, cantidad: 2, costo: 2 }],
        },
      ],
      total: 16,
      ganancia: 12,
    });
    await cargarTodo();
    await useCierresStore().cargarCierres();
    expect(useCierresStore().gananciaNetaPeriodo).toBe(12);
    expect(await gananciasAcumuladasFrescas()).toBe(12);
  });

  it('corregir tras un cierre nuevo: sobrante a menos no resta ganancia que nunca sumó; merma a menos sí devuelve', async () => {
    await sembrarBase();
    // Sobrante y merma del período, y cierre nuevo que los cubre.
    const sobrante = await registrar({
      productoId: 'p-azucar',
      productoNombre: 'Azúcar',
      cantidad: 2,
      motivo: 'sobrante-conteo',
      costoUnitario: 2,
    });
    const merma = await registrar({
      productoId: 'p-cafe',
      productoNombre: 'Café',
      cantidad: -3,
      motivo: 'faltante-conteo',
    });
    await cargarTodo();
    const foto = await useCierresStore().prepararCierre();
    expect(foto.sobrantes).toBe(4);
    expect(foto.ganancia).toBe(-3); // solo la merma; el sobrante no suma
    const cierre = await useCierresStore().cerrarPeriodo();
    expect(cierre.sobrantesEnGanancia).toBe(false);
    expect(cierre.aporteAjustes).toBe(-3);
    await cargarTodo();

    // El sobrante en realidad era 1: quitar el otro no resta
    // ganancia (nunca sumó), solo baja la existencia.
    await useAjustesStore().corregirAjuste(sobrante.ajuste.id, 1, 2, 'Conteo equivocado');
    expect(await stock('p-azucar')).toBe(6);
    expect(useCierresStore().gananciaNetaPeriodo).toBe(0);
    expect(await gananciasAcumuladasFrescas()).toBe(-3);

    // La merma en realidad era 1: devuelve 2 de ganancia hoy.
    await useAjustesStore().corregirAjuste(merma.ajuste.id, -1, null, 'Conteo equivocado');
    expect(await stock('p-cafe')).toBe(19);
    expect(useCierresStore().gananciaNetaPeriodo).toBe(2);
    expect(await gananciasAcumuladasFrescas()).toBe(-1);

    // Libro de acuerdo: resultado = acumulada, sobrante aparte.
    const asientos = generarAsientos({
      capitalInicial: 0,
      ventas: [],
      compras: [],
      gastos: [],
      capital: [],
      retiros: [],
      movCaja: [],
      ajustes: await db.ajustes.toArray(),
      lotes: await db.lotes.toArray(),
      fiados: [],
    });
    const bg = balanceGeneral(asientos);
    expect(bg.resultado).toBe(-1);
    expect(bg.sobrantes).toBe(2); // queda 1 sobrante @ $2 sin vender
    expect(bg.cuadra).toBe(true);
  });

  it('cierre nuevo con sobrantes no es rechazado por la validación remota; el viejo tampoco', () => {
    const base = {
      id: 'c1',
      periodo: 'x',
      fecha: new Date().toISOString(),
      periodoInicio: hace(20),
      periodoFin: new Date().toISOString(),
      ventas: 100,
      gananciaBruta: 40,
      gastos: 5,
      mermas: 3,
      sobrantes: 4,
      ajustesArqueo: 0,
      diferenciasCobro: 0,
    };
    const nuevo = { ...base, ganancia: 32, sobrantesEnGanancia: false }; // 40−5−3
    const viejo = { ...base, ganancia: 36 }; // 40−5−3+4, época anterior
    for (const cierre of [nuevo, viejo]) {
      expect(
        validarFilaRemota({ tabla: 'cierres', id: cierre.id, ts: Date.now(), dispositivo: 'dev_x', datos: cierre })
      ).toBeNull();
    }
  });
});

describe('corregir desde la sesión con el rastro existente', () => {
  it('corregir un ajuste del conteo deja rastro, mueve el stock y el resumen lo refleja', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-cafe', 17, HORA_CONTEO());
    await aplicarConteo(borrador, registrar);
    expect(await stock('p-cafe')).toBe(17);
    // En realidad eran 19: faltaba 1, no 3.
    const r = await useAjustesStore().corregirAjuste(
      idAjusteConteo('sesion-1', 'p-cafe'),
      -1,
      null,
      'Conteo equivocado'
    );
    expect(r.sinCambio).toBe(false);
    expect(await stock('p-cafe')).toBe(19);
    const ajuste = await db.ajustes.get(idAjusteConteo('sesion-1', 'p-cafe'));
    expect(ajuste.conteoId).toBe('sesion-1');
    expect(ajuste.correcciones).toHaveLength(1);
    expect(ajuste.correcciones[0]).toMatchObject({
      antesCantidad: -3,
      despuesCantidad: -1,
      motivo: 'Conteo equivocado',
    });
    const resumen = await resumenConteoAplicado('sesion-1');
    expect(resumen.faltanUnidades).toBe(1);
    expect(resumen.valorFaltante).toBe(1);
  });
});

describe('superficie: conteo ciego, marca y PIN al aplicar', () => {
  function montar(props = {}) {
    return mount(ConteoSesion, {
      props,
      attachTo: document.body,
      global: {
        components: { Icon: AppIcon },
        stubs: { teleport: { template: '<div><slot /></div>' } },
      },
    });
  }
  const boton = (w, texto) => w.findAll('button').find((b) => b.text().trim() === texto);

  it('ciego por defecto: el esperado no está en la tarjeta hasta tocar el interruptor; teclear marca contado', async () => {
    await sembrarBase();
    // Café con 37 para que el esperado no se confunda con el progreso.
    await db.lotes.put({
      id: 'l-cafe-c',
      productoId: 'p-cafe',
      cantidadInicial: 17,
      cantidadVendida: 0,
      costo: 3,
      fecha: hace(5),
    });
    await cargarTodo();
    const borrador = await nuevoBorrador();
    const w = montar({ abrirContando: true });
    await flushPromises();
    // Orden: azúcar primero; ir al café desde la lista.
    await w
      .findAll('button')
      .find((b) => b.text().includes('Café') && b.text().includes('Pendiente'))
      .trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Café');
    expect(w.text()).not.toContain('La app espera');
    expect(w.find('.conteo-tarjeta').text()).not.toContain('37');
    const interruptor = w.find('.conteo-ver-esperado input');
    await interruptor.setValue(true);
    expect(w.text()).toContain('La app espera 37');
    await interruptor.setValue(false);

    await w.find('#conteo-contado').setValue('29');
    await boton(w, 'Siguiente').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('✓ Contado: 29');
    const releido = await leerBorradorConteo();
    expect(releido.entradas['p-cafe']).toMatchObject({ contado: 29, esperado: 37 });
    expect(borrador.sesionId).toBe('sesion-1');
    w.unmount();
  });

  it('aplicar pide confirmación y PIN si está activo; con PIN bueno aplica una vez', async () => {
    await sembrarBase();
    const borrador = await nuevoBorrador();
    await registrarContado(borrador, 'p-cafe', 17, HORA_CONTEO());
    await registrarContado(borrador, 'p-azucar', 5, HORA_CONTEO());
    await registrarContado(borrador, 'p-sal', 0, HORA_CONTEO());
    useConfigStore().cfg.pin = '1234';
    useConfigStore().cfg.pinActivo = true;

    const w = montar({ abrirContando: true });
    await flushPromises();
    await boton(w, 'Revisar diferencias').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Faltan 3');
    await boton(w, 'Aplicar el conteo').trigger('click');
    await flushPromises();
    const ui = useUIStore();
    expect(ui.confirm.activo).toBe(true);
    ui.okConfirm();
    await flushPromises();
    // PIN activo: aún no se aplicó nada.
    expect(ui.prompt.activo).toBe(true);
    expect(ui.prompt.titulo).toBe('PIN de seguridad');
    expect(await db.ajustes.count()).toBe(0);
    ui.prompt.value = '9999';
    ui.okPrompt();
    await flushPromises();
    expect(await db.ajustes.count()).toBe(0);
    // Segundo intento con el PIN bueno.
    await boton(w, 'Aplicar el conteo').trigger('click');
    await flushPromises();
    ui.okConfirm();
    await flushPromises();
    ui.prompt.value = '1234';
    ui.okPrompt();
    await vi.waitFor(async () => expect(await db.ajustes.count()).toBe(1));
    expect(await stock('p-cafe')).toBe(17);
    // La vista pasa de «Aplicando…» al resumen al terminar la recarga:
    // bajo carga paralela un solo flushPromises no basta (flake 7.7.0).
    await vi.waitFor(() => expect(w.text()).toContain('Conteo aplicado: faltaron 3, sobraron 0'));
    w.unmount();
  });
});
