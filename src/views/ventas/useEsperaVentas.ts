/**
 * Ventas en espera en VentasView (frente 45): aparcar, lista,
 * recuperar/intercambiar, descartar, etiqueta y la hoja de
 * reconciliación visible al recuperar (stock/precio cambió).
 * El mecanismo vive en stores/ventas/espera.ts y las acciones que
 * mueven el carrito en useVentasStore; aquí solo la superficie.
 */
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { storeToRefs } from 'pinia';
import type { VentaEnEspera } from '../../types';
import { useVentasStore } from '../../stores/useVentasStore';
import { useProductosStore } from '../../stores/useProductosStore';
import { useUIStore } from '../../stores/useUIStore';
import {
  CLAVE_ESPERA,
  cobroDejaSinStockAEspera,
  diferenciaPrecioReconciliada,
  edadEsperaTexto,
  problemasReconciliacion,
  puedeAparcarDesdeCobro,
  totalEspera,
  type LineaReconciliada,
  type OpcionesAparcar,
} from '../../stores/ventas/espera';
import { fmt, fmtCant } from '../../utils/formato';
import { TOAST } from '../../constants';
import { toastMsg } from '../../utils/toast';
import { plural } from '../../utils/texto';
import { mostrarError } from '../../utils/errorClaro';

