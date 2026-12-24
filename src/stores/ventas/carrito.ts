/**
 * Acciones de carrito del store de ventas (oleada 4: partidas de
 * useVentasStore, sin cambio de comportamiento). La fábrica recibe el
 * carrito y los ayudantes de peso/stock que usa.
 */
import type { Ref } from 'vue';
import type { ItemCarrito, ItemVenta, Producto, Venta } from '../../types';
import { PREFIJO_VENTA_RAPIDA, esVentaRapidaId, itemsVenta, precioConDescuento } from '../../types';
import { fmt, fmtCant } from '../../utils/formato';
import { TOAST } from '../../constants';
import { toastMsg } from '../../utils/toast';
import { n, m, q, nDinero } from '../../utils/numero';
import { normalizarCantidadVenta } from '../../utils/cantidadVenta';
import { genId } from '../../utils/id';
import { useProductosStore } from '../useProductosStore';
import { claveLocal } from '../../services/registroTiendas';

/**
 * Clave local del carrito activo, resuelta al cargar (multi-tienda):
 * la histórica `carritoPro` en la principal y `carritoPro:<id>` en
 * las demás. Todos los sitios que persisten/restauran el carrito
 * usan esta constante, nunca el literal.
 */
export const CLAVE_CARRITO = claveLocal('carritoPro');
import { useUIStore } from '../useUIStore';

/** Plan de repetir una venta: líneas a precargar, avisos previos y total a precios actuales. */
export interface PlanRepeticionVenta {
  lineas: ItemCarrito[];
  avisos: string[];
  total: number;
}

export interface DepsCarrito {
  carrito: Ref<ItemCarrito[]>;
  esPorPeso: (productoId: string) => boolean;
  pasoCant: (productoId: string) => number;
  PASO_PESO: number;
}

