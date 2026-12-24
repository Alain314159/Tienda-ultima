/**
 * Carrito, venta rápida y favoritos de VentasView (oleada 4:
 * extraído de la vista, sin cambio de comportamiento). El buscador se
 * cierra al seleccionar un producto, como pidió Alain.
 */
import { ref, computed, nextTick, watch } from 'vue';
import { mensajeErrorClaro, mostrarError } from '../../utils/errorClaro';
import { useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import { fmt } from '../../utils/formato';
import type { Producto, Venta } from '../../types';
import { etiquetaMetodoPago, metodoPagoDeVenta } from '../../types';
import { useVentasStore } from '../../stores/useVentasStore';
import { useProductosStore } from '../../stores/useProductosStore';
import { useLotesStore } from '../../stores/useLotesStore';
import { useFiadosStore } from '../../stores/useFiadosStore';
import { useUIStore } from '../../stores/useUIStore';
import { TOAST } from '../../constants';
import { toastMsg } from '../../utils/toast';
import { plural } from '../../utils/texto';
import { sugerenciasErrata } from '../../utils/buscarProductos';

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
  /** Favoritos agotados (Z01-52): se enseñan como agotados en la
   * misma fila; antes desaparecían sin decirlo y parecía que la
   * estrella se había perdido. Tocarlos lleva a registrar compra. */
  const favoritosAgotados = computed(() => productosStore.productosFavoritos.filter((p) => !(stock(p.id) > 0)));
  /** Más vendidos con stock (Z01-55): el store ya lo calculaba y
   * ninguna vista lo pintaba. Fuera los favoritos ya en la fila ★
   * para no repetir el mismo botón dos veces. */
  const masVendidosVenta = computed(() => {
    const enFavoritos = new Set(favoritosConStock.value.map((p) => p.id));
    return ventasStore.masVendidos.filter((mv) => !enFavoritos.has(mv.producto.id)).slice(0, 8);
  });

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
   * Agotados que coinciden con la búsqueda (frente 14): salen de la
   * misma llamada que da los vendibles (`busquedaVenta`), ya no hay
   * una segunda pasada que re-pliegue el catálogo por pulsación.
   * `coincidenciasSinStock` se conserva como nombre para la vista.
   */
  const busquedaVenta = computed(() => ventasStore.busquedaVenta);
  const coincidenciasSinStock = computed(() => busquedaVenta.value.agotados);

  /** Enter ambiguo (frente 14): aviso en pantalla y fila resaltada. */
  const avisoEnterAmbiguo = ref(false);
  const resaltadoEnterId = ref('');
  watch(busqVenta, () => {
    avisoEnterAmbiguo.value = false;
    resaltadoEnterId.value = '';
  });
  /** Las 5 filas que se pintan (superficie ventas); el resto, «Y N más»
   *  con el total real de la búsqueda mecánica, no el cortado. */
  const sinStockMostrados = computed(() => coincidenciasSinStock.value.slice(0, 5));
  const sinStockRestantes = computed(() =>
    Math.max(0, busquedaVenta.value.totalAgotados - sinStockMostrados.value.length)
  );
  /** Errata sin red (Z01-01): sin coincidencias ni agotados, hasta 3
   * parecidos por distancia de edición. Tocar uno solo rellena la
   * búsqueda con su nombre; nunca añade al carrito a ciegas. */
  const sugerenciasErrataVenta = computed(() => {
    if (!busqVenta.value.trim() || listaVenta.value.length || coincidenciasSinStock.value.length) return [];
    return sugerenciasErrata(productosStore.indiceBusqueda, busqVenta.value);
  });
  function usarSugerenciaErrata(p: Producto) {
    busqVenta.value = p.nombre || '';
    buscadorVentaRef.value?.focus();
  }

  /**
   * «Registrar compra» de un agotado (frente 14): ruta ya existente,
   * Compras preselecciona por `?producto=` y al guardar vuelve a
   * Ventas con el producto en el carrito (`?volver=ventas`). El
   * carrito y el texto buscado se conservan porque viven en stores.
   */
  function registrarCompraAgotado(p: Producto) {
    if (!router) return;
    router.push({ name: 'compras', query: { producto: p.id, volver: 'ventas' } });
  }
  /** Nombre de la superficie ventas para la misma acción. */
  const registrarCompraSinStock = registrarCompraAgotado;

  /**
   * E19: el vacío de búsqueda lleva a Inventario con el formulario de
   * crear producto y el nombre buscado ya escrito. Si lo buscado ya
   * existe exacto y está agotado, crear sería un duplicado: esa vía
   * queda cerrada y se ofrece registrar su compra para reponerlo.
   */
  function irAInventarioCrear() {
    if (!router) return;
    const exactoAgotado = busquedaVenta.value.exactoAgotado;
    if (exactoAgotado) {
      registrarCompraAgotado(exactoAgotado);
      return;
    }
    if (busquedaVenta.value.exactoExistente) return;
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
      // mensajeErrorClaro (sin el punto que añade textoError): los
      // códigos internos «Sin stock»/«Stock máximo» se comparan tal cual
      // y el resto ya sale claro por el contrato.
      const msg = mensajeErrorClaro(e);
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

  /**
   * Enter (frente 14): añade solo si hay ganador claro (único,
   * exacto único o nivel estrictamente mejor). En empate no añade
   * a ciegas: resalta la primera fila y avisa; un toque añade.
   * Sin texto tampoco añade (antes metía el primero creado).
   * Si lo exacto buscado está agotado (P1-1), Enter avisa «está
   * agotado» y nunca mete otro producto en su lugar.
   */
  function agregarPrimero() {
    const busqueda = busquedaVenta.value;
    const ganadorId = busqueda.ganadorEnterId;
    if (ganadorId) {
      const ganador = listaVenta.value.find((p) => p.id === ganadorId);
      if (ganador) void agregarAlCarrito(ganador);
      return;
    }
    if (busqueda.enterBloqueadoPorAgotado && busqueda.exactoAgotado) {
      toastMsg('«' + busqueda.exactoAgotado.nombre + '» está agotado', TOAST.WARN);
      return;
    }
    const primero = listaVenta.value[0];
    if (busqVenta.value.trim() && listaVenta.value.length > 1 && primero) {
      avisoEnterAmbiguo.value = true;
      resaltadoEnterId.value = primero.id;
    }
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
      tono: 'bad',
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

  // ===== REPETIR UNA VENTA DEL HISTORIAL (oleada repetir) =====
  let repitiendoVenta = false;

  /**
   * Repetir: precarga el carrito (editable) con los productos de una
   * venta del historial, a precio actual. Nada se carga en silencio:
   * si cambió un precio, falta stock, algo no entra, la original fue
   * fiada o ya hay un carrito en curso, primero se enseña el aviso
   * completo y se pide confirmación. El cliente y el método de pago
   * nunca se heredan: el cobro nuevo parte de efectivo sin cliente
   * y se eligen de nuevo al cobrar. Reemplazar el carrito en curso
   * deja Deshacer en el aviso posterior.
   */
  async function repetirVenta(venta: Venta) {
    if (venta.anulada || repitiendoVenta) return;
    repitiendoVenta = true;
    try {
      // Precio actual y stock salen del catálogo y los lotes: sin
      // cargarlos, el plan diría «sin stock» contra datos vacíos.
      try {
        await Promise.all([productosStore.asegurarProductos(), useLotesStore().asegurarLotes()]);
      } catch (e) {
        mostrarError(e, { contexto: 'No se pudo preparar la repetición de la venta' });
        return;
      }
      const plan = ventasStore.prepararRepeticionVenta(venta);
      const avisos = [...plan.avisos];
      const metodo = metodoPagoDeVenta(venta);
      if (metodo === 'fiado') {
        // El nombre del cliente vive en el fiado enlazado, no en la
        // venta. Si no se puede leer, el aviso va sin nombre: no se
        // bloquea la repetición por no poder nombrarlo.
        let cliente = '';
        try {
          const fiadosStore = useFiadosStore();
          await fiadosStore.asegurarFiados();
          cliente = fiadosStore.fiadoDeVenta(venta.id)?.cliente || '';
        } catch (e) {
          console.warn('repetir venta: no se pudo leer el fiado original', e);
        }
        avisos.push(
          'La venta original fue fiada' +
            (cliente ? ' a ' + cliente : '') +
            '. El cliente y el método de pago no se copiarán: al cobrar eliges de nuevo cómo se paga y, si es fiado, a quién.'
        );
      } else if (metodo !== 'efectivo') {
        avisos.push(
          'La venta original se pagó por ' +
            etiquetaMetodoPago(metodo).toLowerCase() +
            '; ese método ya no se ofrece. Al cobrar eliges efectivo o fiado.'
        );
      }

      if (plan.lineas.length === 0) {
        ui.confirmar({
          titulo: 'No se puede repetir esta venta',
          tono: 'warn',
          textoOk: 'Entendido',
          msg:
            (avisos.length ? avisos.join('\n') : 'La venta no tiene productos que se puedan cargar.') +
            '\n\nEl carrito actual no se modificó.',
          onOk: () => {},
        });
        return;
      }

      const aplicar = () => {
        const copiaPrevia = ventasStore.carrito.map((it) => ({ ...it }));
        ventasStore.aplicarRepeticionVenta(plan);
        if (typeof window !== 'undefined') window.scrollTo(0, 0);
        const texto = 'Venta cargada en el carrito. Revisa cantidades y precios antes de cobrar.';
        if (copiaPrevia.length === 0) {
          toastMsg(texto, TOAST.OK);
          return;
        }
        const cargado = JSON.stringify(ventasStore.carrito);
        toastMsg(texto, TOAST.OK, 'Deshacer', () => {
          // Solo si el carrito sigue siendo el recién cargado: si ya
          // se editó, deshacer pisaría ese trabajo en silencio.
          if (JSON.stringify(ventasStore.carrito) === cargado) {
            ventasStore.carrito = copiaPrevia;
          } else {
            toastMsg('El carrito ya cambió: no se restauró el anterior.', TOAST.WARN);
          }
        });
      };

      const enCurso = ventasStore.carrito.length;
      if (avisos.length === 0 && enCurso === 0) {
        aplicar();
        return;
      }
      const partes = [
        'Se cargará en el carrito una venta nueva con ' +
          plan.lineas.length +
          ' ' +
          plural(plan.lineas.length, 'producto') +
          ' por ' +
          fmt(plan.total) +
          ' a precios actuales. Podrás cambiar cantidades y precios antes de cobrar.',
      ];
      if (avisos.length) partes.push(avisos.map((a) => '• ' + a).join('\n'));
      if (enCurso > 0) {
        partes.push(
          'Ya hay un carrito en curso (' +
            enCurso +
            ' ' +
            plural(enCurso, 'producto') +
            ' por ' +
            fmt(ventasStore.totalCarrito) +
            '). Si continúas, se reemplazará por esta venta. Podrás deshacerlo desde el aviso posterior.'
        );
      }
      ui.confirmar({
        titulo: 'Repetir venta',
        tono: 'warn',
        textoOk: enCurso > 0 ? 'Reemplazar carrito' : 'Cargar en el carrito',
        msg: partes.join('\n\n'),
        onOk: aplicar,
      });
    } finally {
      repitiendoVenta = false;
    }
  }

  return {
    favoritosConStock,
    favoritosAgotados,
    masVendidosVenta,
    sugerenciasErrataVenta,
    usarSugerenciaErrata,
    ventaRapidaAbierta,
    ventaRapidaForm,
    buscadorVentaRef,
    coincidenciasSinStock,
    sinStockMostrados,
    sinStockRestantes,
    registrarCompraSinStock,
    busquedaVenta,
    avisoEnterAmbiguo,
    resaltadoEnterId,
    registrarCompraAgotado,
    agregarVentaRapida,
    irAInventarioCrear,
    agregarAlCarrito,
    agregarPrimero,
    quitarDelCarrito,
    limpiarCarritoConfirmado,
    repetirVenta,
  };
}
