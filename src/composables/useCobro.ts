/**
 * Composable de cobro de venta: modal de cobro con conteo de billetes
 * y proceso transaccional de la venta (FIFO + lotes).
 * Instanciado por VentasView.
 */
import { ref, reactive, watch, nextTick } from 'vue';
import { n, m } from '../utils/numero';
import { fmt } from '../utils/formato';
import { mensajeErrorClaro } from '../utils/errorClaro';
import { genId } from '../utils/id';
import { P } from '../utils/persistencia';
import { db, seguimiento } from '../db';
import { firmaVenta } from '../services/modoEmpleado';
import { empleadoParaFirmar } from '../stores/empleadosDormidos';
import { aplicarLotesEnBD } from '../services/fifo';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { conWatchdogVerificado, type OpcionesWatchdogVerificado } from '../utils/watchdog';
import type { MetodoPagoVenta } from '../types';
import { precioConDescuento } from '../types';
import { useUIStore } from '../stores/useUIStore';
import { useVentasStore } from '../stores/useVentasStore';
import { useLotesStore } from '../stores/useLotesStore';
import { useClientesStore, superaLimiteCredito } from '../stores/useClientesStore';
import { useRecibo } from './useRecibo';
import { recargarStores, recargarStoresRefs } from '../stores/recarga';
import { cargaInicioFallida } from '../stores/cargaInicio';
import { useNotificacionesStore } from '../stores/useNotificacionesStore';
import { nuevoFiado } from '../stores/useFiadosStore';
import { DENOMINACIONES } from '../utils/billetes';
import { hoyLocal } from '../utils/fecha';
import { Log } from '../services/logger';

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
 * Venta en curso (idempotencia del cobro, P0-2+3): el id de la venta que
 * se está procesando se persiste en localStorage ANTES de tocar la BD.
 * Si el cobro falla tras el timeout y el usuario reintenta, se reutiliza
 * el MISMO id (mismo carrito) y antes de procesar se comprueba si esa
 * venta ya quedó guardada: así un reintento nunca crea una segunda venta.
 * Se limpia al confirmar éxito o al confirmar que ya estaba guardada;
 * en fracaso definitivo se CONSERVA para que el reintento reutilice el id.
 */
export const CLAVE_VENTA_EN_CURSO = 'ventaEnCursoPro';

/** Huella del contenido del carrito: dos cobros con la misma huella son la misma venta. */
export function huellaCarrito(
  items: {
    productoId: string;
    cant: number | string;
    precio: number | string;
    descuento?: number | string;
    unidad?: string;
  }[]
): string {
  // P12: el descuento forma parte de la huella — el mismo carrito con
  // otro descuento es otra venta (otro total) y no debe reutilizar el id
  // de la anterior.
  return JSON.stringify(
    items.map((it) => [it.productoId, n(it.cant), n(it.precio), n(it.descuento ?? 0), it.unidad || ''])
  );
}

interface VentaEnCurso {
  id: string;
  huella: string;
}

