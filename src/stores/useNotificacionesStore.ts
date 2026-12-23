/**
 * Store de Notificaciones (Pinia).
 * Responsable único de las notificaciones nativas (web y Capacitor)
 * y de los chequeos periódicos: stock bajo, arqueo pendiente,
 * anomalías críticas y cierre pendiente.
 */
import { defineStore } from 'pinia';
import { mostrarError } from '../utils/errorClaro';
import { computed } from 'vue';
import { esNativo } from '../services/platform';
import { LocalNotifications } from '@capacitor/local-notifications';
import { n } from '../utils/numero';
import { hoyLocal, fechaLocal } from '../utils/fecha';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { useConfigStore } from './useConfigStore';
import { useProductosStore } from './useProductosStore';
import { useCajaStore } from './useCajaStore';
import { useCierresStore } from './useCierresStore';
import { useInsightsStore } from './useInsightsStore';
import { useNubeStore } from './useNubeStore';
import { CLAVE_ENVIADO } from '../sync/nube';
import { P } from '../utils/persistencia';
import { Log } from '../services/logger';
import { db } from '../db';
import type { Producto } from '../types';
import {
  avisarStockBajo,
  chequearAgotados as chequearAgotadosServicio,
  notificarAgotado as notificarAgotadoServicio,
} from '../services/alertasStock';
import { inicioDiaLocal } from '../utils/fecha';
import {
  planificarRecordatorios,
  programarRecordatorios,
  cancelarRecordatorios,
} from '../services/notificacionesProgramadas';
import { leerEstadoCopiaFuera, type EstadoCopiaFuera } from '../services/copiaFuera';

