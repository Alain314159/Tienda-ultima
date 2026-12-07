/**
 * Store de Productos
 * Gestiona el catálogo de productos y el stock
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Producto } from '../types';
import { n, stockAgotado, stockBajo } from '../utils/numero';
import { normalizarNombreProducto } from '../utils/nombre';
import { fmtCant } from '../utils/formato';
import { P, genId } from '../utils/id';
import { db } from '../db';
import { useLotesStore } from './useLotesStore';
import { crearCargaPerezosa } from './cargaPerezosa';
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
  const busqProd = ref('');
  const mostrarArchivados = ref(false);
  // Filtro de stock compartido entre vistas (dashboard lo activa):
  // 'todos' (por defecto: NO oculta los de stock 0, un producto recién
  // creado parecía "alta fallida" y llevaba a re-agregarlo y duplicarlo),
  // 'con-existencia', 'agotados' o 'bajos'. null = sin filtro (como 'todos').
  const filtroStock = ref<'todos' | 'con-existencia' | 'agotados' | 'bajos' | null>(null);

  // ===== STORES DEPENDIENTES =====
  const lotesStore = useLotesStore();

  // ===== GETTERS =====

  /**
   * Productos activos (no archivados)
   */
  const prodsActivos = computed(() => {
    return productos.value.filter((p) => !p.archivado);
  });

  /**
   * Productos filtrados por búsqueda y filtro de stock (agotados/bajos).
   */
  const productosFiltrados = computed(() => {
    const q = busqProd.value.toLowerCase().trim();
    const stockMap = lotesStore.stockMap;

    return productos.value.filter((p) => {
      if (!mostrarArchivados.value && p.archivado) return false;
      // NO ocultar productos con stock 0: un producto recién creado (antes de
      // su primera compra) parecía "alta fallida" y llevaba a re-agregarlo y
      // duplicarlo. El filtro explícito 'agotados' existe para ese uso.
      if (
        q &&
        !(
          (p.nombre || '').toLowerCase().includes(q) ||
          String(p.codigo ?? '')
            .toLowerCase()
            .includes(q)
        )
      )
        return false;
      if (filtroStock.value === 'con-existencia' && stockAgotado(stockMap[p.id] || 0)) return false;
      if (filtroStock.value === 'agotados' && !stockAgotado(stockMap[p.id] || 0)) return false;
      if (filtroStock.value === 'bajos' && !stockBajo(stockMap[p.id] || 0, p.stockMinimo)) return false;
      return true;
    });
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
   * Busca un producto activo por su código de barras exacto (sin
   * espacios, sin distinguir mayúsculas). Lo usa el escáner de Ventas:
   * un código que no está en el catálogo devuelve undefined y la venta
   * sigue normal (la vista avisa). Los archivados no se venden.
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
    const s = stock(p.id);
    if (p.archivado) return 'arch';
    if (stockAgotado(s)) return 'out';
    if (stockBajo(s, p.stockMinimo)) return 'low';
    return 'ok';
  }

  /** Texto del badge de estado de stock (misma regla que badgeStock). */
  function txtBadge(p: Producto) {
    const s = stock(p.id);
    if (p.archivado) return 'ARCHIVADO';
    if (stockAgotado(s)) return 'AGOTADO';
    if (stockBajo(s, p.stockMinimo)) return 'BAJO';
    return 'OK';
  }

  // ===== ACCIONES =====

  // Carga perezosa (4.8): la vista asegura la tabla al entrar; el arranque
  // solo la carga si forma parte del conjunto de inicio (ver recarga.ts).
  const cargaProductos = crearCargaPerezosa(cargarProductos);

  /**
   * Carga los productos desde IndexedDB
   */
  async function cargarProductos() {
    try {
      productos.value = await db.productos.toArray();
      cargaProductos.marcarCargado();
    } catch (e) {
      console.error('Error cargando productos:', e);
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
    const v = validar(productoSchema, producto);
    if (!v.ok) throw new Error(v.error);
    // Normalización del nombre al guardar: primera letra en mayúscula,
    // resto en minúscula («aCEITE» → «Aceite»). Se normaliza ANTES del
    // anti-duplicados, así «YOGUR» y «yogur» comparan igual que antes.
    const nombreNormalizado = normalizarNombreProducto(v.data.nombre);
    try {
      // Anti-duplicados (comportamiento del monolito original)
      const nombre = nombreNormalizado.toLowerCase();
      const dup = productos.value.find(
        (x) => x.nombre.toLowerCase() === nombre && x.id !== producto.editId && !x.archivado
      );
      if (dup) throw new Error('Ya existe un producto con ese nombre');

      if (producto.editId) {
        // Edicion: preserva id y campos que el form no edita (fechaCreacion)
        const original = productos.value.find((x) => x.id === producto.editId);
        if (!original) throw new Error('Producto no encontrado');
        await P(db.productos, {
          ...original,
          nombre: nombreNormalizado,
          precio: v.data.precio,
          stockMinimo: v.data.stockMin,
          // unidad y codigo SE SOBRESCRIBEN (vaciarlos debe borrarlos: el
          // "|| original.unidad" hacia imposible quitarla una vez puesta)
          unidad: v.data.unidad,
          nota: v.data.nota,
          codigo: v.data.codigo,
          // porPeso y favorito también se sobreescriben: desmarcarlos en
          // el formulario debe quitarlos (mismo criterio que unidad).
          porPeso: v.data.porPeso,
          favorito: v.data.favorito,
        });
      } else {
        // Alta: genera id (la tabla no usa autoincrement)
        await P(db.productos, {
          id: genId('p'),
          nombre: nombreNormalizado,
          precio: v.data.precio,
          stockMinimo: v.data.stockMin,
          unidad: v.data.unidad,
          nota: v.data.nota,
          codigo: v.data.codigo,
          porPeso: v.data.porPeso,
          favorito: v.data.favorito,
          archivado: false,
        });
      }
      await cargarProductos();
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
   * Actualiza la búsqueda de productos
   */
  function setBusqProd(termino: string) {
    busqProd.value = termino;
  }

  /** Activa el filtro de stock ('todos' | 'con-existencia' | 'agotados' | 'bajos' | null). */
  function setFiltroStock(filtro: string) {
    filtroStock.value = (filtro || null) as 'todos' | 'con-existencia' | 'agotados' | 'bajos' | null;
  }

  /** Limpia el filtro de stock. */
  function limpiarFiltroStock() {
    filtroStock.value = null;
  }

  /**
   * Toggle para mostrar/ocultar productos archivados
   */
  function toggleMostrarArchivados() {
    mostrarArchivados.value = !mostrarArchivados.value;
  }

  // ===== EXPORTS =====
  return {
    productos,
    prodsActivos,
    productosFavoritos,
    productosFiltrados,
    productosBajoStock,
    productosAgotados,
    busqProd,
    mostrarArchivados,
    filtroStock,
    setFiltroStock,
    limpiarFiltroStock,
    stock,
    formatStock,
    badgeStock,
    txtBadge,
    buscarPorCodigo,
    cargarProductos,
    cargado: cargaProductos.cargado,
    asegurarProductos: cargaProductos.asegurar,
    guardarProducto,
    toggleFavorito,
    setBusqProd,
    toggleMostrarArchivados,
  };
});

export default useProductosStore;
