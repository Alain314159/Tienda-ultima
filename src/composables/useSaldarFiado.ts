/**
 * Saldar en 1 toque con Deshacer durable (oleada 1, frentes 20/43).
 *
 * Un solo camino para las tres superficies que saldan: Fiados, la
 * ficha del cliente y el abono por el total en el modal. Saldar ya
 * no pide diálogo («Saldar $X» dice el monto en el botón); la vuelta
 * atrás es la barra global persistida 10 min (BarraDeshacer), que
 * deshace corrigiendo el abono a 0 con rastro. El recibo ya no se
 * ofrece automáticamente: vive como botón [Recibo] en la barra.
 */
import type { Fiado } from '../types';
import { estadoFiadoDe } from '../types';
import { useFiadosStore, abonoRecienRegistradoDe, deudaTotalCliente } from '../stores/useFiadosStore';
import { useConfigStore } from '../stores/useConfigStore';
import { guardarDeshacerSaldar } from '../services/deshacerSaldar';

export function useSaldarFiado() {
  const fiadosStore = useFiadosStore();
  const configStore = useConfigStore();

  /**
   * Si el fiado quedó pagado, registra el pendiente de deshacer con
   * la deuda total que le queda al cliente en otros fiados (#21: la
   * barra nunca dice «ya no debe nada» debiendo otra cosa).
   * Devuelve true si la barra quedó ofrecida.
   */
  async function registrarDeshacerSiPagado(actualizado: Fiado): Promise<boolean> {
    if (estadoFiadoDe(actualizado) !== 'pagado') return false;
    // El recién registrado (por registradaEn): si el abono que saldó
    // fue retroactivo, el «último» por fecha del hecho sería otro y
    // Deshacer corregiría el abono equivocado.
    const abono = abonoRecienRegistradoDe(actualizado);
    if (!abono) return false;
    await guardarDeshacerSaldar({
      fiado: actualizado,
      abono,
      deudaRestante: deudaTotalCliente(fiadosStore.fiados, actualizado),
      periodoInicio: configStore.cfg.periodoInicio ?? null,
    });
    return true;
  }

  /** Salda el fiado completo (1 toque) y ofrece Deshacer en la barra. */
  async function saldarConDeshacer(fiadoId: string): Promise<Fiado> {
    const actualizado = await fiadosStore.saldarFiado(fiadoId);
    await registrarDeshacerSiPagado(actualizado);
    return actualizado;
  }

  return { saldarConDeshacer, registrarDeshacerSiPagado };
}
