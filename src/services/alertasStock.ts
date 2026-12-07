/**
 * Alertas de stock (C-M4, lote r16).
 *
 * Parte del viejo `useNotificacionesStore` (que mezclaba envío push
 * con chequeos periódicos y alertas de agotados): todo lo que avisa
 * de stock — el aviso diario de «Stock bajo» y el watcher de
 * productos agotados/recuperados — vive aquí como funciones puras de
 * servicio. El store conserva el envío (`enviarNotif`), los permisos
 * y los timers, y les pasa su `enviarNotif` como parámetro.
 */
import { EPSILON_STOCK } from '../utils/numero';
import { hoyLocal } from '../utils/fecha';
import { vib } from '../utils/haptics';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { esNativo } from './platform';
import { useConfigStore } from '../stores/useConfigStore';
import { useProductosStore } from '../stores/useProductosStore';
import { useLotesStore } from '../stores/useLotesStore';
import type { Producto } from '../types';

/** La función de envío del store (push nativo o web). */
export type EnviarNotif = (titulo: string, cuerpo: string) => Promise<unknown>;

/**
 * Aviso diario de «Stock bajo» (sección 1 de `chequearNotificaciones`).
 * Devuelve true si avisó (el llamador marca `cambio` para guardar cfg).
 */
export async function avisarStockBajo(enviarNotif: EnviarNotif): Promise<boolean> {
  const configStore = useConfigStore();
  const productosStore = useProductosStore();
  const hoy = hoyLocal();
  const bajo = productosStore.productosAgotados.length + productosStore.productosBajoStock.length;
  if (bajo > 0 && configStore.cfg.ultimaNotifStock !== hoy) {
    enviarNotif('Stock bajo', bajo + ' producto(s) en alerta');
    configStore.cfg.ultimaNotifStock = hoy;
    return true;
  }
  return false;
}

/**
 * Watcher de agotados: compara el stock actual con los productos ya
 * avisados y notifica los nuevos agotados (y anuncia los recuperados).
 */
export async function chequearAgotados(enviarNotif: EnviarNotif): Promise<void> {
  try {
    const configStore = useConfigStore();
    const productosStore = useProductosStore();
    const avisados = new Set(configStore.cfg.productosAvisados || []);
    const nuevosAgotados: Producto[] = [];
    const recuperados: Producto[] = [];

    // REN-P3: `stockMap[p.id]` en vez de `stock(p.id)`: el chequeo
    // recorre TODOS los productos activos y `stock()` escanea todos
    // los lotes por producto (cada 5 min, en fondo). El umbral es el
    // épsilon único de M3 (≤ 0,001 no es existencia): el mapa crudo
    // puede traer polvo flotante (~1e-16) y un `> 0` exacto marcaría
    // «recuperado» un producto en cero real.
    const stocks = useLotesStore().stockMap;
    productosStore.prodsActivos.forEach((p) => {
      const stockActual = stocks[p.id] ?? 0;
      const yaAvisado = avisados.has(p.id);

      if (stockActual <= EPSILON_STOCK && !yaAvisado) {
        avisados.add(p.id);
        nuevosAgotados.push(p);
      } else if (stockActual > EPSILON_STOCK && yaAvisado) {
        avisados.delete(p.id);
        recuperados.push(p);
      }
    });

    if (nuevosAgotados.length === 0 && recuperados.length === 0) return;

    configStore.cfg.productosAvisados = Array.from(avisados);
    await configStore.guardarCfg();

    for (const p of nuevosAgotados) {
      try {
        await notificarAgotado(p, enviarNotif);
      } catch (e) {
        console.warn('notificarAgotado fallo', e);
      }
    }

    if (recuperados.length > 0) {
      toastMsg('✅ ' + recuperados.length + ' producto(s) volvieron al stock', TOAST.OK);
    }
  } catch (e) {
    console.error('chequearAgotados', e);
  }
}

export async function notificarAgotado(prod: Producto, enviarNotif: EnviarNotif): Promise<void> {
  const nombre = prod.nombre;

  // 1. Notificacion del sistema (con timeout interno, nunca bloquea).
  //    Guard por plataforma: en el WebView de Android no existe
  //    window.Notification (la via nativa es LocalNotifications, que
  //    enviarNotif elige solo) — sin este check los agotados JAMAS
  //    notificaban en la app instalada.
  if (esNativo() || ('Notification' in window && Notification.permission === 'granted')) {
    await enviarNotif('⚠ Producto agotado', nombre + ' — quedó en 0');
  }

  // 2. Vibracion
  try {
    vib([200, 100, 200]);
  } catch {
    // Best-effort (P2-B, 4.6): sin vibración la notificación sigue
    // llegando (toast + sonido); no hay nada que recuperar.
  }

  // 3. Toast con accion
  try {
    const texto = '⚠️ *AGOTADO:* ' + nombre + '\n\nYa no tenemos disponible este producto. Vuelve pronto.';
    const urlWA = 'https://wa.me/?text=' + encodeURIComponent(texto);
    toastMsg('⚠ ' + nombre + ' se agotó', TOAST.WARN, 'Avisar al grupo', () => {
      window.open(urlWA, '_blank');
    });
  } catch (e) {
    console.warn('chequearAgotados', e);
  }
}
