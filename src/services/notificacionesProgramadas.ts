/**
 * Notificaciones nativas programadas (oleada 4).
 *
 * Hasta ahora los avisos solo salían con la app abierta (chequeo cada
 * 5 min). Esto programa recordatorios reales con LocalNotifications
 * para que suenen con la app cerrada, sin depender de push:
 *
 * - Arqueo: a la hora configurada (`cfg.horaArqueo`) del próximo día
 *   sin arqueo registrado.
 * - Fiados: a las 9:00 del día de vencimiento más cercano (o mañana
 *   a las 9:00 si ya hay vencidos con saldo).
 * - Stock bajo: mañana a las 9:00 si hoy hay productos bajo el umbral
 *   (no se puede saber el stock futuro; cada chequeo con la app
 *   abierta reprograma o cancela según el estado real).
 *
 * IDs estables: reprogramar sustituye el recordatorio anterior del
 * mismo tipo en vez de acumular duplicados. Sin `allowWhileIdle`:
 * Android puede agrupar el aviso unos minutos, a cambio de no pedir
 * el permiso de alarmas exactas. El plugin declara
 * POST_NOTIFICATIONS, SCHEDULE_EXACT_ALARM y RECEIVE_BOOT_COMPLETED
 * en su manifiesto (se fusiona con el de la app), así que los
 * recordatorios sobreviven a un reinicio del teléfono.
 */
import { LocalNotifications } from '@capacitor/local-notifications';
import { esNativo } from './platform';
import { Log } from './logger';

export const ID_NOTIF_ARQUEO = 910001;
export const ID_NOTIF_FIADOS = 910002;
export const ID_NOTIF_STOCK = 910003;
export const IDS_NOTIF_PROGRAMADAS = [ID_NOTIF_ARQUEO, ID_NOTIF_FIADOS, ID_NOTIF_STOCK];

export interface RecordatorioProgramado {
  id: number;
  title: string;
  body: string;
  at: Date;
}

export interface DatosRecordatorios {
  /** "HH:MM" o vacío si no hay hora de arqueo configurada. */
  horaArqueo: string;
  /** ¿Ya hay arqueo registrado hoy? */
  hayArqueoHoy: boolean;
  /** Fiados pendientes con saldo: vencidos y próximo vencimiento. */
  fiadosVencidos: number;
  /** Fecha ISO (yyyy-mm-dd) del vencimiento futuro más cercano. */
  proximoVencimientoFiado: string | null;
  /** Productos bajo el umbral de stock. */
  productosStockBajo: number;
}

function aLas(base: Date, hh: number, mm: number): Date {
  const d = new Date(base);
  d.setHours(hh, mm, 0, 0);
  return d;
}

/** Plan puro (probable sin Capacitor): qué recordatorios tocan. */
export function planificarRecordatorios(datos: DatosRecordatorios, ahora: Date): RecordatorioProgramado[] {
  const plan: RecordatorioProgramado[] = [];

  if (datos.horaArqueo) {
    const [hh, mm] = datos.horaArqueo.split(':').map((p) => parseInt(p) || 0);
    let at = aLas(ahora, hh, mm);
    if (datos.hayArqueoHoy || at <= ahora) {
      at = aLas(new Date(ahora.getTime() + 86400000), hh, mm);
    }
    plan.push({
      id: ID_NOTIF_ARQUEO,
      title: 'Arqueo pendiente',
      body: 'Es la hora del arqueo y aún no hay uno registrado hoy',
      at,
    });
  }

  if (datos.fiadosVencidos > 0) {
    plan.push({
      id: ID_NOTIF_FIADOS,
      title: 'Fiado vencido',
      body:
        datos.fiadosVencidos === 1
          ? 'Tienes 1 fiado con el vencimiento pasado'
          : 'Tienes ' + datos.fiadosVencidos + ' fiados con el vencimiento pasado',
      at: aLas(new Date(ahora.getTime() + 86400000), 9, 0),
    });
  } else if (datos.proximoVencimientoFiado) {
    const at = aLas(new Date(datos.proximoVencimientoFiado + 'T00:00:00'), 9, 0);
    if (at > ahora) {
      plan.push({
        id: ID_NOTIF_FIADOS,
        title: 'Fiado por vencer',
        body: 'Hoy vence un fiado pendiente de cobro',
        at,
      });
    }
  }

  if (datos.productosStockBajo > 0) {
    plan.push({
      id: ID_NOTIF_STOCK,
      title: 'Stock bajo',
      body:
        datos.productosStockBajo === 1
          ? '1 producto está bajo el umbral de stock'
          : datos.productosStockBajo + ' productos están bajo el umbral de stock',
      at: aLas(new Date(ahora.getTime() + 86400000), 9, 0),
    });
  }

  return plan;
}

/**
 * Sustituye los recordatorios programados por el plan actual.
 * Solo nativo y con permiso concedido; en web no hace nada (la Web
 * Notification API no programa a futuro sin push).
 */
export async function programarRecordatorios(plan: RecordatorioProgramado[]): Promise<boolean> {
  if (!esNativo()) return false;
  try {
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') return false;
    await LocalNotifications.cancel({
      notifications: IDS_NOTIF_PROGRAMADAS.map((id) => ({ id })),
    });
    if (plan.length) {
      await LocalNotifications.schedule({
        notifications: plan.map((r) => ({
          id: r.id,
          title: r.title,
          body: r.body,
          schedule: { at: r.at },
          smallIcon: 'ic_stat_notif',
          iconColor: '#2196F3',
        })),
      });
    }
    return true;
  } catch (e) {
    Log.warn('notificacionesProgramadas: no se pudieron programar', e);
    return false;
  }
}

/** Cancela todos los recordatorios (al desactivar notificaciones). */
export async function cancelarRecordatorios(): Promise<void> {
  if (!esNativo()) return;
  try {
    await LocalNotifications.cancel({
      notifications: IDS_NOTIF_PROGRAMADAS.map((id) => ({ id })),
    });
  } catch (e) {
    Log.warn('notificacionesProgramadas: no se pudieron cancelar', e);
  }
}
