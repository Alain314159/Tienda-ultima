/**
 * Notificaciones nativas programadas (oleada 4).
 *
 * Hasta ahora los avisos solo salían con la app abierta (chequeo cada
 * 5 min). Esto programa recordatorios reales con LocalNotifications
 * para que suenen con la app cerrada, sin depender de push:
 *
 * - Arqueo: a la hora configurada (`cfg.horaArqueo`) del próximo día
 *   sin arqueo registrado.
 * - Fiados vencidos: a las 9:00 de los próximos 3 días (tope: si le
 *   pagan fuera de la app sin registrarlo, a los 3 días se calla).
 *   El cuerpo lleva conteo y total por cobrar, NUNCA el nombre del
 *   cliente (pantalla bloqueada), y el toque lleva directo al abono
 *   del vencido más antiguo con el monto puesto (`extra`).
 * - Fiado por vencer: a las 9:00 del día de vencimiento más cercano;
 *   coexiste con los vencidos (antes un else-if los hacía excluyentes)
 *   y si vence hoy ya pasadas las 9:00, mañana suena como vencido.
 * - Stock bajo: mañana a las 9:00 si hoy hay productos bajo el umbral
 *   (no se puede saber el stock futuro; cada chequeo con la app
 *   abierta reprograma o cancela según el estado real).
 *
 * Tras abonar/saldar/corregir, el plan COMPLETO se rehace al momento
 * (`reprogramarRecordatorios`): saldar el único vencido de noche ya
 * no deja un aviso falso a las 9:00. Nunca un plan parcial: cancelar
 * los IDs y agendar solo fiados apagaría arqueo y stock en silencio.
 *
 * IDs estables: reprogramar sustituye el recordatorio anterior del
 * mismo tipo en vez de acumular duplicados. Sin `allowWhileIdle` y
 * con `isExactNotification: false` (robustez 2026-12-23): el plugin
 * programa alarma EXACTA por defecto y en Android 12+ eso abre la
 * pantalla de ajustes «Alarmas y recordatorios» pidiendo el permiso;
 * estos avisos (9:00, hora de arqueo) no necesitan exactitud de
 * segundo, Android puede agruparlos unos minutos. El permiso
 * SCHEDULE_EXACT_ALARM que declara el plugin se retira en el
 * manifiesto de la app (tools:node="remove"); POST_NOTIFICATIONS y
 * RECEIVE_BOOT_COMPLETED se quedan, así que los recordatorios
 * sobreviven a un reinicio del teléfono.
 */
import { LocalNotifications } from '@capacitor/local-notifications';
import { esNativo } from './platform';
import { Log } from './logger';
import { fmt } from '../utils/formato';
import { n } from '../utils/numero';

export const ID_NOTIF_ARQUEO = 910001;
export const ID_NOTIF_FIADOS = 910002;
export const ID_NOTIF_STOCK = 910003;
/** Próximo vencimiento: ID propio para coexistir con los vencidos. */
export const ID_NOTIF_FIADO_PROXIMO = 910004;
/** Repeticiones del aviso de vencidos (días 2 y 3, tope explícito). */
export const ID_NOTIF_FIADOS_2 = 910005;
export const ID_NOTIF_FIADOS_3 = 910006;
/** Aviso inmediato de fiado vencido (app abierta). Fuera de
 *  IDS_NOTIF_PROGRAMADAS: reprogramar no debe cancelarlo antes de
 *  que suene (el chequeo lo envía y luego reprograma el plan). */
export const ID_NOTIF_FIADO_INMEDIATO = 910007;
export const IDS_NOTIF_PROGRAMADAS = [
  ID_NOTIF_ARQUEO,
  ID_NOTIF_FIADOS,
  ID_NOTIF_STOCK,
  ID_NOTIF_FIADO_PROXIMO,
  ID_NOTIF_FIADOS_2,
  ID_NOTIF_FIADOS_3,
];

/** Destino al tocar el aviso: Fiados con el abono de ese fiado abierto. */
export interface ExtraRecordatorio {
  destino: 'fiados-vencidos';
  fiadoId?: string;
}

export interface RecordatorioProgramado {
  id: number;
  title: string;
  body: string;
  at: Date;
  extra?: ExtraRecordatorio;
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
  /** Total por cobrar de los vencidos (para el cuerpo, sin nombres). */
  totalVencido?: number;
  /** Total por cobrar que vence en la fecha próxima. */
  totalProximo?: number;
  /** Cuántos fiados vencen en la fecha próxima. */
  fiadosProximos?: number;
  /** El aviso inmediato de vencidos ya salió hoy: el programado
   *  empieza mañana (un aviso por mañana, sin duplicado). */
  yaAvisadoHoy?: boolean;
  /** Vencido más antiguo: el toque abre su abono con el monto puesto. */
  fiadoVencidoId?: string | null;
  /** Fiado del próximo vencimiento (el más antiguo de esa fecha). */
  fiadoProximoId?: string | null;
}

/** Cuerpo del aviso de vencidos: conteo + total, sin nombre de cliente. */
export function cuerpoFiadoVencido(cantidad: number, total?: number): string {
  const conteo = cantidad === 1 ? 'Tienes 1 fiado vencido.' : 'Tienes ' + cantidad + ' fiados vencidos.';
  const porCobrar = total && n(total) > 0 ? ' Por cobrar: ' + fmt(total) + '.' : '';
  return conteo + porCobrar + ' Toca para cobrar.';
}

