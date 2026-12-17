/**
 * Anulaciones de ventas e ítems desde VentasView (oleada 4: extraído
 * de la vista, sin cambio de comportamiento): confirmación + PIN.
 */
import { fmt, fmtCant } from '../../utils/formato';
import { itemsVenta } from '../../types';
import { useVentasStore, MOTIVOS_ANULACION } from '../../stores/useVentasStore';
import { useUIStore } from '../../stores/useUIStore';
import { TOAST } from '../../constants';
import { toastMsg } from '../../utils/toast';
import { mensajeErrorClaro } from '../../utils/errorClaro';

export function useAnulacionesVentas() {
  const ui = useUIStore();
  const ventasStore = useVentasStore();

  function anularProductoEnVenta(ventaId: string, itemIndex: number) {
    const v =
      ventasStore.ventas.find((x) => x.id === ventaId) || ventasStore.ventasVentana.find((x) => x.id === ventaId);
    if (!v || v.anulada) return;
    const item = itemsVenta(v)[itemIndex];
    if (!item) return;
    ui.pedirPin(() => {
      void (async () => {
        // FIX-A (R1 P-NUEVO): el MOTIVO es obligatorio también al anular
        // un ítem, igual que al anular la venta completa: se pide en una
        // línea y se guarda en el ítem; sin motivo no se anula.
        let motivo: string | null = null;
        while (motivo === null) {
          const r = await ui.preguntar({
            titulo: 'Motivo de la anulación',
            msg: '¿Por qué se anula este producto? El motivo queda guardado en la venta y en el reporte de anulaciones. Toca un motivo o escribe otro.',
            placeholder: 'Ej. producto dañado',
            opciones: [...MOTIVOS_ANULACION],
          });
          if (r === null) return;
          if (r.trim()) {
            motivo = r.trim();
          } else {
            toastMsg('El motivo es obligatorio para anular el producto', TOAST.BAD);
          }
        }
        ui.confirmar({
          titulo: 'Anular producto',
          msg: `¿Anular "${item.nombre}" (${fmtCant(item.cantidad)} × ${fmt(item.precio)}) de esta venta? Motivo: «${motivo}». Se restaura el stock y se ajusta el total.`,
          onOk: async () => {
            try {
              await ventasStore.anularProductoEnVenta(ventaId, itemIndex, motivo);
              toastMsg('Producto anulado');
            } catch (e) {
              toastMsg(mensajeErrorClaro(e), TOAST.BAD);
            }
          },
        });
      })();
    });
  }

  function anularVenta(id: string) {
    // Operación destructiva (restaura stock de TODOS los ítems y revierte el
    // total): mismo PIN que la anulación por ítem — antes no lo pedía y era
    // más fácil anular la venta completa que un solo ítem.
    // #6 (lote N1): el MOTIVO es obligatorio — se pide en una línea y se
    // guarda en la venta; sin motivo no se anula. Si se deja vacío se
    // vuelve a pedir; cancelar el prompt cancela la anulación.
    ui.pedirPin(() => {
      void (async () => {
        let motivo: string | null = null;
        while (motivo === null) {
          const r = await ui.preguntar({
            titulo: 'Motivo de la anulación',
            msg: '¿Por qué se anula esta venta? El motivo queda guardado en el historial y en el reporte de anulaciones. Toca un motivo o escribe otro.',
            placeholder: 'Ej. cliente se arrepintió',
            opciones: [...MOTIVOS_ANULACION],
          });
          if (r === null) return;
          if (r.trim()) {
            motivo = r.trim();
          } else {
            toastMsg('El motivo es obligatorio para anular la venta', TOAST.BAD);
          }
        }
        ui.confirmar({
          titulo: 'Anular venta',
          msg: `¿Anular esta venta por completo? Motivo: «${motivo}». Se restaura el stock de todos sus productos.`,
          onOk: async () => {
            try {
              await ventasStore.anularVenta(id, motivo);
              toastMsg('Venta anulada');
            } catch (e) {
              toastMsg(mensajeErrorClaro(e), TOAST.BAD);
            }
          },
        });
      })();
    });
  }

  return { anularProductoEnVenta, anularVenta };
}
