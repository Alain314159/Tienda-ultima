/**
 * Acciones de carrito del store de ventas (oleada 4: partidas de
 * useVentasStore, sin cambio de comportamiento). La fábrica recibe el
 * carrito y los ayudantes de peso/stock que usa.
 */
import type { Ref } from 'vue';
import type { ItemCarrito, Producto } from '../../types';
import { PREFIJO_VENTA_RAPIDA } from '../../types';
import { n, m, q } from '../../utils/numero';
import { genId } from '../../utils/id';
import { useProductosStore } from '../useProductosStore';
import { useUIStore } from '../useUIStore';

export interface DepsCarrito {
  carrito: Ref<ItemCarrito[]>;
  esPorPeso: (productoId: string) => boolean;
  pasoCant: (productoId: string) => number;
  PASO_PESO: number;
}

export function crearAccionesCarrito(deps: DepsCarrito) {
  const { carrito, esPorPeso, pasoCant, PASO_PESO } = deps;

  // ===== ACCIONES DE CARRITO =====

  /**
   * Venta rápida (#9): vende algo no catalogado con nombre y precio
   * libres, sin crear el producto. No toca stock ni lotes (no hay
   * producto que descontar); el costo es opcional y manual (0 por
   * defecto). Sí entra al total y a la ganancia de la venta.
   */
  function agregarVentaRapida(nombre: string, precio: number | string, costo?: number | string) {
    const nombreLimpio = (nombre || '').trim();
    if (!nombreLimpio) throw new Error('Escribe el nombre de lo que vendes');
    if (nombreLimpio.length > 120) throw new Error('El nombre es demasiado largo (máx. 120 caracteres)');
    const pr = n(precio);
    if (!isFinite(pr) || pr <= 0) throw new Error('El precio debe ser mayor que 0');
    const co = costo === undefined || costo === '' ? 0 : n(costo);
    if (!isFinite(co) || co < 0) throw new Error('El costo debe ser mayor o igual que 0');
    carrito.value.push({
      productoId: PREFIJO_VENTA_RAPIDA + genId('r'),
      nombre: nombreLimpio,
      precio: String(m(pr)),
      cant: '1',
      ventaRapida: true,
      costo: String(m(co)),
    });
  }

  /**
   * Agrega un producto al carrito
   */
  function agregarCarrito(p: Producto) {
    const productosStore = useProductosStore();
    const s = productosStore.stock(p.id);
    if (s <= 0) {
      throw new Error('Sin stock');
    }

    const ex = carrito.value.find((i) => i.productoId === p.id);
    const paso = pasoCant(p.id);
    if (ex) {
      if (n(ex.cant) < s) {
        ex.cant = String(q(Math.min(n(ex.cant) + paso, s)));
      } else {
        throw new Error('Stock máximo');
      }
    } else {
      // Precio único por producto (sin escalones por cantidad).
      // Por peso la primera línea es media unidad (0.5 lb/kg): vender
      // 1 lb entera de entrada no es lo habitual; el +/− y el campo
      // dejan ajustar a cualquier decimal.
      carrito.value.push({
        productoId: p.id,
        nombre: p.nombre,
        precio: String(n(p.precio)),
        cant: String(paso),
        // Sin unidad la clave no se pone: con exactOptionalPropertyTypes
        // (C-M8, lote r14) asignar `unidad: undefined` explícito no vale
        // para un `unidad?: string`; leer it.unidad da undefined igual.
        ...(p.unidad ? { unidad: p.unidad } : {}),
      });
    }

    // Al añadir, el buscador se CIERRA y se limpia el texto (petición del
    // usuario 2026-12-01): antes se quedaba abierto (MEJORAS 2.1) para
    // vender varios productos seguidos, pero él quiere que al seleccionar
    // un producto la búsqueda desaparezca y la venta quede lista.
    // Para añadir otro producto, toca el buscador de nuevo.
    // C-P6: el estado del buscador vive en useUIStore; es el store de
    // UI quien lo limpia (la acción de datos no guarda estado de UI).
    useUIStore().limpiarBusquedaVenta();
  }

  /**
   * Cambia la cantidad de un item en el carrito.
   * Venta rápida: sin stock que respetar (no hay producto).
   * Por peso el paso es 0.5 y el mínimo es el paso (media libra); sin
   * porPeso el paso y el mínimo son 1, como siempre.
   */
  function cambiarCant(it: ItemCarrito, dir: number) {
    const paso = it.ventaRapida ? 1 : pasoCant(it.productoId);
    let val = q(n(it.cant) + dir * paso);
    if (val < paso) val = paso;

    if (!it.ventaRapida) {
      const stock = useProductosStore().stock(it.productoId);
      if (val > stock) {
        val = q(stock);
      }
    }

    it.cant = String(val);
  }

  /**
   * Actualiza la cantidad desde input
   */
  function actualizarCantidadInput(it: ItemCarrito, value: string) {
    it.cant = value;
  }

  /**
   * Valida la cantidad de un item.
   * Venta rápida: sin stock que respetar (no hay producto).
   * Por peso se admiten decimales (0.25, 0.5, 1.5…): cualquier valor
   * > 0 vale y se redondea con q() (4 decimales, la misma malla que
   * usa FIFO) para que 0.1 + 0.2 no deje polvo de coma flotante en el
   * stock. Sin porPeso sigue siendo entero ≥ 1, como siempre.
   */
  function validarCant(it: ItemCarrito) {
    let val = n(it.cant);
    // "1e999" parsea a Infinity: no es NaN ni < 1 y colaba el check
    // (el clamp por stock lo detenía, pero mejor ser explícito)
    const porPeso = !it.ventaRapida && esPorPeso(it.productoId);
    // Sin porPeso el mínimo es 1 entero; por peso cualquier valor > 0.
    if (isNaN(val) || !isFinite(val) || val <= 0 || (!porPeso && val < 1)) {
      it.cant = porPeso ? String(PASO_PESO) : '1';
      val = porPeso ? PASO_PESO : 1;
    } else if (porPeso) {
      val = q(val);
      it.cant = String(val);
    }

    if (it.ventaRapida) return;
    const stock = useProductosStore().stock(it.productoId);
    if (val > stock) {
      it.cant = String(q(stock));
    }
  }
  function validarPrecio(it: ItemCarrito) {
    const val = n(it.precio);
    // Infinity pasaba los dos checks (no es NaN, no es ≤ 0) y la venta se
    // guardaba con precio ∞ crudo + total $0 (m() satura a 0): mercancía
    // saliendo sin registrar el dinero
    if (isNaN(val) || !isFinite(val) || val <= 0) {
      // Venta rápida: no hay producto base al que volver; se deja en 0 y
      // el cobro lo rechaza con mensaje claro antes de procesar.
      if (it.ventaRapida) {
        it.precio = '0';
        return;
      }
      // Precio único por producto: vuelve al precio base del producto
      const prod = useProductosStore().productos.find((x) => x.id === it.productoId);
      it.precio = String(prod ? n(prod.precio) : 0);
    }
  }

  /**
   * Limpia el carrito
   */
  function limpiarCarrito() {
    carrito.value = [];
  }

  return {
    agregarVentaRapida,
    agregarCarrito,
    cambiarCant,
    actualizarCantidadInput,
    validarCant,
    validarPrecio,
    limpiarCarrito,
  };
}
