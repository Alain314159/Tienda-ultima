/**
 * Tests del cierre de las 14 decisiones reservadas (ADR-0014,
 * 2026-12-09, orden de Alain: opción conservadora en cada una).
 *
 * Solo cubre las decisiones con cambio de código:
 * - D1: pagos solo efectivo (listas de UI).
 * - D11: «Café» y «Cafe» son el mismo producto (anti-duplicados con
 *   plegado de acentos).
 * - D13: aviso al jefe si su cuenta es miembro de otra tienda
 *   (`mi_tienda()` distinta de su propio uid).
 * Las demás (D2, D3, D4, D6, D7, D8, D9, D10, D12, D14) quedaron
 * documentadas en ADR-0014 sin cambio de código.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { METODOS_PAGO, METODOS_PAGO_VENTA, METODOS_PAGO_VENTA_UI, METODOS_PAGO_GASTO_UI } from '../src/types';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useNubeStore } from '../src/stores/useNubeStore';

beforeEach(async () => {
  setActivePinia(createPinia());
  await Promise.all([db.productos.clear(), db.config.clear()]);
});

// ============================================================
// D1: solo efectivo
// ============================================================
describe('D1: pagos solo efectivo', () => {
  it('el cobro solo ofrece efectivo y fiado', () => {
    expect(METODOS_PAGO_VENTA_UI.map((o) => o.value)).toEqual(['efectivo', 'fiado']);
  });

  it('el gasto solo ofrece efectivo', () => {
    expect(METODOS_PAGO_GASTO_UI.map((o) => o.value)).toEqual(['efectivo']);
  });

  it('la lista canónica y la validación de respaldos viejos siguen conociendo transferencia/tarjeta', () => {
    // Los datos viejos se siguen leyendo y cuadrando; lo que cambia
    // es que ya no se pueden CREAR ventas/gastos con esos métodos.
    expect(METODOS_PAGO).toContain('transferencia');
    expect(METODOS_PAGO).toContain('tarjeta');
    expect(METODOS_PAGO_VENTA).toEqual(['efectivo', 'transferencia', 'tarjeta', 'fiado']);
  });
});

// ============================================================
// D11: «Café» vs «Cafe»
// ============================================================
describe('D11: Café y Cafe son el mismo producto', () => {
  it('crear «Cafe» con «Café» guardado se rechaza como duplicado', async () => {
    const prods = useProductosStore();
    await prods.guardarProducto({ nombre: 'Café', precio: 100 });
    expect(await db.productos.count()).toBe(1);
    await expect(prods.guardarProducto({ nombre: 'Cafe', precio: 100 })).rejects.toThrow(
      'Ya existe un producto con ese nombre'
    );
    expect(await db.productos.count()).toBe(1);
  });

  it('al revés también: «Café» con «Cafe» guardado se rechaza', async () => {
    const prods = useProductosStore();
    await prods.guardarProducto({ nombre: 'Cafe', precio: 100 });
    await expect(prods.guardarProducto({ nombre: 'Café', precio: 100 })).rejects.toThrow(
      'Ya existe un producto con ese nombre'
    );
    expect(await db.productos.count()).toBe(1);
  });

  it('el nombre guardado conserva sus tildes', async () => {
    const prods = useProductosStore();
    await prods.guardarProducto({ nombre: 'Café', precio: 100 });
    expect((await db.productos.toArray())[0].nombre).toBe('Café');
  });

  it('editar el mismo producto manteniendo su nombre sigue permitido', async () => {
    const prods = useProductosStore();
    await prods.guardarProducto({ nombre: 'Café', precio: 100 });
    const id = (await db.productos.toArray())[0].id;
    await prods.guardarProducto({ editId: id, nombre: 'Cafe', precio: 120 });
    expect(await db.productos.count()).toBe(1);
    expect((await db.productos.toArray())[0].precio).toBe(120);
  });
});

// ============================================================
// D13: aviso al jefe si su cuenta es miembro de otra tienda
// ============================================================
function clienteFalso({ uid, tiendaId, errorRpc = null }) {
  return {
    auth: {
      async getUser() {
        return { data: { user: uid ? { id: uid } : null } };
      },
    },
    async rpc(nombre) {
      expect(nombre).toBe('mi_tienda');
      if (errorRpc) return { data: null, error: errorRpc };
      return { data: tiendaId, error: null };
    },
  };
}

describe('D13: aviso si la cuenta es miembro de otra tienda', () => {
  it('mi_tienda distinta del propio uid → miembro de otra tienda', async () => {
    const nube = useNubeStore();
    const esOtra = await nube.comprobarMiembroOtraTienda(clienteFalso({ uid: 'uid-jefe', tiendaId: 'uid-otro-jefe' }));
    expect(esOtra).toBe(true);
    expect(nube.miembroOtraTienda).toBe(true);
  });

  it('mi_tienda igual al propio uid → es su propia tienda, sin aviso', async () => {
    const nube = useNubeStore();
    const esOtra = await nube.comprobarMiembroOtraTienda(clienteFalso({ uid: 'uid-jefe', tiendaId: 'uid-jefe' }));
    expect(esOtra).toBe(false);
    expect(nube.miembroOtraTienda).toBe(false);
  });

  it('sin sesión o con fallo del RPC → sin aviso (best-effort, no rompe nada)', async () => {
    const nube = useNubeStore();
    nube.miembroOtraTienda = true;
    await nube.comprobarMiembroOtraTienda(clienteFalso({ uid: null, tiendaId: 'uid-otro-jefe' }));
    expect(nube.miembroOtraTienda).toBe(false);

    nube.miembroOtraTienda = true;
    await nube.comprobarMiembroOtraTienda(
      clienteFalso({ uid: 'uid-jefe', tiendaId: null, errorRpc: new Error('sin red') })
    );
    expect(nube.miembroOtraTienda).toBe(false);
  });
});
