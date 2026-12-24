/**
 * Revisión independiente P1/P2 de la 7.10.0 (antes de publicar):
 * - Dashboard: una tabla parcial en memoria no pinta Hoy con ceros
 *   falsos en las demás filas; espera a la fuente completa.
 * - Deshacer cobro 30 s: solo vive el último toast (id fijo), no se
 *   apilan dos «Deshacer» que puedan anular la venta equivocada.
 * - Inventario ajuste en bloque: «Todos los activos» e «Importe por
 *   producto» recuperan el significado que el texto corto perdió.
 * - Cabecera <360 px: etiquetas envueltas, sin desborde (la medida
 *   real con scrollWidth vive en cabecera-fuente-grande.spec.ts).
 * La membresía con cola/carrera se prueba en
 * rendimiento-restante-zonaB.test.js y el pull sin red en
 * use-gestos.test.js.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { readFileSync } from 'node:fs';

const sonner = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn(), dismiss: vi.fn() }));
vi.mock('vue-sonner', () => ({ toast: sonner }));
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), currentRoute: { value: { name: 'dashboard' } } }),
  useRoute: () => ({ hash: '', query: {} }),
}));

import { db } from '../src/db';
import { toastMsg } from '../src/utils/toast';
import { useVentasStore } from '../src/stores/useVentasStore';
import AppIcon from '../src/components/AppIcon.vue';
import DashboardView from '../src/views/DashboardView.vue';

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  localStorage.clear();
  await Promise.all([
    db.ventas.clear(),
    db.gastos.clear(),
    db.fiados.clear(),
    db.arqueos.clear(),
    db.movCaja.clear(),
    db.config.clear(),
  ]);
});

describe('P2 Dashboard sin ceros falsos parciales', () => {
  it('ventas parciales en memoria no pintan Hoy hasta tener la fuente completa', async () => {
    const ahora = new Date().toISOString();
    const hoy = ahora.slice(0, 10);
    await db.ventas.put({
      id: 'v1',
      fecha: ahora,
      items: [{ productoId: 'p1', nombre: 'Pan', cantidad: 1, precio: 100, costo: 60, ganancia: 40 }],
      total: 100,
      ganancia: 40,
      anulada: false,
    });
    await db.gastos.put({ id: 'g1', fecha: ahora, monto: 15, concepto: 'Transporte' });
    await db.fiados.put({
      id: 'f1',
      ventaId: 'v0',
      cliente: 'Ana',
      total: 80,
      abonado: 30,
      saldoPendiente: 50,
      fechaVenta: ahora,
      fechaVencimiento: hoy,
      estado: 'pendiente',
      abonos: [],
    });
    await db.arqueos.put({ id: 'aq1', fecha: ahora, montoReal: 100 });
    // Foto parcial: una venta en memoria sin la tabla cargada (p. ej.
    // recién cobrada con el historial dormido). Antes esto bastaba
    // para pintar Hoy con gasto/fiados/arqueo en falso cero.
    useVentasStore().ventas = [{ id: 'v1', fecha: ahora, items: [], total: 100, ganancia: 40, anulada: false }];
    const w = mount(DashboardView, {
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    expect(w.text()).toContain('Cargando el resumen de hoy…');
    expect(w.text()).not.toContain('Fiados que vencen hoy');
    await vi.waitFor(() => expect(w.text()).toContain('Fiados que vencen hoy'));
    await flushPromises();
    const texto = w.text();
    expect(texto).toContain('$100.00 (1)');
    expect(texto).toContain('$25.00'); // ganancia 40 − gasto 15
    expect(texto).toContain('1 ($50.00)');
    expect(texto).toContain('Hecho');
    w.unmount();
  });
});

describe('P2 deshacer cobro: solo el último toast vive', () => {
  it('dos cobros seguidos comparten id de toast y vue-sonner reemplaza el primero', () => {
    toastMsg('Venta exitosa: $100.00', 'ok', 'Deshacer', () => {}, 30000, 'deshacer-cobro');
    toastMsg('Venta exitosa: $200.00', 'ok', 'Deshacer', () => {}, 30000, 'deshacer-cobro');
    expect(sonner.success).toHaveBeenCalledTimes(2);
    const ids = sonner.success.mock.calls.map((c) => c[1].id);
    expect(ids).toEqual(['deshacer-cobro', 'deshacer-cobro']);
    // Sin id no se fuerza ninguno: el resto de toasts se apila como siempre.
    toastMsg('Guardado');
    expect(sonner.success.mock.calls[2][1].id).toBeUndefined();
  });

  it('useCobro pasa el id fijo con la ventana de 30 s', () => {
    const fuente = readFileSync('src/composables/useCobro.ts', 'utf8');
    expect(fuente).toContain("'Deshacer', deshacerCobro, VENTANA_DESHACER_COBRO_MS, 'deshacer-cobro'");
  });
});

describe('P2 Inventario ajuste en bloque con significado', () => {
  it('alcance y modo dicen activos / por producto', () => {
    const fuente = readFileSync('src/views/InventarioView.vue', 'utf8');
    expect(fuente).toContain('<option value="todos">Todos los activos</option>');
    expect(fuente).toContain('<option value="importe">Importe por producto</option>');
    expect(fuente).toContain("'Importe por producto'");
  });
});

describe('P2 cabecera estrecha sin desborde de etiquetas', () => {
  it('bajo 360 px la etiqueta envuelve bajo el icono y el chip de sync no empuja', () => {
    const base = readFileSync('src/styles/base.css', 'utf8');
    const bloque = base.slice(base.indexOf('@media (max-width: 359px)'));
    expect(bloque).toMatch(/\.h-btn \{[^}]*flex-direction: column/s);
    expect(bloque).toMatch(/\.h-btn \{[^}]*white-space: normal/s);
    expect(bloque).toMatch(/\.h-btn span \{[^}]*overflow-wrap: anywhere/s);
    expect(bloque).toMatch(/\.sync-ind \{[^}]*max-width: 100%/s);
    expect(bloque).toMatch(/\.hbrand \{[^}]*flex-wrap: wrap/s);
  });
});
