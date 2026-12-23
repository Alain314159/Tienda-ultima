/**
 * Carrito, venta rápida y favoritos de VentasView (oleada 4:
 * extraído de la vista, sin cambio de comportamiento). El buscador se
 * cierra al seleccionar un producto, como pidió Alain.
 */
import { ref, computed, nextTick } from 'vue';
import { mostrarError, textoError } from '../../utils/errorClaro';
import { useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import { fmt } from '../../utils/formato';
import type { Producto } from '../../types';
import { useVentasStore } from '../../stores/useVentasStore';
import { useProductosStore } from '../../stores/useProductosStore';
import { useUIStore } from '../../stores/useUIStore';
import { TOAST } from '../../constants';
import { toastMsg } from '../../utils/toast';
import { plural, plegarAcentos } from '../../utils/texto';

export function useCarritoVentas() {
  const router = useRouter();
  const ui = useUIStore();
  const ventasStore = useVentasStore();
  const productosStore = useProductosStore();
  const { listaVenta } = storeToRefs(ventasStore);
  const { busqVenta } = storeToRefs(ui);
  const { stock } = productosStore;

  // ===== FAVORITOS Y MÁS VENDIDOS (#7, lote N1) =====
  /** Favoritos del jefe con stock para vender: la fila ★ de arriba. */
  const favoritosConStock = computed(() => productosStore.productosFavoritos.filter((p) => stock(p.id) > 0));

  // ===== VENTA RÁPIDA (#9) =====
  const ventaRapidaAbierta = ref(false);
  const ventaRapidaForm = ref({ nombre: '', precio: '', costo: '' });

  function agregarVentaRapida() {
    try {
      ventasStore.agregarVentaRapida(
        ventaRapidaForm.value.nombre,
        ventaRapidaForm.value.precio,
        ventaRapidaForm.value.costo
      );
      ventaRapidaForm.value = { nombre: '', precio: '', costo: '' };
      ventaRapidaAbierta.value = false;
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudo registrar la venta rápida' });
    }
  }

  // ===== CARRITO =====
  const buscadorVentaRef = ref<HTMLInputElement | null>(null);

  /**
   * P20: productos que coinciden con la búsqueda pero NO tienen stock
   * (listaVenta los excluye). Si la lista está vacía y hay coincidencias
   * sin stock, el vacío es «Sin stock»; si no hay ni eso, es
   * «Sin coincidencias».
   */
  const coincidenciasSinStock = computed(() => {
    // Acentos plegados, igual que la lista de venta: «cafe» encuentra
    // Café agotado (antes decía «Sin coincidencias» habiéndolo).
    const q = plegarAcentos(busqVenta.value || '').trim();
    return productosStore.prodsActivos.filter((p) => {
      if ((stock(p.id) || 0) > 0) return false;
      if (!q) return true;
      return plegarAcentos(p.nombre || '').includes(q) || plegarAcentos(String(p.codigo ?? '')).includes(q);
    });
  });

  /** E19: el vacío de búsqueda lleva a Inventario con el formulario de
   *  crear producto y el nombre buscado ya escrito. */
  function irAInventarioCrear() {
    if (!router) return;
    router.push({ name: 'inventario', query: { crear: '1', nombre: busqVenta.value || '', origen: 'ventas' } });
  }

  /**
   * Añade un producto y CIERRA el buscador (petición del usuario 2026-12-01):
   * al seleccionar, agregarCarrito limpia el texto en useUIStore y colapsa
   * el desplegable; aquí se quita el foco del input para que también se
   * cierre el teclado.
   * Los errores de stock se muestran en lenguaje claro.
   * Devuelve false si no se pudo agregar (sin stock o stock máximo).
   */
  async function agregarAlCarrito(p: Producto): Promise<boolean> {
    try {
      ventasStore.agregarCarrito(p);
    } catch (e) {
      const msg = textoError(e);
      toastMsg(
        msg === 'Sin stock'
          ? 'No hay stock de "' + p.nombre + '"'
          : msg === 'Stock máximo'
            ? 'Ya agregaste todo el stock disponible de "' + p.nombre + '"'
            : msg,
        TOAST.BAD
      );
      return false;
    }
    // useUIStore ya limpió busqVenta y puso focusVenta en false; aquí solo se
    // quita el foco del input para que el teclado se cierre también.
    await nextTick();
    buscadorVentaRef.value?.blur();
    return true;
  }

  function agregarPrimero() {
    if (listaVenta.value.length > 0) void agregarAlCarrito(listaVenta.value[0]);
  }

  /** P20: quitar UNA línea ya no pide confirmación (solo «Limpiar
   *  carrito» la pide). Quitar una línea es reversible en un toque
   *  (se vuelve a agregar desde el buscador); vaciar el carrito no. */
  function quitarDelCarrito(i: number) {
    ventasStore.carrito.splice(i, 1);
  }

  /**
   * Vaciar el carrito pide confirmación (MEJORAS 2.3). Sin PIN: no es BD.
   * P1-C: el toast posterior ofrece «Deshacer» (un toque erróneo en OK no
   * se podía revertir). Se guarda una copia del carrito ANTES de limpiar
   * y se restaura tal cual; el watcher de App.vue la vuelve a persistir
   * en localStorage (carritoPro) como cualquier cambio del carrito.
   */
  function limpiarCarritoConfirmado() {
    const nItems = ventasStore.carrito.length;
    if (nItems === 0) return;
    ui.confirmar({
      titulo: 'Limpiar carrito',
      msg: `¿Vaciar el carrito? Se quitarán ${nItems} ${plural(nItems, 'producto')} por un total de ${fmt(ventasStore.totalCarrito)}.`,
      onOk: () => {
        const copia = ventasStore.carrito.map((it) => ({ ...it }));
        ventasStore.limpiarCarrito();
        toastMsg('Carrito vaciado', TOAST.OK, 'Deshacer', () => {
          ventasStore.carrito = copia;
        });
      },
    });
  }

  // ===== ANULACIONES (confirmación + PIN) =====

  return {
    favoritosConStock,
    ventaRapidaAbierta,
    ventaRapidaForm,
    buscadorVentaRef,
    coincidenciasSinStock,
    agregarVentaRapida,
    irAInventarioCrear,
    agregarAlCarrito,
    agregarPrimero,
    quitarDelCarrito,
    limpiarCarritoConfirmado,
  };
}