export const useNotificacionesStore = defineStore('notificaciones', () => {
  const configStore = useConfigStore();
  const productosStore = useProductosStore();
  const cajaStore = useCajaStore();
  const cierresStore = useCierresStore();

  let _notifTimer: ReturnType<typeof setInterval> | null = null;

  const soportaNotif = computed(() => {
    if (esNativo()) return true;
    return typeof window !== 'undefined' && 'Notification' in window;
  });

  // ===== ENVÍO =====
  async function enviarNotif(titulo: string, cuerpo: string) {
    // Dormir superficie (2026-12-22): puerta única. Con las
    // notificaciones apagadas no se programa ni se envía nada, aunque
    // el permiso del sistema siga concedido de cuando estuvieron
    // encendidas. Antes `chequearAgotados` (tras cada venta) llegaba
    // aquí sin mirar `notifActivo` y programaba la notificación de
    // producto agotado igual. `pedirPermisoNotif` pone `notifActivo`
    // en true ANTES de su notificación de «activadas», así que ese
    // aviso sigue saliendo; el permiso solo se pide desde el
    // interruptor de Ajustes.
    if (!configStore.cfg.notifActivo) return { ok: false, motivo: 'desactivadas' };
    try {
      // NATIVO: usar LocalNotifications
      if (esNativo()) {
        const perm = await LocalNotifications.checkPermissions();
        if (perm.display !== 'granted') return { ok: false, motivo: 'sin-permiso' };
        await LocalNotifications.schedule({
          notifications: [
            {
              id: Math.floor(Math.random() * 100000),
              title: titulo,
              body: cuerpo,
              schedule: { at: new Date(Date.now() + 100) },
              smallIcon: 'ic_stat_notif',
              iconColor: '#2196F3',
            },
          ],
        });
        return { ok: true, via: 'native' };
      }

      // WEB: Web Notification API
      if (!('Notification' in window)) return { ok: false, motivo: 'sin-soporte' };
      if (Notification.permission !== 'granted') return { ok: false, motivo: 'sin-permiso' };
      const opts = {
        body: cuerpo,
        icon: '/Tienda-ultima/icons/icon-192.png',
        badge: '/Tienda-ultima/icons/icon-192.png',
        tag: 'tienda-' + Date.now(),
      };
      const conTimeout = <T>(promesa: Promise<T>, ms: number) =>
        Promise.race([promesa, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
      if ('serviceWorker' in navigator) {
        try {
          const reg = await conTimeout(navigator.serviceWorker.ready, 3000);
          if (reg && reg.showNotification) {
            await conTimeout(reg.showNotification(titulo, opts), 3000);
            return { ok: true, via: 'sw' };
          }
        } catch {
          /* fallback */
        }
      }
      try {
        new Notification(titulo, opts);
        return { ok: true, via: 'constructor' };
      } catch (e2) {
        return { ok: false, motivo: 'constructor-bloqueado', error: e2 instanceof Error ? e2.message : String(e2) };
      }
    } catch (e) {
      console.error('enviarNotif', e);
      return { ok: false, motivo: 'error', error: e instanceof Error ? e.message : String(e) };
    }
  }

  // ===== PERMISOS =====
  async function pedirPermisoNotif() {
    // NATIVO
    if (esNativo()) {
      try {
        const perm = await LocalNotifications.requestPermissions();
        if (perm.display === 'granted') {
          configStore.cfg.notifActivo = true;
          await configStore.guardarCfg();
          await enviarNotif('Tienda Pro', 'Notificaciones activadas');
          toastMsg('Notificaciones activadas');
        } else {
          configStore.cfg.notifActivo = false;
          await configStore.guardarCfg();
          toastMsg('Permiso denegado', TOAST.BAD);
        }
      } catch (e) {
        mostrarError(e, { contexto: 'No se pudieron activar las notificaciones' });
      }
      return;
    }

    // WEB
    if (!('Notification' in window)) {
      return toastMsg('Este dispositivo no soporta notificaciones', TOAST.WARN);
    }
    if (Notification.permission === 'granted') {
      configStore.cfg.notifActivo = true;
      await configStore.guardarCfg();
      return toastMsg('Notificaciones activadas');
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm === 'granted') {
        configStore.cfg.notifActivo = true;
        await configStore.guardarCfg();
        enviarNotif('Tienda Pro', 'Notificaciones activadas');
        toastMsg('Notificaciones activadas');
      } else {
        toastMsg('Permiso denegado', TOAST.BAD);
      }
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudieron activar las notificaciones' });
    }
  }

  async function desactivarNotif() {
    configStore.cfg.notifActivo = false;
    await configStore.guardarCfg();
    await cancelarRecordatorios();
    toastMsg('Notificaciones desactivadas');
  }

  async function probarNotif() {
    if (!configStore.cfg.notifActivo) {
      return toastMsg('Primero activa las notificaciones', TOAST.WARN);
    }
    if (esNativo()) {
      const perm = await LocalNotifications.checkPermissions();
      if (perm.display !== 'granted') {
        return toastMsg('Primero activa las notificaciones', TOAST.WARN);
      }
      const r = await enviarNotif('Tienda Pro', 'Esta es una notificación de prueba');
      if (r && r.ok) toastMsg('Notificacion enviada (' + r.via + ')');
      else toastMsg('Fallo: ' + (r ? r.motivo : 'error'), TOAST.BAD);
      return;
    }

    if (!('Notification' in window)) {
      return toastMsg('Este dispositivo no soporta notificaciones', TOAST.BAD);
    }
    if (Notification.permission !== 'granted') {
      return toastMsg('Primero activa las notificaciones', TOAST.WARN);
    }
    const r = await enviarNotif('Tienda Pro', 'Esta es una notificación de prueba');
    if (r && r.ok) {
      toastMsg('Notificacion enviada (' + r.via + ')');
    } else {
      const motivo = r ? r.motivo || 'desconocido' : 'error';
      toastMsg('Fallo: ' + motivo + ' - revisa permisos del navegador', TOAST.BAD);
    }
  }

  // ===== CHEQUEOS PERIÓDICOS =====
  async function chequearNotificaciones() {
    if (!configStore.cfg.notifActivo) return;
    if (!esNativo()) {
      if (!('Notification' in window) || Notification.permission !== 'granted') return;
    }
    const ahora = new Date();
    const hoy = hoyLocal();
    let cambio = false;
    let hayArqueoHoy = false;
    let fiadosVencidos = 0;
    let proximoVencimientoFiado: string | null = null;

    // 1. Stock bajo (C-M4: la regla vive en services/alertasStock).
    if (await avisarStockBajo(enviarNotif)) cambio = true;

    // 2. Hora de arqueo
    if (configStore.cfg.horaArqueo) {
      const partes = configStore.cfg.horaArqueo.split(':');
      const hh = parseInt(partes[0]) || 0;
      const mm = parseInt(partes[1]) || 0;
      const horaArq = new Date();
      horaArq.setHours(hh, mm, 0, 0);
      if (ahora >= horaArq) {
        // Carga perezosa (4.8): los arqueos no se cargan al arrancar; sin
        // asegurarlos aquí, `hayArqueoHoy` sería falso siempre y el aviso
        // sonaría aunque el arqueo de hoy ya esté registrado.
        await cajaStore.asegurarArqueos();
        hayArqueoHoy = cajaStore.arqueos.some((a) => a.fecha && fechaLocal(a.fecha) === hoy);
        if (!hayArqueoHoy && configStore.cfg.ultimaNotifArqueo !== hoy) {
          enviarNotif('Arqueo pendiente', 'No hay arqueo registrado hoy');
          configStore.cfg.ultimaNotifArqueo = hoy;
          cambio = true;
        }
      }
    }

    // 3. Anomalias criticas
    const insights = useInsightsStore();
    const criticas = insights.recomendacionesUrgentes;
    if (criticas > 0 && configStore.cfg.ultimaNotifCriticas !== hoy) {
      enviarNotif('Anomalías críticas', criticas + ' problema(s) urgente(s)');
      configStore.cfg.ultimaNotifCriticas = hoy;
      cambio = true;
    }

    // 4. Cierre pendiente
    const ultimo = cierresStore.ultimoCierre;
    const ultimoCierre = ultimo
      ? new Date(ultimo.fechaCierre || ultimo.fecha || '').getTime()
      : inicioDiaLocal(configStore.cfg.periodoInicio).getTime();
    const dias = Math.floor((ahora.getTime() - ultimoCierre) / 86400000);
    if (dias >= n(configStore.cfg.umbralDiasCierre || 30) && configStore.cfg.ultimaNotifCierre !== hoy) {
      enviarNotif('Cierre pendiente', dias + ' días sin cerrar el período');
      configStore.cfg.ultimaNotifCierre = hoy;
      cambio = true;
    }

    // 5. Copia fuera pendiente: más días que umbralBackupDias (def. 7)
    // sin copia FUERA del teléfono. Solo la apaga una copia fuera de
    // verdad: sincronización reciente con la nube o export compartido
    // fuera (ver services/copiaFuera, única vía). La copia automática
    // local y el export solo guardado en el teléfono NO la apagan:
    // viven en el mismo teléfono y no salvan si se pierde; antes el
    // aviso no saltaba nunca porque el respaldo automático corre cada
    // 2 h. Como el resto de avisos: como mucho una vez al día (marca
    // en cfg.ultimaNotifRespaldo) y solo si hay datos que perder.
    const umbralRespaldo = n(configStore.cfg.umbralBackupDias || 7);
    let copiaFuera: EstadoCopiaFuera | null = null;
    try {
      copiaFuera = await leerEstadoCopiaFuera({ ahora: ahora.getTime(), umbralDias: umbralRespaldo });
    } catch (e) {
      console.warn('chequearNotificaciones: no se pudo leer el estado de copia fuera', e);
    }
    const hayDatos = productosStore.productos.length > 0;
    if (hayDatos && copiaFuera?.recordatorioVencido && configStore.cfg.ultimaNotifRespaldo !== hoy) {
      const textoDias =
        copiaFuera.diasSinCopiaFuera === null
          ? 'nunca has tenido'
          : 'llevas ' + copiaFuera.diasSinCopiaFuera + ' días sin';
      enviarNotif(
        'Copia fuera del teléfono pendiente',
        textoDias +
          ' copia fuera del teléfono: comparte un respaldo (Ajustes → Datos y seguridad) o sincroniza con la nube. La copia automática vive en este teléfono y no te salva si lo pierdes.'
      );
      configStore.cfg.ultimaNotifRespaldo = hoy;
      cambio = true;
    }

    // 6. Sync pendiente (3.7): hay cambios sin subir (la tabla `cambios`
    // va por delante del cursor de subida) y lleva al menos un día sin una
    // sync correcta con la nube. Solo con sesión activa: sin sesión el
    // remedio es entrar con Google, no un aviso. Como el resto: como mucho
    // una vez al día (marca en db.config 'ultimaNotifSyncPendiente').
    try {
      const nube = useNubeStore();
      if (nube.sesionCorreo) {
        const enviado = (await db.syncMeta.get(CLAVE_ENVIADO))?.value;
        const ultimoCambio = await db.cambios.orderBy('id').last();
        const hayPendientes = !!ultimoCambio && (typeof enviado !== 'number' || (ultimoCambio.id ?? 0) > enviado);
        if (hayPendientes) {
          const recSync = await db.config.get('ultimaSyncNube');
          const ultimaSyncMs = recSync && typeof recSync.value === 'string' ? new Date(recSync.value).getTime() : NaN;
          const diasSinSync = isNaN(ultimaSyncMs) ? Infinity : Math.floor((ahora.getTime() - ultimaSyncMs) / 86400000);
          const avisado = (await db.config.get('ultimaNotifSyncPendiente'))?.value;
          if (diasSinSync >= 1 && avisado !== hoy) {
            enviarNotif(
              'Sincronización pendiente',
              'Tienes cambios sin subir a la nube desde hace ' +
                (diasSinSync === Infinity ? 'más de un día' : diasSinSync + (diasSinSync === 1 ? ' día' : ' días')) +
                (CUENTAS_EMPLEADOS_ACTIVO
                  ? '. Abre «Nube y cuenta» para sincronizar.'
                  : '. Abre «Nube y sincronización» para sincronizar.')
            );
            await P(db.config, { key: 'ultimaNotifSyncPendiente', value: hoy });
          }
        }
      }
    } catch (e) {
      Log.warn('chequearNotificaciones: no se pudo comprobar la sync pendiente', e);
    }

    // 7. Deuda vencida (3.7): pasivos con vencimiento pasado y no pagados.
    // Como el resto: como mucho una vez al día (marca en db.config
    // 'ultimaNotifDeudaVencida'). Se queda leyendo la tabla LOCAL a
    // propósito (P2-5): `pasivos` salió de sync/respaldo, pero sus
    // filas viejas siguen en este teléfono y el aviso es sobre ellas;
    // al exportar se avisa de que no viajan (ver exportar.ts).
    try {
      const pasivos = await db.table('pasivos').toArray();
      const vencidas = pasivos.filter((p) => {
        const pas = p as Record<string, unknown>;
        if (pas.pagado) return false;
        const v = pas.vencimiento;
        if (typeof v !== 'string' || !v) return false;
        return v.slice(0, 10) < hoy;
      });
      if (vencidas.length > 0) {
        const avisado = (await db.config.get('ultimaNotifDeudaVencida'))?.value;
        if (avisado !== hoy) {
          enviarNotif(
            'Deuda vencida',
            vencidas.length === 1
              ? 'Tienes 1 deuda con el vencimiento pasado'
              : 'Tienes ' + vencidas.length + ' deudas con el vencimiento pasado'
          );
          await P(db.config, { key: 'ultimaNotifDeudaVencida', value: hoy });
        }
      }
    } catch (e) {
      Log.warn('chequearNotificaciones: no se pudieron comprobar las deudas vencidas', e);
    }

    // 8. Fiado vencido: clientes con fecha de vencimiento pasada y saldo
    // pendiente. Mismo criterio que la deuda vencida (7): como mucho una
    // vez al día (marca en db.config 'ultimaNotifFiadoVencido'), solo con
    // la app abierta — sin notificar con la app cerrada, como los demás.
    try {
      const fiados = await db.table('fiados').toArray();
      const vencidos = fiados.filter((f) => {
        const fi = f as Record<string, unknown>;
        if (fi.estado !== 'pendiente') return false;
        // Sin saldo guardado (fila vieja) se cuenta como pendiente.
        const saldo = typeof fi.saldoPendiente === 'number' ? fi.saldoPendiente : 1;
        if (saldo <= 0) return false;
        const v = fi.fechaVencimiento;
        if (typeof v !== 'string' || !v) return false;
        return v.slice(0, 10) < hoy;
      });
      fiadosVencidos = vencidos.length;
      const futuros = fiados
        .map((f) => f as Record<string, unknown>)
        .filter(
          (fi) =>
            fi.estado === 'pendiente' &&
            (typeof fi.saldoPendiente !== 'number' || fi.saldoPendiente > 0) &&
            typeof fi.fechaVencimiento === 'string' &&
            fi.fechaVencimiento.slice(0, 10) >= hoy
        )
        .map((fi) => (fi.fechaVencimiento as string).slice(0, 10))
        .sort();
      proximoVencimientoFiado = futuros[0] ?? null;
      if (vencidos.length > 0) {
        const avisado = (await db.config.get('ultimaNotifFiadoVencido'))?.value;
        if (avisado !== hoy) {
          enviarNotif(
            'Fiado vencido',
            vencidos.length === 1
              ? 'Tienes 1 fiado con el vencimiento pasado'
              : 'Tienes ' + vencidos.length + ' fiados con el vencimiento pasado'
          );
          await P(db.config, { key: 'ultimaNotifFiadoVencido', value: hoy });
        }
      }
    } catch (e) {
      Log.warn('chequearNotificaciones: no se pudieron comprobar los fiados vencidos', e);
    }

    if (cambio) await configStore.guardarCfg();

    // 9. Recordatorios programados (oleada 4): con la app cerrada
    // suenan arqueo/fiados/stock a su hora. Cada chequeo reprograma
    // con IDs estables, así el plan siempre refleja el estado real.
    await programarRecordatorios(
      planificarRecordatorios(
        {
          horaArqueo: configStore.cfg.horaArqueo || '',
          hayArqueoHoy,
          fiadosVencidos,
          proximoVencimientoFiado,
          productosStockBajo: productosStore.productosAgotados.length + productosStore.productosBajoStock.length,
        },
        ahora
      )
    );
  }

  // ===== ALERTAS DE AGOTADOS (C-M4, lote r16) =====
  // La lógica vive en services/alertasStock; aquí solo se cablea con
  // el envío de este store para que la API no cambie.
  async function chequearAgotados() {
    return chequearAgotadosServicio(enviarNotif);
  }

  async function notificarAgotado(prod: Producto) {
    return notificarAgotadoServicio(prod, enviarNotif);
  }

  // ===== TIMERS =====
  function iniciarChequeos() {
    // REN-M1: guarda contra una segunda llamada: sin ella se perdía el
    // primer intervalo (nuevo setInterval sin limpiar el anterior).
    // La guarda interior cubre dos llamadas seguidas antes de que
    // dispare el idle callback (entonces _notifTimer aún es null).
    if (_notifTimer) return;
    const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 200));
    idle(() => {
      if (_notifTimer) return;
      _notifTimer = setInterval(() => chequearNotificaciones(), 5 * 60 * 1000);
    });
    idle(() => chequearNotificaciones());
  }

  function detenerChequeos() {
    if (_notifTimer) clearInterval(_notifTimer);
    _notifTimer = null;
  }

  return {
    soportaNotif,
    enviarNotif,
    pedirPermisoNotif,
    desactivarNotif,
    probarNotif,
    chequearNotificaciones,
    chequearAgotados,
    notificarAgotado,
    iniciarChequeos,
    detenerChequeos,
  };
});
