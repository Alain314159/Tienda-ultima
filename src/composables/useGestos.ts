/**
 * Composable de gestos táctiles.
 *
 * - Swipe horizontal entre secciones: delegado a VueUse `useSwipe`
 *   (librería ya instalada; listeners, umbral y dirección gestionados).
 *   R3 P11: el swipe NO arranca dentro de un contenedor con scroll
 *   horizontal (atributo `data-sin-swipe`, p. ej. la fila de Favoritos
 *   de Ventas), para que el gesto no robe su desplazamiento.
 * - Pull-to-refresh: implementación propia (~60 líneas) — no existe
 *   librería mantenida que lo cubra sin traer un framework UI completo
 *   (pulltorefresh-js está abandonado; Vant/Ionic son frameworks enteros).
 *
 * Se crea una sola vez en App.vue (shell).
 */
import { ref, type Ref } from 'vue';
import { useSwipe } from '@vueuse/core';
import type { Router } from 'vue-router';
import { useUIStore } from '../stores/useUIStore';
import { useNubeStore } from '../stores/useNubeStore';
import { useRedTiendaStore } from '../stores/useRedTiendaStore';
import { online as conectividadOnline } from '../services/conectividad';
import { fmtUltimaSync } from '../utils/formato';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { recargarLocalSelectivo } from '../stores/recarga';

// Secciones navegables con swipe horizontal: el orden de la barra
// inferior (oleada 1: Fiados dentro, Compras en Más). Desde destinos
// de Más (Compras, Caja, Resúmenes, Clientes) el swipe no hace nada.
export const SECCIONES_SWIPE = ['dashboard', 'ventas', 'fiados', 'inventario'];

/**
 * @param router router de la app
 * @param secActual getter de la sección/ruta actual
 * @param target ref del elemento <main> sobre el que se escuchan los gestos
 */