export function useEsperaVentas() {
  const ventasStore = useVentasStore();
  const productosStore = useProductosStore();
  const ui = useUIStore();
  const { esperas } = storeToRefs(ventasStore);

  const listaEsperaAbierta = ref(false);
  const reconciliacionAbierta = ref(false);
  /** Guarda de doble toque: el segundo toque no duplica ni atraviesa. */
  const procesandoEspera = ref(false);

  // Otra pestaña aparcó/recuperó: el contador se refresca solo.
  function alCambiarStorage(e: StorageEvent) {
    if (e.key === CLAVE_ESPERA || e.key === null) ventasStore.refrescarEsperas();
  }
  onMounted(() => {
    ventasStore.refrescarEsperas();
    window.addEventListener('storage', alCambiarStorage);
  });
  onUnmounted(() => window.removeEventListener('storage', alCambiarStorage));

  function conGuardaDobleToque(fn: () => void) {
    if (procesandoEspera.value) return;
    procesandoEspera.value = true;
    try {
      fn();
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudo completar la acción con la venta en espera' });
    } finally {
      // La acción es síncrona; la guarda se suelta tras el gesto para
      // que el segundo toque del doble tap no caiga en lo de debajo.
      setTimeout(() => {
        procesandoEspera.value = false;
      }, 350);
    }
  }

  // ===== RECONCILIACIÓN DEL CARRITO ACTIVO =====
  const lineasReconciliadas = computed(() => ventasStore.reconciliarCarrito());
  const problemas = computed(() => problemasReconciliacion(lineasReconciliadas.value));
  /** Precio de hoy distinto del pactado (sin diálogo, aviso fijo). */
  const diferenciaPrecio = computed(() => diferenciaPrecioReconciliada(lineasReconciliadas.value));

  watch(problemas, (p) => {
    if (p.length === 0) reconciliacionAbierta.value = false;
  });

  /** Antes de abrir el cobro: si hay algo que decidir, la hoja manda. */
  function revisarAntesDeCobrar(): boolean {
    if (problemas.value.length === 0) return false;
    reconciliacionAbierta.value = true;
    return true;
  }

  function decidirDejar(linea: LineaReconciliada) {
    if (linea.estado !== 'falta-stock' || !(linea.hay && linea.hay > 0)) return;
    linea.item.cant = String(linea.hay);
    toastMsg('De «' + linea.item.nombre + '» quedan ' + fmtCant(linea.hay) + ' en la venta.');
  }

  function decidirQuitar(linea: LineaReconciliada) {
    ventasStore.carrito = ventasStore.carrito.filter((it) => it !== linea.item);
    toastMsg('«' + linea.item.nombre + '» salió de la venta.');
  }

  /** «Usar precio de hoy»: solo líneas con precio cambiado no negociado. */
  function usarPrecioDeHoy() {
    for (const linea of lineasReconciliadas.value) {
      if (linea.estado !== 'precio-cambio' || linea.hoy == null) continue;
      linea.item.precio = String(linea.hoy);
      linea.item.precioNormal = String(linea.hoy);
      delete linea.item.precioCatalogoAlAparcar;
      delete linea.item.precioTocado;
      ventasStore.validarPrecio(linea.item);
    }
    toastMsg('Precio actualizado al de hoy.');
  }

  // ===== APARCAR / RECUPERAR / DESCARTAR =====
  function aparcar(opciones: OpcionesAparcar = {}): VentaEnEspera | null {
    let espera: VentaEnEspera | null = null;
    conGuardaDobleToque(() => {
      espera = ventasStore.ponerEnEspera(opciones);
      if (!espera) return;
      const id = espera.id;
      toastMsg('Venta en espera. Puedes atender al siguiente.', TOAST.OK, 'Deshacer', () => {
        if (ventasStore.carrito.length === 0) ventasStore.recuperarEspera(id);
        else toastMsg('Ya empezaste otra venta: la de espera sigue en «En espera».', TOAST.WARN);
      });
    });
    return espera;
  }

  /**
   * Aparcar desde el modal de cobro: solo sin dinero recibido. Con
   * dinero en la mano se bloquea (sin anticipos en esta versión: el
   * dinero físico sin registro descuadraría el arqueo).
   */
  function aparcarDesdeCobro(
    recibido: number | string,
    totalContado: number,
    opciones: OpcionesAparcar,
    cerrarModal: () => void
  ): boolean {
    if (!puedeAparcarDesdeCobro(recibido, totalContado)) {
      toastMsg(
        'Ya recibiste dinero de esta venta. Cóbrala o devuelve el dinero antes de ponerla en espera.',
        TOAST.WARN
      );
      return false;
    }
    const espera = aparcar(opciones);
    if (espera) cerrarModal();
    return espera !== null;
  }

  function recuperar(id: string): VentaEnEspera | null {
    let recuperada: VentaEnEspera | null = null;
    conGuardaDobleToque(() => {
      const resultado = ventasStore.recuperarEspera(id);
      listaEsperaAbierta.value = false;
      if (!resultado) {
        toastMsg('Esa venta en espera ya no está.', TOAST.WARN);
        return;
      }
      recuperada = resultado.espera;
      if (resultado.intercambio) {
        const salienteId = resultado.intercambio.id;
        toastMsg('Venta recuperada. La otra quedó en espera.', TOAST.OK, 'Deshacer', () => {
          ventasStore.recuperarEspera(salienteId);
          toastMsg('Venta recuperada. La otra quedó en espera.');
        });
      } else {
        toastMsg('Venta recuperada.');
      }
      // Reconciliación visible al recuperar: solo si hay algo que decir.
      if (problemas.value.length > 0) reconciliacionAbierta.value = true;
    });
    return recuperada;
  }

  function descartar(espera: VentaEnEspera) {
    const nombre = espera.etiqueta || espera.clienteNombre;
    ui.confirmar({
      titulo: 'Quitar venta en espera',
      tono: 'bad',
      msg:
        '¿Quitar la venta en espera' +
        (nombre ? ' de ' + nombre : '') +
        ' por ' +
        fmt(totalEspera(espera)) +
        '? No se cobró ni se apartó stock: solo sale de la lista.',
      textoOk: 'Quitarla',
      onOk: () => {
        const quitada = ventasStore.descartarEspera(espera.id);
        if (!quitada) return;
        toastMsg('Venta en espera quitada.', TOAST.OK, 'Deshacer', () => {
          ventasStore.restaurarEspera(quitada);
        });
      },
    });
  }

  async function etiquetar(espera: VentaEnEspera) {
    const valor = await ui.preguntar({
      titulo: '¿De quién es? (opcional)',
      msg: 'Un nombre corto para reconocer esta venta en la lista. Déjalo vacío para quitarlo.',
      placeholder: 'Ej. María',
      value: espera.etiqueta || '',
      modo: 'nombre',
    });
    if (valor === null) return;
    ventasStore.etiquetarEspera(espera.id, valor);
  }

  // ===== TEXTOS DE LA LISTA =====
  function tituloEspera(espera: VentaEnEspera): string {
    return espera.etiqueta || espera.clienteNombre || 'Venta en espera';
  }
  function detalleEspera(espera: VentaEnEspera): string {
    const nLineas = espera.items.length;
    return (
      edadEsperaTexto(espera) + ' · ' + fmt(totalEspera(espera)) + ' · ' + nLineas + ' ' + plural(nLineas, 'producto')
    );
  }
  function resumenEspera(espera: VentaEnEspera): string {
    return espera.items.map((it) => fmtCant(it.cant) + ' × ' + it.nombre).join(' · ');
  }

  /** Aviso suave en el modal de cobro, sin bloquear ni reservar. */
  const avisoEsperaAlCobrar = computed(() =>
    cobroDejaSinStockAEspera(ventasStore.carrito, esperas.value, (id) => productosStore.stock(id))
  );

  return {
    esperas,
    listaEsperaAbierta,
    reconciliacionAbierta,
    procesandoEspera,
    problemas,
    diferenciaPrecio,
    avisoEsperaAlCobrar,
    revisarAntesDeCobrar,
    decidirDejar,
    decidirQuitar,
    usarPrecioDeHoy,
    aparcar,
    aparcarDesdeCobro,
    recuperar,
    descartar,
    etiquetar,
    tituloEspera,
    detalleEspera,
    resumenEspera,
  };
}
