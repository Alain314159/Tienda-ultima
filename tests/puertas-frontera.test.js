/**
 * Puertas de entrada (oleada robustez, tanda 1): parse-una-vez en las
 * cuatro fronteras — sync nube, WiFi, respaldo importado y
 * cfg/ajustes guardados.
 *
 * Contrato fijado aquí:
 * - Fila corrupta en un lote cae a cuarentena (descartes) y el resto entra.
 * - Obligatorios ausentes no pasan; `Number()` ya no deja pasar
 *   true/[]/['5']/' '/0x10; topes de magnitud/longitud; cursor NaN
 *   rechazado; cfg sin Object.assign sin sanear.
 * - Claves desconocidas se preservan (teléfono viejo/nuevo OTA), salvo
 *   las peligrosas (__proto__/constructor/prototype).
 * - Fuzz ligero con fast-check: mutar una fila válida nunca lanza y,
 *   si parsea, cumple los invariantes básicos.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import * as fc from 'fast-check';
import { TiendaProDB } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { aplicarRemotas, parsearFilaRemota } from '../src/sync/motor';
import { sincronizarNube } from '../src/sync/nube';
import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import {
  parsearDatosFila,
  parsearCursor,
  parsearMensajeEnlace,
  parsearMensajeCanal,
  parsearCfg,
} from '../src/schemas/frontera';
import { validarEsquema } from '../src/stores/backup/validarEsquema';

const A = new TiendaProDB('PuertasFronteraA');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };

const limpiar = async () => {
  for (const t of TABLAS_SINCRONIZABLES) await A.table(t).clear();
  await A.cambios.clear();
  await A.descartes.clear();
  await A.syncMeta.clear();
};
beforeEach(limpiar);
afterAll(async () => {
  await A.delete();
});

const fila = (tabla, id, datos, extra = {}) => ({
  tabla,
  id,
  datos,
  borrado: false,
  ts: 1000,
  dispositivo: 'dev_zzz',
  ...extra,
});
const productoOk = { nombre: 'Arroz', precio: 10 };

describe('frontera de datos: tipos estrictos y obligatorios', () => {
  it('Number() ya no deja pasar true/[]/[5]/espacio/hex en un monto', () => {
    for (const precio of [true, [], ['5'], ' ', '0x10', '1,5', {}, null]) {
      const r = parsearDatosFila('productos', { nombre: 'X', precio });
      expect(r.ok, `precio=${JSON.stringify(precio)}`).toBe(false);
    }
  });

  it('texto numérico canónico se normaliza a number (precio histórico)', () => {
    const r = parsearDatosFila('productos', { nombre: 'X', precio: '12.5', stockMinimo: '3' });
    expect(r.ok).toBe(true);
    expect(r.datos.precio).toBe(12.5);
    expect(r.datos.stockMinimo).toBe(3);
  });

  it('obligatorios ausentes no pasan en ninguna tabla núcleo', () => {
    const casos = [
      ['productos', { nombre: 'X' }],
      ['ventas', { fecha: '2026-11-27', items: [{ nombre: 'X', precio: 1, cantidad: 1, costo: 1 }] }],
      ['lotes', { cantidadInicial: 1, cantidadVendida: 0, costo: 1, fecha: '2026-11-27' }],
      ['compras', { fecha: '2026-11-27', cantidad: 1, costo: 1, total: 1 }],
      ['movCaja', { fecha: '2026-11-27', monto: 5 }],
      ['gastos', { fecha: '2026-11-27', monto: 5 }],
      ['fiados', { cliente: 'Ana', total: 10 }],
      ['turnos', { fechaApertura: '2026-11-27T08:00:00.000Z' }],
      ['clientes', { creadoEn: 1796900000000 }],
      ['empleados', { pinHash: '', activo: true }],
    ];
    for (const [tabla, datos] of casos) {
      const r = parsearDatosFila(tabla, datos);
      expect(r.ok, tabla).toBe(false);
      expect(r.motivo).toMatch(/falta campo obligatorio|nombre vacío/);
    }
  });

  it('enums y booleanos con tipo raro no pasan', () => {
    expect(parsearDatosFila('movCaja', { fecha: '2026-11-27', tipo: 'egreso ', monto: 1, concepto: 'X' }).ok).toBe(
      false
    );
    expect(parsearDatosFila('productos', { ...productoOk, archivado: 'false' }).ok).toBe(false);
    expect(
      parsearDatosFila('ventas', {
        fecha: '2026-11-27',
        items: [{ nombre: 'X', precio: 1, cantidad: 1, costo: 1 }],
        total: 1,
        ganancia: 0,
        metodoPago: 'otro',
      }).ok
    ).toBe(false);
    expect(parsearDatosFila('empleados', { nombre: 'Ana', pinHash: '', activo: 'false' }).ok).toBe(false);
    // Era antigua sin activo: entra activo, no revocado permanente.
    expect(parsearDatosFila('empleados', { nombre: 'Ana' }).datos.activo).toBe(true);
    expect(parsearDatosFila('empleados', { nombre: 'Ana', activo: false }).datos.activo).toBe(false);
  });

  it('fecha como número/array no pasa; creadoEn como texto no pasa', () => {
    expect(
      parsearDatosFila('ventas', {
        fecha: 1796900000000,
        items: [{ nombre: 'X', precio: 1, cantidad: 1, costo: 1 }],
        total: 1,
        ganancia: 0,
      }).ok
    ).toBe(false);
    // creadoEn es ms: texto canónico se normaliza, texto basura no.
    // Era antigua: ausente pasa y texto ISO se normaliza a ms.
    expect(parsearDatosFila('clientes', { nombre: 'Ana', creadoEn: '1796900000000' }).ok).toBe(true);
    expect(parsearDatosFila('clientes', { nombre: 'Ana' }).ok).toBe(true);
    const iso = parsearDatosFila('clientes', { nombre: 'Ana', creadoEn: '2026-01-02T03:04:05.000Z' });
    expect(iso.ok).toBe(true);
    expect(iso.datos.creadoEn).toBe(Date.parse('2026-01-02T03:04:05.000Z'));
    expect(parsearDatosFila('clientes', { nombre: 'Ana', creadoEn: 'ayer' }).ok).toBe(false);
  });

  it('topes de magnitud y longitud', () => {
    expect(parsearDatosFila('productos', { nombre: 'X', precio: 1e308 }).ok).toBe(false);
    expect(parsearDatosFila('productos', { nombre: 'x'.repeat(10000), precio: 1 }).ok).toBe(false);
    expect(
      parsearDatosFila('ventas', {
        fecha: '2026-11-27',
        items: Array.from({ length: 2001 }, () => ({ nombre: 'X', precio: 1, cantidad: 1, costo: 1 })),
        total: 2001,
        ganancia: 0,
      }).ok
    ).toBe(false);
    expect(parsearDatosFila('arqueos', { fecha: '2026-11-27', cajaFisica: 5, billetes: { 5: 1.5 } }).ok).toBe(false);
  });

  it('claves desconocidas se preservan; las peligrosas se descartan', () => {
    const crudo = JSON.parse(
      '{"nombre":"Arroz","precio":10,"campoFuturo":{"anidado":[1,2]},"__proto__":{"polluted":1},"constructor":2}'
    );
    const r = parsearDatosFila('productos', crudo);
    expect(r.ok).toBe(true);
    expect(r.datos.campoFuturo).toEqual({ anidado: [1, 2] });
    expect(Object.hasOwn(r.datos, '__proto__')).toBe(false);
    expect(Object.hasOwn(r.datos, 'constructor')).toBe(false);
    expect({}.polluted).toBeUndefined();
  });

  it('anidado hostil profundo no desborda: se rechaza', () => {
    let datos = { nombre: 'X', precio: 1 };
    let cursor = datos;
    for (let i = 0; i < 50; i++) {
      cursor.extra = {};
      cursor = cursor.extra;
    }
    expect(parsearDatosFila('productos', datos).ok).toBe(false);
  });

  it('coherencias nuevas: fiado pagado con saldo y turno cerrado sin cierre', () => {
    const fiado = {
      ventaId: 'v1',
      cliente: 'Ana',
      total: 100,
      abonado: 40,
      saldoPendiente: 60,
      fechaVenta: '2026-11-27',
      estado: 'pagado',
      abonos: [{ fecha: '2026-11-27', monto: 40 }],
    };
    expect(parsearFilaRemota(fila('fiados', 'f1', fiado)).ok).toBe(false);
    expect(
      parsearFilaRemota(
        fila('turnos', 't1', { estado: 'cerrado', fechaApertura: '2026-11-27T08:00:00.000Z', efectivoInicial: 0 })
      ).ok
    ).toBe(false);
  });
});

describe('sync (nube/WiFi comparten motor): fila corrupta a cuarentena, resto entra', () => {
  it('lote con null, sin obligatorios y borrado texto: entra solo lo válido', async () => {
    await A.productos.put({ id: 'p_viejo', nombre: 'Viejo', precio: 1 });
    const r = await aplicarRemotas(
      ctxA,
      [
        null,
        'basura',
        fila('productos', 'p1', productoOk),
        fila('productos', 'p2', { nombre: 'Sin precio' }),
        fila('productos', 'p_viejo', null, { borrado: 'false' }),
        fila('gastos', 'g1', { fecha: '2026-11-27', categoria: 'Luz', concepto: 'Recibo', monto: 5 }),
      ],
      'wifi:dev_zzz'
    );
    expect(r.aplicados).toBe(2);
    expect(r.invalidos).toBe(4);
    expect(await A.productos.get('p1')).toBeTruthy();
    expect(await A.productos.get('p2')).toBeUndefined();
    // borrado: 'false' (texto truthy) ya no borra la fila local.
    expect(await A.productos.get('p_viejo')).toBeTruthy();
    expect(await A.gastos.get('g1')).toBeTruthy();
    const descartes = await A.descartes.toArray();
    expect(descartes).toHaveLength(4);
    expect(descartes.every((d) => d.motivo === 'remoto-invalido')).toBe(true);
    expect(r.avisos.join(' ')).toMatch(/descartaron 4 filas remotas inválidas/);
  });

  it('la fila aplicada guarda el dato parseado y preserva desconocidas', async () => {
    const r = await aplicarRemotas(
      ctxA,
      [fila('productos', 'p1', { nombre: 'Arroz', precio: '12.5', campoFuturo: 'de la OTA nueva' })],
      'nube'
    );
    expect(r.aplicados).toBe(1);
    const guardado = await A.productos.get('p1');
    expect(guardado.precio).toBe(12.5);
    expect(guardado.campoFuturo).toBe('de la OTA nueva');
  });
});

describe('sobre WiFi (enlace y canal persistente)', () => {
  it('sobre conocido malformado se rechaza; desconocido se ignora', () => {
    expect(parsearMensajeEnlace('null').ok).toBe(false);
    expect(parsearMensajeEnlace('{"t":"lote","n":0,"filas":"x"}')).toMatchObject({ ok: false, conocido: true });
    expect(parsearMensajeEnlace('{"t":"cab","filas":1,"hasta":"x"}')).toMatchObject({ ok: false, conocido: true });
    expect(parsearMensajeEnlace('{"t":"hola","dispositivo":{}}')).toMatchObject({ ok: false, conocido: true });
    expect(parsearMensajeEnlace('{"t":"mensaje-del-futuro"}')).toMatchObject({ ok: false, conocido: false });
    expect(parsearMensajeEnlace('{"t":"lote","n":0,"filas":[null]}').ok).toBe(true);
    expect(parsearMensajeCanal('{"t":"delta","de":"dev_x","filas":[],"hasta":"x"}').ok).toBe(false);
    expect(parsearMensajeCanal('{"t":"latido","dispositivo":"d","nombre":"N","rol":"jefe","hora":"x"}').ok).toBe(false);
    expect(parsearMensajeCanal('{"t":"delta","de":"dev_x","filas":[null],"hasta":3}').ok).toBe(true);
  });

  it('lote WiFi con una fila corrupta: la buena entra', async () => {
    const sobre = parsearMensajeEnlace(
      JSON.stringify({
        t: 'lote',
        n: 0,
        filas: [null, fila('productos', 'p1', productoOk)],
      })
    );
    expect(sobre.ok).toBe(true);
    const r = await aplicarRemotas(ctxA, sobre.mensaje.filas, 'wifi:dev_zzz');
    expect(r.aplicados).toBe(1);
    expect(r.invalidos).toBe(1);
    expect(await A.productos.get('p1')).toBeTruthy();
  });
});

describe('cursor de nube: NaN rechazado', () => {
  it('parsearCursor solo acepta enteros finitos en rango', () => {
    expect(parsearCursor(5)).toBe(5);
    expect(parsearCursor(-1, -1)).toBe(-1);
    for (const v of [NaN, Infinity, '5', null, undefined, {}, 1.5, -1]) {
      expect(parsearCursor(v)).toBeNull();
    }
  });

  it('ventana con version ausente aplica lo válido y no guarda NaN', async () => {
    const cliente = {
      empujar: async () => ({ aceptadas: 0, rechazadas: [] }),
      tirar: async () => [{ ...fila('productos', 'p1', productoOk), version: undefined }, null],
    };
    const r = await sincronizarNube(ctxA, cliente);
    expect(r.aplicados).toBe(1);
    const cursor = await A.syncMeta.get('nube_tirado_desde');
    expect(cursor === undefined || Number.isFinite(cursor.value)).toBe(true);
  });

  it('ventana llena sin version válida: error visible, no bucle ni NaN', async () => {
    const cliente = {
      empujar: async () => ({ aceptadas: 0, rechazadas: [] }),
      tirar: async () =>
        Array.from({ length: 500 }, (_, i) => ({
          ...fila('productos', `p${i}`, productoOk),
          version: undefined,
        })),
    };
    await expect(sincronizarNube(ctxA, cliente)).rejects.toThrow(/cursor de bajada inválido/);
    const cursor = await A.syncMeta.get('nube_tirado_desde');
    expect(cursor === undefined || Number.isFinite(cursor.value)).toBe(true);
  });
});

describe('respaldo importado', () => {
  const respaldoOk = () => ({
    version: 17,
    fecha: '2026-11-27T12:00:00.000Z',
    cfg: { nombre: 'Mi Tienda' },
    productos: [{ id: 'p1', nombre: 'Arroz', precio: '10', campoFuturo: 1 }],
    ventas: [],
  });

  it('válido: datosParseados normaliza y preserva desconocidas', () => {
    const v = validarEsquema(respaldoOk());
    expect(v.ok).toBe(true);
    expect(v.datosParseados.productos[0].precio).toBe(10);
    expect(v.datosParseados.productos[0].campoFuturo).toBe(1);
  });

  it('fila corrupta rechaza el archivo entero (todo-o-nada) con motivo', () => {
    const d = respaldoOk();
    d.productos.push({ id: 'p2', nombre: 'Sin precio' });
    const v = validarEsquema(d);
    expect(v.ok).toBe(false);
    expect(v.errores.join(' ')).toMatch(/falta campo obligatorio "precio"/);
  });

  it('id no-string y version/fecha basura ya no pasan', () => {
    const d1 = respaldoOk();
    d1.productos = [{ id: 123, nombre: 'Arroz', precio: 10 }];
    expect(validarEsquema(d1).ok).toBe(false);
    const d2 = respaldoOk();
    d2.version = 'abc';
    expect(validarEsquema(d2).errores.join(' ')).toMatch(/Versión del respaldo inválida/);
    const d3 = respaldoOk();
    d3.fecha = 'basura';
    expect(validarEsquema(d3).errores.join(' ')).toMatch(/Fecha del respaldo inválida/);
    // Legado: versión en texto («6.0») y fecha vacía sí pasan.
    const d4 = respaldoOk();
    d4.version = '6.0';
    d4.fecha = '';
    expect(validarEsquema(d4).ok).toBe(true);
  });
});

describe('filas de era antigua: no cuarentenan ni tumban el respaldo entero', () => {
  it('respaldo viejo con obligatorios de hoy ausentes importa bien vía validarEsquema', () => {
    const F = '2025-06-01T00:00:00.000Z';
    const v = validarEsquema({
      version: 9,
      fecha: F,
      productos: [{ id: 'p1', nombre: 'Arroz', precio: 10 }],
      ventas: [],
      // Cliente sin creadoEn y cliente con creadoEn ISO.
      clientes: [
        { id: 'c1', nombre: 'Ana' },
        { id: 'c2', nombre: 'Luis', creadoEn: '2025-01-02T03:04:05.000Z' },
      ],
      // Gasto con concepto vacío y gasto sin concepto.
      gastos: [
        { id: 'g1', fecha: F, categoria: 'Otros', concepto: '', monto: 5 },
        { id: 'g2', fecha: F, categoria: 'Otros', monto: 7 },
      ],
      // Socio sin aporte ni porcentaje.
      socios: [{ id: 's1', nombre: 'Socio Viejo' }],
      // Empleado sin pinHash ni activo.
      empleados: [{ id: 'e1', nombre: 'Empleado Viejo' }],
      // Retiro/distribución/movCaja sin concepto (o vacío).
      retiros: [
        { id: 'r1', fecha: F, monto: 5 },
        { id: 'r2', fecha: F, monto: 6, concepto: '' },
      ],
      distribuciones: [{ id: 'd1', fecha: F, monto: 5 }],
      movCaja: [
        { id: 'mc1', fecha: F, tipo: 'egreso', monto: 5 },
        { id: 'mc2', fecha: F, tipo: 'ingreso', monto: 6, concepto: '' },
      ],
    });
    expect(v.errores).toEqual([]);
    expect(v.ok).toBe(true);
    // El ISO se normaliza a ms en el dato que se guarda al importar.
    expect(v.datosParseados.clientes[1].creadoEn).toBe(Date.parse('2025-01-02T03:04:05.000Z'));
    expect(v.datosParseados.gastos.map((g) => g.monto)).toEqual([5, 7]);
    expect(v.datosParseados.movCaja.map((mv) => mv.monto)).toEqual([5, 6]);
  });

  it('bajar a opcionales no abre huecos de dinero: si vienen, se validan', () => {
    const F = '2025-06-01T00:00:00.000Z';
    const casos = [
      ['socios', { nombre: 'Ana', aporte: -5 }],
      ['socios', { nombre: 'Ana', porcentaje: 101 }],
      ['socios', { nombre: 'Ana', aporte: 'basura' }],
      ['empleados', { nombre: 'Ana', activo: 'false' }],
      ['empleados', { nombre: 'Ana', pinHash: 123 }],
      ['gastos', { fecha: F, categoria: 'Otros', concepto: '', monto: -1 }],
      ['retiros', { fecha: F, monto: 'basura' }],
      ['distribuciones', { fecha: F, concepto: '' }],
      ['movCaja', { fecha: F, tipo: 'egreso', concepto: '' }],
      ['clientes', { nombre: 'Ana', creadoEn: 'ayer' }],
      ['clientes', { nombre: 'Ana', creadoEn: -1 }],
    ];
    for (const [tabla, datos] of casos) {
      expect(parsearDatosFila(tabla, datos).ok, tabla + ' ' + JSON.stringify(datos)).toBe(false);
    }
    // Y un monto corrupto en una fila legacy sigue rechazando el archivo.
    const v = validarEsquema({
      version: 9,
      productos: [{ id: 'p1', nombre: 'Arroz', precio: 10 }],
      ventas: [],
      socios: [{ id: 's1', nombre: 'Socio', aporte: -5 }],
    });
    expect(v.ok).toBe(false);
  });
});

describe('cfg guardada e importada', () => {
  it('guardada corrupta degrada por campo y preserva desconocida segura', () => {
    const { cfg } = parsearCfg(
      {
        nombre: 'La Bodega',
        fontScale: {},
        pinActivo: 'false',
        periodoInicio: 'basura',
        tema: 'azul',
        anomaliasDescartadas: 'x',
        campoFuturo: { activo: true },
        __proto__: { polluted: 1 },
      },
      'guardada'
    );
    expect(cfg.nombre).toBe('La Bodega');
    expect(cfg.fontScale).toBeUndefined();
    expect(cfg.pinActivo).toBeUndefined();
    expect(cfg.periodoInicio).toBeUndefined();
    expect(cfg.tema).toBeUndefined();
    expect(cfg.anomaliasDescartadas).toBeUndefined();
    expect(cfg.campoFuturo).toEqual({ activo: true });
    expect({}.polluted).toBeUndefined();
  });

  it('importada nunca trae PIN ni desconocidas', () => {
    const { cfg, avisos } = parsearCfg(
      { pin: 'x', pinActivo: true, modoEmpleado: true, campoFuturo: 1, nombre: 'X' },
      'importada'
    );
    expect(cfg).toEqual({ nombre: 'X' });
    expect(avisos.join(' ')).toMatch(/PIN/);
  });
});

describe('fuzz ligero (fast-check): mutar filas válidas nunca lanza', () => {
  const basura = fc.oneof(
    fc.constant(null),
    fc.boolean(),
    fc.array(fc.integer(), { maxLength: 3 }),
    fc.string({ maxLength: 20 }),
    fc.double({ noNaN: false }),
    fc.record({ x: fc.integer() })
  );

  it('parsearDatosFila con un campo mutado: o rechaza o cumple invariantes', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('nombre', 'precio', 'stockMinimo', 'archivado', 'fechaCreacion', 'campoFuturo'),
        basura,
        (campo, valor) => {
          const datos = { nombre: 'Arroz', precio: 10, [campo]: valor };
          const r = parsearDatosFila('productos', datos);
          if (!r.ok) return true;
          // Si parsea: obligatorios presentes y tipados, sin peligrosas.
          return (
            typeof r.datos.nombre === 'string' &&
            r.datos.nombre.trim().length > 0 &&
            typeof r.datos.precio === 'number' &&
            Number.isFinite(r.datos.precio) &&
            r.datos.precio >= 0 &&
            !Object.hasOwn(r.datos, '__proto__')
          );
        }
      ),
      { numRuns: 300, seed: 20261223 }
    );
  });

  it('parsearFilaRemota con sobres mutados nunca lanza', () => {
    fc.assert(
      fc.property(basura, basura, basura, (tabla, id, datos) => {
        const r = parsearFilaRemota({ tabla, id, datos, borrado: false, ts: 1000, dispositivo: 'dev_x' });
        return typeof r.ok === 'boolean';
      }),
      { numRuns: 300, seed: 20261223 }
    );
  });

  it('validarEsquema con productos mutados nunca lanza', () => {
    fc.assert(
      fc.property(basura, (precio) => {
        const v = validarEsquema({
          version: 17,
          productos: [{ id: 'p1', nombre: 'Arroz', precio }],
          ventas: [],
        });
        return typeof v.ok === 'boolean' && Array.isArray(v.errores);
      }),
      { numRuns: 200, seed: 20261223 }
    );
  });
});