export function crearAccionesCarrito(deps: DepsCarrito) {
  const { carrito, esPorPeso, pasoCant, PASO_PESO } = deps;

  /** Lo que paga el cliente por unidad en esta línea (identidad de línea). */
  function cobradoDe(it: ItemCarrito): number {
    return precioConDescuento(it.precio, it.descuento);
  }

  /** Suma de cantidades del producto en el carrito (todas sus líneas). */
  function sumaEnCarrito(productoId: string, excepto?: ItemCarrito): number {
    return q(
      carrito.value
        .filter((i) => i.productoId === productoId && !i.ventaRapida && i !== excepto)
        .reduce((sum, i) => sum + n(i.cant), 0)
    );
  }

  /**
   * Máximo que puede llevar ESTA línea (oleada 1, ventas 5/#5): el
   * stock menos lo que ya llevan las demás líneas del mismo producto
   * (clamp por suma, no por línea: dos líneas no pueden prometer el
   * mismo stock dos veces).
   */
  function cantidadMaximaLinea(it: ItemCarrito): number {
    if (it.ventaRapida) return Infinity;
    const stock = useProductosStore().stock(it.productoId);
    return q(Math.max(0, stock - sumaEnCarrito(it.productoId, it)));
  }

  /** Aviso visible cuando la cantidad topa con el stock (nunca recorte silencioso). */
  function avisarTopeStock(it: ItemCarrito, dejada: number) {
    const stock = useProductosStore().stock(it.productoId);
    toastMsg('Solo hay ' + fmtCant(stock) + ' de ' + it.nombre + ': dejé ' + fmtCant(dejada), TOAST.WARN);
  }

  /**
   * Si otra línea del mismo producto ya cobra lo mismo que esta, se
   * juntan en una (suma de cantidades) con aviso: nunca quedan dos
   * líneas idénticas (producto + precio) ni se juntan precios
   * distintos en silencio.
   */
  function fusionarSiDuplicada(it: ItemCarrito) {
    if (it.ventaRapida) return;
    const otra = carrito.value.find(
      (i) => i !== it && !i.ventaRapida && i.productoId === it.productoId && cobradoDe(i) === cobradoDe(it)
    );
    if (!otra) return;
    it.cant = String(q(n(it.cant) + n(otra.cant)));
    carrito.value = carrito.value.filter((i) => i !== otra);
    toastMsg('Se juntaron las dos líneas de ' + it.nombre + ' a ' + fmt(cobradoDe(it)));
  }

  /**
   * Reciente primero (Alain 2026-12-23): lo último añadido se ve
   * arriba en Ventas, sin buscarlo al final de un carrito largo.
   * El orden del arreglo ES el orden visible y el persistido
   * (carritoPro), así que subir la línea aquí basta: total,
   * cantidades y rebajas no dependen del orden (suma y clamp por
   * suma), y al restaurar tras un apagón se conserva tal cual.
   */
  function subirPrimero(it: ItemCarrito) {
    if (carrito.value[0] === it) return;
    carrito.value = [it, ...carrito.value.filter((i) => i !== it)];
  }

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
    const pr = nDinero(precio);
    if (!isFinite(pr) || pr <= 0) throw new Error('El precio debe ser mayor que 0');
    const co = costo === undefined || costo === '' ? 0 : nDinero(costo);
    if (!isFinite(co) || co < 0) throw new Error('El costo debe ser mayor o igual que 0');
    carrito.value.unshift({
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

    const paso = pasoCant(p.id);
    const normal = m(nDinero(p.precio));
    // Identidad de línea = producto + precio cobrado (oleada 1,
    // ventas 5): re-añadir suma solo a la línea que cobra el precio
    // normal; si la existente está rebajada (o con recargo) nace una
    // línea nueva a precio normal, sin heredar la rebaja en silencio.
    const ex = carrito.value.find((i) => i.productoId === p.id && !i.ventaRapida && cobradoDe(i) === normal);
    const suma = sumaEnCarrito(p.id);
    if (suma >= s) {
      throw new Error('Stock máximo');
    }
    if (ex) {
      ex.cant = String(q(Math.min(n(ex.cant) + paso, n(ex.cant) + (s - suma))));
      // Re-añadir también sube primero: es lo último tocado.
      subirPrimero(ex);
    } else {
      // Precio único por producto (sin escalones por cantidad).
      // Por peso la primera línea es media unidad (0.5 lb/kg): vender
      // 1 lb entera de entrada no es lo habitual; el +/− y el campo
      // dejan ajustar a cualquier decimal. La foto `precioNormal`
      // queda sembrada junto al precio cobrado.
      carrito.value.unshift({
        productoId: p.id,
        nombre: p.nombre,
        precio: String(normal),
        precioNormal: String(normal),
        cant: String(q(Math.min(paso, s - suma))),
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
    const actual = q(n(it.cant));
    let val = q(actual + dir * paso);
    // Bajar nunca sube: desde 0.25 lb el botón − deja 0.25, no 0.5.
    // El mínimo del botón es el paso solo si ya se estaba en él o por
    // encima; una fracción tecleada menor que el paso se respeta.
    if (val < paso) val = dir < 0 && actual > 0 ? Math.min(actual, paso) : paso;

    if (!it.ventaRapida) {
      const max = cantidadMaximaLinea(it);
      if (val > max) {
        // Topa con aviso, nunca en silencio (oleada 1, #5). Si el
        // máximo ni llega al paso, la línea se queda como está.
        val = max >= paso ? q(max) : q(n(it.cant));
        avisarTopeStock(it, val);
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
    const porPeso = !it.ventaRapida && esPorPeso(it.productoId);
    // Regla única (utils/cantidadVenta): fracción solo por peso o
    // venta rápida; el resto, unidades enteras. Antes 1.5 en un
    // producto por unidades pasaba tal cual y se vendía media unidad
    // sin que el producto estuviera marcado por peso, y 0.00001 por
    // peso quedaba en «0» al redondear a la malla FIFO.
    const r = normalizarCantidadVenta(it.cant, porPeso || !!it.ventaRapida);
    let val: number;
    if (!r.ok) {
      val = porPeso ? PASO_PESO : 1;
      it.cant = String(val);
      toastMsg(
        r.codigo === 'entera'
          ? '«' +
              it.nombre +
              '» se vende por unidades enteras: dejé 1. Para venderlo por fracción, márcalo «se vende por peso» en Inventario.'
          : 'Cantidad no válida para «' +
              it.nombre +
              '»: dejé ' +
              fmtCant(val) +
              (it.unidad ? ' ' + it.unidad : '') +
              '.',
        TOAST.WARN
      );
    } else {
      val = r.cantidad;
      it.cant = String(val);
    }

    if (it.ventaRapida) return;
    // Clamp por suma con aviso (oleada 1, #5): teclear por encima del
    // stock deja el máximo de la línea y lo dice; el total de la
    // vista y de la hoja de cobro se recalcula en vivo del carrito.
    const max = cantidadMaximaLinea(it);
    if (val > max) {
      const dejada = max > 0 ? q(max) : q(n(it.cant));
      it.cant = String(dejada);
      avisarTopeStock(it, dejada);
    }
  }

  /**
   * Valida el precio cobrado al salir del campo. Vacío o inválido
   * restaura el precio que tenía antes de tocarlo (`previo`, lo
   * guarda la vista al enfocar): un toque malo no borra un precio
   * mayorista legítimo. Sin previo válido vuelve a la foto normal
   * (o al catálogo en carritos viejos sin foto). Al final, si el
   * precio iguala al de otra línea del producto, se juntan.
   */
  function validarPrecio(it: ItemCarrito, previo?: string) {
    const val = nDinero(it.precio);
    // Infinity pasaba los dos checks (no es NaN, no es ≤ 0) y la venta se
    // guardaba con precio ∞ crudo + total $0 (m() satura a 0): mercancía
    // saliendo sin registrar el dinero
    if (isNaN(val) || !isFinite(val) || val <= 0) {
      const antes = previo != null && previo !== '' ? nDinero(previo) : NaN;
      if (isFinite(antes) && antes > 0) {
        it.precio = String(m(antes));
        // Frente 45: restaurar el precio de antes conserva si era
        // negociado; solo el reseteo a normal/catálogo limpia la marca.
        marcarPrecioTocado(it);
      } else if (it.ventaRapida) {
        // Venta rápida sin previo: no hay producto base al que volver;
        // se deja en 0 y el cobro lo rechaza con mensaje claro.
        it.precio = '0';
        return;
      } else if (it.precioNormal != null && nDinero(it.precioNormal) > 0) {
        it.precio = String(m(nDinero(it.precioNormal)));
        delete it.precioTocado;
      } else {
        const prod = useProductosStore().productos.find((x) => x.id === it.productoId);
        it.precio = String(prod ? nDinero(prod.precio) : 0);
        delete it.precioTocado;
      }
    } else {
      it.precio = String(m(val));
      marcarPrecioTocado(it);
    }
    fusionarSiDuplicada(it);
  }

  /**
   * Frente 45: marca si el precio cobrado difiere del normal (fue
   * tocado a mano = negociado). Al recuperar una espera, el negociado
   * se mantiene sin aviso; el de catálogo avisa si hoy es otro.
   */
  function marcarPrecioTocado(it: ItemCarrito) {
    if (it.ventaRapida || it.precioNormal == null || it.precioNormal === '') return;
    if (Math.abs(precioConDescuento(it.precio, it.descuento) - m(nDinero(it.precioNormal))) > 0.001) {
      it.precioTocado = true;
    } else {
      delete it.precioTocado;
    }
  }

  /** «Volver a $normal» en 1 toque: pone la foto y junta si duplica. */
  function volverAPrecioNormal(it: ItemCarrito) {
    if (it.ventaRapida || it.precioNormal == null) return;
    it.precio = String(m(nDinero(it.precioNormal)));
    delete it.precioTocado;
    fusionarSiDuplicada(it);
  }

  // ===== REPETIR UNA VENTA DEL HISTORIAL (oleada repetir) =====

  /**
   * Prepara repetir una venta: carrito precargado y editable, sin
   * cobrar nada todavía. Preparar no toca el carrito: la vista
   * enseña los avisos, confirma si hace falta y solo entonces aplica.
   *
   * - Precio ACTUAL del catálogo (nunca el precio viejo en silencio):
   *   si difiere de lo cobrado en la venta original, aviso en el
   *   plan y en la línea (`avisoRepeticion`, visible en el carrito).
   *   El precio acordado de entonces no se hereda: quien quiera
   *   mantenerlo lo escribe en el campo Precio, como cualquier
   *   rebaja. La venta rápida no tiene catálogo: conserva su precio
   *   y su costo por unidad, también con aviso.
   * - Stock insuficiente: la cantidad se deja en lo que hay, pero
   *   nunca en silencio — aviso en el plan (antes de cargar) y en
   *   la línea. Sin stock, archivado o fuera del catálogo: la línea
   *   no entra y el aviso dice cuál y por qué.
   * - Ítems anulados de la venta original no se repiten, con aviso.
   * - El cliente y el método de pago NO viajan en el plan: el cobro
   *   nuevo parte de efectivo sin cliente y se eligen de nuevo
   *   (la vista avisa si la original fue fiada y a quién).
   * - Dos líneas del mismo producto se juntan en una a precio
   *   actual (identidad de línea: producto + precio cobrado).
   */
  function prepararRepeticionVenta(venta: Venta): PlanRepeticionVenta {
    const productosStore = useProductosStore();
    const avisos: string[] = [];
    const lineas: ItemCarrito[] = [];
    const items = itemsVenta(venta);
    const anulados = items.filter((it) => it.anulado).length;
    if (anulados > 0) {
      avisos.push(
        anulados === 1
          ? 'Un producto anulado de la venta original no se cargará.'
          : anulados + ' productos anulados de la venta original no se cargarán.'
      );
    }

    // Orden de la venta original; el catálogo se agrupa por producto
    // en su primera aparición y la venta rápida queda en su sitio.
    type Grupo = { productoId: string; nombre: string; cantidad: number; precios: number[] };
    const grupos = new Map<string, Grupo>();
    const orden: ({ grupo: Grupo } | { rapida: ItemVenta })[] = [];
    for (const it of items) {
      if (it.anulado) continue;
      const cantidad = q(n(it.cantidad));
      const precio = m(nDinero(it.precio));
      if (!(cantidad > 0) || !(precio > 0)) {
        avisos.push('«' + (it.nombre || 'Producto') + '» tiene datos no válidos en la venta original: no se cargará.');
        continue;
      }
      if (it.ventaRapida || esVentaRapidaId(it.productoId)) {
        orden.push({ rapida: it });
        continue;
      }
      let grupo = grupos.get(it.productoId);
      if (!grupo) {
        grupo = { productoId: it.productoId, nombre: it.nombre || 'Producto', cantidad: 0, precios: [] };
        grupos.set(it.productoId, grupo);
        orden.push({ grupo });
      }
      grupo.cantidad = q(grupo.cantidad + cantidad);
      if (!grupo.precios.includes(precio)) grupo.precios.push(precio);
    }

    for (const entrada of orden) {
      if ('rapida' in entrada) {
        const it = entrada.rapida;
        const cantidad = q(n(it.cantidad));
        const precio = m(nDinero(it.precio));
        // `costo` del ítem guardado es el costo TOTAL de la línea;
        // en el carrito la venta rápida lleva el costo por unidad.
        const costoUnidad = m(n(it.costo) / cantidad);
        const aviso =
          '«' +
          it.nombre +
          '» es venta rápida (no está en el catálogo): se carga con el precio de la venta original, ' +
          fmt(precio) +
          '. Revísalo antes de cobrar.';
        avisos.push(aviso);
        lineas.push({
          productoId: PREFIJO_VENTA_RAPIDA + genId('r'),
          nombre: it.nombre,
          precio: String(precio),
          cant: String(cantidad),
          ventaRapida: true,
          costo: String(Math.max(costoUnidad, 0)),
          ...(it.unidad ? { unidad: it.unidad } : {}),
          avisoRepeticion: 'Al repetir: venta rápida con el precio de la venta original (' + fmt(precio) + ').',
        });
        continue;
      }
      const grupo = entrada.grupo;
      const prod = productosStore.productos.find((p) => p.id === grupo.productoId);
      if (!prod) {
        avisos.push('«' + grupo.nombre + '» ya no está en el catálogo: no se cargará.');
        continue;
      }
      if (prod.archivado) {
        avisos.push('«' + prod.nombre + '» está archivado: no se cargará.');
        continue;
      }
      const precioActual = m(nDinero(prod.precio));
      if (!(precioActual > 0)) {
        avisos.push('«' + prod.nombre + '» no tiene un precio actual válido: no se cargará.');
        continue;
      }
      const disponible = q(productosStore.stock(prod.id));
      const unidad = prod.unidad ? ' ' + prod.unidad : '';
      if (!(disponible > 0)) {
        avisos.push(
          '«' +
            prod.nombre +
            '» no tiene stock: no se cargará (la venta original llevaba ' +
            fmtCant(grupo.cantidad) +
            unidad +
            ').'
        );
        continue;
      }
      const avisosLinea: string[] = [];
      for (const precioAntes of grupo.precios) {
        if (precioAntes !== precioActual) {
          avisos.push(
            '«' +
              prod.nombre +
              '»: en la venta original se cobró ' +
              fmt(precioAntes) +
              ' y el precio actual es ' +
              fmt(precioActual) +
              '. Se cargará al precio actual; puedes cambiarlo en el carrito.'
          );
          avisosLinea.push(
            'Al repetir: precio actual ' +
              fmt(precioActual) +
              '; en la venta original se cobró ' +
              fmt(precioAntes) +
              '.'
          );
        }
      }
      let cantidad = grupo.cantidad;
      if (disponible < grupo.cantidad) {
        cantidad = disponible;
        avisos.push(
          '«' +
            prod.nombre +
            '»: stock insuficiente. La venta original llevaba ' +
            fmtCant(grupo.cantidad) +
            unidad +
            ' y hay ' +
            fmtCant(disponible) +
            unidad +
            '; se cargarán ' +
            fmtCant(disponible) +
            unidad +
            '.'
        );
        avisosLinea.push(
          'Al repetir: stock insuficiente; se cargaron ' +
            fmtCant(disponible) +
            unidad +
            ' de ' +
            fmtCant(grupo.cantidad) +
            unidad +
            '.'
        );
      }
      lineas.push({
        productoId: prod.id,
        nombre: prod.nombre,
        precio: String(precioActual),
        precioNormal: String(precioActual),
        cant: String(cantidad),
        ...(prod.unidad ? { unidad: prod.unidad } : {}),
        ...(avisosLinea.length ? { avisoRepeticion: avisosLinea.join(' ') } : {}),
      });
    }

    const total = m(lineas.reduce((s, it) => s + precioConDescuento(it.precio, it.descuento) * n(it.cant), 0));
    return { lineas, avisos, total };
  }

  /**
   * Aplica el plan: el carrito queda precargado con esas líneas
   * (editables como cualquier carrito). Reemplaza el carrito en
   * curso — la vista solo llama aquí tras avisar si había uno.
   */
  function aplicarRepeticionVenta(plan: PlanRepeticionVenta) {
    carrito.value = plan.lineas.map((it) => ({ ...it }));
    useUIStore().limpiarBusquedaVenta();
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
    volverAPrecioNormal,
    cantidadMaximaLinea,
    sumaEnCarrito,
    prepararRepeticionVenta,
    aplicarRepeticionVenta,
    limpiarCarrito,
  };
}
