/**
 * Tests del modo empleado v2 (Lote A6, Corrección 3):
 * - Reglas puras con identidad (services/modoEmpleado): qué rutas se
 *   permiten con empleado identificado, cuándo la app está en modo
 *   empleado (legado o sesión) y cómo se firma una venta / un abono.
 * - Guard del router: la sub-ruta `ventas/abonos` solo la abre el
 *   empleado identificado; Caja/Resúmenes/Inventario/Ajustes/Equipo y
 *   la vista completa de Fiados siguen bloqueadas para el empleado; el
 *   jefe que cae en `ventas/abonos` va a su vista de Fiados.
 * - Estampado: cada venta lleva `vendedor` (id del empleado) y
 *   `dispositivo`; cada abono lleva `cobradoPor` y `dispositivo`. El
 *   jefe no estampa vendedor (ausencia = jefe, D10) pero sí dispositivo.
 * - Modo solo: sin empleado activo nada cambia para el jefe.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import AppIcon from '../src/components/AppIcon.vue';
import FiadosView from '../src/views/FiadosView.vue';

import {
  esModoEmpleadoActivo,
  firmaAbono,
  firmaVenta,
  rutaPermitidaEnModoEmpleado,
  ventasDeEmpleado,
  ventasDelDiaDe,
} from '../src/services/modoEmpleado';
import { db, seguimiento } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useEmpleadoStore } from '../src/stores/useEmpleadoStore';
import { useFiadosStore, nuevoFiado } from '../src/stores/useFiadosStore';
import { useCobro } from '../src/composables/useCobro';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { prepararEmpleadoNuevo } from '../src/services/empleados';
import { finDelDiaMs } from '../src/services/sesionEmpleado';
import router from '../src/router/index';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

async function empleadoPrueba() {
  return prepararEmpleadoNuevo(
    { nombre: 'Ana', pin: '1234', usuario: 'ana', clave: 'secreta1' },
    new Date('2026-12-07T12:00:00.000Z')
  );
}

/** Abre la sesión del día en el store (sin pasar por la UI). */
function sesionComo(empleado) {
  const s = useEmpleadoStore();
  s.empleadoActivo = empleado;
  s.sesion = {
    empleadoId: empleado.id,
    usuario: empleado.usuario,
    nombre: empleado.nombre,
    inicioMs: Date.now(),
    expiraMs: finDelDiaMs(),
  };
  return s;
}

async function limpiarDb() {
  await Promise.all([
    db.productos.clear(),
    db.lotes.clear(),
    db.ventas.clear(),
    db.fiados.clear(),
    db.movCaja.clear(),
    db.empleados.clear(),
    db.config.clear(),
    db.cambios.clear(),
  ]);
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await limpiarDb();
  setActivePinia(createPinia());
  await router.push('/ventas');
});

describe('reglas puras con identidad', () => {
  it('ventas siempre permitida; ventas/abonos solo con empleado identificado', () => {
    expect(rutaPermitidaEnModoEmpleado('ventas')).toBe(true);
    expect(rutaPermitidaEnModoEmpleado('ventas-abonos')).toBe(false);
    expect(rutaPermitidaEnModoEmpleado('ventas-abonos', { hayEmpleado: true })).toBe(true);
    expect(rutaPermitidaEnModoEmpleado('ventas-abonos', { hayEmpleado: false })).toBe(false);
    for (const ruta of [
      'dashboard',
      'compras',
      'inventario',
      'caja',
      'turnos-empleados',
      'resumenes',
      'fiados',
      'clientes',
      'equipo',
    ]) {
      expect(rutaPermitidaEnModoEmpleado(ruta, { hayEmpleado: true })).toBe(false);
    }
  });

  it('modo empleado activo = legado o sesión de empleado', () => {
    expect(esModoEmpleadoActivo(false, false)).toBe(false);
    expect(esModoEmpleadoActivo(true, false)).toBe(true);
    expect(esModoEmpleadoActivo(false, true)).toBe(true);
    expect(esModoEmpleadoActivo(true, true)).toBe(true);
  });

  it('firmaVenta: el empleado estampa su id y el dispositivo; el jefe solo el dispositivo', () => {
    const disp = 'dev_abc';
    expect(firmaVenta({ id: 'emp_ana' }, disp)).toEqual({ vendedor: 'emp_ana', dispositivo: disp });
    expect(firmaVenta(null, disp)).toEqual({ dispositivo: disp });
    expect(firmaVenta(undefined, disp)).toEqual({ dispositivo: disp });
  });

  it('firmaAbono: cobradoPor es el id del empleado; el jefe no estampa cobradoPor', () => {
    const disp = 'dev_abc';
    expect(firmaAbono({ id: 'emp_ana' }, disp)).toEqual({ cobradoPor: 'emp_ana', dispositivo: disp });
    expect(firmaAbono(null, disp)).toEqual({ dispositivo: disp });
  });
});