export function useGestos(router: Router, secActual: () => string, target: Ref<HTMLElement | null>) {
  const ui = useUIStore();

  const pullDist = ref(0);
  const refrescando = ref(false);

  let _pullStartY = 0;
  let _pulling = false;
  let _swipeStartTime = 0;
  let _inicioEnInput = false;
  /** R3 P11: el swipe empezó dentro de un scroll horizontal (Favoritos): no cambiar de sección. */
  let _inicioEnScrollHorizontal = false;

  // ===== SWIPE HORIZONTAL (VueUse useSwipe, umbral 30px) =====
  const { isSwiping, direction, lengthX, lengthY } = useSwipe(target, {
    threshold: 30,
    onSwipeStart: (e: TouchEvent) => {
      _swipeStartTime = Date.now();
      const t = e.target as HTMLElement | null;
      _inicioEnInput =
        !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      _inicioEnScrollHorizontal = !!t?.closest('[data-sin-swipe]');
    },
    onSwipeEnd: () => {
      if (_inicioEnInput || _inicioEnScrollHorizontal || _gestoBloqueado()) return;
      const dx = Math.abs(lengthX.value);
      const dy = Math.abs(lengthY.value);
      // Compromiso original: >80px, horizontal dominante (1.5x) y <1s
      if (dx > 80 && dx > dy * 1.5 && Date.now() - _swipeStartTime < 1000) {
        if (direction.value === 'left') irSeccionSiguiente();
        else if (direction.value === 'right') irSeccionAnterior();
      }
    },
  });

  function _gestoBloqueado() {
    // Toda capa abierta bloquea el gesto (frente 25, pieza D): la lista
    // dice la verdad, no solo las capas que el overlay tapaba en la práctica.
    return (
      ui.ajustesAbierto ||
      ui.masAbierto ||
      ui.cobroAbierto ||
      ui.reciboAbierto ||
      ui.confirm.activo ||
      ui.prompt.activo ||
      ui.retiroAbierto ||
      ui.aporteAbierto ||
      ui.shareSheetAbierto ||
      ui.busquedaGlobalAbierta ||
      ui.backupPanelAbierto ||
      ui.statusPanelAbierto ||
      ui.cuentaAbierta ||
      ui.syncAbierto ||
      ui.hayDialogoLocal
    );
  }

  // ===== PULL-TO-REFRESH (propio) =====
  /**
   * Deslizar hacia abajo sincroniza de verdad (2026-12-23): antes solo
   * recargaba los stores locales y decía «Datos actualizados» aunque
   * no hubiera bajado nada nuevo. Ahora: indicador visible mientras
   * sincroniza (el del gesto y el de la cabecera), vuelta real por el
   * camino que toque (red local o nube, restaurando la sesión si aún
   * no se restauró) y resultado honesto. Sin recarga total al final
   * (z16 frente 34): la vuelta ya recarga selectivamente lo que bajó
   * (`recargarTrasSync`) y sin red/pausa los datos en memoria ya son
   * los de este teléfono; recargar las 19 tablas + regenerar el libro
   * entero solo congelaba la vista con historial grande.
   * «Actualizado · hoy HH:MM», «Sin conexión…» o el motivo que sea.
   * Sin nube ni equipo, lo dice tal cual (los datos ya están en memoria).
   */
  async function onPullRefresh() {
    if (refrescando.value) return;
    refrescando.value = true;
    const nube = useNubeStore();
    try {
      if (nube.syncPausada) {
        toastMsg(
          'Sincronización en pausa tras restaurar una copia. Se muestran los datos de este teléfono.',
          TOAST.WARN
        );
        return;
      }
      const haySesionGuardada = !!nube.sesionCorreo || !!nube.sesionGuardadaCorreo;
      const sinRed = !conectividadOnline.value || (typeof navigator !== 'undefined' && navigator.onLine === false);
      // Sin internet y sin equipo local no hay camino posible: no se
      // intenta una vuelta condenada a fallar con reintentos.
      if (sinRed && !useRedTiendaStore().hayEquipo) {
        if (!haySesionGuardada) {
          // Sin sesión el «actualizados» tiene que ser verdad: se
          // relee lo local antes de decirlo (revisión P2).
          await recargarLocalSelectivo();
          toastMsg('Datos de este teléfono actualizados. Sin sesión de nube conectada.', TOAST.OK);
        } else {
          const fecha = fmtUltimaSync(nube.ultimaSync, nube.ahoraMs);
          toastMsg(
            fecha
              ? `Sin conexión. Última sincronización: ${fecha}.`
              : 'Sin conexión. Todavía no hay una sincronización completa.',
            TOAST.WARN
          );
        }
        return;
      }
      // La sesión puede no estar restaurada aún (arranque reciente):
      // el gesto es una acción del usuario, se restaura ahora. Si no
      // se puede, el camino local (si hay equipo) aún puede sincronizar.
      let sesionNoActiva = false;
      if (!sinRed && haySesionGuardada && !nube.sesionCorreo) {
        const restaurada = await nube.restaurarSesion();
        sesionNoActiva = restaurada === 'invalida' || restaurada === 'sin-sesion';
      }
      const por = await nube.sincronizarPorCamino();
      if (por === 'local') {
        toastMsg('Actualizado por red local.', TOAST.OK);
      } else if (por === 'nube') {
        const fecha = fmtUltimaSync(nube.ultimaSync, nube.ahoraMs);
        toastMsg(fecha ? `Actualizado · ${fecha}` : 'Actualizado.', TOAST.OK);
      } else if (por === 'error') {
        toastMsg('No se pudo sincronizar. Revisa la conexión e inténtalo de nuevo.', TOAST.WARN);
      } else if (!haySesionGuardada) {
        await recargarLocalSelectivo();
        toastMsg('Datos de este teléfono actualizados. Sin sesión de nube conectada.', TOAST.OK);
      } else if (sesionNoActiva) {
        toastMsg('La sesión de nube no está activa. Entra desde «Nube y cuenta» para sincronizar.', TOAST.WARN);
      } else {
        const fecha = fmtUltimaSync(nube.ultimaSync, nube.ahoraMs);
        toastMsg(fecha ? `Sin conexión. Última sincronización: ${fecha}.` : 'Sin conexión.', TOAST.WARN);
      }
    } catch (e) {
      console.warn('gestos: sincronización tras pull-to-refresh falló', e);
      toastMsg('No se pudo actualizar. Inténtalo de nuevo.', TOAST.WARN);
    } finally {
      setTimeout(() => {
        refrescando.value = false;
        pullDist.value = 0;
      }, 500);
    }
  }

  function onTouchStart(e: TouchEvent) {
    if (_gestoBloqueado()) return;
    const el = e.target as HTMLElement | null;
    const esInput =
      !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
    if (esInput) return;

    const toque = e.touches[0];
    if (toque && window.scrollY <= 0) {
      _pullStartY = toque.clientY;
      _pulling = true;
    }
  }

  function onTouchMove(e: TouchEvent) {
    // Un swipe horizontal activo (VueUse) cancela el pull
    if (isSwiping.value && (direction.value === 'left' || direction.value === 'right')) {
      _pulling = false;
      pullDist.value = 0;
      return;
    }
    const toque = e.touches[0];
    if (_pulling && toque) {
      const dy = toque.clientY - _pullStartY;
      if (dy > 0) pullDist.value = Math.min(dy, 90);
    }
  }

  function onTouchEnd() {
    if (_pulling) {
      if (pullDist.value >= 70) onPullRefresh();
      _pulling = false;
      setTimeout(() => {
        pullDist.value = 0;
      }, 300);
    }
  }

  function irSeccionSiguiente() {
    const idx = SECCIONES_SWIPE.indexOf(secActual());
    if (idx < 0 || idx >= SECCIONES_SWIPE.length - 1) return;
    void router.replace({ name: SECCIONES_SWIPE[idx + 1] });
  }

  function irSeccionAnterior() {
    const idx = SECCIONES_SWIPE.indexOf(secActual());
    if (idx <= 0) return;
    void router.replace({ name: SECCIONES_SWIPE[idx - 1] });
  }

  return {
    pullDist,
    refrescando,
    onPullRefresh,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    irSeccionSiguiente,
    irSeccionAnterior,
  };
}
