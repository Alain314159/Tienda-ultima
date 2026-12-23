/**
 * Movimiento del dueño en CajaView (ADR-0016, sin socios, 2026-12-22):
 * meter dinero y sacar dinero, sin selectores de socio ni de
 * ganancia/capital. Por dentro se escribe en las tablas de siempre
 * (`capital` sin socioId al meter; `retiros` con los tipoRetiro de
 * siempre al sacar, ver registrarSalidaDueno), así que un teléfono en
 * la versión anterior y un respaldo viejo entienden las filas igual.
 */
import { ref, nextTick, type Ref } from 'vue';
import { mostrarError } from '../../utils/errorClaro';
import type GastoForm from '../../components/GastoForm.vue';
import { useCapitalStore } from '../../stores/useCapitalStore';
import { useUIStore } from '../../stores/useUIStore';
import { toastMsg } from '../../utils/toast';
import { comportamientoScroll } from '../../utils/navegacion';

export function useMovimientoDuenoCaja(deps: {
  gastoAbierto: Ref<boolean>;
  gastoFormRef: Ref<InstanceType<typeof GastoForm> | null>;
}) {
  const { gastoAbierto, gastoFormRef } = deps;
  const ui = useUIStore();
  const capitalStore = useCapitalStore();

  // Formularios locales a la vista (antes retiro/aporte con selector
  // de socio y de ganancia/capital; ahora solo monto y concepto/nota).
  const sacarForm = ref({ monto: '', concepto: '' });
  const meterForm = ref({ monto: '', nota: '' });

  function sacarDinero() {
    // Sacar dinero de la caja pide el PIN si está activo (mismo criterio
    // que el antiguo retiro/reparto).
    ui.pedirPin(async () => {
      try {
        await capitalStore.registrarSalidaDueno({ ...sacarForm.value });
        sacarForm.value = { monto: '', concepto: '' };
        ui.retiroAbierto = false;
        toastMsg('Dinero sacado');
      } catch (e) {
        mostrarError(e, { contexto: 'No se pudo sacar el dinero' });
      }
    });
  }

  async function meterDinero() {
    try {
      // Sin socioId: queda como dinero metido por el dueño (la fila de
      // `capital` de siempre, que la versión anterior lee como aporte
      // general).
      await capitalStore.registrarAporte({ monto: meterForm.value.monto, nota: meterForm.value.nota });
      meterForm.value = { monto: '', nota: '' };
      ui.aporteAbierto = false;
      toastMsg('Dinero metido');
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudo meter el dinero' });
    }
  }

  /** Editar un gasto desde el historial único: abre el formulario y lo precarga. */
  async function editarGastoHistorial(id: string) {
    gastoAbierto.value = true;
    await nextTick();
    gastoFormRef.value?.editarGasto(id);
    document.getElementById('ref-gasto')?.scrollIntoView({ behavior: comportamientoScroll(), block: 'center' });
  }

  function eliminarGastoHistorial(id: string) {
    gastoFormRef.value?.eliminarGasto(id);
  }

  return {
    sacarForm,
    meterForm,
    sacarDinero,
    meterDinero,
    editarGastoHistorial,
    eliminarGastoHistorial,
  };
}
