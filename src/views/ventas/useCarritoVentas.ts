/**
 * Carrito, venta rápida, favoritos y escáner de VentasView (oleada 4:
 * extraído de la vista, sin cambio de comportamiento). El buscador se
 * cierra al seleccionar un producto, como pidió Alain.
 */
import { ref, computed, nextTick, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import { fmt } from '../../utils/formato';
import type { Producto } from '../../types';
import { useVentasStore } from '../../stores/useVentasStore';
import { useProductosStore } from '../../stores/useProductosStore';
import { useUIStore } from '../../stores/useUIStore';
import { useEscanerCodigo } from '../../composables/useEscanerCodigo';
import { useDialogoLocal } from '../../composables/useDialogoLocal';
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
  const { stock, buscarPorCodigo } = productosStore;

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
      toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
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
      const msg = e instanceof Error ? e.message : String(e);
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

  // ===== ESCÁNER DE CÓDIGO DE BARRAS =====
  // Solo existe si el ajuste está activado (el botón lleva el mismo
  // v-if): con el ajuste apagado ni el botón ni la cámara aparecen.
  // El lector sigue corriendo tras cada lectura válida para escanear el
  // siguiente producto sin tocar nada; un código desconocido NO cierra
  // la venta: se avisa en el modal y se ofrece seguir escaneando.
  const escanerAbierto = ref(false);
  const videoEscaner = ref<HTMLVideoElement | null>(null);
  const errorEscaner = ref('');
  const mensajeEscaner = ref('');
  /** Último código agregado y cuándo: la misma etiqueta en pantalla se
   * vuelve a leer al reabrir la cámara y sumaría una unidad de más. */
  let ultimoCodigo = '';
  let ultimoCodigoEn = 0;

  const escaner = useEscanerCodigo({
    video: videoEscaner,
    estaEscaneando: () => escanerAbierto.value && !mensajeEscaner.value && !errorEscaner.value,
    alDetectar: (codigo) => void alCodigoEscaneado(codigo),
    alFalloCamara: (msg) => {
      errorEscaner.value = msg;
    },
  });

  async function abrirEscaner() {
    errorEscaner.value = '';
    mensajeEscaner.value = '';
    escanerAbierto.value = true;
    // El <video> se monta al abrir el modal: esperar al DOM antes de
    // pedir la cámara (si no, el lector no tiene dónde mostrarla).
    await nextTick();
    await escaner.abrirEscaner();
  }

  function cerrarEscaner() {
    escaner.detenerEscaner();
    escanerAbierto.value = false;
    errorEscaner.value = '';
    mensajeEscaner.value = '';
  }

  /** R3 P1: reka-ui cierra con Escape/click fuera -> mismo camino que Cerrar (para la cámara). */
  function onOpenChangeEscaner(open: boolean) {
    if (!open) cerrarEscaner();
  }

  async function reintentarEscaner() {
    mensajeEscaner.value = '';
    await nextTick();
    await escaner.abrirEscaner();
  }

  async function alCodigoEscaneado(codigo: string) {
    // Misma etiqueta en pantalla (relectura al reabrir la cámara): no
    // sumar otra unidad; el lector ya se reabrió abajo.
    if (codigo === ultimoCodigo && Date.now() - ultimoCodigoEn < 2000) {
      await escaner.abrirEscaner();
      return;
    }
    const p = buscarPorCodigo(codigo);
    if (!p) {
      // Código desconocido: avisar claro y NO romper la venta. El modal
      // queda abierto con el mensaje y «Seguir escaneando» para reintentar.
      mensajeEscaner.value =
        'No hay ningún producto con el código ' + codigo + '. Créalo en Inventario o búscalo por nombre.';
      toastMsg(mensajeEscaner.value, TOAST.BAD);
      return;
    }
    ultimoCodigo = codigo;
    ultimoCodigoEn = Date.now();
    if (await agregarAlCarrito(p)) toastMsg('Agregado al carrito: ' + p.nombre);
    // Seguir escaneando el siguiente producto sin tocar nada.
    await escaner.abrirEscaner();
  }

  // Salir de Ventas con la cámara abierta la dejaría encendida.
  onUnmounted(() => escaner.detenerEscaner());

  // Botón atrás de Android (oleada 2, punto 9): atrás cierra el escáner
  // (y para la cámara) antes de navegar o minimizar.
  useDialogoLocal('escaner-ventas', escanerAbierto, cerrarEscaner);

  // ===== ANULACIONES (confirmación + PIN) =====

  return {
    favoritosConStock,
    ventaRapidaAbierta,
    ventaRapidaForm,
    buscadorVentaRef,
    coincidenciasSinStock,
    escanerAbierto,
    videoEscaner,
    errorEscaner,
    mensajeEscaner,
    agregarVentaRapida,
    irAInventarioCrear,
    agregarAlCarrito,
    agregarPrimero,
    quitarDelCarrito,
    limpiarCarritoConfirmado,
    abrirEscaner,
    cerrarEscaner,
    onOpenChangeEscaner,
    reintentarEscaner,
    alCodigoEscaneado,
  };
}
