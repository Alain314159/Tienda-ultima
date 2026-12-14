/**
 * «La tienda ahora mismo» (Lote A9b): resumen puro de la tienda.
 *
 * Función pura sobre datos locales: totales de hoy, por empleado,
 * efectivo desde el último arqueo, presencia y las 4 alertas del
 * diseño §7.1. Fechas fijas (día 2026-12-07, «ahora» 12:00) para que
 * los umbrales (30 min sin sincronizar) sean exactos.
 */
import { describe, it, expect, vi } from 'vitest';
import { resumenTiendaAhora, UMBRAL_SIN_SINCRONIZAR_MS } from '../src/services/tiendaAhora';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

const HOY = '2026-12-07';
const AHORA = Date.parse('2026-12-07T12:00:00');

function venta({
  fecha = '2026-12-07T10:00:00',
  total = 100,
  vendedor,
  metodoPago = 'efectivo',
  anulada = false,
  estadoConflicto = null,
} = {}) {
  return {
    id: `v-${Math.random()}`,
    fecha,
    items: [],
    total,
    ganancia: 0,
    anulada,
    metodoPago,
    vendedor,
    estadoConflicto,
  };
}

function empleado({ id, nombre, activo = true, fechaRevocacion = null } = {}) {
  return { id, nombre, pinHash: 'x', activo, fechaRevocacion };
}

function dispositivo({ id, empleadoId = null, ultimaVezVisto }) {
  return { id, nombre: id, rol: empleadoId ? 'empleado' : 'jefe', empleadoId, ultimaVezVisto };
}

function fiado({ abonos = [] } = {}) {
  return {
    id: `f-${Math.random()}`,
    ventaId: 'v-1',
    cliente: 'Cliente',
    total: 100,
    abonado: 0,
    saldoPendiente: 100,
    fechaVenta: '2026-12-07T10:00:00',
    estado: 'pendiente',
    abonos,
  };
}

function entradaBase(sobre = {}) {
  return {
    ventas: [],
    empleados: [],
    presencia: {},
    dispositivos: [],
    productosAgotados: [],
    productosBajoStock: [],
    arqueos: [],
    fiados: [],
    hoy: HOY,
    ahoraMs: AHORA,
    ...sobre,
  };
}