describe('filtrado por vendedor (puro)', () => {
  const hoy = new Date().toISOString();
  const ayer = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const ventas = [
    { id: 'v1', fecha: hoy, total: 100, vendedor: 'emp_ana' },
    { id: 'v2', fecha: hoy, total: 50, vendedor: 'emp_luis' },
    { id: 'v3', fecha: ayer, total: 70, vendedor: 'emp_ana' },
    { id: 'v4', fecha: hoy, total: 30 }, // vieja, sin vendedor = jefe (D10)
    { id: 'v5', fecha: hoy, total: 999, vendedor: 'emp_ana', anulada: true },
  ];

  it('ventasDeEmpleado solo trae las suyas, sin anuladas', () => {
    expect(ventasDeEmpleado(ventas, 'emp_ana').map((v) => v.id)).toEqual(['v1', 'v3']);
    expect(ventasDeEmpleado(ventas, 'emp_luis').map((v) => v.id)).toEqual(['v2']);
    // Las ventas viejas sin vendedor cuentan como del jefe.
    expect(ventasDeEmpleado(ventas, 'jefe').map((v) => v.id)).toEqual(['v4']);
  });

  it('ventasDelDiaDe solo trae las suyas de hoy', () => {
    const mias = ventasDelDiaDe(ventas, 'emp_ana');
    expect(mias.map((v) => v.id)).toEqual(['v1']);
    expect(ventasDelDiaDe(ventas, 'emp_luis').map((v) => v.id)).toEqual(['v2']);
    expect(ventasDelDiaDe(ventas, 'jefe').map((v) => v.id)).toEqual(['v4']);
  });
});

describe('guard del router en modo empleado v2', () => {
  it('el empleado identificado abre ventas/abonos y ventas; lo demás va a ventas', async () => {
    const emp = await empleadoPrueba();
    sesionComo(emp);
    await router.push('/ventas/abonos');
    expect(router.currentRoute.value.name).toBe('ventas-abonos');
    await router.push('/ventas');
    expect(router.currentRoute.value.name).toBe('ventas');
    for (const ruta of [
      '/caja',
      '/dashboard',
      '/fiados',
      '/inventario',
      '/resumenes',
      '/equipo',
      '/clientes',
      '/compras',
    ]) {
      await router.push(ruta);
      expect(router.currentRoute.value.name).toBe('ventas');
    }
  });

  it('el modo legado sin identidad NO abre ventas/abonos (va a ventas)', async () => {
    useConfigStore().cfg.modoEmpleado = true;
    await router.push('/ventas/abonos');
    expect(router.currentRoute.value.name).toBe('ventas');
    await router.push('/caja');
    expect(router.currentRoute.value.name).toBe('ventas');
  });

  it('el jefe que cae en ventas/abonos va a su vista de Fiados', async () => {
    await router.push('/ventas/abonos');
    expect(router.currentRoute.value.name).toBe('fiados');
    await router.push('/fiados');
    expect(router.currentRoute.value.name).toBe('fiados');
  });
});

