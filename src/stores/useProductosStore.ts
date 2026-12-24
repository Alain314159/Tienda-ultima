/**
 * Store de Productos
 * Gestiona el catálogo de productos y el stock
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Producto } from '../types';
import { n, stockAgotado, stockBajo } from '../utils/numero';
import { normalizarNombreProducto } from '../utils/nombre';
import { plegarAcentos } from '../utils/texto';
import { prepararIndice, buscarEnIndice } from '../utils/buscarProductos';
import { fmtCant } from '../utils/formato';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { useLotesStore } from './useLotesStore';
import { useUIStore } from './useUIStore';
import { crearRegistroCargas } from './cargaPerezosa';
// Precios (oleada calma) también dinámico, como los schemas: el
// chunk de precios no pesa en la entrada y solo se descarga al
// guardar un producto o ajustar precios (precacheado, va offline).
import type { ModoAjustePrecio } from '../services/precios';
// P2-A: SIN import estático de '../schemas/index' (Zod): el chunk
// useVentasStore pesaba 112,90 KB porque Zod v4 clásico (~156 KB
// renderizado, 77 % del chunk: core/schemas, classic/schemas,
// to-json-schema, util…) venía por useProductosStore ← useVentasStore,
// y ese chunk está en el grafo inicial. Los schemas solo se usan al
// guardar un producto, así que se importan dinámicamente ahí dentro;
// la primera vez se descargan (precacheados por el SW, así que también
// funcionan offline) y después quedan en caché del navegador.

export const useProductosStore = defineStore('productos', () => {
  // ===== ESTADO =====
  const productos = ref<Producto[]>([]);
  // C-P6 (lote r15): busqProd/filtroStock/mostrarArchivados ya NO viven
  // aquí (son estado de pantalla: useUIStore — Dashboard y la búsqueda
  // global los escriben desde otras vistas). productosFiltrados los lee
  // perezosos con useUIStore() dentro, como los demás getters.

  // ===== STORES DEPENDIENTES =====
  const lotesStore = useLotesStore();

  const cargas = crearRegistroCargas({ productos: cargarProductos });

  // ===== GETTERS =====

  /**
   * Productos activos (no archivados)
   */
  const prodsActivos = computed(() => {
    return productos.value.filter((p) => !p.archivado);
  });

  /**
   * Productos filtrados por búsqueda y filtro de stock (agotados/bajos).
   * La búsqueda, el filtro y el toggle de archivados viven en
   * useUIStore (C-P6): el Dashboard los activa y navega aquí.
   */
  /**
   * Índice de búsqueda (frente 14): se construye solo cuando cambia
   * el catálogo, nunca por pulsación. Lo comparten las cinco
   * pantallas a través de `buscarEnIndice` (utils/buscarProductos).
   */
  const indiceBusqueda = computed(() => prepararIndice(productos.value));

  const productosFiltrados = computed(() => {
    const ui = useUIStore();
    const stockMap = lotesStore.stockMap;
    const filtroStock = ui.filtroStock;
    // Regla única de búsqueda (frente 14): con texto, orden por
    // exactitud; sin texto, alfabético. Sin corte: Inventario pagina.
    // Con texto buscado el filtro de stock NO esconde nada (pedido de
    // Alain 2026-12-23): buscar un agotado con «Con existencia» puesto
    // lo encuentra igual, nunca un «sin resultados» falso. El filtro
    // manda solo en la lista sin buscar.
    return buscarEnIndice(indiceBusqueda.value, ui.busqProd, {
      limite: Infinity,
      incluirArchivados: ui.mostrarArchivados,
      filtro: (p) => {
        if (ui.busqProd.trim()) return true;
        if (filtroStock === 'con-existencia' && stockAgotado(stockMap[p.id] || 0)) return false;
        if (filtroStock === 'agotados' && !stockAgotado(stockMap[p.id] || 0)) return false;
        if (filtroStock === 'bajos' && !stockBajo(stockMap[p.id] || 0, p.stockMinimo)) return false;
        return true;
      },
    }).resultados;
  });

  /**
   * Productos favoritos del jefe (fila de favoritos en Ventas, #7):
   * activos y marcados. El stock se filtra en la vista (un favorito
   * sin stock no se puede vender).
   */
  const productosFavoritos = computed(() => {
    return prodsActivos.value.filter((p) => p.favorito);
  });

  /**
   * Productos con stock bajo (misma regla que el badge: stockBajo)
   */
  const productosBajoStock = computed(() => {
    const stockMap = lotesStore.stockMap;
    return prodsActivos.value.filter((p) => stockBajo(stockMap[p.id] || 0, p.stockMinimo));
  });

  /**
   * Productos agotados (misma regla que el badge: stockAgotado)
   */
  const productosAgotados = computed(() => {
    const stockMap = lotesStore.stockMap;
    return prodsActivos.value.filter((p) => stockAgotado(stockMap[p.id] || 0));
  });

  /**
   * Busca un producto activo por su código exacto (sin espacios, sin
   * distinguir mayúsculas). El campo `codigo` se queda como dato del
   * producto (buscable también desde el buscador de Ventas) aunque el
   * escáner de cámara se retiró el 2026-12-22. Los archivados no se
   * venden.
   */
  function buscarPorCodigo(codigo: string): Producto | undefined {
    const c = (codigo || '').trim().toLowerCase();
    if (!c) return undefined;
    return productos.value.find((p) => !p.archivado && (p.codigo || '').trim().toLowerCase() === c);
  }

  /**
   * Obtiene el stock de un producto
   */
  function stock(productoId: string) {
    return lotesStore.stock(productoId);
  }

  /**
   * Formatea el stock de un producto: la cantidad tal cual (respeta
   * fracciones). Los empaques heredados de datos viejos se ignoran: el
   * stock se muestra siempre en unidades base.
   */
  function formatStock(_prodId: string, cant: number | string) {
    return fmtCant(n(cant));
  }

  /**
   * Badge de estado de stock para un producto: 'arch' | 'out' | 'low' | 'ok'.
   * E13: usa LA MISMA regla que el filtro "Stock bajo" (stockAgotado /
   * stockBajo, con el mínimo efectivo y el épsilon único de M3): antes el
   * badge usaba `n(stockMinimo)` —sin stockMinimo era 0 y un producto con
   * stock 3 mostraba OK mientras el filtro lo marcaba bajo.
   */
  function badgeStock(p: Producto) {
    // REN-P3: `stockMap[p.id]` en vez de `stock(p.id)`: el badge se
    // evalúa por fila renderizada en InventarioView y `stock()` escanea
    // todos los lotes por fila. La regla es la misma (stockAgotado /
    // stockBajo con el épsilon único) y el polvo flotante del mapa crudo
    // queda muy por debajo del épsilon, así que el badge no cambia.
    const s = lotesStore.stockMap[p.id] ?? 0;
    if (p.archivado) return 'arch';
    if (stockAgotado(s)) return 'out';
    if (stockBajo(s, p.stockMinimo)) return 'low';
    return 'ok';
  }

  /** Texto del badge de estado de stock (misma regla que badgeStock). */
  function txtBadge(p: Producto) {
    // REN-P3: igual que badgeStock (ver arriba).
    const s = lotesStore.stockMap[p.id] ?? 0;
    if (p.archivado) return 'ARCHIVADO';
    if (stockAgotado(s)) return 'AGOTADO';
    if (stockBajo(s, p.stockMinimo)) return 'BAJO';
    return 'OK';
  }

  // ===== ACCIONES =====

  // Carga perezosa (4.8): la vista asegura la tabla al entrar; el arranque
  // solo la carga si forma parte del conjunto de inicio (ver recarga.ts).

  /**
   * Carga los productos desde IndexedDB
   */
  async function cargarProductos() {
    try {
      productos.value = await db.productos.toArray();
      cargas.productos.marcarCargado();
    } catch (e) {
      console.error('Error cargando productos:', e);
      throw e;
    }
  }

  /**
   * Guarda un producto
   */
  async function guardarProducto(producto: {
    editId?: string;
    nombre: string;
    precio: string | number;
    stockMin?: string | number;
    unidad?: string;
    nota?: string;
    codigo?: string;
    porPeso?: boolean;
    favorito?: boolean;
  }) {
    // El precio es único por producto: los campos heredados
    // preciosEscalonados/empaques que traiga un respaldo viejo se ignoran
    // (el schema los descarta) y nunca se vuelven a escribir en un alta.
    // P2-A: import dinámico (ver cabecera): Zod no pesa en el arranque.
    const { productoSchema, validar } = await import('../schemas/index');
    const { conPrecioNuevo } = await import('../services/precios');
    const v = validar(productoSchema, producto);
    if (!v.ok) throw new Error(v.error);
    // Normalización del nombre al guardar: primera letra en mayúscula,
    // resto en minúscula («aCEITE» → «Aceite»). Se normaliza ANTES del
    // anti-duplicados, así «YOGUR» y «yogur» comparan igual que antes.
    const nombreNormalizado = normalizarNombreProducto(v.data.nombre);
    try {
      // Anti-duplicados (comportamiento del monolito original).
      // «Café» y «Cafe» son EL MISMO producto (decisión de Alain
      // 2026-12-09, ADR-0014): la comparación pliega acentos
      // (plegarAcentos) además de ignorar mayúsculas, así que crear
      // «Cafe» con «Café» ya guardado se rechaza como duplicado. El
      // nombre guardado conserva sus tildes: solo la comparación
      // las ignora.
      const nombre = plegarAcentos(nombreNormalizado).toLowerCase();
      const dup = productos.value.find(
        (x) => plegarAcentos(x.nombre).toLowerCase() === nombre && x.id !== producto.editId && !x.archivado
      );
      if (dup) throw new Error('Ya existe un producto con ese nombre');

      // Venta por peso sin unidad: el precio es por libra (la unidad
      // habitual) y así queda escrito. Sin unidad, «0.5» en el carrito
      // no dice de qué es la mitad ni el precio de qué es por unidad.
      const unidadGuardada = v.data.porPeso && !v.data.unidad ? 'lb' : v.data.unidad;
      // Oleada 2: se devuelve el id guardado (nuevo o editado) para
      // ofrecer «Registrar compra de este producto» / volver a Ventas.
      let idGuardado = producto.editId || '';
      if (producto.editId) {
        // Edicion: preserva id y campos que el form no edita (fechaCreacion)
        const original = productos.value.find((x) => x.id === producto.editId);
        if (!original) throw new Error('Producto no encontrado');
        // El precio va por conPrecioNuevo: si cambió, queda anotado
        // en el historial del producto; si no cambió, no se anota
        // nada. Solo se escribe en `productos`: ajustar un precio
        // no mueve dinero de caja ni reescribe ventas registradas.
        await P(
          db.productos,
          conPrecioNuevo(
            {
              ...original,
              nombre: nombreNormalizado,
              stockMinimo: v.data.stockMin,
              // unidad y codigo SE SOBRESCRIBEN (vaciarlos debe borrarlos: el
              // "|| original.unidad" hacia imposible quitarla una vez puesta)
              unidad: unidadGuardada,
              nota: v.data.nota,
              codigo: v.data.codigo,
              // porPeso y favorito también se sobreescriben: desmarcarlos en
              // el formulario debe quitarlos (mismo criterio que unidad).
              porPeso: v.data.porPeso,
              favorito: v.data.favorito,
            },
            v.data.precio,
            'manual'
          )
        );
      } else {
        // Alta: genera id (la tabla no usa autoincrement)
        idGuardado = genId('p');
        await P(
          db.productos,
          conPrecioNuevo(
            {
              id: idGuardado,
              nombre: nombreNormalizado,
              precio: v.data.precio,
              stockMinimo: v.data.stockMin,
              unidad: unidadGuardada,
              nota: v.data.nota,
              codigo: v.data.codigo,
              porPeso: v.data.porPeso,
              favorito: v.data.favorito,
              archivado: false,
            },
            v.data.precio,
            'alta'
          )
        );
      }
      await cargarProductos();
      return idGuardado;
    } catch (e) {
      console.error('Error guardando producto:', e);
      throw e;
    }
  }

  /**
   * Marca o desmarca un producto como favorito (#7, lote N1): lo usa la
   * pulsación larga en Inventario. No toca ningún otro campo.
   */
  async function toggleFavorito(id: string) {
    const p = productos.value.find((x) => x.id === id);
    if (!p) return;
    await P(db.productos, { ...p, favorito: !p.favorito });
    await cargarProductos();
  }

  /**
   * Ajuste de precios en bloque (oleada calma): porcentaje o
   * importe sobre los productos elegidos, todo en una transacción
   * con lectura fresca de cada producto. Solo escribe en
   * `productos` (precio + historial): no mueve dinero de caja, no
   * toca lotes, ventas ni asientos. Lo que no se puede aplicar
   * (archivado, sin precio, resultado en cero o sin cambio) se
   * omite con su motivo y se devuelve para decirlo tal cual.
   */
  async function ajustarPreciosEnBloque(ids: string[], modo: ModoAjustePrecio, valor: number) {
    if (!Number.isFinite(valor) || valor === 0)
      throw new Error('Escribe cuánto quieres ajustar los precios: un porcentaje o un importe distinto de cero.');
    const { conPrecioNuevo, precioAjustado, redondearPrecio } = await import('../services/precios');
    const loteId = genId('ajuste');
    const fecha = new Date().toISOString();
    const aplicados: { id: string; nombre: string; antes: number; despues: number }[] = [];
    const omitidos: { id: string; nombre: string; motivo: string }[] = [];
    await db.transaction('rw', [db.productos, db.cambios], async () => {
      for (const id of [...new Set(ids)]) {
        const p = await db.productos.get(id);
        if (!p) {
          omitidos.push({ id, nombre: 'Producto no encontrado', motivo: 'Ya no existe en el inventario' });
          continue;
        }
        if (p.archivado) {
          omitidos.push({ id, nombre: p.nombre, motivo: 'Producto archivado' });
          continue;
        }
        const antes = n(p.precio);
        const despues = precioAjustado(antes, modo, valor);
        if (despues === null) {
          omitidos.push({
            id,
            nombre: p.nombre,
            motivo: antes > 0 ? 'El precio quedaría en cero o negativo' : 'Sin precio de venta',
          });
          continue;
        }
        if (despues === redondearPrecio(antes)) {
          omitidos.push({ id, nombre: p.nombre, motivo: 'El precio no cambia con este ajuste' });
          continue;
        }
        await P(db.productos, conPrecioNuevo(p, despues, 'bloque', { fecha, loteId, modo, valor }));
        aplicados.push({ id, nombre: p.nombre, antes, despues });
      }
    });
    await cargarProductos();
    return { loteId, fecha, aplicados, omitidos };
  }

  /**
   * Deshace un ajuste en bloque entero (oleada calma): cada
   * producto vuelve al precio que tenía antes del ajuste, con el
   * deshacer anotado en su historial. Si el precio de un producto
   * cambió después del ajuste, ese producto no se toca —deshacer
   * no pisa un cambio posterior— y se devuelve como omitido.
   * Tampoco mueve dinero: solo escribe en `productos`.
   */
  async function deshacerAjustePrecios(loteId: string) {
    const { conPrecioNuevo } = await import('../services/precios');
    const fecha = new Date().toISOString();
    const revertidos: { id: string; nombre: string; antes: number; despues: number }[] = [];
    const omitidos: { id: string; nombre: string; motivo: string }[] = [];
    await db.transaction('rw', [db.productos, db.cambios], async () => {
      const todos = await db.productos.toArray();
      for (const p of todos) {
        const historial = Array.isArray(p.historialPrecios) ? p.historialPrecios : [];
        const entrada = [...historial].reverse().find((c) => c.origen === 'bloque' && c.loteId === loteId);
        if (!entrada) continue;
        if (historial.some((c) => c.origen === 'deshacer' && c.loteId === loteId)) {
          omitidos.push({ id: p.id, nombre: p.nombre, motivo: 'Este ajuste ya se deshizo' });
          continue;
        }
        if (entrada.antes === null || !(entrada.antes > 0)) {
          omitidos.push({ id: p.id, nombre: p.nombre, motivo: 'No consta el precio anterior al ajuste' });
          continue;
        }
        if (n(p.precio) !== n(entrada.despues)) {
          omitidos.push({
            id: p.id,
            nombre: p.nombre,
            motivo: 'El precio cambió después del ajuste y no se tocó',
          });
          continue;
        }
        await P(
          db.productos,
          conPrecioNuevo(p, entrada.antes, 'deshacer', {
            fecha,
            loteId,
            modo: entrada.modo,
            valor: entrada.valor,
          })
        );
        revertidos.push({ id: p.id, nombre: p.nombre, antes: n(p.precio), despues: entrada.antes });
      }
    });
    await cargarProductos();
    return { loteId, revertidos, omitidos };
  }

  // ===== EXPORTS =====
  return {
    productos,
    prodsActivos,
    productosFavoritos,
    productosFiltrados,
    indiceBusqueda,
    productosBajoStock,
    productosAgotados,
    stock,
    formatStock,
    badgeStock,
    txtBadge,
    buscarPorCodigo,
    cargarProductos,
    cargado: cargas.productos.cargado,
    asegurarProductos: cargas.productos.asegurar,
    guardarProducto,
    ajustarPreciosEnBloque,
    deshacerAjustePrecios,
    toggleFavorito,
    cargas,
  };
});

export default useProductosStore;
