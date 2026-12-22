/**
 * Formulario de producto de InventarioView (oleada 4: extraído de la
 * vista, sin cambio de comportamiento). El producto nace SIN stock
 * ni coste obligatorio, por orden de Alain.
 */
import { ref, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import { useConfigStore } from '../../stores/useConfigStore';
import { useUIStore } from '../../stores/useUIStore';

export function useFormularioProducto() {
  const configStore = useConfigStore();
  const ui = useUIStore();
  const { busqProd } = storeToRefs(ui);
  let router: ReturnType<typeof useRouter> | null = null;
  try {
    router = useRouter();
  } catch {
    router = null;
  }

  // ===== FORMULARIO DE PRODUCTO (antes en ProductosView) =====
  const formVisible = ref(false);
  // Oleada 2: de dónde se venía al crear (Ventas/Compras) para ofrecer
  // volver tras guardar; lo pone la apertura profunda ?crear=1&origen=…
  const origenCreacion = ref<'' | 'ventas' | 'compras'>('');
  const prodForm = ref<{
    editId: string;
    nombre: string;
    precio: string;
    stockMin: string;
    unidad: string;
    nota: string;
    codigo: string;
    porPeso: boolean;
    favorito: boolean;
  }>({
    editId: '',
    nombre: '',
    precio: '',
    stockMin: '5',
    unidad: '',
    nota: '',
    codigo: '',
    porPeso: false,
    favorito: false,
  });

  function resetProd() {
    prodForm.value = {
      editId: '',
      nombre: '',
      precio: '',
      stockMin: String(configStore.cfg.stockMinDefault ?? 5),
      unidad: '',
      nota: '',
      codigo: '',
      porPeso: false,
      favorito: false,
    };
  }

  // Foto del formulario al abrirlo: si al cerrar (atrás/Cancelar/Escape)
  // difiere, hay algo tecleado y se pide confirmación antes de perderlo.
  const formInicial = ref('');
  function marcarFormInicial() {
    formInicial.value = JSON.stringify(prodForm.value);
  }

  function abrirCrearProducto() {
    // Alta normal (o desde la búsqueda de Inventario): sin origen. La
    // apertura profunda desde Ventas/Compras pone el suyo DESPUÉS de
    // llamar aquí; sin este reset, cancelar un alta venida de Compras
    // dejaba el origen puesto y el siguiente alta normal saltaba sola
    // a Compras al guardar (2026-12-22).
    origenCreacion.value = '';
    resetProd();
    marcarFormInicial();
    formVisible.value = true;
  }

  /**
   * Crear desde la búsqueda sin resultados (W5, 2026-12-09, igual que
   * E19 en Ventas): abre el formulario con el nombre buscado ya escrito.
   * NO pide stock ni coste: el producto nace sin stock, por orden de
   * Alain, y se le da stock y coste en Compras.
   */
  function crearDesdeBusqueda() {
    abrirCrearProducto();
    const nombre = busqProd.value.trim();
    if (nombre) prodForm.value.nombre = nombre.slice(0, 120);
  }

  // E19: apertura profunda (?crear=1&nombre=…) desde el estado vacío de
  // búsqueda de Ventas o Compras: abre el formulario de crear producto
  // con el nombre ya escrito. En un onMounted aparte (tras prodForm):
  // el de arriba corre antes de que el formulario exista. Sin router
  // (tests que montan la vista suelta) no hay auto-apertura, como en
  // CajaView (?abrir=).
  onMounted(() => {
    try {
      const q = useRoute().query;
      if (q.crear) {
        abrirCrearProducto();
        const nombre = String(q.nombre || '').trim();
        if (nombre) prodForm.value.nombre = nombre.slice(0, 120);
        marcarFormInicial();
        // Oleada 2: de dónde se venía (Ventas/Compras, búsqueda sin
        // resultados) para ofrecer volver tras guardar.
        origenCreacion.value = q.origen === 'ventas' || q.origen === 'compras' ? q.origen : '';
        // La query ya se consumió: limpiarla evita que el formulario se
        // reabra si se vuelve a entrar por el historial del navegador.
        try {
          void router?.replace({ name: 'inventario', query: {} });
        } catch {
          // Sin router: nada que limpiar.
        }
      }
    } catch {
      // Sin router (tests): sin auto-apertura.
    }
  });

  return {
    formVisible,
    origenCreacion,
    prodForm,
    formInicial,
    resetProd,
    marcarFormInicial,
    abrirCrearProducto,
    crearDesdeBusqueda,
  };
}
