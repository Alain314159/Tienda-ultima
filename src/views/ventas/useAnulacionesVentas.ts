/**
 * Anulaciones de ventas e ítems desde VentasView (oleada 1, ventas 7:
 * UN solo diálogo). Antes eran tres pasos (PIN → motivo →
 * confirmar); ahora el diálogo trae el motivo preseleccionado, dice
 * en una frase qué pasará y el PIN —solo si está activo— se pide al
 * guardar, no antes. Sin motivo no se anula nada.
 */
import { fmt, fmtCant } from '../../utils/formato';
import { itemsVenta } from '../../types';
import { useVentasStore, MOTIVOS_ANULACION } from '../../stores/useVentasStore';
import { useProductosStore } from '../../stores/useProductosStore';
import { useLotesStore } from '../../stores/useLotesStore';
import { fraseDineroDevolucion, type CambioDevolucion } from '../../stores/ventas/devoluciones';
import { useUIStore } from '../../stores/useUIStore';
import { TOAST } from '../../constants';
import { toastMsg } from '../../utils/toast';
import { mensajeErrorClaro } from '../../utils/errorClaro';
import { parsearNumeroTexto } from '../../utils/numero';

/** Motivo que viene elegido en el diálogo (se puede cambiar o escribir otro). */
export const MOTIVO_ANULACION_PRESELECCIONADO = 'Error de registro';

