import { BackupFolder, esErrorCuota } from './backupFolder';
import { estaBorrandoTodo } from './borradoTotal';
import { Storage } from './storage';
import { hashRespaldoEstable } from './hash';
import { snapshotVacioPeligroso } from './respaldoVacio';
import { esNativo } from './platform';
import { App as CapApp } from '@capacitor/app';
import { Log } from './logger';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { claveLocal } from './registroTiendas';

/**
 * Escrituras de fila en tablas sincronizables entre guardados. El
 * contador lo alimenta `seguimiento.suscribirEscrituras` (ver main.ts):
 * una venta escribe varias filas (venta, lotes, movimiento de caja…),
 * así que el disparo llega como mucho a las 10 escrituras de fila desde
 * el último guardado, normalmente antes de 10 operaciones de negocio.
 * Pérdida máxima real si el teléfono muere sin aviso: las escrituras
 * posteriores al último guardado completado, menos de 10 filas (más las
 * que entren mientras un guardado está en curso, que quedan contadas
 * para el siguiente disparo). El guardado al salir es best-effort y la
 * marca de pendiente lo completa al arrancar.
 */
const OPS_PARA_BACKUP = 10;
// Marcas del autosave de ESTA tienda (históricas en la principal):
// el hash/fecha de una tienda no debe hacer creer que otra ya guardó.
const KEY_HASH = claveLocal('autosave_ultimoHash');
const KEY_ULTIMO = claveLocal('autosave_ultimaFecha');
/**
 * W-P10: marca síncrona de «guardado pendiente al salir». El guardado al
 * salir es best-effort (ver el comentario de `init`): el navegador no
 * espera trabajo asíncrono en `beforeunload` y el SO puede suspender la
 * app en fondo antes de que termine la escritura. Así que al salir se
 * deja esta marca SÍNCRONA (localStorage) y al arrancar se completa el
 * guardado si la marca sigue ahí (`verificarAlArrancar`).
 */
const KEY_PENDIENTE = claveLocal('autosave_pendiente');

/** Marca síncrona de que hay un guardado pendiente (al salir de la app). */
export function marcarPendienteAlSalir(): void {
  try {
    localStorage.setItem(KEY_PENDIENTE, String(Date.now()));
  } catch {
    // Sin almacenamiento: el pendiente no se marca, pero el guardado se intenta igual.
  }
}

/** ¿La salida anterior dejó un guardado pendiente? */
export function hayPendienteAlSalir(): boolean {
  try {
    return localStorage.getItem(KEY_PENDIENTE) !== null;
  } catch {
    return false;
  }
}

function limpiarPendiente(): void {
  try {
    localStorage.removeItem(KEY_PENDIENTE);
  } catch {
    // Best-effort: la marca se vuelve a comprobar al arrancar.
  }
}
/** No avisar del mismo fallo más de una vez por hora: el autosave reintenta solo. */
const AVISO_FALLO_CADA_MS = 60 * 60 * 1000;

let _contadorOps = 0;
let _disparoProgramado = false;
let _ultimoHash: string | null = null;
let _initDone = false;
let _guardando = false;
/** Un guardado pedido mientras otro estaba en curso: se reintenta al terminar (1.4). */
let _pendiente = false;
let _ultimoAvisoFallo = 0;
let _getDataFn: (() => unknown | Promise<unknown>) | null = null;