function leerVentaEnCurso(): VentaEnCurso | null {
  try {
    const raw = localStorage.getItem(CLAVE_VENTA_EN_CURSO);
    if (!raw) return null;
    const v = JSON.parse(raw) as VentaEnCurso;
    if (!v || typeof v.id !== 'string' || typeof v.huella !== 'string') return null;
    return v;
  } catch {
    return null;
  }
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
    fechaVencimiento: '',
  });
  const denominaciones = DENOMINACIONES;
  const procesandoVenta = ref(false);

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
    const inv = ventasStore.carrito.filter((it) => n(it.cant) <= 0);
    if (inv.length) return toastMsg('Todas las cantidades deben ser > 0', TOAST.BAD);

    // Detectar ventas con perdida
    const conPerdida: { nombre: string; ingreso: number; costo: number; perdida: number }[] = [];
    for (const it of ventasStore.carrito) {
      // P12: la pérdida se mide contra lo que paga el cliente (precio
      // con descuento), no contra el catálogo.
      const precioCobrado = precioConDescuento(it.precio, it.descuento);
      // Venta rápida: sin FIFO — el costo es el escrito a mano.
      if (it.ventaRapida) {
        const ingreso = precioCobrado * n(it.cant);
        const costo = n(it.costo || 0) * n(it.cant);
        if (ingreso < costo - 0.01) {
          conPerdida.push({ nombre: it.nombre, ingreso, costo, perdida: costo - ingreso });
        }
        continue;
      }
      const f = lotesStore.calcFIFO(it.productoId, n(it.cant));
      if (f.error) continue;
      const ingreso = precioCobrado * n(it.cant);
      if (ingreso < f.costoTotal - 0.01) {
        conPerdida.push({ nombre: it.nombre, ingreso, costo: f.costoTotal, perdida: f.costoTotal - ingreso });
      }
    }

    const abrirCobro = () => {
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
      cobroModal.fechaVencimiento = '';
      ui.cobroAbierto = true;
    };

    if (conPerdida.length > 0) {
      const totalPerdida = m(conPerdida.reduce((s, x) => s + x.perdida, 0));
      const lista = conPerdida.map((x) => '• ' + x.nombre + ': pierdes ' + fmt(x.perdida)).join('\n');
      ui.confirmar({
        titulo: '⚠ Venta con perdida',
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
    const recibido = n(cobroModal.recibido);
    const diff = m(recibido - cobroModal.total);
    cobroModal.falta = diff < 0 ? Math.abs(diff) : 0;
    cobroModal.sobra = diff > 0 ? diff : 0;
  }

  function calcBilletes() {
    const contado = denominaciones.reduce((s, d) => s + d * (n(cobroModal.billetes[d]) || 0), 0);
    cobroModal.totalContado = m(contado);
    // El conteo alimenta el campo de recibido: es el mismo dinero.
    cobroModal.recibido = String(contado);
    actualizarRecibido();
  }

  /** Atajo (MEJORAS 2.5): suma un billete/moneda de la denominación. */
  function sumarBillete(d: number) {
    cobroModal.billetes[d] = n(cobroModal.billetes[d]) + 1;
    calcBilletes();
  }

  /** Atajo (MEJORAS 2.5): el cliente paga el monto exacto, sin vuelto. */
  function montoExacto() {
    cobroModal.recibido = String(cobroModal.total);
    actualizarRecibido();
  }

  async function procesarVenta(timeoutMs = 15000, opcionesVerificacion: OpcionesWatchdogVerificado = {}) {
    // Bloqueo de doble cobro: mientras un cobro está en curso (incluida
    // la verificación del watchdog tras el timeout) el botón está
    // deshabilitado y un segundo intento se ignora en vez de procesar
    // la misma venta dos veces.
    if (procesandoVenta.value) return;
    procesandoVenta.value = true;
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
      for (const it of ventasStore.carrito) {
        const c = n(it.cant);
        const pr = n(it.precio);
        if (!isFinite(c) || c <= 0)
          throw new Error('La cantidad de "' + it.nombre + '" no es válida: debe ser mayor que 0');
        if (!isFinite(pr) || pr <= 0)
          throw new Error('El precio de "' + it.nombre + '" no es válido: debe ser mayor que 0');
        // P12: el descuento es por unidad, finito y >= 0. n() traga
        // basura a 0, así que se valida con Number() directo: un
        // descuento no numérico o negativo es error de datos, no 0.
        const descRaw = it.descuento == null || it.descuento === '' ? 0 : Number(it.descuento);
        if (!isFinite(descRaw) || descRaw < 0)
          throw new Error('El descuento de "' + it.nombre + '" no es válido: debe ser 0 o mayor');
      }
      const items: import('../types').ItemVenta[] = [];
      let tot = 0;
      let gan = 0;
      const todos: import('../types').LoteUsado[] = [];
      for (const it of ventasStore.carrito) {
        const c = n(it.cant);
        const prCat = n(it.precio);
        // P12: el cliente paga el catálogo menos el descuento por
        // unidad (limitado al catálogo: nunca negativo). El FIFO no se
        // toca: el costo depende de la cantidad, no del precio cobrado.
        const descRaw = it.descuento == null || it.descuento === '' ? 0 : Number(it.descuento);
        const descuentoUnitario = m(Math.min(Math.max(descRaw, 0), prCat));
        const pr = precioConDescuento(prCat, descRaw);
        // Solo se guarda el catálogo cuando hubo descuento: sin él la
        // venta queda con la forma de siempre.
        const conDescuento = descuentoUnitario > 0 ? { precioOriginal: prCat, descuento: descuentoUnitario } : {};
        // Venta rápida (#9): sin FIFO ni lotes — el costo es el escrito
        // a mano (0 por defecto) y no se descuenta stock de nada.
        if (it.ventaRapida) {
          const costoTotal = m(n(it.costo || 0) * c);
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
        const f = lotesStore.calcFIFO(it.productoId, c);
        if (f.error) throw new Error('"' + it.nombre + '": ' + f.error);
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
        const precioFresco = new Map(frescos.filter((p) => p).map((p) => [p!.id, n(p!.precio)]));
        precioAnterior = ventasStore.carrito.some(
          (it) => !it.ventaRapida && precioFresco.has(it.productoId) && precioFresco.get(it.productoId) !== n(it.precio)
        );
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
      const enCurso = leerVentaEnCurso();
      const ventaId = enCurso && enCurso.huella === huella ? enCurso.id : genId('v');
      try {
        localStorage.setItem(CLAVE_VENTA_EN_CURSO, JSON.stringify({ id: ventaId, huella }));
      } catch (e) {
        // Sin la marca de venta en curso se pierde la idempotencia ante un
        // reintento (1.3): que quede rastro, aunque el cobro sigue.
        console.warn('cobro: no se pudo guardar la venta en curso', e);
      }
      let yaGuardada = false;
      try {
        yaGuardada = (await db.ventas.get(ventaId)) != null;
      } catch (e) {
        console.warn('No se pudo comprobar si la venta ya estaba guardada; se sigue con el cobro.', e);
      }
      if (yaGuardada) {
        localStorage.removeItem(CLAVE_VENTA_EN_CURSO);
        ventasStore.carrito = [];
        localStorage.removeItem('carritoPro');
        ui.cobroAbierto = false;
        procesandoVenta.value = false;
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
      const venta = {
        id: ventaId,
        fecha: new Date().toISOString(),
        items,
        total: tot,
        ganancia: gan,
        anulada: false,
        metodoPago: cobroModal.metodoPago,
        ...firma,
        ...(precioAnterior ? { precioAnterior: true } : {}),
      };

      // Venta fiada: el fiado nace en la MISMA transacción que la venta
      // (venta + lotes + fiado + cambios). Si la venta se deshace, se
      // deshace también el por cobrar; si el fiado falla, la venta no
      // queda cobrada sin su registro. La venta NO entra a caja (solo el
      // efectivo: ver ventasEfectivoTotal) y el libro debita Por cobrar.
      const esFiado = cobroModal.metodoPago === 'fiado';
      const fiado = esFiado
        ? nuevoFiado(venta, cobroModal.clienteNombre, cobroModal.fechaVencimiento || null, cobroModal.clienteId)
        : null;

      // Watchdog verificado (MEJORAS 1.3): si la operación supera el
      // timeout, antes de darla por perdida se comprueba si la venta
      // quedó guardada en la BD por su id; si se guardó, el flujo sigue
      // como éxito y el usuario NO vuelve a cobrarla.
      let guardadaTrasTimeout = false;
      await conWatchdogVerificado(
        'venta',
        db.transaction('rw', db.ventas, db.lotes, db.fiados, db.cambios, async () => {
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
          if (fiado) await db.fiados.put(fiado);
        }),
        async () => {
          const guardada = (await db.ventas.get(venta.id)) != null;
          if (guardada) guardadaTrasTimeout = true;
          return guardada;
        },
        timeoutMs,
        opcionesVerificacion
      );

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
      await recargarStoresRefs(
        [{ tabla: 'ventas', id: ventaId }],
        'ventas',
        'lotes',
        ...(esFiado ? ['fiados'] : []),
        'asientos'
      ).catch((e) => console.warn('cobro: no se pudieron regenerar los asientos (la venta ya está guardada)', e));

      // Venta confirmada: ya no hay venta en curso que reintentar.
      localStorage.removeItem(CLAVE_VENTA_EN_CURSO);

      // Liberar la UI de inmediato (evita "Procesando..." si una
      // notificacion se queda colgada por red lenta o SW no listo)
      ventasStore.carrito = [];
      localStorage.removeItem('carritoPro');
      ui.cobroAbierto = false;
      procesandoVenta.value = false;
      toastMsg(
        guardadaTrasTimeout
          ? `Venta guardada (tardó más de lo normal): ${fmt(tot)} — revisa el historial, no la cobres de nuevo`
          : esFiado
            ? `Venta fiada: ${fmt(tot)} — ${cobroModal.clienteNombre.trim()} debe ${fmt(tot)}`
            : `Venta exitosa: ${fmt(tot)}`
      );
      // Recibo digital (falta 4 del análisis de mercado): solo se
      // ofrece si el ajuste está activado (viene apagado por defecto);
      // con el ajuste apagado ofrecerRecibo no hace nada y la venta
      // termina como antes. El recibido sale del modal de cobro (0 =
      // pago exacto) y el cliente, del fiado.
      if (firmaSinSaber) {
        toastMsg(
          'No se pudo cargar quién cobra (¿sin internet?): la venta quedó firmada como jefe. Si la cobró un empleado, no quedó a su nombre.',
          TOAST.WARN
        );
      }
      recibo.ofrecerRecibo(venta, n(cobroModal.recibido), esFiado ? cobroModal.clienteNombre.trim() : undefined);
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
        if (window.Log)
          window.Log.evento('venta-error', {
            mensaje: e instanceof Error ? e.message : String(e),
            stack: e instanceof Error ? e.stack && e.stack.split('\n').slice(0, 3).join(' | ') : undefined,
          });
      } catch {
        // Best-effort (P2-B, 4.6): el evento de log no puede romper el cobro.
      }
    } finally {
      procesandoVenta.value = false;
    }
  }

  function cerrarCobro() {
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
    if (cobroModal.metodoPago === 'fiado') {
      if (!cobroModal.clienteId || !cobroModal.clienteNombre.trim()) {
        toastMsg('Elige el cliente de la lista o crea un deudor nuevo para vender fiado', TOAST.BAD);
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
      void (async () => {
        let veredicto;
        try {
          veredicto = await chequearLimiteCredito(cobroModal.clienteId, cobroModal.total);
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
          msg:
            veredicto.clienteNombre +
            ' tiene un límite de crédito de ' +
            fmt(veredicto.limite) +
            ' y ya debe ' +
            fmt(veredicto.saldo) +
            '. Con esta venta de ' +
            fmt(cobroModal.total) +
            ' quedaría debiendo ' +
            fmt(veredicto.nuevoSaldo) +
            '.\n\n¿Permitir la venta fiada de todos modos?',
          onOk: () => ui.pedirPin(() => void procesarVenta()),
        });
      })();
      return;
    }
    const recibido = n(cobroModal.recibido);
    if (!isFinite(recibido) || recibido <= 0) {
      // Sin monto recibido: pago exacto, sin vuelto.
      void procesarVenta();
      return;
    }
    const falta = m(cobroModal.total - recibido);
    if (falta > 0.01) {
      ui.confirmar({
        titulo: '⚠ Falta dinero',
        msg:
          'Recibiste ' +
          fmt(recibido) +
          ' y el total es ' +
          fmt(cobroModal.total) +
          ': faltan ' +
          fmt(falta) +
          '.\n\n¿Confirmar el cobro completo de todos modos?',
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
    sumarBillete,
    montoExacto,
    procesarVenta,
    confirmarPago,
    chequearLimiteCredito,
    cerrarCobro,
  };
}