export function useAnulacionesVentas() {
  const ui = useUIStore();
  const ventasStore = useVentasStore();
  // Doble toque: una anulación en curso por venta no se relanza.
  const enCurso = new Set<string>();

  async function pedirMotivo(
    titulo: string,
    frase: string,
    preseleccionado = MOTIVO_ANULACION_PRESELECCIONADO
  ): Promise<string | null> {
    const r = await ui.preguntar({
      titulo,
      msg: frase + ' Motivo (queda guardado en el historial y en el reporte):',
      placeholder: 'Ej. cliente se arrepintió',
      value: preseleccionado,
      opciones: [...MOTIVOS_ANULACION],
    });
    if (r === null) return null;
    if (!r.trim()) {
      toastMsg('El motivo es obligatorio para anular: no se anuló nada', TOAST.BAD);
      return null;
    }
    return r.trim();
  }

  function anularProductoEnVenta(ventaId: string, itemIndex: number) {
    const v =
      ventasStore.ventas.find((x) => x.id === ventaId) || ventasStore.ventasVentana.find((x) => x.id === ventaId);
    if (!v || v.anulada) return;
    const item = itemsVenta(v)[itemIndex];
    if (!item || item.anulado) return;
    const clave = ventaId + ':' + itemIndex;
    if (enCurso.has(clave) || ui.prompt.activo) return;
    void (async () => {
      const motivo = await pedirMotivo(
        'Anular producto',
        `Se anulará «${item.nombre}» (${fmtCant(item.cantidad)} × ${fmt(item.precio)}): vuelve su stock y se ajusta el total de la venta.`
      );
      if (!motivo) return;
      // PIN solo al guardar, si está activo (pedirPin pasa de largo
      // si no): ya no es el primer paso de tres.
      ui.pedirPin(() => {
        if (enCurso.has(clave)) return;
        enCurso.add(clave);
        void (async () => {
          try {
            await ventasStore.anularProductoEnVenta(ventaId, itemIndex, motivo);
            toastMsg('Producto anulado');
          } catch (e) {
            toastMsg(mensajeErrorClaro(e), TOAST.BAD);
          } finally {
            enCurso.delete(clave);
          }
        })();
      });
    })();
  }

  function anularVenta(id: string) {
    const v = ventasStore.ventas.find((x) => x.id === id) || ventasStore.ventasVentana.find((x) => x.id === id);
    if (!v || v.anulada || enCurso.has(id) || ui.prompt.activo) return;
    void (async () => {
      const motivo = await pedirMotivo(
        'Anular venta',
        `Se anulará esta venta de ${fmt(v.total)} por completo: vuelve el stock de todos sus productos y deja de contar en caja y ganancia.`
      );
      if (!motivo) return;
      ui.pedirPin(() => {
        if (enCurso.has(id)) return;
        enCurso.add(id);
        void (async () => {
          try {
            await ventasStore.anularVenta(id, motivo);
            toastMsg('Venta anulada');
          } catch (e) {
            toastMsg(mensajeErrorClaro(e), TOAST.BAD);
          } finally {
            enCurso.delete(id);
          }
        })();
      });
    })();
  }

  /**
   * Devolver (parcial o total) o cambiar un producto de la venta.
   * Vale también en período cerrado: la corrección se fecha hoy.
   * Cantidad → (producto y cantidad del cambio) → motivo → PIN al
   * guardar, si está activo, igual que anular.
   */
  function devolverOCambiar(ventaId: string, itemIndex: number, esCambio: boolean) {
    const v =
      ventasStore.ventas.find((x) => x.id === ventaId) || ventasStore.ventasVentana.find((x) => x.id === ventaId);
    if (!v || v.anulada) return;
    const item = itemsVenta(v)[itemIndex];
    if (!item || item.anulado || !(item.cantidad > 0)) return;
    const clave = 'dev:' + ventaId + ':' + itemIndex;
    if (enCurso.has(clave) || ui.prompt.activo) return;
    void (async () => {
      const cantTexto = await ui.preguntar({
        titulo: esCambio ? 'Cambiar producto' : 'Devolver producto',
        msg:
          `¿Cuánto devuelve de «${item.nombre}»? Quedan ${fmtCant(item.cantidad)}${item.unidad ? ' ' + item.unidad : ''} vendidos a ${fmt(item.precio)}${item.unidad ? ' por ' + item.unidad : ''}. ` +
          'El stock vuelve a su lote y el dinero se ajusta según cómo pagó' +
          (v.metodoPago === 'fiado' ? ' (baja la deuda; el exceso abonado vuelve en efectivo).' : '.'),
        placeholder: 'Cantidad',
        value: String(item.cantidad),
      });
      if (cantTexto === null) return;
      const cantidad = parsearNumeroTexto(cantTexto, false);
      if (!(cantidad > 0) || cantidad > item.cantidad) {
        toastMsg(
          'Cantidad no válida: quedan ' +
            fmtCant(item.cantidad) +
            (item.unidad ? ' ' + item.unidad : '') +
            ' de «' +
            item.nombre +
            '»',
          TOAST.BAD
        );
        return;
      }
      let cambio: CambioDevolucion | null = null;
      if (esCambio) {
        const stockMap = useLotesStore().stockMap;
        const conStock = useProductosStore().prodsActivos.filter((pr) => (stockMap[pr.id] || 0) > 0);
        if (conStock.length === 0) {
          toastMsg('No hay productos con existencia para el cambio', TOAST.BAD);
          return;
        }
        const nombreTexto = await ui.preguntar({
          titulo: 'Producto del cambio',
          msg: '¿Qué se lleva el cliente? Escribe el nombre tal cual o toca una opción.',
          placeholder: 'Nombre del producto',
          opciones: conStock.slice(0, 8).map((pr) => pr.nombre),
        });
        if (nombreTexto === null) return;
        const producto = conStock.find((pr) => pr.nombre.toLowerCase() === nombreTexto.trim().toLowerCase());
        if (!producto) {
          toastMsg('Ese producto no está con existencia: no se hizo el cambio', TOAST.BAD);
          return;
        }
        const cantNuevaTexto = await ui.preguntar({
          titulo: 'Cantidad del cambio',
          msg: `¿Cuánto se lleva de «${producto.nombre}» a ${fmt(producto.precio)}${producto.unidad ? ' por ' + producto.unidad : ''}? Hay ${fmtCant(stockMap[producto.id] || 0)}${producto.unidad ? ' ' + producto.unidad : ''}.`,
          placeholder: 'Cantidad',
          value: producto.porPeso ? '0.5' : '1',
        });
        if (cantNuevaTexto === null) return;
        const cantidadNueva = parsearNumeroTexto(cantNuevaTexto, false);
        if (!(cantidadNueva > 0)) {
          toastMsg('Cantidad del cambio no válida', TOAST.BAD);
          return;
        }
        cambio = { productoId: producto.id, cantidad: cantidadNueva };
      }
      const motivo = await pedirMotivo(
        esCambio ? 'Confirmar cambio' : 'Confirmar devolución',
        esCambio
          ? `Se cambiarán ${fmtCant(cantidad)} de «${item.nombre}» por el producto elegido; la diferencia se ajusta según cómo pagó.`
          : `Se devolverán ${fmtCant(cantidad)} de «${item.nombre}» (${fmt(cantidad * item.precio)}): vuelve su stock y se ajusta el dinero.`,
        'Devolución del cliente'
      );
      if (!motivo) return;
      ui.pedirPin(() => {
        if (enCurso.has(clave)) return;
        enCurso.add(clave);
        void (async () => {
          try {
            const r = await ventasStore.devolverVenta(ventaId, [{ itemIndex, cantidad }], motivo, { cambio });
            toastMsg(
              r.sinCambio
                ? 'Ya estaba registrada: no se duplicó'
                : (esCambio ? 'Cambio registrado: ' : 'Devolución registrada: ') + fraseDineroDevolucion(r.devolucion)
            );
          } catch (e) {
            toastMsg(mensajeErrorClaro(e), TOAST.BAD);
          } finally {
            enCurso.delete(clave);
          }
        })();
      });
    })();
  }

  function devolverProductoEnVenta(ventaId: string, itemIndex: number) {
    devolverOCambiar(ventaId, itemIndex, false);
  }

  function cambiarProductoEnVenta(ventaId: string, itemIndex: number) {
    devolverOCambiar(ventaId, itemIndex, true);
  }

  return { anularProductoEnVenta, anularVenta, devolverProductoEnVenta, cambiarProductoEnVenta };
}