/**
 * ¿El aviso programado de vencidos ya sonó esta mañana? La marca
 * guarda el PRIMER día de la serie de 3 mañanas (9:00): si hoy cae
 * dentro de esa serie y ya pasaron las 9:00, el programado de hoy ya
 * sonó y el inmediato no debe repetirlo la misma mañana (P3 revisión
 * oleada 1: antes solo se comparaba el primer día, así que el 2.º y
 * 3.º día el inmediato duplicaba al programado).
 */
export function programadoFiadoYaSonoHoy(
  primerDiaProgramado: string | null | undefined,
  hoy: string,
  ahora: Date
): boolean {
  if (typeof primerDiaProgramado !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(primerDiaProgramado)) return false;
  const hora9 = new Date(ahora);
  hora9.setHours(9, 0, 0, 0);
  if (ahora < hora9) return false;
  const inicio = new Date(primerDiaProgramado + 'T00:00:00').getTime();
  const diaHoy = new Date(hoy + 'T00:00:00').getTime();
  if (!Number.isFinite(inicio) || !Number.isFinite(diaHoy)) return false;
  const dias = Math.round((diaHoy - inicio) / 86400000);
  return dias >= 0 && dias <= 2;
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

  const mananasVencidos = new Set<string>();
  if (datos.fiadosVencidos > 0) {
    // Hasta 3 mañanas a las 9:00 y luego se calla. Si el inmediato ya
    // salió hoy (o ya pasaron las 9:00), la primera es mañana: un
    // aviso por mañana, sin duplicado programado+inmediato.
    const hoy9 = aLas(ahora, 9, 0);
    const primerDia = !datos.yaAvisadoHoy && ahora < hoy9 ? 0 : 1;
    const ids = [ID_NOTIF_FIADOS, ID_NOTIF_FIADOS_2, ID_NOTIF_FIADOS_3];
    for (let i = 0; i < ids.length; i++) {
      const at = aLas(new Date(ahora.getTime() + (primerDia + i) * 86400000), 9, 0);
      mananasVencidos.add(at.toDateString());
      plan.push({
        id: ids[i],
        title: 'Fiado vencido',
        body: cuerpoFiadoVencido(datos.fiadosVencidos, datos.totalVencido),
        at,
        extra: { destino: 'fiados-vencidos', ...(datos.fiadoVencidoId ? { fiadoId: datos.fiadoVencidoId } : {}) },
      });
    }
  }

  if (datos.proximoVencimientoFiado) {
    const at = aLas(new Date(datos.proximoVencimientoFiado + 'T00:00:00'), 9, 0);
    const cantidad = datos.fiadosProximos && datos.fiadosProximos > 0 ? datos.fiadosProximos : 1;
    // P3 (revisión oleada 1): un aviso de fiados por mañana. Si esa
    // mañana ya suena el de vencidos a las 9:00, el de «por vencer»
    // (o el vencido convertido de mañana) no se duplica: el aviso
    // de vencidos ya lleva a Fiados a cobrar.
    const atEfectivo = at > ahora ? at : aLas(new Date(ahora.getTime() + 86400000), 9, 0);
    if (mananasVencidos.has(atEfectivo.toDateString())) {
      // Misma mañana que un aviso de vencidos: no duplicar.
    } else if (at > ahora) {
      plan.push({
        id: ID_NOTIF_FIADO_PROXIMO,
        title: 'Fiado por vencer',
        body:
          (cantidad === 1 ? 'Hoy vence un fiado.' : 'Hoy vencen ' + cantidad + ' fiados.') +
          (datos.totalProximo && n(datos.totalProximo) > 0 ? ' Por cobrar: ' + fmt(datos.totalProximo) + '.' : '') +
          ' Toca para verlo.',
        at,
        extra: { destino: 'fiados-vencidos', ...(datos.fiadoProximoId ? { fiadoId: datos.fiadoProximoId } : {}) },
      });
    } else {
      // Vence hoy y las 9:00 ya pasaron (p. ej. creado esta tarde):
      // mañana a las 9:00 suena ya como vencido, no se descarta.
      plan.push({
        id: ID_NOTIF_FIADO_PROXIMO,
        title: 'Fiado vencido',
        body: cuerpoFiadoVencido(cantidad, datos.totalProximo),
        at: aLas(new Date(ahora.getTime() + 86400000), 9, 0),
        extra: { destino: 'fiados-vencidos', ...(datos.fiadoProximoId ? { fiadoId: datos.fiadoProximoId } : {}) },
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
          isExactNotification: false,
          smallIcon: 'ic_stat_notif',
          iconColor: '#2196F3',
          ...(r.extra ? { extra: r.extra } : {}),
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

/**
 * Escucha el toque en un aviso programado/inmediato y entrega su
 * `extra` (destino). Solo nativo; en web devuelve null. Devuelve la
 * función para dejar de escuchar. Registrarlo pronto en el arranque
 * (App.vue, en el setup) para no perder el toque con la app cerrada.
 * CI verde no prueba el toque en frío en el teléfono real.
 */
export async function escucharToqueRecordatorio(cb: (extra: ExtraRecordatorio) => void): Promise<(() => void) | null> {
  if (!esNativo()) return null;
  try {
    const handle = await LocalNotifications.addListener('localNotificationActionPerformed', (accion) => {
      const extra = accion?.notification?.extra as ExtraRecordatorio | undefined;
      if (extra && extra.destino === 'fiados-vencidos') cb(extra);
    });
    return () => {
      void handle.remove().catch(() => undefined);
    };
  } catch (e) {
    Log.warn('notificacionesProgramadas: no se pudo escuchar el toque', e);
    return null;
  }
}