export const Autosave = {
  async init({ getData }: { getData: () => unknown | Promise<unknown> }) {
    if (_initDone) return;
    _initDone = true;
    _getDataFn = getData as () => unknown | Promise<unknown>;

    // Cargar estado previo
    _ultimoHash = await Storage.get(KEY_HASH);

    // Detectar salida de la app. W-P10: el guardado al salir es
    // best-effort — el navegador no espera trabajo asíncrono en
    // `beforeunload` y el SO puede suspender la app en fondo antes de que
    // termine la escritura — así que primero se marca «pendiente» de forma
    // SÍNCRONA y el guardado se completa al arrancar si la marca sigue ahí.
    if (esNativo()) {
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) {
          marcarPendienteAlSalir();
          this._forzarGuardado('app-background');
        }
      });
    }
    // En web: visibilitychange
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          marcarPendienteAlSalir();
          this._forzarGuardado('page-hidden');
        }
      });
    }
    // beforeunload en web (por si acaso)
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => {
        marcarPendienteAlSalir();
        this._forzarGuardado('beforeunload');
      });
    }
  },

  notificarOperacion() {
    _contadorOps++;
    if (_contadorOps < OPS_PARA_BACKUP || _disparoProgramado) return;
    // El disparo se difiere un tick: la notificación llega DENTRO del
    // gancho de Dexie, con la transacción de escritura aún abierta, y
    // leer el snapshot desde ese contexto se encola tras la transacción
    // (en fake-indexeddb se quedaba colgado; en el navegador sería una
    // espera innecesaria dentro de la venta). Fuera de la transacción el
    // snapshot lee el estado ya confirmado, incluida la fila que disparó.
    _disparoProgramado = true;
    setTimeout(() => {
      _disparoProgramado = false;
      if (_contadorOps >= OPS_PARA_BACKUP) {
        void this._guardarSiCambio('contador-' + _contadorOps);
      }
    }, 0);
  },

  async _forzarGuardado(motivo: string) {
    if (_guardando) {
      // Antes se descartaba sin más: el cambio quedaba sin respaldar hasta
      // el próximo disparo. Ahora queda pendiente y se guarda al terminar.
      _pendiente = true;
      return;
    }
    // «Forzar» es guardar AHORA si hay cambios (salida de la app, fondo),
    // no duplicar la misma copia: el dedup por hash estable también
    // aplica aquí. Antes el forzado ni miraba el hash y cada paso a
    // segundo plano escribía una copia idéntica, llenando la rotación.
    // El único que duplica a propósito es `forzarBackupManual`.
    await this._guardarSiCambio(motivo, false);
  },

  async _guardarSiCambio(motivo: string, forzar = false) {
    // Pieza 13: borrando todo no se guarda una copia de lo borrado.
    if (estaBorrandoTodo()) return;
    if (_guardando) {
      _pendiente = true;
      return;
    }
    if (!_getDataFn) return;
    _guardando = true;
    // Operaciones que este guardado cubre: las que entren MIENTRAS guarda
    // quedan contadas para el siguiente disparo (antes el contador se
    // ponía a 0 al terminar y esas escrituras se perdían del conteo).
    const opsCubiertas = _contadorOps;
    let completado = false;
    try {
      // datosDeStores es async (las tablas se leen de IndexedDB):
      // sin await, JSON.stringify recibiría la Promise y el autosave
      // guardaría '{}' con el hash siempre igual.
      const data = await _getDataFn();
      // Guarda anti-vacío (la misma del snapshot local): un snapshot con
      // todas las tablas vacías y la tienda configurada huele a pérdida
      // de datos; no debe entrar en la carpeta ni empujar fuera de la
      // retención a la última copia buena. El hash NO se actualiza: al
      // arrancar se vuelve a intentar y queda constancia en el log.
      if (snapshotVacioPeligroso(data)) {
        Log.warn('Autosave: snapshot vacío con tienda configurada; no se guarda en la carpeta (' + motivo + ')');
        _contadorOps = Math.max(0, _contadorOps - opsCubiertas);
        limpiarPendiente();
        completado = true;
        return;
      }
      // Hash ESTABLE: excluye `fecha` (nueva en cada snapshot) y
      // `cfg.ultimoBackupAuto`. Con el hash del JSON completo el dedup
      // nunca acertaba y cada arranque/fondo escribía copia nueva.
      const hash = await hashRespaldoEstable(data as Record<string, unknown>);

      if (!forzar && hash === _ultimoHash) {
        // Sin cambios no hay nada que guardar: tampoco queda pendiente.
        _contadorOps = Math.max(0, _contadorOps - opsCubiertas);
        limpiarPendiente();
        completado = true;
        return; // sin cambios, no gastar I/O
      }

      const nombre = await BackupFolder.guardar(data);
      await BackupFolder.rotar(30);
      _ultimoHash = hash;
      _contadorOps = Math.max(0, _contadorOps - opsCubiertas);
      await Storage.set(KEY_HASH, hash);
      await Storage.set(KEY_ULTIMO, new Date().toISOString());
      limpiarPendiente();
      completado = true;
      console.log(`[Autosave] Backup "${nombre}" (${motivo})`);
    } catch (e) {
      // 1.4: antes el fallo solo quedaba en console.error y el usuario se
      // enteraba al perder los datos. Ahora hay aviso visible (con
      // moderación: como mucho uno por hora) y queda en el log.
      Log.error('Autosave: guardado fallido (' + motivo + ')', e);
      const ahora = Date.now();
      if (ahora - _ultimoAvisoFallo > AVISO_FALLO_CADA_MS) {
        _ultimoAvisoFallo = ahora;
        try {
          if (esErrorCuota(e)) {
            toastMsg(
              'Queda poco espacio en el teléfono: el respaldo automático no se guardó. Exporta un respaldo y libera espacio.',
              TOAST.BAD
            );
          } else {
            toastMsg('No se pudo guardar el respaldo automático. Se reintentará solo.', TOAST.WARN);
          }
        } catch (e2) {
          Log.warn('Autosave: no se pudo mostrar el aviso de fallo', e2);
        }
      }
      // El próximo disparo (10 operaciones o salida de la app) lo reintenta.
    } finally {
      _guardando = false;
      if (_pendiente) {
        _pendiente = false;
        await this._guardarSiCambio('reintento-pendiente', false);
      } else if (completado && _contadorOps >= OPS_PARA_BACKUP) {
        // Entraron 10+ escrituras mientras se guardaba: el siguiente
        // guardado no espera a que llegue otra operación. Solo tras un
        // guardado completado: tras un fallo reintentar aquí en bucle
        // martillaría el disco; el próximo disparo lo reintenta.
        await this._guardarSiCambio('contador-' + _contadorOps, false);
      }
    }
  },

  // Llamar al arrancar la app: si hay cambios desde el ultimo backup, guardar.
  // W-P10: si la salida anterior dejó la marca «pendiente», el guardado al
  // salir no terminó: se completa aquí (el hash difiere del último guardado
  // y _guardarSiCambio lo escribe). La pérdida máxima real es la de
  // OPS_PARA_BACKUP: menos de 10 escrituras de fila desde el último
  // guardado completado, si el teléfono muere sin pasar por fondo.
  async verificarAlArrancar() {
    if (hayPendienteAlSalir()) {
      Log.warn('Autosave: la salida anterior dejó un respaldo pendiente; se completa al arrancar');
    }
    await this._guardarSiCambio('arranque');
  },

  async info() {
    return {
      contadorActual: _contadorOps,
      opsParaBackup: OPS_PARA_BACKUP,
      ultimoHash: _ultimoHash,
      ultimaFecha: await Storage.get(KEY_ULTIMO),
    };
  },

  // Para probar manualmente
  async forzarBackupManual() {
    await this._guardarSiCambio('manual', true);
  },
};
