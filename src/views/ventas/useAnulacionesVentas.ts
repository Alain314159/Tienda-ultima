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
import { useUIStore } from '../../stores/useUIStore';
import { TOAST } from '../../constants';
import { toastMsg } from '../../utils/toast';
import { mensajeErrorClaro } from '../../utils/errorClaro';

/** Motivo que viene elegido en el diálogo (se puede cambiar o escribir otro). */
export const MOTIVO_ANULACION_PRESELECCIONADO = 'Error de registro';

export function useAnulacionesVentas() {
  const ui = useUIStore();
  const ventasStore = useVentasStore();
  // Doble toque: una anulación en curso por venta no se relanza.
  const enCurso = new Set<string>();

  async function pedirMotivo(titulo: string, frase: string): Promise<string | null> {
    const r = await ui.preguntar({
      titulo,
      msg: frase + ' Motivo (queda guardado en el historial y en el reporte):',
      placeholder: 'Ej. cliente se arrepintió',
      value: MOTIVO_ANULACION_PRESELECCIONADO,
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

  return { anularProductoEnVenta, anularVenta };
}
