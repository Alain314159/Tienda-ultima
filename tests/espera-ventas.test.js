/**
 * Ventas en espera (frente 45): máx. 5 local sin sync, clave separada
 * `esperaPro`, sin reservar stock, precio pactado por defecto,
 * reconciliación visible al recuperar y sin anticipos.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { toastMsg } from '../src/utils/toast';
import { useVentasStore } from '../src/stores/useVentasStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useBackupStore, borrarTodosLosDatos } from '../src/stores/useBackupStore';
import {
  CLAVE_ESPERA,
  MAX_ESPERAS,
  cobroDejaSinStockAEspera,
  debeOfrecerQuitarViejas,
  edadEsperaTexto,
  guardarEsperas,
  leerEsperas,
  puedeAparcarDesdeCobro,
  reconciliar,
  totalEspera,
} from '../src/stores/ventas/espera';

const catalogo = [
  { id: 'pa', nombre: 'Café', precio: 100 },
  { id: 'pb', nombre: 'Azúcar', precio: 200 },
  { id: 'pc', nombre: 'Archivado', precio: 50, archivado: true },
];
const stockDe = (mapa) => (id) => mapa[id] ?? 0;

async function semillar(stock = 10) {
  for (const p of catalogo) {
    await db.productos.put({ ...p, archivado: p.archivado ?? false });
    await db.lotes.put({
      id: 'l-' + p.id,
      productoId: p.id,
      cantidadInicial: stock,
      cantidadVendida: 0,
      costo: 40,
      fecha: new Date().toISOString(),
    });
  }
  await useProductosStore().cargarProductos();
  await useLotesStore().cargarLotes();
  return Object.fromEntries(useProductosStore().productos.map((p) => [p.nombre, p]));
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  await Promise.all([db.productos.clear(), db.lotes.clear(), db.ventas.clear(), db.config.clear()]);
  setActivePinia(createPinia());
});

describe('reconciliar (pura)', () => {
  it('venta rápida pasa siempre, sin aviso', () => {
    const lineas = reconciliar(
      [{ productoId: 'rapida_x', nombre: 'Bolsa', cant: '3', precio: '20', ventaRapida: true }],
      catalogo,
      stockDe({})
    );
    expect(lineas[0].estado).toBe('ok');
  });

  it('cant > stock señala sin recortar; archivado/borrado señala sin-catalogo', () => {
    const lineas = reconciliar(
      [
        { productoId: 'pa', nombre: 'Café', cant: '5', precio: '100', precioNormal: '100' },
        { productoId: 'pc', nombre: 'Archivado', cant: '1', precio: '50' },
        { productoId: 'pz', nombre: 'Borrado', cant: '1', precio: '50' },
      ],
      catalogo,
      stockDe({ pa: 2 })
    );
    expect(lineas[0]).toMatchObject({ estado: 'falta-stock', cant: 5, hay: 2 });
    expect(lineas[0].item.cant).toBe('5'); // no se recortó sola
    expect(lineas[1].estado).toBe('sin-catalogo');
    expect(lineas[2].estado).toBe('sin-catalogo');
  });

  it('dos líneas del mismo producto no prometen el mismo stock dos veces', () => {
    const lineas = reconciliar(
      [
        { productoId: 'pa', nombre: 'Café', cant: '2', precio: '100' },
        { productoId: 'pa', nombre: 'Café', cant: '2', precio: '90', precioTocado: true },
      ],
      catalogo,
      stockDe({ pa: 3 })
    );
    expect(lineas[0].estado).toBe('ok');
    expect(lineas[1]).toMatchObject({ estado: 'falta-stock', hay: 1 });
  });

  it('precio de catálogo cambiado avisa; negociado no avisa', () => {
    const cambiado = reconciliar(
      [
        {
          productoId: 'pa',
          nombre: 'Café',
          cant: '2',
          precio: '100',
          precioNormal: '100',
          precioCatalogoAlAparcar: '100',
        },
      ],
      [{ id: 'pa', nombre: 'Café', precio: 140 }],
      stockDe({ pa: 10 })
    );
    expect(cambiado[0]).toMatchObject({ estado: 'precio-cambio', pactado: 100, hoy: 140 });

    const negociado = reconciliar(
      [
        {
          productoId: 'pa',
          nombre: 'Café',
          cant: '2',
          precio: '80',
          precioNormal: '100',
          precioTocado: true,
          precioCatalogoAlAparcar: '100',
        },
      ],
      [{ id: 'pa', nombre: 'Café', precio: 140 }],
      stockDe({ pa: 10 })
    );
    expect(negociado[0].estado).toBe('ok');

    // Carrito viejo sin bandera: precio distinto del normal = negociado.
    const viejo = reconciliar(
      [{ productoId: 'pa', nombre: 'Café', cant: '1', precio: '80', precioNormal: '100' }],
      [{ id: 'pa', nombre: 'Café', precio: 140 }],
      stockDe({ pa: 10 })
    );
    expect(viejo[0].estado).toBe('ok');
  });
});

describe('aparcar / recuperar / descartar (store)', () => {
  it('guardar vacía el carrito, persiste en esperaPro y sobrevive recarga', async () => {
    const { Café } = await semillar();
    const ventas = useVentasStore();
    ventas.agregarCarrito(Café);
    ventas.agregarVentaRapida('Bolsa', 20);

    const espera = ventas.ponerEnEspera();
    expect(espera).toBeTruthy();
    expect(ventas.carrito).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem('carritoPro'))).toEqual([]);
    expect(totalEspera(espera)).toBe(120);

    // Recarga: store nuevo, misma clave.
    setActivePinia(createPinia());
    const ventas2 = useVentasStore();
    expect(ventas2.esperas).toHaveLength(1);
    expect(ventas2.esperas[0].items.map((i) => i.nombre)).toEqual(['Bolsa', 'Café']);
  });

  it('doble toque al aparcar no duplica; recuperar también es idempotente', async () => {
    const { Café } = await semillar();
    const ventas = useVentasStore();
    ventas.agregarCarrito(Café);
    const primera = ventas.ponerEnEspera();
    const segunda = ventas.ponerEnEspera(); // segundo toque, carrito vacío
    expect(primera).toBeTruthy();
    expect(segunda).toBeNull();
    expect(ventas.esperas).toHaveLength(1);

    expect(ventas.recuperarEspera(primera.id)).toBeTruthy();
    expect(ventas.recuperarEspera(primera.id)).toBeNull(); // ya no está
    expect(ventas.carrito).toHaveLength(1);
    expect(ventas.esperas).toHaveLength(0);
  });

  it('máx. 5: la sexta se bloquea con aviso y ninguna desaparece', async () => {
    const { Café } = await semillar();
    const ventas = useVentasStore();
    for (let i = 0; i < MAX_ESPERAS; i++) {
      ventas.agregarCarrito(Café);
      expect(ventas.ponerEnEspera()).toBeTruthy();
    }
    ventas.agregarCarrito(Café);
    expect(ventas.ponerEnEspera()).toBeNull();
    expect(ventas.carrito).toHaveLength(1); // no se vació ni reemplazó
    expect(ventas.esperas).toHaveLength(5);
    expect(leerEsperas()).toHaveLength(5);
    expect(toastMsg).toHaveBeenCalledWith(
      'Ya hay 5 ventas en espera. Cobra o quita una antes de poner otra.',
      expect.anything()
    );
  });

  it('intercambio: recuperar con carrito armado deja la actual en espera', async () => {
    const { Café, Azúcar } = await semillar();
    const ventas = useVentasStore();
    ventas.agregarCarrito(Café);
    const esperaCafe = ventas.ponerEnEspera();
    ventas.agregarCarrito(Azúcar);

    const resultado = ventas.recuperarEspera(esperaCafe.id);
    expect(resultado.intercambio).toBeTruthy();
    expect(ventas.carrito.map((i) => i.nombre)).toEqual(['Café']);
    expect(ventas.esperas).toHaveLength(1);
    expect(ventas.esperas[0].items.map((i) => i.nombre)).toEqual(['Azúcar']);
    expect(leerEsperas()[0].items[0].nombre).toBe('Azúcar');
    expect(JSON.parse(localStorage.getItem('carritoPro'))[0].nombre).toBe('Café');
  });

  it('intercambio con 5 esperas no se bloquea: el total no crece', async () => {
    const { Café, Azúcar } = await semillar();
    const ventas = useVentasStore();
    let primera = null;
    for (let i = 0; i < MAX_ESPERAS; i++) {
      ventas.agregarCarrito(Café);
      primera = primera ?? ventas.ponerEnEspera();
      if (i > 0) ventas.ponerEnEspera();
    }
    // La primera llamada de cada vuelta ya aparcó; quedan 5.
    expect(ventas.esperas).toHaveLength(5);
    ventas.agregarCarrito(Azúcar);
    const resultado = ventas.recuperarEspera(primera.id);
    expect(resultado).toBeTruthy();
    expect(ventas.esperas).toHaveLength(5);
    expect(ventas.carrito.map((i) => i.nombre)).toEqual(['Café']);
  });

  it('descartar quita y Deshacer la devuelve; etiqueta se guarda', async () => {
    const { Café } = await semillar();
    const ventas = useVentasStore();
    ventas.agregarCarrito(Café);
    const espera = ventas.ponerEnEspera({ clienteId: 'c1', clienteNombre: 'María' });
    expect(espera.clienteId).toBe('c1');

    expect(ventas.etiquetarEspera(espera.id, '  María la del portal ')).toBe(true);
    expect(leerEsperas()[0].etiqueta).toBe('María la del portal');

    const quitada = ventas.descartarEspera(espera.id);
    expect(quitada.id).toBe(espera.id);
    expect(ventas.esperas).toHaveLength(0);
    expect(ventas.restaurarEspera(quitada)).toBe(true);
    expect(ventas.esperas).toHaveLength(1);
  });

  it('precio tocado a mano queda marcado; volver al normal lo limpia', async () => {
    const { Café } = await semillar();
    const ventas = useVentasStore();
    ventas.agregarCarrito(Café);
    const linea = ventas.carrito[0];
    linea.precio = '80';
    ventas.validarPrecio(linea, '100');
    expect(linea.precioTocado).toBe(true);

    const espera = ventas.ponerEnEspera();
    expect(espera.items[0]).toMatchObject({ precioTocado: true, precioCatalogoAlAparcar: '100' });

    ventas.recuperarEspera(espera.id);
    ventas.volverAPrecioNormal(ventas.carrito[0]);
    expect(ventas.carrito[0].precio).toBe('100');
    expect(ventas.carrito[0].precioTocado).toBeUndefined();
  });

  it('reconciliación al recuperar: stock vendido a otro se señala, no explota', async () => {
    const { Café } = await semillar(2);
    const ventas = useVentasStore();
    ventas.agregarCarrito(Café);
    ventas.carrito[0].cant = '2';
    const espera = ventas.ponerEnEspera();

    // Otro cliente se llevó 1 mientras tanto (sin reserva).
    await db.lotes.put({
      id: 'l-pa',
      productoId: 'pa',
      cantidadInicial: 2,
      cantidadVendida: 1,
      costo: 40,
      fecha: new Date().toISOString(),
    });
    await useLotesStore().cargarLotes();

    const resultado = ventas.recuperarEspera(espera.id);
    expect(resultado.lineas[0]).toMatchObject({ estado: 'falta-stock', cant: 2, hay: 1 });
    expect(ventas.carrito[0].cant).toBe('2'); // sin recorte silencioso
  });

  it('dos pestañas: relectura antes de escribir no resucita borradas', async () => {
    const { Café } = await semillar();
    const ventas = useVentasStore();
    ventas.agregarCarrito(Café);
    const espera = ventas.ponerEnEspera();
    // Otra pestaña la quitó escribiendo la clave.
    guardarEsperas([]);
    ventas.agregarCarrito(Café);
    ventas.ponerEnEspera();
    expect(leerEsperas()).toHaveLength(1);
    expect(leerEsperas()[0].id).not.toBe(espera.id);
    // Y el contador se refresca desde la clave.
    guardarEsperas([]);
    expect(ventas.refrescarEsperas()).toHaveLength(0);
  });

  it('JSON roto en esperaPro no tumba el carrito activo', async () => {
    localStorage.setItem(CLAVE_ESPERA, '{roto');
    localStorage.setItem(
      'carritoPro',
      JSON.stringify([{ productoId: 'pa', nombre: 'Café', cant: '1', precio: '100' }])
    );
    expect(leerEsperas()).toEqual([]);
    expect(JSON.parse(localStorage.getItem('carritoPro'))).toHaveLength(1);
  });
});

describe('cobro y espera', () => {
  it('con dinero recibido no se aparca; con 0 sí', () => {
    expect(puedeAparcarDesdeCobro('', 0)).toBe(true);
    expect(puedeAparcarDesdeCobro('0', 0)).toBe(true);
    expect(puedeAparcarDesdeCobro('500', 0)).toBe(false);
    expect(puedeAparcarDesdeCobro('', 500)).toBe(false);
  });

  it('aviso suave solo si el cobro deja sin stock a una espera', () => {
    const esperas = [
      {
        id: 'e1',
        creadaEn: new Date().toISOString(),
        items: [{ productoId: 'pa', nombre: 'Café', cant: '2', precio: '100' }],
      },
    ];
    const carrito = [{ productoId: 'pa', nombre: 'Café', cant: '2', precio: '100' }];
    expect(cobroDejaSinStockAEspera(carrito, esperas, stockDe({ pa: 2 }))).toBe(true);
    expect(cobroDejaSinStockAEspera(carrito, esperas, stockDe({ pa: 5 }))).toBe(false);
    expect(cobroDejaSinStockAEspera(carrito, [], stockDe({ pa: 2 }))).toBe(false);
    const otro = [{ productoId: 'pb', nombre: 'Azúcar', cant: '1', precio: '200' }];
    expect(cobroDejaSinStockAEspera(otro, esperas, stockDe({ pb: 1 }))).toBe(false);
  });
});

describe('caducidad: nunca borrado automático', () => {
  const ayer = new Date(Date.now() - 86400000);
  const esperaAyer = {
    id: 'e-ayer',
    creadaEn: ayer.toISOString(),
    items: [{ productoId: 'pa', nombre: 'Café', cant: '1', precio: '100' }],
  };

  it('edad visible: hace min/h, de ayer', () => {
    const ahora = new Date('2026-12-24T12:00:00');
    expect(edadEsperaTexto({ ...esperaAyer, creadaEn: '2026-12-24T11:40:00' }, ahora)).toBe('hace 20 min');
    expect(edadEsperaTexto({ ...esperaAyer, creadaEn: '2026-12-24T10:00:00' }, ahora)).toBe('hace 2 h');
    expect(edadEsperaTexto({ ...esperaAyer, creadaEn: '2026-12-23T18:00:00' }, ahora)).toBe('de ayer');
  });

  it('se ofrece quitar una vez al día; dejarlas no repite ese día', async () => {
    guardarEsperas([esperaAyer]);
    const ventas = useVentasStore();
    ventas.refrescarEsperas();
    expect(ventas.esperas).toHaveLength(1); // no se borró sola
    expect(debeOfrecerQuitarViejas(ventas.esperas, null)).toBe(true);
    const hoy = new Date();
    const marca = hoy.getFullYear() + '-' + (hoy.getMonth() + 1) + '-' + hoy.getDate();
    expect(debeOfrecerQuitarViejas(ventas.esperas, marca)).toBe(false);
    expect(ventas.quitarEsperasViejas()).toBe(1);
    expect(ventas.esperas).toHaveLength(0);
  });
});

describe('importar y borrar', () => {
  it('importar respaldo limpia carritoPro y esperaPro tras éxito', async () => {
    const { Café } = await semillar();
    const ventas = useVentasStore();
    ventas.agregarCarrito(Café);
    ventas.ponerEnEspera();
    ventas.agregarCarrito(Café);
    localStorage.setItem('carritoPro', JSON.stringify(ventas.carrito));
    expect(leerEsperas()).toHaveLength(1);

    await useBackupStore().importarData({
      productos: [{ id: 'p_nuevo', nombre: 'Nuevo', precio: 10 }],
      ventas: [],
    });
    expect(localStorage.getItem('carritoPro')).toBeNull();
    expect(localStorage.getItem(CLAVE_ESPERA)).toBeNull();
    expect(ventas.carrito).toHaveLength(0);
    expect(ventas.esperas).toHaveLength(0);
  });

  it('importación inválida no toca carrito ni esperas', async () => {
    const { Café } = await semillar();
    const ventas = useVentasStore();
    ventas.agregarCarrito(Café);
    ventas.ponerEnEspera();
    await expect(useBackupStore().importarData({ compras: 'basura' })).rejects.toThrow('Datos invalidos');
    expect(leerEsperas()).toHaveLength(1);
  });

  it('borrarTodosLosDatos borra ambas claves', async () => {
    localStorage.setItem('carritoPro', '[]');
    guardarEsperas([
      {
        id: 'e1',
        creadaEn: new Date().toISOString(),
        items: [{ productoId: 'pa', nombre: 'Café', cant: '1', precio: '100' }],
      },
    ]);
    await borrarTodosLosDatos();
    expect(localStorage.getItem('carritoPro')).toBeNull();
    expect(localStorage.getItem(CLAVE_ESPERA)).toBeNull();
  });
});