describe('resumenTiendaAhora', () => {
  it('suma las ventas de hoy por empleado; sin vendedor es el jefe', () => {
    const ana = empleado({ id: 'e-ana', nombre: 'Ana' });
    const luis = empleado({ id: 'e-luis', nombre: 'Luis' });
    const r = resumenTiendaAhora(
      entradaBase({
        ventas: [
          venta({ total: 500 }), // sin vendedor = jefe
          venta({ total: 300, vendedor: 'e-ana' }),
          venta({ total: 200, vendedor: 'e-ana' }),
          venta({ total: 700, vendedor: 'e-luis' }),
          venta({ total: 999, fecha: '2026-12-06T10:00:00' }), // ayer: no cuenta
          venta({ total: 999, anulada: true }), // anulada: no cuenta
        ],
        empleados: [ana, luis],
      })
    );
    expect(r.ventasHoyTotal).toBe(1700);
    expect(r.ventasHoyCantidad).toBe(4);
    expect(r.porEmpleado).toEqual([
      { empleadoId: 'jefe', nombre: 'Jefe', total: 500, cantidad: 1 },
      { empleadoId: 'e-luis', nombre: 'Luis', total: 700, cantidad: 1 },
      { empleadoId: 'e-ana', nombre: 'Ana', total: 500, cantidad: 2 },
    ]);
  });

  it('efectivo desde el último arqueo: ventas en efectivo + abonos con movId', () => {
    const r = resumenTiendaAhora(
      entradaBase({
        ventas: [
          venta({ fecha: '2026-12-07T10:00:00', total: 400 }), // después: sí
          venta({ fecha: '2026-12-07T08:00:00', total: 300 }), // antes del arqueo: no
          venta({ fecha: '2026-12-07T10:00:00', total: 200, metodoPago: 'fiado' }), // fiado: no
          venta({ fecha: '2026-12-07T10:00:00', total: 100, anulada: true }), // anulada: no
        ],
        arqueos: [{ fecha: '2026-12-07T09:00:00' }],
        fiados: [
          fiado({
            abonos: [
              { id: 'a1', fecha: '2026-12-07T10:30:00', monto: 150, movId: 'mov-1' }, // entró a caja: sí
              { id: 'a2', fecha: '2026-12-07T10:30:00', monto: 999, movId: null }, // sin movId: no
              { id: 'a3', fecha: '2026-12-07T08:30:00', monto: 999, movId: 'mov-2' }, // antes del arqueo: no
            ],
          }),
        ],
      })
    );
    expect(r.efectivoDesdeArqueo).toBe(550);
    expect(r.ultimoArqueoFecha).toBe('2026-12-07T09:00:00');
  });

  it('sin arqueos, el efectivo cuenta desde el principio', () => {
    const r = resumenTiendaAhora(
      entradaBase({
        ventas: [venta({ total: 250 })],
        fiados: [fiado({ abonos: [{ id: 'a1', fecha: '2026-12-07T10:30:00', monto: 50, movId: 'mov-1' }] })],
      })
    );
    expect(r.efectivoDesdeArqueo).toBe(300);
    expect(r.ultimoArqueoFecha).toBeNull();
  });

  it('presencia: del mapa vivo, con el latido del teléfono de respaldo', () => {
    const ana = empleado({ id: 'e-ana', nombre: 'Ana' });
    const luis = empleado({ id: 'e-luis', nombre: 'Luis' });
    const pepe = empleado({ id: 'e-pepe', nombre: 'Pepe' });
    const r = resumenTiendaAhora(
      entradaBase({
        empleados: [ana, luis, pepe],
        presencia: {
          'e-ana': { camino: 'nube', ultimoContacto: '2026-12-07T11:55:00', conectadoLocal: false, ultimoLatidoMs: 0 },
        },
        dispositivos: [
          dispositivo({ id: 'dev-luis', empleadoId: 'e-luis', ultimaVezVisto: '2026-12-07T11:00:00' }),
          dispositivo({ id: 'dev-luis-2', empleadoId: 'e-luis', ultimaVezVisto: '2026-12-07T11:30:00' }),
        ],
      })
    );
    expect(r.presencia).toEqual([
      { empleadoId: 'e-ana', nombre: 'Ana', camino: 'nube', ultimoContacto: '2026-12-07T11:55:00' },
      { empleadoId: 'e-luis', nombre: 'Luis', camino: 'offline', ultimoContacto: '2026-12-07T11:30:00' },
      { empleadoId: 'e-pepe', nombre: 'Pepe', camino: 'offline', ultimoContacto: null },
    ]);
  });

  it('alerta de agotados y bajo stock, agrupadas y con «y N más»', () => {
    const r = resumenTiendaAhora(
      entradaBase({
        productosAgotados: [{ nombre: 'Arroz' }, { nombre: 'Azúcar' }, { nombre: 'Café' }, { nombre: 'Sal' }],
        productosBajoStock: [{ nombre: 'Aceite' }],
      })
    );
    const agotados = r.alertas.find((a) => a.tipo === 'agotado');
    const bajos = r.alertas.find((a) => a.tipo === 'bajo-stock');
    expect(agotados.titulo).toBe('4 productos agotados');
    expect(agotados.detalle).toBe('Arroz, Azúcar, Café y 1 más');
    expect(agotados.destino).toBe('inventario');
    expect(bajos.titulo).toBe('1 producto con poco stock');
    expect(bajos.detalle).toBe('Aceite');
  });

  it('alerta de ventas en conflicto con el detalle de la primera', () => {
    const r = resumenTiendaAhora(
      entradaBase({
        ventas: [
          venta({ total: 250, vendedor: 'e-ana', estadoConflicto: 'sin-stock' }),
          venta({ total: 100, estadoConflicto: 'fuera-periodo' }),
        ],
        empleados: [empleado({ id: 'e-ana', nombre: 'Ana' })],
      })
    );
    const alerta = r.alertas.find((a) => a.tipo === 'conflicto');
    expect(alerta.titulo).toBe('2 ventas en conflicto');
    // 2026-12-10: la alerta lleva a «La tienda ahora mismo», donde vive
    // el bloque de conflictos, y hace scroll hasta él (refId).
    expect(alerta.destino).toBe('tienda-ahora');
    expect(alerta.refId).toBe('conflictos');
    expect(alerta.detalle).toContain('Ana');
    expect(alerta.detalle).toContain('sin stock');
  });

  it('alerta de teléfono sin sincronizar: solo con último contacto hace más de 30 min', () => {
    expect(UMBRAL_SIN_SINCRONIZAR_MS).toBe(30 * 60 * 1000);
    const ana = empleado({ id: 'e-ana', nombre: 'Ana' });
    const luis = empleado({ id: 'e-luis', nombre: 'Luis' });
    const pepe = empleado({ id: 'e-pepe', nombre: 'Pepe' });
    const nora = empleado({ id: 'e-nora', nombre: 'Nora' });
    const r = resumenTiendaAhora(
      entradaBase({
        empleados: [ana, luis, pepe, nora],
        presencia: {
          'e-ana': {
            camino: 'offline',
            ultimoContacto: '2026-12-07T11:00:00',
            conectadoLocal: false,
            ultimoLatidoMs: 0,
          }, // 60 min: sí
          'e-luis': {
            camino: 'offline',
            ultimoContacto: '2026-12-07T11:30:00',
            conectadoLocal: false,
            ultimoLatidoMs: 0,
          }, // 30 min justos: no
          'e-pepe': {
            camino: 'offline',
            ultimoContacto: '2026-12-07T11:45:00',
            conectadoLocal: false,
            ultimoLatidoMs: 0,
          }, // 15 min: no
        },
        // Nora: sin contacto conocido (null): no es alerta, es ausencia de datos.
      })
    );
    const alertas = r.alertas.filter((a) => a.tipo === 'sin-sincronizar');
    expect(alertas).toHaveLength(1);
    expect(alertas[0].titulo).toBe('Ana lleva 60 min sin sincronizar');
    expect(alertas[0].destino).toBe('equipo');
    expect(alertas[0].ultimoContacto).toBe('2026-12-07T11:00:00');
    expect(alertas[0].empleadoId).toBe('e-ana');
  });

  it('alerta de revocación pendiente solo si el teléfono no se vio desde la revocación', () => {
    const revocadoSinVer = empleado({
      id: 'e-viejo',
      nombre: 'Viejo',
      activo: false,
      fechaRevocacion: '2026-12-07T10:00:00',
    });
    const revocadoVisto = empleado({
      id: 'e-visto',
      nombre: 'Visto',
      activo: false,
      fechaRevocacion: '2026-12-07T10:00:00',
    });
    const revocadoSinTelefono = empleado({
      id: 'e-solo',
      nombre: 'Solo',
      activo: false,
      fechaRevocacion: '2026-12-07T10:00:00',
    });
    const r = resumenTiendaAhora(
      entradaBase({
        empleados: [revocadoSinVer, revocadoVisto, revocadoSinTelefono],
        dispositivos: [
          dispositivo({ id: 'dev-viejo', empleadoId: 'e-viejo', ultimaVezVisto: '2026-12-07T09:00:00' }),
          dispositivo({ id: 'dev-visto', empleadoId: 'e-visto', ultimaVezVisto: '2026-12-07T11:00:00' }),
        ],
      })
    );
    const alertas = r.alertas.filter((a) => a.tipo === 'revocacion-pendiente');
    expect(alertas).toHaveLength(1);
    expect(alertas[0].titulo).toContain('Viejo');
    expect(alertas[0].destino).toBe('equipo');
  });

  it('sin datos no hay alertas ni totales', () => {
    const r = resumenTiendaAhora(entradaBase());
    expect(r.ventasHoyTotal).toBe(0);
    expect(r.ventasHoyCantidad).toBe(0);
    expect(r.porEmpleado).toEqual([{ empleadoId: 'jefe', nombre: 'Jefe', total: 0, cantidad: 0 }]);
    expect(r.efectivoDesdeArqueo).toBe(0);
    expect(r.presencia).toEqual([]);
    expect(r.alertas).toEqual([]);
  });
});
