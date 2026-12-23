/**
 * Dos sacos separados (Alain 2026-12-23): «Retirar ganancias» y
 * «Retirar inversión» con máximo propio y tope de efectivo; nunca
 * división automática. Historial y libro etiquetados por saco.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useCapitalStore } from '../src/stores/useCapitalStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useCierresStore } from '../src/stores/useCierresStore';
import { useHistorialCaja } from '../src/views/caja/useHistorialCaja';
import { generarAsientos, balanceGeneral } from '../src/services/libroDiario';
import { leerDatosLibro } from '../src/services/libroDiarioRegeneracion';

const PERIODO_INI = '2026-09-01T00:00:00.000Z';

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  await db.delete();
  await db.open();
  useConfigStore().cfg.periodoInicio = PERIODO_INI;
  await db.config.put({ key: 'cfg', value: { periodoInicio: PERIODO_INI, capitalInicial: 0 } });
  // Inversión 1000 puesta; venta 500 con ganancia 300. Caja = 1500.
  await db.capital.put({ id: 'k1', fecha: '2026-10-01T10:00:00.000Z', monto: 1000, nota: '', socioId: null });
  await db.ventas.put({
    id: 'v1',
    fecha: '2026-10-02T10:00:00.000Z',
    total: 500,
    ganancia: 300,
    anulada: false,
    items: [{ productoId: 'p1', nombre: 'Pan', cantidad: 1, precio: 500, costo: 200, ganancia: 300 }],
  });
  await Promise.all([
    useCapitalStore().cargarTodo(),
    useVentasStore().cargarVentas(),
    useCierresStore().asegurarCierres(),
  ]);
});

describe('sacos ganancia / inversión', () => {
  it('retirar ganancia no toca la inversión y viceversa', async () => {
    const capital = useCapitalStore();
    expect(capital.inversionDisponible).toBe(1000);
    expect(capital.gananciaSinRetirar).toBe(300);

    await capital.registrarSalidaDueno({ monto: 200, concepto: 'para la casa', saco: 'ganancia' });
    expect(capital.gananciaSinRetirar).toBe(100);
    expect(capital.inversionDisponible).toBe(1000);

    await capital.registrarSalidaDueno({ monto: 400, concepto: 'recupero parte', saco: 'inversion' });
    expect(capital.inversionDisponible).toBe(600);
    expect(capital.gananciaSinRetirar).toBe(100);

    const filas = await db.retiros.toArray();
    expect(filas.map((r) => [r.tipoRetiro, r.monto]).sort()).toEqual([
      ['capital', 400],
      ['ganancia', 200],
    ]);
  });

  it('topes separados: cada saldo manda sobre el total', async () => {
    const capital = useCapitalStore();
    await expect(capital.registrarSalidaDueno({ monto: 301, concepto: 'x', saco: 'ganancia' })).rejects.toThrow(
      /El retiro máximo de la ganancia disponible es \$300\.00/
    );
    await expect(capital.registrarSalidaDueno({ monto: 1001, concepto: 'x', saco: 'inversion' })).rejects.toThrow(
      /El retiro máximo de la inversión es \$1,000\.00/
    );
    expect(await db.retiros.count()).toBe(0);
  });

  it('tope de efectivo: la inversión en mercancía no se retira', async () => {
    await db.compras.put({ id: 'c1', fecha: '2026-10-03T10:00:00.000Z', total: 1200, anulada: false, items: [] });
    const capital = useCapitalStore();
    // Caja = 1500 - 1200 = 300; inversión 1000 pero solo 300 en efectivo.
    await expect(capital.registrarSalidaDueno({ monto: 400, concepto: 'x', saco: 'inversion' })).rejects.toThrow(
      /El retiro máximo de la inversión es \$300\.00.*mercancía o cuentas por cobrar/
    );
    await capital.registrarSalidaDueno({ monto: 300, concepto: 'lo que hay', saco: 'inversion' });
    expect(capital.inversionDisponible).toBe(700);
  });

  it('historial y libro etiquetan cada saco sin mezclar', async () => {
    const capital = useCapitalStore();
    await capital.registrarSalidaDueno({ monto: 200, concepto: 'para la casa', saco: 'ganancia' });
    await capital.registrarSalidaDueno({ monto: 400, concepto: 'recupero parte', saco: 'inversion' });

    const { historialUnico } = useHistorialCaja();
    const titulos = historialUnico.value.map((x) => x.titulo);
    expect(titulos).toContain('Retiró ganancias');
    expect(titulos).toContain('Retiró inversión');
    expect(titulos).toContain('Añadió inversión');

    const asientos = generarAsientos(await leerDatosLibro());
    const retiros = asientos.filter((a) => a.refTipo === 'retiro');
    expect(retiros.map((a) => a.cuentaDebe).sort()).toEqual(['Capital', 'Retiros de ganancia']);
    const bg = balanceGeneral(asientos);
    expect(bg.cuadra).toBe(true);
    expect(bg.caja).toBe(900);
    expect(bg.retirosGanancia).toBe(200);
  });

  it('capitalizar ganancias convierte ganancia disponible en inversión', async () => {
    const capital = useCapitalStore();
    await capital.dejarGananciaEnTienda({ monto: 300, nota: '' });
    expect(capital.gananciaSinRetirar).toBe(0);
    expect(capital.inversionDisponible).toBe(1300);
  });
});
