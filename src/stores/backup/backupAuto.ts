/**
 * Respaldo automático local: guarda el respaldo en IndexedDB CIFRADO
 * (sobre v2), lo resuelve al restaurar (clave de dispositivo en silencio,
 * PIN con prompt si aplica) y programa el intervalo de 2 h.
 *
 * Extraído de `useBackupStore.ts` (oleada P2-D). El store sigue exponiendo
 * `backupAuto`, `iniciarBackupInterval`, `detenerBackupInterval` y
 * `resolverDatosBackupAuto` como métodos.
 */
import { db } from '../../db';
import { P } from '../../utils/id';
import { toastMsg } from '../../utils/toast';
import { TOAST } from '../../constants';
import { datosDeStores } from '../exportar';
import { useUIStore } from '../useUIStore';
import {
  cifrarRespaldo,
  descifrarSobre,
  esSobreCifrado,
  ErrorClaveRespaldo,
  type SobreCifradoAutosave,
} from '../../services/claveRespaldo';
import type { Respaldo } from '../../types';

let _backupFallos = 0;
let _backupIntervalTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Descifra el valor guardado de `backupAuto` (o de un `ultimoBackup`):
 * - Sobre cifrado v2 → lo descifra (clave del dispositivo en silencio;
 *   sobre `pin` sin clave de sesión → pide el PIN con un prompt).
 * - Valor viejo en claro (de antes de P2-C) → se usa tal cual.
 * Devuelve null si el usuario cancela o el descifrado falla: el
 * respaldo NO se borra ni se modifica nunca por fallar al abrirlo.
 */
export async function resolverDatosBackupAuto(valor: unknown): Promise<Respaldo | null> {
  const ui = useUIStore();
  if (!esSobreCifrado(valor)) return valor as Respaldo;
  try {
    return JSON.parse(await descifrarSobre(valor as SobreCifradoAutosave)) as Respaldo;
  } catch (e) {
    if (e instanceof ErrorClaveRespaldo && e.codigo === 'PIN_REQUERIDO') {
      const pin = await ui.preguntar({
        titulo: 'Respaldo cifrado con PIN',
        msg: 'Este backup automático se cifró con tu PIN. Ingrésalo para restaurarlo.',
        placeholder: 'PIN',
        type: 'password',
      });
      if (!pin) {
        toastMsg('Cancelado', TOAST.WARN);
        return null;
      }
      try {
        return JSON.parse(await descifrarSobre(valor as SobreCifradoAutosave, pin)) as Respaldo;
      } catch (e2) {
        toastMsg(e2 instanceof Error ? e2.message : 'No se pudo descifrar el respaldo', TOAST.BAD);
        return null;
      }
    }
    toastMsg(e instanceof Error ? e.message : 'No se pudo descifrar el respaldo', TOAST.BAD);
    return null;
  }
}

/**
 * Guarda el respaldo automático en IndexedDB, CIFRADO (sobre v2, ver
 * `src/services/claveRespaldo.ts`). Si el cifrado falla, NO se guarda
 * en claro: se registra el fallo como antes y el próximo disparo lo
 * reintenta. Los registros viejos en claro se siguen leyendo al
 * restaurar (`resolverDatosBackupAuto`).
 */
export async function backupAuto() {
  try {
    const data = await datosDeStores();
    const sobre = await cifrarRespaldo(JSON.stringify(data));
    await P(db.config, { key: 'backupAuto', value: sobre, fecha: new Date().toISOString() });
  } catch (e) {
    _backupFallos++;
    console.error('backupAuto fallo (intento ' + _backupFallos + ')', e);
  }
}

/** Programa el backup automático cada 2h mientras la app esté abierta. */
export function iniciarBackupInterval() {
  if (_backupIntervalTimer) clearInterval(_backupIntervalTimer);
  _backupIntervalTimer = setInterval(
    () => {
      backupAuto().catch((e) => console.warn('backup interval', e));
    },
    2 * 60 * 60 * 1000
  );
}

export function detenerBackupInterval() {
  if (_backupIntervalTimer) clearInterval(_backupIntervalTimer);
  _backupIntervalTimer = null;
}
