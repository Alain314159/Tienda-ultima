/**
 * Entrada del empleado en CuentaNube (oleada 4: extraída del
 * componente, sin cambio de comportamiento; dormida tras ADR-0015).
 * Login directo con usuario + contraseña (ADR-0013).
 */
import { ref } from 'vue';
import { textoError } from '../../utils/errorClaro';
import { cargarStoresEmpleados, empleadoSiCargado } from '../../stores/empleadosDormidos';
import { useNubeStore } from '../../stores/useNubeStore';
import { toastMsg } from '../../utils/toast';
import { Log } from '../../services/logger';

export function useEmpleadoCuentaNube() {
  // Dormir de verdad (ADR-0015): el store real se pide por import()
  // dinámico al entrar como empleado (esta pantalla solo existe con
  // la llave encendida); hasta entonces no se descarga nada dormido.
  const empleado = () => empleadoSiCargado();
  const nube = useNubeStore();

  const empUsuario = ref('');
  const empClave = ref('');
  /** Contraseña para entrar en la nube (se pide de nuevo: nunca se guarda). */
  const empClaveNube = ref('');
  const empOcupado = ref(false);
  const empAviso = ref('');

  /**
   * Entra como empleado con usuario + contraseña (LOGIN DIRECTO, rediseño
   * 2026-12-07): con internet entra en la cuenta de Auth y baja el
   * registro si el teléfono no lo tiene; sin internet verifica en local
   * (vale si ya entró antes en este teléfono).
   */
  async function entrarEmpleado(): Promise<void> {
    if (empOcupado.value) return;
    empOcupado.value = true;
    empAviso.value = '';
    try {
      await cargarStoresEmpleados();
      await empleado().iniciarSesion(empUsuario.value, empClave.value);
      empClave.value = '';
      toastMsg(`Sesión de empleado: ${empleado().empleadoActivo?.nombre ?? ''}`);
    } catch (e) {
      empAviso.value = textoError(e, { contexto: 'No se pudo entrar' });
      Log.error('CuentaNube: entrar como empleado falló', e);
    } finally {
      empOcupado.value = false;
    }
  }

  /**
   * Entra en la nube con la sesión local ya abierta (el vínculo estaba
   * pendiente: la cuenta aún no existía o nunca se entró con internet).
   * Vuelve a entrar con el usuario de la sesión y la contraseña: el
   * login directo crea la sesión de nube y baja la membresía. Si el jefe
   * aún no creó la cuenta, el error lo dice y el vínculo sigue pendiente.
   */
  async function entrarNubeEmpleado(): Promise<void> {
    if (empOcupado.value) return;
    const usuario = empleado().empleadoActivo?.usuario;
    if (!usuario) return;
    empOcupado.value = true;
    empAviso.value = '';
    try {
      await cargarStoresEmpleados();
      await empleado().iniciarSesion(usuario, empClaveNube.value);
      empClaveNube.value = '';
      // El login pudo caer al local (contraseña de la nube distinta o
      // cuenta aún no creada): no decir «lista» si no fue por nube.
      if (empleado().entradaPorNube) {
        toastMsg('Cuenta en la nube lista');
        // La membresía baja con la próxima vuelta: se fuerza una para que
        // el vínculo se vea ya como vinculado.
        void nube.sincronizarAhora({ origen: 'manual' });
      } else {
        empAviso.value =
          'No se pudo entrar en la nube con esa contraseña: pídele al jefe que cree tu cuenta en Equipo o que actualice tu contraseña en la nube.';
      }
    } catch (e) {
      empAviso.value = textoError(e, { contexto: 'No se pudo entrar en la nube' });
      Log.error('CuentaNube: entrar en la nube como empleado falló', e);
    } finally {
      empOcupado.value = false;
    }
  }

  /** Cierra la sesión del empleado: la local y la de nube (ver `cerrarSesion`). */
  function salirEmpleado(): void {
    void empleado().cerrarSesion();
    toastMsg('Sesión de empleado cerrada');
  }

  return {
    empUsuario,
    empClave,
    empClaveNube,
    empOcupado,
    empAviso,
    entrarEmpleado,
    entrarNubeEmpleado,
    salirEmpleado,
  };
}
