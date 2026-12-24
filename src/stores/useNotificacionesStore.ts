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
import { n, m } from '../utils/numero';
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
import { estadoFiadoDe, saldoPendienteDe } from '../types';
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
  cuerpoFiadoVencido,
  programadoFiadoYaSonoHoy,
  ID_NOTIF_FIADO_INMEDIATO,
  ID_NOTIF_FIADOS,
  type DatosRecordatorios,
  type ExtraRecordatorio,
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
  async function enviarNotif(titulo: string, cuerpo: string, extra?: ExtraRecordatorio) {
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
              // El aviso de fiado lleva ID estable propio (fuera de los
              // programados): tocarlo abre el abono vía `extra`.
              id: extra ? ID_NOTIF_FIADO_INMEDIATO : Math.floor(Math.random() * 100000),
              title: titulo,
              body: cuerpo,
              schedule: { at: new Date(Date.now() + 100) },
              // Sin alarma exacta: el plugin la pide por defecto y en
              // Android 12+ abre ajustes pidiendo el permiso; un aviso
              // inmediato no la necesita (robustez 2026-12-23).
              isExactNotification: false,
              smallIcon: 'ic_stat_notif',
              iconColor: '#2196F3',
              ...(extra ? { extra } : {}),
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

  // ===== PLAN DE RECORDATORIOS (frente 20) =====
  /** Datos de fiados para el plan, leídos de la BD con saldo y
   *  estado derivados de la fuente (total + abonos, no las copias). */
  async function leerDatosFiados(hoy: string) {
    const fiados = await db.fiados.toArray();
    const pendientes = fiados
      .map((f) => ({ f, saldo: saldoPendienteDe(f) }))
      .filter(({ f, saldo }) => estadoFiadoDe(f) === 'pendiente' && saldo > 0);
    const conFecha = pendientes.filter(
      ({ f }) => typeof f.fechaVencimiento === 'string' && f.fechaVencimiento.slice(0, 10) !== ''
    );
    const porVencimiento = [...conFecha].sort((a, b) => {
      const fa = (a.f.fechaVencimiento as string).slice(0, 10);
      const fb = (b.f.fechaVencimiento as string).slice(0, 10);
      return fa === fb ? String(a.f.fechaVenta).localeCompare(String(b.f.fechaVenta)) : fa.localeCompare(fb);
    });
    const vencidos = porVencimiento.filter(({ f }) => (f.fechaVencimiento as string).slice(0, 10) < hoy);
    const futuros = porVencimiento.filter(({ f }) => (f.fechaVencimiento as string).slice(0, 10) >= hoy);
    const primerFuturo = futuros[0];
    const proximaFecha = primerFuturo ? (primerFuturo.f.fechaVencimiento as string).slice(0, 10) : null;
    const proximos = proximaFecha
      ? futuros.filter(({ f }) => (f.fechaVencimiento as string).slice(0, 10) === proximaFecha)
      : [];
    // Deuda sin vencimiento que ya avisa (diario de fiados): misma
    // regla que `fiadosSinVencimientoQueAvisan` del store de fiados,
    // calculada aquí sin importar ese store (carga perezosa). Umbral
    // configurable; 0 lo apaga.
    const diasAviso = Math.floor(n(configStore.cfg.diasAvisoFiadoSinVencimiento));
    const sinVencimiento =
      diasAviso > 0
        ? pendientes.filter(({ f }) => {
            const v = typeof f.fechaVencimiento === 'string' ? f.fechaVencimiento.slice(0, 10) : '';
            if (v !== '') return false;
            const dias = Math.round(
              (new Date(hoy + 'T12:00:00').getTime() - new Date(fechaLocal(f.fechaVenta) + 'T12:00:00').getTime()) /
                86400000
            );
            return dias >= diasAviso;
          })
        : [];
    return {
      fiadosSinVencimiento: sinVencimiento.length,
      totalSinVencimiento: m(sinVencimiento.reduce((s, x) => s + x.saldo, 0)),
      diasAvisoSinVencimiento: diasAviso,
      fiadosVencidos: vencidos.length,
      totalVencido: m(vencidos.reduce((s, x) => s + x.saldo, 0)),
      fiadoVencidoId: vencidos[0]?.f.id ?? null,
      proximoVencimientoFiado: proximaFecha,
      totalProximo: m(proximos.reduce((s, x) => s + x.saldo, 0)),
      fiadosProximos: proximos.length,
      fiadoProximoId: proximos[0]?.f.id ?? null,
    };
  }

  /**
   * Rehace el plan COMPLETO (arqueo + fiados + stock) desde la BD y lo
   * programa. Nunca un plan parcial: `programarRecordatorios` cancela
   * los IDs estables y agenda lo recibido, así que reprogramar «solo
   * fiados» apagaría arqueo y stock en silencio. Guarda la fecha del
   * primer aviso de vencidos programado para no duplicar esa mañana
   * con el aviso inmediato.
   */
  async function aplicarPlanRecordatorios(ahora: Date, yaAvisadoHoy: boolean) {
    const hoy = hoyLocal();
    const datosFiados = await leerDatosFiados(hoy);
    const arqueos = await db.arqueos.toArray().catch(() => []);
    // Un arqueo anulado no es un arqueo hecho (Z07-01): Caja ya lo
    // filtraba y los avisos no, así que anular el de hoy apagaba el
    // recordatorio sin haber contado.
    const hayArqueoHoy = arqueos.some((a) => !a.anulado && a.fecha && fechaLocal(a.fecha) === hoy);
    const datos: DatosRecordatorios = {
      horaArqueo: configStore.cfg.horaArqueo || '',
      hayArqueoHoy,
      ...datosFiados,
      yaAvisadoHoy,
      productosStockBajo: productosStore.productosAgotados.length + productosStore.productosBajoStock.length,
    };
    const plan = planificarRecordatorios(datos, ahora);
    await programarRecordatorios(plan);
    const primeroVencidos = plan.find((r) => r.id === ID_NOTIF_FIADOS);
    try {
      if (primeroVencidos) {
        await P(db.config, { key: 'planNotifFiadoVencido', value: fechaLocal(primeroVencidos.at) });
      } else {
        await db.config.delete('planNotifFiadoVencido');
      }
    } catch {
      /* la marca es anti-duplicado, no dinero: si falla, el aviso puede repetirse una mañana */
    }
    return plan;
  }

  /**
   * Reprograma tras cobrar/corregir un fiado (lo llama useFiadosStore
   * fire-and-forget): saldar el único vencido cancela su aviso de las
   * 9:00 al momento, sin esperar al chequeo de 5 min ni a reabrir.
   * Con las notificaciones apagadas, cancela lo que quedara.
   */
  async function reprogramarRecordatorios() {
    if (!configStore.cfg.notifActivo) {
      await cancelarRecordatorios();
      await db.config.delete('planNotifFiadoVencido').catch(() => undefined);
      return [];
    }
    const avisado = (await db.config.get('ultimaNotifFiadoVencido').catch(() => undefined))?.value;
    return aplicarPlanRecordatorios(new Date(), avisado === hoyLocal());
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
    let yaAvisadoFiadoHoy = false;

    // 1. Stock bajo (C-M4: la regla vive en services/alertasStock).
    if (await avisarStockBajo(enviarNotif)) cambio = true;

    // 2. Hora de arqueo
    if (configStore.cfg.horaArqueo) {
      const partes = configStore.cfg.horaArqueo.split(':');
      const hh = parseInt(partes[0] ?? '') || 0;
      const mm = parseInt(partes[1] ?? '') || 0;
      const horaArq = new Date();
      horaArq.setHours(hh, mm, 0, 0);
      if (ahora >= horaArq) {
        // Carga perezosa (4.8): los arqueos no se cargan al arrancar; sin
        // asegurarlos aquí, `hayArqueoHoy` sería falso siempre y el aviso
        // sonaría aunque el arqueo de hoy ya esté registrado.
        await cajaStore.asegurarArqueos();
        hayArqueoHoy = cajaStore.arqueos.some((a) => !a.anulado && a.fecha && fechaLocal(a.fecha) === hoy);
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
          ' copia fuera del teléfono: comparte un respaldo (Ajustes → Datos) o sincroniza con la nube. La copia automática vive en este teléfono y no te salva si lo pierdes.'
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

    // 7. Proveedores y gastos fijos (oleada calma 2026-12-24): deudas
    // vencidas o por vencer dentro de su ventana de aviso y gastos
    // recurrentes en la misma situación. Como el resto: como mucho
    // una vez al día (marca en db.config 'ultimaNotifDeudaVencida') y
    // sin nombres de proveedor (pantalla bloqueada, mismo criterio
    // que el fiado). Lee la tabla directo, sin materializar el store.
    try {
      const { estadoAvisoPasivo, esRecurrente, saldoDePasivo } = await import('../types/pasivos');
      const pasivos = await db.pasivos.toArray();
      const vencidas = pasivos.filter((x) => estadoAvisoPasivo(x, hoy) === 'vencido');
      const proximas = pasivos.filter((x) => estadoAvisoPasivo(x, hoy) === 'proximo');
      if (vencidas.length > 0 || proximas.length > 0) {
        const avisado = (await db.config.get('ultimaNotifDeudaVencida'))?.value;
        if (avisado !== hoy) {
          const totalDe = (lista: typeof pasivos) =>
            m(lista.reduce((s, x) => s + (esRecurrente(x) ? n(x.monto) : saldoDePasivo(x)), 0));
          const partes: string[] = [];
          if (vencidas.length > 0) {
            partes.push(
              (vencidas.length === 1 ? '1 obligación vencida' : vencidas.length + ' obligaciones vencidas') +
                ' por ' +
                totalDe(vencidas)
            );
          }
          if (proximas.length > 0) {
            partes.push(
              (proximas.length === 1 ? '1 por vencer' : proximas.length + ' por vencer') + ' por ' + totalDe(proximas)
            );
          }
          enviarNotif(
            vencidas.length > 0 ? 'Pagos vencidos por atender' : 'Pagos próximos por atender',
            'Proveedores y gastos fijos: ' + partes.join(' y ') + '. Abre esa sección para pagar o revisar fechas.'
          );
          await P(db.config, { key: 'ultimaNotifDeudaVencida', value: hoy });
        }
      }
    } catch (e) {
      Log.warn('chequearNotificaciones: no se pudieron comprobar proveedores y gastos fijos', e);
    }

    // 8. Fiado vencido: aviso inmediato con la app abierta, como
    // mucho una vez al día (marca 'ultimaNotifFiadoVencido'), con
    // conteo + total y SIN nombre de cliente (pantalla bloqueada).
    // El toque lleva directo al abono del vencido más antiguo.
    // Anti-duplicado de mañana (frente 20): en nativo antes de las
    // 9:00 no sale el inmediato (el programado de las 9:00 cubre) y
    // si el programado de hoy ya sonó (marca 'planNotifFiadoVencido')
    // el inmediato no lo repite.
    try {
      const datosFiados = await leerDatosFiados(hoy);
      if (datosFiados.fiadosVencidos > 0) {
        const avisado = (await db.config.get('ultimaNotifFiadoVencido'))?.value;
        yaAvisadoFiadoHoy = avisado === hoy;
        if (!yaAvisadoFiadoHoy) {
          const planHoy = (await db.config.get('planNotifFiadoVencido'))?.value;
          const hora9 = new Date(ahora);
          hora9.setHours(9, 0, 0, 0);
          if (esNativo() && ahora < hora9) {
            // El programado de hoy a las 9:00 es el aviso de hoy.
          } else if (esNativo() && programadoFiadoYaSonoHoy(typeof planHoy === 'string' ? planHoy : null, hoy, ahora)) {
            // El programado ya sonó esta mañana (cualquier día de su
            // serie de 3, P3): no repetir el aviso la misma mañana.
            await P(db.config, { key: 'ultimaNotifFiadoVencido', value: hoy });
            yaAvisadoFiadoHoy = true;
          } else {
            enviarNotif('Fiado vencido', cuerpoFiadoVencido(datosFiados.fiadosVencidos, datosFiados.totalVencido), {
              destino: 'fiados-vencidos',
              ...(datosFiados.fiadoVencidoId ? { fiadoId: datosFiados.fiadoVencidoId } : {}),
            });
            await P(db.config, { key: 'ultimaNotifFiadoVencido', value: hoy });
            yaAvisadoFiadoHoy = true;
          }
        }
      }
    } catch (e) {
      Log.warn('chequearNotificaciones: no se pudieron comprobar los fiados vencidos', e);
    }

    // 8b. Deuda sin vencimiento: aviso inmediato una vez al día
    // (marca 'ultimaNotifFiadoSinVencimiento'), sin nombre de cliente.
    // El toque lleva a Fiados, donde se les pone fecha o se cobran.
    try {
      const datosFiados = await leerDatosFiados(hoy);
      if (datosFiados.fiadosSinVencimiento > 0) {
        const avisado = (await db.config.get('ultimaNotifFiadoSinVencimiento'))?.value;
        if (avisado !== hoy) {
          const cantidad = datosFiados.fiadosSinVencimiento;
          enviarNotif(
            'Fiados sin fecha de vencimiento',
            (cantidad === 1
              ? 'Tienes 1 fiado sin fecha de vencimiento desde hace '
              : 'Tienes ' + cantidad + ' fiados sin fecha de vencimiento desde hace ') +
              datosFiados.diasAvisoSinVencimiento +
              ' días o más. Ponles fecha o cóbralos.',
            { destino: 'fiados-vencidos' }
          );
          await P(db.config, { key: 'ultimaNotifFiadoSinVencimiento', value: hoy });
        }
      }
    } catch (e) {
      Log.warn('chequearNotificaciones: no se pudieron comprobar los fiados sin vencimiento', e);
    }

    if (cambio) await configStore.guardarCfg();

    // 9. Recordatorios programados: plan completo desde la BD (el
    // mismo que se rehace tras cobrar), IDs estables.
    await aplicarPlanRecordatorios(ahora, yaAvisadoFiadoHoy);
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
  // z16 frentes 35/36: el chequeo de 5 min rehace el plan completo de
  // recordatorios desde la BD; en fondo no despierta (los avisos ya
  // programados suenan igual por el sistema) y al volver a primer
  // plano corre una sola pasada si se saltó alguna.
  let _chequeoSaltadoEnFondo = false;
  function _visible() {
    return typeof document === 'undefined' || document.visibilityState !== 'hidden';
  }
  function _chequearSiVisible() {
    if (!_visible()) {
      _chequeoSaltadoEnFondo = true;
      return;
    }
    _chequeoSaltadoEnFondo = false;
    void chequearNotificaciones();
  }
  function _alCambiarVisibilidad() {
    if (_visible() && _chequeoSaltadoEnFondo) _chequearSiVisible();
  }

  function iniciarChequeos() {
    // REN-M1: guarda contra una segunda llamada: sin ella se perdía el
    // primer intervalo (nuevo setInterval sin limpiar el anterior).
    // La guarda interior cubre dos llamadas seguidas antes de que
    // dispare el idle callback (entonces _notifTimer aún es null).
    if (_notifTimer) return;
    const idle = (typeof window !== 'undefined' && window.requestIdleCallback) || ((cb) => setTimeout(cb, 200));
    idle(() => {
      if (_notifTimer) return;
      _notifTimer = setInterval(_chequearSiVisible, 5 * 60 * 1000);
      try {
        document.addEventListener('visibilitychange', _alCambiarVisibilidad);
      } catch {
        // Sin documento (pruebas): el intervalo basta.
      }
    });
    idle(_chequearSiVisible);
  }

  function detenerChequeos() {
    if (_notifTimer) clearInterval(_notifTimer);
    _notifTimer = null;
    _chequeoSaltadoEnFondo = false;
    try {
      document.removeEventListener('visibilitychange', _alCambiarVisibilidad);
    } catch {
      // Best-effort.
    }
  }

  return {
    soportaNotif,
    enviarNotif,
    pedirPermisoNotif,
    desactivarNotif,
    probarNotif,
    chequearNotificaciones,
    reprogramarRecordatorios,
    chequearAgotados,
    notificarAgotado,
    iniciarChequeos,
    detenerChequeos,
  };
});
