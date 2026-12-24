/**
 * Composable de cobro de venta: modal de cobro con conteo de billetes
 * y proceso transaccional de la venta (FIFO + lotes).
 * Instanciado por VentasView.
 */
import { ref, reactive, watch, nextTick } from 'vue';
import { n, m, nDinero, parsearNumeroTexto } from '../utils/numero';
import { normalizarCantidadVenta } from '../utils/cantidadVenta';
import { EPSILON_DINERO } from '../utils/dinero';
import { fmt } from '../utils/formato';
import { mensajeErrorClaro } from '../utils/errorClaro';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { db, seguimiento } from '../db';
import { firmaVenta } from '../services/modoEmpleado';
import { empleadoParaFirmar } from '../stores/empleadosDormidos';
import { aplicarLotesEnBD, calcFIFO, simularLotes, consumirSimulado } from '../services/fifo';
import { TOAST, VENTANA_DESHACER_COBRO_MS } from '../constants';
import { toastMsg } from '../utils/toast';
import { conWatchdogVerificado, type OpcionesWatchdogVerificado } from '../utils/watchdog';
import type { ItemCarrito, MetodoPagoVenta } from '../types';
import { precioConDescuento, diferenciaCobroDeVenta, saldoPendienteDe } from '../types';
import { useUIStore } from '../stores/useUIStore';
import { useVentasStore } from '../stores/useVentasStore';
import { useLotesStore } from '../stores/useLotesStore';
import { useClientesStore, superaLimiteCredito, resolverClienteFusionado } from '../stores/useClientesStore';
import { useFiadosStore } from '../stores/useFiadosStore';
import { claveNombreCliente, claveNombreExactaCliente, normalizarNombreCliente } from '../utils/clienteNombre';
import { useRecibo } from './useRecibo';
import { recargarStores, recargarStoresRefs } from '../stores/recarga';
import { cargaInicioFallida } from '../stores/cargaInicio';
import { useNotificacionesStore } from '../stores/useNotificacionesStore';
import { nuevoFiado } from '../stores/useFiadosStore';
import { DENOMINACIONES } from '../utils/billetes';
import { hoyLocal } from '../utils/fecha';
import { Log } from '../services/logger';
import {
  CLAVE_VENTA_EN_CURSO,
  huellaCarrito,
  leerIntencion,
  guardarIntencion,
  limpiarIntencion,
  idMovInicialDeVenta,
} from '../services/diarioIntencion';

// La clave y la huella viven en el diario de intención (tanda 4): el
// cobro fue el patrón original y compra/abono/gasto/arqueo/retiro lo
// generalizan desde ahí. Se re-exportan para no romper importadores.
export { CLAVE_VENTA_EN_CURSO, huellaCarrito };
import { CLAVE_CARRITO } from '../stores/ventas/carrito';

// P1-C: monedas de 1 y 5 (antes empezaba en 10). El campo «Dinero
// recibido» sigue siendo el campo libre: cualquier monto no tiene que
// venir de la calculadora.
// La calculadora NO se activa por defecto (cfg.calcBilletesActiva
// sigue en false): al activarla aparece el botón «Mostrar calculadora
// de billetes» en un modal que ya va justo de alto y empuja «Confirmar
// Pago» más abajo; sigue siendo opt-in en Ajustes → Ventas.
// Las denominaciones viven en utils/billetes.ts: la misma lista la usa
// el conteo por denominación del arqueo (#9, mercado 2).

/**
 * Venta en curso (idempotencia del cobro, P0-2+3; diario de intención
 * en la tanda 4): el id de la venta que se está procesando se
 * persiste en localStorage ANTES de tocar la BD, con la huella del
 * carrito. Si el cobro falla tras el timeout y el usuario reintenta,
 * se reutiliza el MISMO id y antes de procesar se comprueba si esa
 * venta ya quedó guardada: así un reintento nunca crea una segunda
 * venta. Se limpia al confirmar éxito o al confirmar que ya estaba
 * guardada; en fracaso definitivo se CONSERVA para que el reintento
 * reutilice el id, y si hay apagón la reconciliación de arranque la
 * resuelve (ver services/diarioIntencion).
 */

/**
 * Decisión al deshacer un cobro parcial «fiar lo que falta» (P2-5).
 * El deshacer es secuencial (corregir el abono inicial a 0 y luego
 * anular la venta): si la anulación falla tras corregir, el reintento
 * tiene que poder terminar en vez de bloquearse con «ya hay abonos
 * posteriores» cuando ya no queda ningún abono vivo.
 * - 'corregir-inicial': el inicial es el único abono vivo.
 * - 'ya-corregido': el inicial ya está en 0/anulado y no hay vivos:
 *   reintento, saltar la corrección y anular.
 * - 'bloqueado': hay abonos vivos que no son (solo) el inicial.
 */
export function decisionDeshacerParcial(
  fiado: { abonos?: { movId?: string | null; monto?: number; anulado?: boolean }[] } | null | undefined,
  movIdInicial: string
): 'corregir-inicial' | 'ya-corregido' | 'bloqueado' {
  if (!fiado) return 'bloqueado';
  const abonos = fiado.abonos || [];
  const vivos = abonos.filter((a) => !a.anulado && n(a.monto) > 0);
  if (vivos.length === 1 && vivos[0]?.movId === movIdInicial) return 'corregir-inicial';
  if (vivos.length === 0 && abonos.some((a) => a.movId === movIdInicial)) return 'ya-corregido';
  return 'bloqueado';
}