describe('estampado en el cobro', () => {
  async function semillar() {
    await db.productos.put({ id: 'p_1', nombre: 'Refresco', precio: 15 });
    await db.lotes.put({
      id: 'l_1',
      productoId: 'p_1',
      cantidadInicial: 10,
      cantidadVendida: 0,
      costo: 10,
      fecha: new Date().toISOString(),
    });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
  }

  async function vender() {
    const ventas = useVentasStore();
    ventas.carrito = [{ productoId: 'p_1', nombre: 'Refresco', cant: 2, precio: 15, unidad: 'u' }];
    const { procesarVenta } = useCobro();
    await procesarVenta();
    const guardadas = await db.ventas.toArray();
    expect(guardadas).toHaveLength(1);
    return guardadas[0];
  }

  it('la venta del empleado lleva vendedor (su id) y dispositivo', async () => {
    const emp = await empleadoPrueba();
    await db.empleados.put(emp);
    sesionComo(emp);
    await semillar();
    const venta = await vender();
    expect(venta.vendedor).toBe(emp.id);
    expect(venta.dispositivo).toBe(seguimiento.idDispositivo);
    expect(venta.total).toBe(30);
  });

  it('la venta del jefe no lleva vendedor pero sí dispositivo', async () => {
    await semillar();
    const venta = await vender();
    expect(venta.vendedor).toBeUndefined();
    expect(venta.dispositivo).toBe(seguimiento.idDispositivo);
  });
});

describe('estampado en el abono de fiados', () => {
  async function semillarFiado() {
    const venta = {
      id: 'v_f1',
      fecha: new Date().toISOString(),
      items: [
        { productoId: 'p_1', nombre: 'Refresco', cantidad: 1, precio: 100, costo: 50, ganancia: 50, lotesUsados: [] },
      ],
      total: 100,
      ganancia: 50,
      anulada: false,
    };
    const fiado = nuevoFiado(venta, 'Cliente Prueba');
    await db.fiados.put(fiado);
    return fiado;
  }

  it('el abono del empleado lleva cobradoPor (su id) y dispositivo, también a nivel de fiado', async () => {
    const emp = await empleadoPrueba();
    await db.empleados.put(emp);
    sesionComo(emp);
    const fiado = await semillarFiado();
    const actualizado = await useFiadosStore().registrarAbono(fiado.id, 40, 'abono de prueba');
    expect(actualizado.abonos).toHaveLength(1);
    expect(actualizado.abonos[0].cobradoPor).toBe(emp.id);
    expect(actualizado.abonos[0].dispositivo).toBe(seguimiento.idDispositivo);
    expect(actualizado.cobradoPor).toBe(emp.id);
    expect(actualizado.dispositivo).toBe(seguimiento.idDispositivo);
    expect(actualizado.saldoPendiente).toBe(60);
  });

  it('el abono del jefe no lleva cobradoPor pero sí dispositivo', async () => {
    const fiado = await semillarFiado();
    const actualizado = await useFiadosStore().registrarAbono(fiado.id, 40);
    expect(actualizado.abonos[0].cobradoPor).toBeUndefined();
    expect(actualizado.abonos[0].dispositivo).toBe(seguimiento.idDispositivo);
  });
});

describe('variante empleado de FiadosView (sub-ruta ventas/abonos)', () => {
  async function semillarFiado() {
    const venta = {
      id: 'v_fv1',
      fecha: new Date().toISOString(),
      items: [
        { productoId: 'p_1', nombre: 'Refresco', cantidad: 1, precio: 100, costo: 50, ganancia: 50, lotesUsados: [] },
      ],
      total: 100,
      ganancia: 50,
      anulada: false,
    };
    const fiado = nuevoFiado(venta, 'Cliente Prueba');
    await db.fiados.put(fiado);
    return fiado;
  }

  async function montar(props = {}) {
    const wrapper = mount(FiadosView, {
      props,
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    await flushPromises();
    return wrapper;
  }

  it('variante empleado: solo cobrar abonos, sin totales ni WhatsApp ni pagados', async () => {
    await semillarFiado();
    const w = await montar({ varianteEmpleado: true });
    expect(w.text()).toContain('Cobrar abonos');
    expect(w.text()).toContain('Cliente Prueba');
    expect(w.findAll('button').some((b) => b.attributes('title') === 'Abonar')).toBe(true);
    expect(w.text()).not.toContain('Total por cobrar');
    expect(w.text()).not.toContain('Ver directorio de clientes');
    expect(w.text()).not.toContain('Recordar por WhatsApp');
    expect(w.text()).not.toContain('Pagados');
  });

  it('vista completa del jefe: con totales y WhatsApp', async () => {
    await semillarFiado();
    const w = await montar();
    expect(w.text()).toContain('Fiados');
    expect(w.text()).toContain('Total por cobrar');
    expect(w.text()).toContain('Pendientes');
  });
});
