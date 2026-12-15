/**
 * Registra un diálogo local de vista en el UI store mientras está
 * abierto (oleada 2, punto 9), para que el botón atrás de Android lo
 * cierre a él antes de navegar o minimizar.
 *
 * `cerrar` es la función de la vista que cierra el diálogo; si hay
 * algo tecleado debe pedir confirmación antes de descartarlo (como
 * el cobro), para que atrás nunca pierda lo escrito sin avisar.
 * Al desmontar la vista el registro se quita solo.
 */
import { watch, onUnmounted, type Ref } from 'vue';
import { useUIStore } from '../stores/useUIStore';

export function useDialogoLocal(id: string, abierto: Ref<boolean>, cerrar: () => void) {
  const ui = useUIStore();
  let desregistrar: (() => void) | null = null;
  watch(
    abierto,
    (estaAbierto) => {
      if (estaAbierto && !desregistrar) {
        desregistrar = ui.registrarDialogoLocal(id, cerrar);
      } else if (!estaAbierto && desregistrar) {
        desregistrar();
        desregistrar = null;
      }
    },
    { immediate: true }
  );
  onUnmounted(() => {
    if (desregistrar) desregistrar();
    desregistrar = null;
  });
}