export function useCobro() {
  const ui = useUIStore();
  const ventasStore = useVentasStore();
  const lotesStore = useLotesStore();
  const notificaciones = useNotificacionesStore();
  const recibo = useRecibo();

  // `recibido` es la fuente de verdad del dinero que entregó el cliente
  // (MEJORAS 2.2): campo siempre visible en el modal, no solo cuando la
  // calculadora está abierta. La calculadora, cuando se usa, lo rellena
  // con el total contado; `falta`/`sobra` siempre se calculan contra él.
  const cobroModal = reactive({
    total: 0,
    calcAbierta: false,
    billetes: {} as Record<number, number | string>,
    recibido: '',
    totalContado: 0,
    falta: 0,
    sobra: 0,
    /** Método de pago elegido en el modal (efectivo por defecto). */
    metodoPago: 'efectivo' as MetodoPagoVenta,
    /** Cliente del fiado: id del directorio (obligatorio si el método
     * es fiado) y nombre normalizado para mostrar. Ya NO se escribe el
     * nombre a mano en texto libre: se elige de la lista de deudores o
     * se crea un deudor nuevo. */
    clienteId: '',
    clienteNombre: '',
    /**
     * Deudor nuevo escrito en el buscador: NO se crea al teclear ni al
     * confirmar en la vista; nace dentro de la transacción de la venta
     * (o se resuelve al existente por clave plegada). Así abandonar el
     * modal o cancelar el límite no deja clientes huérfanos.
     */
    clienteNuevoNombre: '',
    fechaVencimiento: '',
    /**
     * «Fiar los $X que faltan» (frente 46): pagó una parte en efectivo
     * y fía solo la falta. La falta se RECALCULA al confirmar contra
     * el total vivo; si ya cubre, es venta en efectivo con vuelto.
     */
    fiarLoQueFalta: false,
    /** Chip de «con cuánto paga» activo (oleada 1, ventas 3):
     * 'exacto', el monto del chip, o null si se tecleó a mano. */
    chipRecibido: null as 'exacto' | number | null,
  });
  const denominaciones = DENOMINACIONES;
  const procesandoVenta = ref(false);
  // Sesión de cobro (frente dinero 2026-12-23): cada apertura del
  // modal es una sesión. Un cobro que termina tarde solo cierra el
  // modal y ofrece recibo/deshacer si sigue siendo SU sesión; si ya
  // se abrió el cobro de la venta siguiente, no lo toca.
  let sesionCobro = 0;

  // P1-C: avisar a useUIStore si el cobro tiene algo tecleado (recibido
  // escrito a mano o conteo de billetes), para que el botón atrás de
  // Android y Cancelar pidan confirmación antes de descartarlo. Al
  // cerrar el cobro se resetea (el próximo cobro empieza vacío).
  watch(
    () => [cobroModal.recibido, cobroModal.totalContado],
    () => {
      ui.cobroConDatos = cobroModal.recibido.trim() !== '' || cobroModal.totalContado > 0;
    }
  );
  // Total vivo en la hoja de cobro (oleada 1, #5): si el carrito
  // cambia con el cobro abierto (cantidad topada, otra pestaña), el
  // total y falta/sobra se recalculan del carrito, nunca queda el
  // total viejo de cuando se abrió.
  watch(
    () => ventasStore.totalCarrito,
    (total) => {
      if (!ui.cobroAbierto) return;
      cobroModal.total = total;
      actualizarRecibido();
    }
  );
  /** A-E3: elemento que tenia el foco al abrir el cobro (el boton
   *  Cobrar): al cerrar se le devuelve el foco, para no dejarlo en el
   *  body. Se guarda al entrar a iniciarCobro (antes de que un posible
   *  dialogo de confirmacion por venta con perdida tome el foco). */
  let disparadorCobro: HTMLElement | null = null;
  watch(
    () => ui.cobroAbierto,
    (abierto) => {
      if (!abierto) {
        ui.cobroConDatos = false;
        const el = disparadorCobro;
        disparadorCobro = null;
        // Sin retorno si otro dialogo tomo el relevo (recibo tras la
        // venta, confirmacion o prompt): su propia gestion de foco manda.
        if (el && el.isConnected && !ui.reciboAbierto && !ui.confirm.activo && !ui.prompt.activo) {
          void nextTick(() => {
            if (!ui.reciboAbierto && !ui.confirm.activo && !ui.prompt.activo && el.isConnected) el.focus();
          });
        }
      }
    }
  );

  function iniciarCobro() {
    // H-E2 (lote r3): sin la carga de inicio, precios/stock en memoria
    // serían ceros o parciales y el cobro vendería contra datos vacíos.
    // Se bloquea hasta que la carga tenga éxito (banner con Reintentar).
    if (cargaInicioFallida()) {
      toastMsg(
        'No se pudieron cargar los datos: reintenta la carga desde el aviso de arriba antes de cobrar.',
        TOAST.BAD
      );
      return;
    }
    disparadorCobro = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Cantidad canónica (fracción solo por peso/venta rápida): el
    // modal no se abre con una cantidad que el cobro va a rechazar.
    for (const it of ventasStore.carrito) {
      const r = normalizarCantidadVenta(it.cant, !!it.ventaRapida || ventasStore.esPorPeso(it.productoId));
      if (!r.ok) {
        return toastMsg(
          r.codigo === 'entera'
            ? '«' + it.nombre + '» se vende por unidades enteras: corrige la cantidad antes de cobrar.'
            : 'La cantidad de «' + it.nombre + '» no es válida: debe ser mayor que 0.',
          TOAST.BAD
        );
      }
    }

    // Detectar ventas con perdida
    const conPerdida: { nombre: string; ingreso: number; costo: number; perdida: number }[] = [];
    // FIFO secuencial entre líneas del mismo producto (oleada 1):
    // cada línea consume la copia simulada que dejó la anterior.
    const lotesSimulados = simularLotes(lotesStore.lotes);
    for (const it of ventasStore.carrito) {
      // P12: la pérdida se mide contra lo que paga el cliente (precio
      // con descuento), no contra el catálogo.
      const precioCobrado = precioConDescuento(it.precio, it.descuento);
      // Venta rápida: sin FIFO — el costo es el escrito a mano.
      if (it.ventaRapida) {
        const ingreso = precioCobrado * n(it.cant);
        const costo = nDinero(it.costo || 0) * n(it.cant);
        if (ingreso < costo - EPSILON_DINERO) {
          conPerdida.push({ nombre: it.nombre, ingreso, costo, perdida: costo - ingreso });
        }
        continue;
      }
      const f = calcFIFO(it.productoId, n(it.cant), lotesSimulados);
      if (f.error) continue;
      consumirSimulado(lotesSimulados, f.lotesUsados);
      const ingreso = precioCobrado * n(it.cant);
      if (ingreso < f.costoTotal - EPSILON_DINERO) {
        conPerdida.push({ nombre: it.nombre, ingreso, costo: f.costoTotal, perdida: f.costoTotal - ingreso });
      }
    }

    const abrirCobro = () => {
      sesionCobro += 1;
      cobroModal.total = ventasStore.totalCarrito;
      cobroModal.calcAbierta = false;
      cobroModal.billetes = {};
      cobroModal.recibido = '';
      cobroModal.totalContado = 0;
      cobroModal.falta = 0;
      cobroModal.sobra = 0;
      cobroModal.metodoPago = 'efectivo';
      cobroModal.clienteId = '';
      cobroModal.clienteNombre = '';
      cobroModal.clienteNuevoNombre = '';
      cobroModal.fechaVencimiento = '';
      cobroModal.fiarLoQueFalta = false;
      cobroModal.chipRecibido = null;
      ui.cobroAbierto = true;
    };

    if (conPerdida.length > 0) {
      const totalPerdida = m(conPerdida.reduce((s, x) => s + x.perdida, 0));
      const lista = conPerdida.map((x) => '• ' + x.nombre + ': pierdes ' + fmt(x.perdida)).join('\n');
      ui.confirmar({
        titulo: '⚠ Venta con perdida',
        tono: 'warn',
        msg:
          conPerdida.length +
          ' producto(s) se venden por debajo del costo. Perdida total: ' +
          fmt(totalPerdida) +
          '.\n\n' +
          lista +
          '\n\n¿Continuar?',
        onOk: abrirCobro,
      });
      return;
    }
    abrirCobro();
  }

  /** Recalcula falta/sobra contra el total a partir del dinero recibido. */
  function actualizarRecibido() {
    const recibido = nDinero(cobroModal.recibido);
    // Vacío/0 = pago exacto (misma semántica que confirmarPago): no
    // hay «falta» que mostrar, aunque el campo se haya tecleado antes.
    if (!(recibido > 0)) {
      cobroModal.falta = 0;
      cobroModal.sobra = 0;
      return;
    }
    const diff = m(recibido - cobroModal.total);
    cobroModal.falta = diff < 0 ? Math.abs(diff) : 0;
    cobroModal.sobra = diff > 0 ? diff : 0;
  }

  /** Tecleo manual en «recibido»: desmarca cualquier chip activo. */
  function teclearRecibido() {
    cobroModal.chipRecibido = null;
    actualizarRecibido();
  }

  /**
   * Chip de «con cuánto paga» (oleada 1, ventas 3): rellena el
   * recibido y muestra el vuelto en vivo; NUNCA autoconfirma.
   * Tocar el chip activo otra vez lo desmarca y vuelve a vacío
   * (= exacto). «Exacto» deja el campo vacío: vacío ya es exacto y
   * no nace un «recibido = total» ambiguo que se guardaría.
   */
  function elegirChipRecibido(chip: 'exacto' | number) {
    if (cobroModal.chipRecibido === chip) {
      cobroModal.chipRecibido = null;
      cobroModal.recibido = '';
    } else {
      cobroModal.chipRecibido = chip;
      cobroModal.recibido = chip === 'exacto' ? '' : String(chip);
    }
    actualizarRecibido();
  }

  function calcBilletes() {
    const contado = denominaciones.reduce((s, d) => s + d * (n(cobroModal.billetes[d]) || 0), 0);
    cobroModal.totalContado = m(contado);
    // El conteo alimenta el campo de recibido: es el mismo dinero.
    cobroModal.recibido = String(contado);
    cobroModal.chipRecibido = null;
    actualizarRecibido();
  }

  /** Atajo (MEJORAS 2.5): suma un billete/moneda de la denominación. */
  function sumarBillete(d: number) {
    cobroModal.billetes[d] = n(cobroModal.billetes[d]) + 1;
    calcBilletes();
  }

  /** Atajo: pago exacto = campo vacío (oleada 1: exacto no se guarda). */
  function montoExacto() {
    elegirChipRecibido('exacto');
    if (cobroModal.chipRecibido === null) {
      // Ya estaba en Exacto y el re-toque lo desmarcó: este atajo
      // siempre deja exacto, no alterna.
      cobroModal.chipRecibido = 'exacto';
      cobroModal.recibido = '';
      actualizarRecibido();
    }
  }

  /**
   * Cambiar de método a mano: elegir «Fiado» en la pestaña es fiar el
   * total (el recibido tecleado se limpia para no fiar una parte sin
   * decirlo); el parcial solo nace del botón «Fiar los $X que faltan».
   * Volver a efectivo conserva el recibido (sumar un billete y que ya
   * cubra confirma como efectivo con vuelto, nunca fiado negativo).
   */
  function elegirMetodoPago(metodo: MetodoPagoVenta) {
    if (metodo === 'fiado' && !cobroModal.fiarLoQueFalta) {
      cobroModal.recibido = '';
      cobroModal.totalContado = 0;
      cobroModal.billetes = {};
      cobroModal.chipRecibido = null;
      actualizarRecibido();
    }
    cobroModal.metodoPago = metodo;
  }

  /**
   * Botón «Fiar los $X que faltan»: solo con recibido > 0 y falta
   * > 0,01 (cambio y fiado nunca a la vez, por construcción). Pasa a
   * elegir cliente con la frase «Pagó $X ahora · fía $Y».
   */
  function fiarLoQueFalta() {
    actualizarRecibido();
    if (!(nDinero(cobroModal.recibido) > 0) || cobroModal.falta <= EPSILON_DINERO) return;
    cobroModal.fiarLoQueFalta = true;
    cobroModal.metodoPago = 'fiado';
  }

  /** Salida del parcial: fiar el total entero (se olvida el recibido). */
  function fiarTodoElTotal() {
    cobroModal.fiarLoQueFalta = false;
    cobroModal.recibido = '';
    cobroModal.totalContado = 0;
    cobroModal.billetes = {};
    cobroModal.chipRecibido = null;
    actualizarRecibido();
  }

  /** Falta recalculada contra un total dado (nunca congelada al tocar). */
  function faltaContra(total: number): number {
    const recibido = nDinero(cobroModal.recibido);
    if (!(recibido > 0)) return 0;
    return m(total - recibido);
  }

  async function procesarVenta(timeoutMs = 15000, opcionesVerificacion: OpcionesWatchdogVerificado = {}) {
    // Bloqueo de doble cobro: mientras un cobro está en curso (incluida
    // la verificación del watchdog tras el timeout) el botón está
    // deshabilitado y un segundo intento se ignora en vez de procesar
    // la misma venta dos veces.
    if (procesandoVenta.value) return;
    procesandoVenta.value = true;
    ui.cobroProcesando = true;
    const sesion = sesionCobro;
    // Copia para «Deshacer» el cobro recién hecho (oleada 1, ventas
    // 3): se toma ANTES de vaciar el carrito y solo se restaura si
    // al deshacer el carrito sigue vacío (nunca se pisa el siguiente).
    const copiaCarrito = ventasStore.carrito.map((it) => ({ ...it }));
    // Aislamiento (frente dinero 2026-12-23): al terminar solo se
    // vacía el carrito si sigue siendo exactamente el cobrado. Si
    // cambió durante el proceso (venta siguiente armada por otra
    // vía), ese carrito no se toca ni se borra su copia local.
    const carritoCobrado = JSON.stringify(copiaCarrito);
    const liberarUI = () => {
      if (JSON.stringify(ventasStore.carrito) === carritoCobrado) {
        ventasStore.carrito = [];
        localStorage.removeItem(CLAVE_CARRITO);
      }
      if (sesion === sesionCobro) ui.cobroAbierto = false;
      procesandoVenta.value = false;
      ui.cobroProcesando = false;
    };
    // Foto del cobro confirmado (P2-2 revisión oleada APK+dinero):
    // TODO lo que procesarVenta decide tras los await (recibido,
    // método, cliente, vencimiento) se lee de esta copia, nunca del
    // modal vivo. El modal queda deshabilitado procesando, pero la
    // copia es la garantía: editar el recibido o cambiar a fiado a
    // mitad de proceso ya no puede cambiar la venta que se confirmó
    // (p. ej. agrandar la diferencia de cobro tras el «Falta dinero»).
    const copiaCobro = {
      metodoPago: cobroModal.metodoPago,
      clienteId: cobroModal.clienteId,
      clienteNombre: cobroModal.clienteNombre,
      clienteNuevoNombre: cobroModal.clienteNuevoNombre,
      fechaVencimiento: cobroModal.fechaVencimiento,
      fiarLoQueFalta: cobroModal.fiarLoQueFalta,
      recibido: cobroModal.recibido,
    };
    try {
      // H-E2 (lote r3): defensa en profundidad — el modal pudo abrirse
      // antes de que la carga fallara; el cobro nunca opera sobre datos
      // en ceros. El catch muestra el toast y resetea el flag.
      if (cargaInicioFallida()) {
        throw new Error(
          'No se pudieron cargar los datos: reintenta la carga desde el aviso de arriba antes de cobrar.'
        );
      }
      // Revalidación en el momento de cobrar (defensa en profundidad):
      // el blur del input puede no haber corrido (foco nunca tocado) y un
      // precio ∞ / negativo aquí corrompía la contabilidad
      // Cantidades canónicas por línea (utils/cantidadVenta): la que
      // se guarda en el ítem, la que consume FIFO y la que entra al
      // total son la MISMA, en la malla de 4 decimales. Sin esto, una
      // cantidad tecleada sin blur (0.123456) guardaba el ítem con
      // ese valor y los lotes con 0.1235, y la anulación/devolución
      // dejaba de cuadrar. Fracción solo por peso o venta rápida.
      // Línea y cantidad canónica viajan juntas: la segunda pasada
      // no re-indexa el carrito ni un arreglo paralelo por posición.
      const lineasValidadas: { it: ItemCarrito; cantidad: number }[] = [];
      for (const it of ventasStore.carrito) {
        const r = normalizarCantidadVenta(it.cant, !!it.ventaRapida || ventasStore.esPorPeso(it.productoId));
        if (!r.ok) {
          throw new Error(
            r.codigo === 'entera'
              ? '"' + it.nombre + '" se vende por unidades enteras: corrige la cantidad antes de cobrar'
              : 'La cantidad de "' + it.nombre + '" no es válida: debe ser mayor que 0'
          );
        }
        lineasValidadas.push({ it, cantidad: r.cantidad });
        const pr = nDinero(it.precio);
        if (!isFinite(pr) || pr <= 0)
          throw new Error('El precio de "' + it.nombre + '" no es válido: debe ser mayor que 0');
        // P12: el descuento es por unidad, finito y >= 0. n() traga
        // basura a 0, así que se valida con parseo estricto de dinero
        // («1,000» = 1000): un descuento no numérico o negativo es
        // error de datos, no 0.
        const descRaw =
          it.descuento == null || it.descuento === '' ? 0 : parsearNumeroTexto(String(it.descuento), true);
        if (!isFinite(descRaw) || descRaw < 0)
          throw new Error('El descuento de "' + it.nombre + '" no es válido: debe ser 0 o mayor');
      }
      const items: import('../types').ItemVenta[] = [];
      let tot = 0;
      let gan = 0;
      const todos: import('../types').LoteUsado[] = [];
      // FIFO secuencial (oleada 1, ventas 5): dos líneas del mismo
      // producto a distinto precio consumen lotes en orden, sin
      // contar los mismos lotes viejos dos veces.
      const lotesSimulados = simularLotes(lotesStore.lotes);
      for (const { it, cantidad: c } of lineasValidadas) {
        const prCat = nDinero(it.precio);
        // `it.precio` es lo cobrado (la UI edita ese campo y nadie
        // escribe `it.descuento`): el descuento se DERIVA solo aquí,
        // al guardar, contra la foto `precioNormal` de cuando entró
        // la línea (oleada 1, ventas 5). Derivarlo en el carrito
        // cobraría y fiaría de menos en silencio (doble descuento).
        const descRaw =
          it.descuento == null || it.descuento === '' ? 0 : parsearNumeroTexto(String(it.descuento), true);
        const pr = precioConDescuento(prCat, descRaw);
        let conDescuento: { precioOriginal?: number; descuento?: number } = {};
        if (!it.ventaRapida && it.precioNormal != null && it.precioNormal !== '') {
          const normal = m(nDinero(it.precioNormal));
          if (normal > 0 && pr < normal) {
            conDescuento = { precioOriginal: normal, descuento: m(normal - pr) };
          } else if (normal > 0 && pr > normal) {
            // Recargo: queda registrado el normal, sin descuento
            // negativo (descuentoDeItemVenta sigue dando 0).
            conDescuento = { precioOriginal: normal };
          }
        } else {
          // Venta rápida o carrito viejo sin foto: comportamiento P12
          // de siempre con el descuento programático, sin inventar
          // rebaja contra el catálogo fresco.
          const descuentoUnitario = m(Math.min(Math.max(descRaw, 0), prCat));
          conDescuento = descuentoUnitario > 0 ? { precioOriginal: prCat, descuento: descuentoUnitario } : {};
        }
        // Venta rápida (#9): sin FIFO ni lotes — el costo es el escrito
        // a mano (0 por defecto) y no se descuenta stock de nada.
        if (it.ventaRapida) {
          const costoTotal = m(nDinero(it.costo || 0) * c);
          const sub = pr * c;
          items.push({
            productoId: it.productoId,
            nombre: it.nombre,
            cantidad: c,
            unidad: it.unidad || '',
            precio: pr,
            ...conDescuento,
            costo: costoTotal,
            ganancia: m(sub - costoTotal),
            lotesUsados: [],
            ventaRapida: true,
          });
          tot = m(tot + sub);
          gan = m(gan + (sub - costoTotal));
          continue;
        }
        const f = calcFIFO(it.productoId, c, lotesSimulados);
        if (f.error) throw new Error('"' + it.nombre + '": ' + f.error);
        consumirSimulado(lotesSimulados, f.lotesUsados);
        const sub = pr * c;
        items.push({
          productoId: it.productoId,
          nombre: it.nombre,
          cantidad: c,
          unidad: it.unidad || '',
          precio: pr,
          ...conDescuento,
          costo: f.costoTotal,
          ganancia: m(sub - f.costoTotal),
          lotesUsados: f.lotesUsados,
        });
        tot = m(tot + sub);
        gan = m(gan + (sub - f.costoTotal));
        todos.push(...f.lotesUsados);
      }
      // Lote A8, diseño §4.2: el precio del carrito queda congelado al
      // entrar el producto; si el jefe cambió el catálogo mientras tanto,
      // el empleado cobra el precio anterior y la venta queda marcada
      // (aviso discreto para el jefe en Ventas). Se compara el precio de
      // catálogo del carrito con el precio FRESCO de la BD, antes de la
      // transacción; la venta rápida no tiene catálogo y no se mira.
      let precioAnterior = false;
      try {
        const ids = [...new Set(ventasStore.carrito.filter((it) => !it.ventaRapida).map((it) => it.productoId))];
        const frescos = ids.length > 0 ? await db.productos.bulkGet(ids) : [];
        const precioFresco = new Map(frescos.filter((p) => p).map((p) => [p!.id, nDinero(p!.precio)]));
        // Contra la FOTO normal, no contra lo cobrado: una rebaja
        // mayorista deliberada ya no marca «precio anterior» falso;
        // marca solo si el catálogo cambió con el carrito abierto.
        // Sin foto (carrito viejo) se compara lo cobrado, como antes.
        precioAnterior = ventasStore.carrito.some((it) => {
          if (it.ventaRapida || !precioFresco.has(it.productoId)) return false;
          const referencia =
            it.precioNormal != null && it.precioNormal !== '' ? m(nDinero(it.precioNormal)) : nDinero(it.precio);
          return precioFresco.get(it.productoId) !== referencia;
        });
      } catch (e) {
        // Sin precios frescos no se puede afirmar nada: la venta se cobra
        // igual y sin marca (nunca bloquear un cobro por este aviso).
        console.warn('cobro: no se pudo comprobar el precio anterior', e);
      }
      // Idempotencia (P0-2+3): el id se decide ANTES de tocar la BD y se
      // persiste en localStorage. Un reintento con el mismo carrito
      // reutiliza el mismo id; si la venta ya quedó guardada (el intento
      // anterior sí terminó aunque el watchdog no lo confirmara), NO se
      // vuelve a procesar: se cierra el flujo como éxito.
      const huella = huellaCarrito(ventasStore.carrito);
      const enCurso = leerIntencion(CLAVE_VENTA_EN_CURSO);
      const ventaId = enCurso && enCurso.huella === huella ? enCurso.id : genId('v');
      // Diario de intención (tanda 4): ts + resumen para que la
      // reconciliación de arranque resuelva un apagón a mitad de
      // cobro. Campos opcionales: un teléfono en la versión anterior
      // lee id/huella e ignora el resto.
      guardarIntencion(CLAVE_VENTA_EN_CURSO, {
        tipo: 'venta',
        id: ventaId,
        huella,
        ts: Date.now(),
        resumen: 'la venta de ' + fmt(tot),
      });
      let yaGuardada = false;
      try {
        yaGuardada = (await db.ventas.get(ventaId)) != null;
      } catch (e) {
        console.warn('No se pudo comprobar si la venta ya estaba guardada; se sigue con el cobro.', e);
      }
      if (yaGuardada) {
        limpiarIntencion(CLAVE_VENTA_EN_CURSO, ventaId);
        liberarUI();
        toastMsg(`Venta ya estaba guardada: ${fmt(tot)} — no se cobró de nuevo`);
        try {
          if (window.Log) window.Log.evento('venta-ya-guardada', { id: ventaId, total: tot });
        } catch {
          // Best-effort (P2-B, 4.6): el evento de log no puede romper el cobro.
        }
        return;
      }

      // Lote A6: cada venta lleva quién la cobró y desde qué teléfono.
      // El empleado identificado estampa su id (`vendedor`) y el
      // dispositivo; el jefe no estampa vendedor (ausencia = jefe, D10)
      // pero SÍ el dispositivo (sin él la cola de sync no sabría qué
      // ventas son de este teléfono en la primera subida). La firma se
      // decide ANTES de la transacción: dentro no se lee ningún store.
      // Dormir de verdad (ADR-0015): sin import estático del store de
      // empleados; con la llave encendida se espera a que el store
      // dormido cargue para firmar con el empleado, y con la llave
      // apagada cargar no importa nada y el reposo firma como jefe.
      // Best-effort: si el chunk no carga, la venta NO se cae; se
      // firma como jefe y se avisa tras el éxito.
      const { empleado: empleadoStore, firmaSinSaber } = await empleadoParaFirmar();
      const firma = firmaVenta(
        empleadoStore.haySesionEmpleado ? empleadoStore.empleadoActivo : null,
        seguimiento.idDispositivo
      );
      // Parcial «fiar lo que falta» (frente 46): la falta se recalcula
      // AQUÍ contra el total real del carrito, nunca congelada al tocar
      // el botón. Si el recibido ya cubre (sumó un billete volviendo
      // atrás), es venta en efectivo normal con vuelto: cambio y fiado
      // nunca a la vez. Si no pagó nada, fiado del total como siempre.
      const recibidoTecleado = nDinero(copiaCobro.recibido);
      const faltaReal = m(tot - recibidoTecleado);
      const esParcial =
        copiaCobro.metodoPago === 'fiado' &&
        copiaCobro.fiarLoQueFalta &&
        recibidoTecleado > 0 &&
        faltaReal > EPSILON_DINERO;
      const metodoVenta: MetodoPagoVenta =
        copiaCobro.metodoPago === 'fiado' &&
        copiaCobro.fiarLoQueFalta &&
        recibidoTecleado > 0 &&
        faltaReal <= EPSILON_DINERO
          ? 'efectivo'
          : copiaCobro.metodoPago;
      const esFiado = metodoVenta === 'fiado';
      const pagoInicial = esParcial ? m(recibidoTecleado) : 0;
      // Recibido/vuelto (oleada 1, ventas 3): solo si hubo recibido
      // tecleado y difirió del total. En el parcial el recibido es el
      // pago inicial (sin vuelto: lo que falta se fía, no se devuelve).
      const recibidoNum = metodoVenta === 'efectivo' || esParcial ? recibidoTecleado : 0;
      const conRecibido =
        recibidoNum > 0 && m(recibidoNum) !== m(tot)
          ? {
              recibido: m(recibidoNum),
              ...(metodoVenta === 'efectivo' && recibidoNum > tot ? { vuelto: m(recibidoNum - tot) } : {}),
            }
          : {};
      const vueltoDado = 'vuelto' in conRecibido ? (conRecibido.vuelto as number) : 0;
      const venta = {
        id: ventaId,
        fecha: new Date().toISOString(),
        items,
        total: tot,
        ganancia: gan,
        anulada: false,
        metodoPago: metodoVenta,
        ...firma,
        ...conRecibido,
        ...(precioAnterior ? { precioAnterior: true } : {}),
      };

      // Venta fiada: el fiado nace en la MISMA transacción que la venta
      // (venta + lotes + fiado + espejo de caja + cliente + cambios).
      // En el parcial, el abono inicial va enlazado por movId a su
      // movCaja espejo con la fecha EXACTA de la venta: sin espejo,
      // caja y libro se separan el pago inicial; sin enlace, el libro
      // lo cuenta dos veces. El cliente nuevo también nace aquí dentro
      // (resuelto por clave plegada contra la BD fresca: «Maria» con
      // «María» ya en el directorio es María, sin duplicar la deuda),
      // así abandonar el modal no deja huérfanos.
      // Ids espejo derivados del id de venta (tanda 4): re-ejecutar
      // este cobro escribe el mismo fiado/abono inicial/espejo, nunca
      // gemelos. El fiado y el abono inicial los deriva nuevoFiado.
      const movIdInicial = esParcial ? idMovInicialDeVenta(ventaId) : '';
      let fiadoGuardado: import('../types').Fiado | null = null as import('../types').Fiado | null;
      let clienteResuelto: { id: string; nombre: string } | null = null as { id: string; nombre: string } | null;

      // Watchdog verificado (MEJORAS 1.3): si la operación supera el
      // timeout, antes de darla por perdida se comprueba si la venta
      // quedó guardada en la BD por su id; si se guardó, el flujo sigue
      // como éxito y el usuario NO vuelve a cobrarla.
      let guardadaTrasTimeout = false;
      await conWatchdogVerificado(
        'venta',
        db.transaction(
          'rw',
          [db.ventas, db.lotes, db.fiados, db.movCaja, db.clientes, db.cambios, db.descartes],
          async () => {
            if (esFiado) {
              // Resolver/crear el cliente contra la BD fresca.
              let cliente: import('../types').Cliente | undefined;
              if (copiaCobro.clienteId) {
                cliente = await db.clientes.get(copiaCobro.clienteId);
                // P2-3: el cliente elegido pudo unirse a otro mientras
                // el modal estaba abierto (u otro teléfono lo unió y la
                // lista quedó vieja). Resucitarlo con su id partiría la
                // deuda: el fiado cae en el superviviente del alias.
                if (!cliente) cliente = await resolverClienteFusionado(copiaCobro.clienteId);
                if (!cliente) {
                  cliente = {
                    id: copiaCobro.clienteId,
                    nombre: normalizarNombreCliente(copiaCobro.clienteNombre) || copiaCobro.clienteNombre.trim(),
                    creadoEn: Date.now(),
                  };
                  await db.clientes.put(cliente);
                }
              } else {
                const nombreNuevo = normalizarNombreCliente(copiaCobro.clienteNuevoNombre || copiaCobro.clienteNombre);
                if (!nombreNuevo) throw new Error('Elige el cliente de la lista o escribe su nombre para vender fiado');
                const clave = claveNombreCliente(nombreNuevo);
                const exacta = claveNombreExactaCliente(nombreNuevo);
                const candidatos = (await db.clientes.toArray()).filter((c) => claveNombreCliente(c.nombre) === clave);
                cliente =
                  candidatos.find((c) => claveNombreExactaCliente(c.nombre) === exacta) ||
                  candidatos.sort((a, b) => (a.id < b.id ? -1 : 1))[0];
                if (!cliente) {
                  cliente = { id: genId('c'), nombre: nombreNuevo, creadoEn: Date.now() };
                  await db.clientes.put(cliente);
                } else if (cliente.limiteCredito && cliente.limiteCredito > 0) {
                  // Existía ya (otra pestaña/teléfono): su límite manda
                  // igual que si se hubiera elegido de la lista, sobre lo
                  // que fía (la falta en el parcial, el total si no).
                  const fiadosCliente = await db.fiados.where('clienteId').equals(cliente.id).toArray();
                  const saldo = m(fiadosCliente.reduce((sum, f) => sum + saldoPendienteDe(f), 0));
                  const montoFiado = esParcial ? faltaReal : tot;
                  if (superaLimiteCredito(saldo, montoFiado, cliente.limiteCredito).excede) {
                    throw new Error(
                      cliente.nombre +
                        ' ya está en el directorio y esta venta supera su límite de crédito. Elígela de la lista para decidir si se permite.'
                    );
                  }
                }
              }
              clienteResuelto = { id: cliente.id, nombre: cliente.nombre };
              fiadoGuardado = nuevoFiado(
                venta,
                cliente.nombre,
                copiaCobro.fechaVencimiento || null,
                cliente.id,
                esParcial
                  ? {
                      monto: pagoInicial,
                      movId: movIdInicial,
                      cobradoPor: firma.vendedor,
                      dispositivo: firma.dispositivo,
                    }
                  : null
              );
            }
            await P(db.ventas, venta);
            // Consumo de lotes leyendo estado FRESCO de la BD + validación de
            // sobreventa (aborta la transacción): antes se leía del store
            // reactivo y el bulkPut del objeto entero pisaba ventas de otra
            // pestaña (last-writer-wins → stock corrupto en silencio)
            await aplicarLotesEnBD(todos, 1);
            // Put directo (no P()): dentro de esta transacción el gancho de
            // seguimiento registra el cambio porque `cambios` está en el
            // alcance; P() abriría su propia transacción y Dexie la
            // rechazaría como sub-transacción fuera de alcance.
            if (fiadoGuardado) await db.fiados.put(fiadoGuardado);
            if (esParcial && fiadoGuardado) {
              await db.movCaja.put({
                id: movIdInicial,
                fecha: venta.fecha,
                registradaEn: venta.fecha,
                tipo: 'ingreso' as const,
                monto: pagoInicial,
                concepto: 'Abono de fiado: ' + fiadoGuardado.cliente,
                metodoPago: 'efectivo',
              });
            }
          }
        ),
        async () => {
          const guardada = (await db.ventas.get(venta.id)) != null;
          if (guardada) guardadaTrasTimeout = true;
          return guardada;
        },
        timeoutMs,
        opcionesVerificacion
      );
      if (clienteResuelto && sesion === sesionCobro) {
        cobroModal.clienteId = clienteResuelto.id;
        cobroModal.clienteNombre = clienteResuelto.nombre;
        cobroModal.clienteNuevoNombre = '';
      }

      // H-E3 (lote r2): la regeneración es best-effort y va ANTES de
      // limpiar la clave de idempotencia. La venta YA está guardada; si
      // la regeneración falla (cuota, fila vieja sin items), el cobro
      // sigue siendo éxito y NO se reintenta: antes el fallo caía en el
      // catch, el reintento ya no encontraba la clave y duplicaba la
      // venta con un id nuevo. Mismo patrón que registrarAbono
      // (.catch + log).
      // Solo sus asientos (venta + costo) se regeneran (P2-B, 4.4). La
      // venta fiada además deja su fiado en memoria al día (si la vista
      // de Fiados ya se había cargado antes, que no muestre el fiado
      // viejo como pendiente con el saldo anterior).
      // En el parcial también el asiento del abono inicial (refs
      // fiados+movCaja) y las tablas movCaja/clientes: sin eso, caja y
      // saldo del cliente quedan viejos en pantalla aunque la BD cuadre.
      await recargarStoresRefs(
        [
          { tabla: 'ventas', id: ventaId },
          ...(fiadoGuardado ? [{ tabla: 'fiados' as const, id: fiadoGuardado.id }] : []),
          ...(esParcial ? [{ tabla: 'movCaja' as const, id: movIdInicial }] : []),
        ],
        'ventas',
        'lotes',
        ...(esFiado ? ['fiados', 'clientes'] : []),
        ...(esParcial ? ['movCaja'] : []),
        'asientos'
      ).catch((e) => console.warn('cobro: no se pudieron regenerar los asientos (la venta ya está guardada)', e));
      if (esFiado) {
        await useClientesStore()
          .actualizarSaldos()
          .catch((e) => console.warn('cobro: saldos de clientes tras fiar', e));
      }

      // Venta confirmada: ya no hay venta en curso que reintentar.
      limpiarIntencion(CLAVE_VENTA_EN_CURSO, ventaId);

      // Liberar la UI de inmediato (evita "Procesando..." si una
      // notificacion se queda colgada por red lenta o SW no listo),
      // sin tocar la venta siguiente si el carrito ya cambió.
      liberarUI();
      // «Deshacer» el cobro recién hecho (oleada 1, ventas 3): PIN
      // primero si está activo (sin PIN no hay atajo nuevo; con PIN
      // no se abre agujero), después anularVenta con motivo fijo
      // reconocible. El carrito solo se restaura si sigue vacío.
      // Doble toque: la guarda local + la de anularVenta.
      let deshaciendo = false;
      const deshacerCobro = () => {
        if (deshaciendo || ui.prompt.activo) return;
        ui.pedirPin(() => {
          if (deshaciendo) return;
          deshaciendo = true;
          void (async () => {
            try {
              // Parcial: anular bloquea con abonos, así que primero se
              // corrige el abono inicial a 0 (mismo rastro que corregir
              // un abono: caja devuelve el pago inicial y la deuda
              // vuelve al total) y después se anula la venta. Solo si
              // el inicial sigue siendo el único abono vivo; con abonos
              // posteriores no se deshace a ciegas.
              if (esParcial && fiadoGuardado) {
                const fiadoActual = await db.fiados.get(fiadoGuardado.id);
                const decision = decisionDeshacerParcial(fiadoActual, movIdInicial);
                if (!fiadoActual || decision === 'bloqueado') {
                  throw new Error(
                    'ya hay abonos posteriores: corrige el abono en Fiados y anula la venta desde el historial'
                  );
                }
                if (decision === 'corregir-inicial') {
                  const inicial = (fiadoActual.abonos || []).find((a) => a.movId === movIdInicial);
                  if (inicial) {
                    await useFiadosStore().corregirAbono(fiadoActual.id, inicial.id, 0, 'Error al cobrar (deshacer)');
                  }
                }
                // 'ya-corregido' (P2-5): un intento anterior corrigió
                // el inicial y la anulación falló; se salta la
                // corrección y se termina de deshacer.
              }
              await ventasStore.anularVenta(ventaId, 'Error al cobrar (deshacer)');
              ui.reciboAbierto = false;
              ui.deshacerVentaRecibo = null;
              if (ventasStore.carrito.length === 0) {
                ventasStore.carrito = copiaCarrito.map((it) => ({ ...it }));
                cobroModal.metodoPago = copiaCobro.metodoPago;
                cobroModal.clienteId = copiaCobro.clienteId;
                cobroModal.clienteNombre = copiaCobro.clienteNombre;
                cobroModal.clienteNuevoNombre = copiaCobro.clienteNuevoNombre;
                cobroModal.fechaVencimiento = copiaCobro.fechaVencimiento;
                cobroModal.fiarLoQueFalta = copiaCobro.fiarLoQueFalta;
                cobroModal.recibido = copiaCobro.recibido;
                actualizarRecibido();
                toastMsg(
                  esParcial
                    ? 'Venta anulada: se devolvieron ' +
                        fmt(pagoInicial) +
                        ' y ya no debe ' +
                        fmt(faltaReal) +
                        '. El carrito volvió como estaba.'
                    : 'Venta anulada. El carrito volvió como estaba.'
                );
              } else {
                toastMsg('Venta anulada. El carrito actual no se tocó.');
              }
            } catch (e) {
              deshaciendo = false;
              toastMsg('No se pudo deshacer: ' + mensajeErrorClaro(e) + '. Anúlala desde el historial.', TOAST.BAD);
            }
          })();
        });
      };
      // Recibo digital: solo si el ajuste está activado. Con recibo,
      // el Deshacer va DENTRO del recibo; sin recibo, en el toast.
      // Nunca los dos.
      const mismaSesion = sesion === sesionCobro;
      const conRecibo =
        mismaSesion &&
        recibo.ofrecerRecibo(
          venta,
          esParcial ? pagoInicial : nDinero(copiaCobro.recibido),
          esFiado ? (clienteResuelto?.nombre || copiaCobro.clienteNombre).trim() : undefined
        );
      if (mismaSesion) ui.deshacerVentaRecibo = conRecibo ? deshacerCobro : null;
      const diferencia = diferenciaCobroDeVenta(venta);
      const textoExito = guardadaTrasTimeout
        ? `Venta guardada (tardó más de lo normal): ${fmt(tot)} — revisa el historial, no la cobres de nuevo`
        : esParcial
          ? `Venta: pagó ${fmt(pagoInicial)} ahora, debe ${fmt(faltaReal)}`
          : esFiado
            ? `Venta fiada: ${fmt(tot)} — ${(clienteResuelto?.nombre || copiaCobro.clienteNombre).trim()} debe ${fmt(tot)}`
            : diferencia > 0
              ? `Venta registrada: entraron ${fmt(m(tot - diferencia))} de ${fmt(tot)} · Diferencia de cobro ${fmt(diferencia)}`
              : `Venta exitosa: ${fmt(tot)}` + (vueltoDado > 0 ? ` · Vuelto ${fmt(vueltoDado)}` : '');
      if (conRecibo || !mismaSesion) {
        toastMsg(textoExito);
      } else {
        toastMsg(textoExito, TOAST.OK, 'Deshacer', deshacerCobro, VENTANA_DESHACER_COBRO_MS, 'deshacer-cobro');
      }
      if (firmaSinSaber) {
        toastMsg(
          'No se pudo cargar quién cobra (¿sin internet?): la venta quedó firmada como jefe. Si la cobró un empleado, no quedó a su nombre.',
          TOAST.WARN
        );
      }
      try {
        if (window.Log)
          window.Log.evento('venta-guardada', { id: venta.id, items: items.length, total: tot, ganancia: gan });
      } catch {
        // Best-effort (P2-B, 4.6): el evento de log no puede romper el cobro.
      }

      // Cola de sync (Lote A5, requisito de Alain 2026-12-07): la venta
      // ya está en `cambios`; refrescar el contador para que el indicador
      // muestre «N ventas en cola» sin esperar a la próxima vuelta de
      // fondo (sin internet la vuelta no corre y el contador se quedaría
      // viejo justo cuando más importa). Best-effort, sin await: que
      // nunca retrase ni rompa el cobro. Importación perezosa para no
      // acoplar el cobro al store de nube estáticamente.
      void import('../stores/useNubeStore')
        .then((mod) => mod.useNubeStore().actualizarVentasEnCola())
        .catch((e) => console.warn('cobro: no se pudo refrescar la cola de sync', e));

      // Notificaciones en background: sin await
      notificaciones.chequearAgotados().catch((e) => console.warn('chequearAgotados', e));
    } catch (e) {
      // Fracaso definitivo (timeout sin confirmar o error de negocio):
      // la clave de venta en curso se CONSERVA a propósito para que el
      // reintento reutilice el mismo id y no duplique la venta. Solo se
      // limpia al confirmar éxito o venta ya guardada.
      // La transacción revirtió la BD pero los lotes reactivos ya fueron
      // mutados dentro del callback: resincronizar (stock mostrado = stock real)
      // H-P5: el `.catch(() => {})` mudo no dejaba rastro en el log
      // persistido si la resincronización fallaba tras un cobro fallido.
      await recargarStores('lotes').catch((err) => Log.warn('cobro: resync de lotes tras fallo', err));
      // P1-C: el mensaje técnico tal cual («Operacion "venta" tardo mas
      // de 15s...», «QuotaExceededError») no dice nada al usuario.
      toastMsg(mensajeErrorClaro(e), TOAST.BAD);
      try {
        if (window.Log) window.Log.evento('venta-error', { mensaje: mensajeErrorClaro(e) });
      } catch {
        // Best-effort (P2-B, 4.6): el evento de log no puede romper el cobro.
      }
    } finally {
      procesandoVenta.value = false;
      ui.cobroProcesando = false;
    }
  }

  function cerrarCobro() {
    // Procesando no se cancela: la venta ya se está registrando y
    // salir dejaría la venta siguiente expuesta a la finalización.
    if (procesandoVenta.value) {
      toastMsg('El cobro se está procesando. Espera a que termine para salir.', TOAST.WARN);
      return;
    }
    // P1-C: con algo tecleado pide confirmación antes de descartar.
    ui.cerrarCobro();
  }

  /**
   * Chequeo del límite de crédito antes de una venta fiada (falta #5
   * del segundo informe de mercado). Lee el saldo pendiente ACTUAL del
   * cliente desde la BD (no del estado reactivo, que puede ir
   * desactualizado si la vista de clientes no se abrió) y lo compara
   * con su tope. Sin tope (vacío) nunca excede. Devuelve el veredicto
   * con las cifras para el aviso al jefe.
   */
  async function chequearLimiteCredito(clienteId: string, montoVenta: number) {
    const clientesStore = useClientesStore();
    await clientesStore.asegurarClientes();
    await clientesStore.actualizarSaldos();
    const cliente = clientesStore.clientePorId(clienteId);
    const saldo = clientesStore.saldoDe(clienteId);
    const { excede, nuevoSaldo } = superaLimiteCredito(saldo, montoVenta, cliente?.limiteCredito);
    return {
      excede,
      saldo,
      nuevoSaldo,
      limite: cliente?.limiteCredito,
      clienteNombre: cliente?.nombre || '',
    };
  }

  /**
   * Confirmar Pago: el dinero recibido es OPCIONAL (2026-12-01). Vacío, 0
   * o no numérico = pago exacto: la venta se completa sin vuelto y sin
   * pedir el monto. Si se escribió un monto menor que el total, se pide
   * confirmación explícita antes de procesar (antes el botón procesaba
   * la venta completa aunque el contador gritara "Falta $X" en rojo).
   *
   * Fiado: el cliente es OBLIGATORIO (un fiado sin cliente no tiene
   * sentido) y la fecha de vencimiento, si se escribe, debe ser una
   * fecha válida. El cliente se elige del directorio (clienteId): sin
   * cliente elegido el cobro no se procesa: se avisa y se queda en el
   * modal.
   *
   * Límite de crédito (#5): si la venta supera el tope del cliente, el
   * jefe decide en un diálogo: confirmación explícita y, si el PIN está
   * activo, el PIN. Sin tope (o sin superar) la venta pasa directa.
   */
  function confirmarPago() {
    if (procesandoVenta.value) return;
    if (cobroModal.metodoPago === 'fiado') {
      // Parcial ya cubierto (sumó un billete volviendo atrás): es
      // efectivo con vuelto, nunca un fiado de falta negativa.
      if (
        cobroModal.fiarLoQueFalta &&
        nDinero(cobroModal.recibido) > 0 &&
        faltaContra(cobroModal.total) <= EPSILON_DINERO
      ) {
        cobroModal.metodoPago = 'efectivo';
        cobroModal.fiarLoQueFalta = false;
        void procesarVenta();
        return;
      }
      const tieneCliente = !!cobroModal.clienteId || !!normalizarNombreCliente(cobroModal.clienteNuevoNombre);
      if (!tieneCliente) {
        toastMsg('Elige el cliente de la lista o escribe su nombre para vender fiado', TOAST.BAD);
        return;
      }
      if (cobroModal.fechaVencimiento && isNaN(new Date(cobroModal.fechaVencimiento).getTime())) {
        toastMsg('La fecha de vencimiento no es válida', TOAST.BAD);
        return;
      }
      // H-M5: un fiado no puede nacer ya vencido (un año tecleado mal lo
      // marcaba vencido al instante con `esFiadoVencido`). Se rechaza con
      // aviso; sin fecha, el fiado nace sin vencimiento, como antes.
      // Comparación de texto: 'YYYY-MM-DD' ordena cronológicamente.
      if (cobroModal.fechaVencimiento && cobroModal.fechaVencimiento.slice(0, 10) < hoyLocal()) {
        toastMsg('La fecha de vencimiento ya pasó: el fiado nacería vencido', TOAST.BAD);
        return;
      }
      // Lo que fía de verdad: en el parcial, solo la falta recalculada
      // al confirmar; el límite mira la falta, no el total (quien paga
      // $700 de $1000 debe $300 y no necesita PIN por un límite de $500).
      const montoFiado =
        cobroModal.fiarLoQueFalta && nDinero(cobroModal.recibido) > 0
          ? Math.max(faltaContra(cobroModal.total), 0)
          : cobroModal.total;
      if (!cobroModal.clienteId) {
        // Cliente nuevo: nace sin límite dentro de la transacción de la
        // venta (si ya existía por tilde, la transacción lo resuelve y
        // aplica su límite antes de escribir nada).
        void procesarVenta();
        return;
      }
      void (async () => {
        let veredicto;
        try {
          veredicto = await chequearLimiteCredito(cobroModal.clienteId, montoFiado);
        } catch (e) {
          toastMsg(mensajeErrorClaro(e), TOAST.BAD);
          return;
        }
        if (!veredicto.excede) {
          void procesarVenta();
          return;
        }
        ui.confirmar({
          titulo: '⚠ Supera el límite de crédito',
          tono: 'warn',
          msg:
            veredicto.clienteNombre +
            ' tiene un límite de crédito de ' +
            fmt(veredicto.limite) +
            ' y ya debe ' +
            fmt(veredicto.saldo) +
            (montoFiado < cobroModal.total
              ? '. Con los ' + fmt(montoFiado) + ' que fía quedaría debiendo '
              : '. Con esta venta de ' + fmt(cobroModal.total) + ' quedaría debiendo ') +
            fmt(veredicto.nuevoSaldo) +
            '.\n\nNo es un bloqueo: puedes permitir la venta fiada, cancelar y cobrarla en efectivo, o fiar solo una parte. ¿Permitirla de todos modos?',
          onOk: () => ui.pedirPin(() => void procesarVenta()),
        });
      })();
      return;
    }
    const recibido = nDinero(cobroModal.recibido);
    if (!isFinite(recibido) || recibido <= 0) {
      // Sin monto recibido: pago exacto, sin vuelto.
      void procesarVenta();
      return;
    }
    const falta = m(cobroModal.total - recibido);
    if (falta > EPSILON_DINERO) {
      ui.confirmar({
        titulo: 'Falta dinero',
        tono: 'warn',
        textoOk: 'Registrar venta',
        msg:
          'Recibiste ' +
          fmt(recibido) +
          ' y el total es ' +
          fmt(cobroModal.total) +
          ': faltan ' +
          fmt(falta) +
          '.\n\nSi registras la venta, en caja solo se registrarán los ' +
          fmt(recibido) +
          ' recibidos. La diferencia de ' +
          fmt(falta) +
          ' quedará registrada en el historial y en el libro, sin contar como efectivo ni como deuda.' +
          '\n\nSi el cliente va a deber la diferencia, cancela y selecciona «Fiar los ' +
          fmt(falta) +
          ' que faltan».',
        onOk: () => void procesarVenta(),
      });
      return;
    }
    void procesarVenta();
  }

  return {
    cobroModal,
    denominaciones,
    procesandoVenta,
    iniciarCobro,
    calcBilletes,
    actualizarRecibido,
    teclearRecibido,
    elegirChipRecibido,
    sumarBillete,
    montoExacto,
    elegirMetodoPago,
    fiarLoQueFalta,
    fiarTodoElTotal,
    procesarVenta,
    confirmarPago,
    chequearLimiteCredito,
    cerrarCobro,
  };
}
