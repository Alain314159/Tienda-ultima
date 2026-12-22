/**
 * Importación de un respaldo ya validado: reemplaza todos los datos con
 * rollback automático, fusiona la cfg saneada (sin PIN) y pausa la sync
 * de nube tras restaurar.
 *
 * Extraído de `useBackupStore.ts` (oleada P2-D). El store sigue exponiendo
 * `importarData` como método; el `importando` (ref del store) se pasa como
 * argumento para que este módulo no dependa de la instancia del store.
 */
import type { Ref } from 'vue';
import { db } from '../../db';
import { P, clean } from '../../utils/persistencia';
import { recargarTodoStores } from '../recarga';
import { useConfigStore } from '../useConfigStore';
import { useNubeStore, CLAVE_SYNC_PAUSADA } from '../useNubeStore';
import type { Respaldo } from '../../types';
import { validarEsquema, type TablaDatos } from './validarEsquema';
import { sanearCfgImportada } from './sanearCfg';

// pasivos/auditorias fuera (recorte 2026-12-22): un respaldo viejo que
// las traiga se ignora (aviso en validarEsquema) y las filas locales de
// esas tablas NO se borran al importar un respaldo nuevo sin ellas.
const TABLAS_IMPORT: TablaDatos[] = [
  'productos',
  'lotes',
  'ventas',
  'compras',
  'ajustes',
  'arqueos',
  'movCaja',
  'cierres',
  'capital',
  'retiros',
  'socios',
  'distribuciones',
  'gastos',
  'turnos',
  'fiados',
  'clientes',
  // Equipo v15 (auditoría #6): se reemplaza, no se mezcla con el anterior.
  'empleados',
  'dispositivos',
  'miembros',
  'avisos',
];

/**
 * Pausa la sync de fondo tras restaurar un respaldo (P1-B): lo restaurado
 * gana todos los conflictos y lo que el respaldo no trae se borraría
 * también en la nube y en el otro teléfono en la próxima sync. La pausa
 * es la opción más simple y segura: nada se sube ni se baja hasta que el
 * usuario revise los datos restaurados y reanude desde «Nube y cuenta».
 * (La alternativa — restaurar sin registrar cambios — dejaría los datos
 * restaurados sin subir nunca, y el otro teléfono los pisaría al
 * sincronizar; peor.) El deshacer local (preImportBackup) sigue
 * existiendo y restaurarlo también pausa la sync. Best-effort: sin store
 * de nube activa (tests) la pausa queda en config y la lee la nube al
 * arrancar (cargarUltimaSync).
 */
export async function pausarSyncTrasRestaurar(): Promise<void> {
  try {
    await useNubeStore().pausarSyncFondo();
  } catch {
    try {
      await P(db.config, { key: CLAVE_SYNC_PAUSADA, value: true });
    } catch {
      // Sin BD: no hay nada que pausar.
    }
  }
}

/** Reemplaza todos los datos con los del archivo (con rollback automático). */
export async function importarData(d: Respaldo, importando: Ref<boolean>) {
  const configStore = useConfigStore();
  const v = validarEsquema(d);
  if (!v.ok) throw new Error('Datos invalidos:\n· ' + v.errores.join('\n· '));
  if (v.avisos && v.avisos.length) console.warn('Import con avisos:', v.avisos);

  // Estado de carga (2.9): cubre la escritura de la importación, venga
  // de un archivo, del backup automático o de deshacer la importación.
  importando.value = true;
  try {
    const tables: TablaDatos[] = TABLAS_IMPORT;
    // Snapshot TODO-O-NADA (H-P2): antes se tomaba tabla a tabla con un
    // try/catch por tabla que solo avisaba («No pude tomar snapshot») y
    // seguía: si fallaba a mitad, el rollback hacía `clear()` +
    // `bulkPut(respaldo[t])` solo donde `respaldo[t]` existía y las demás
    // tablas quedaban VACÍAS. El rollback, diseñado para salvar los
    // datos, podía borrarlos. Ahora, si alguna tabla no se pudo
    // fotografiar, la importación se ABORTA antes de tocar nada: no se
    // escribe ni se borra nada y el error dice qué tabla falló.
    const respaldo: Record<string, unknown[]> = {};
    for (const t of tables) {
      try {
        respaldo[t] = await db.table(t).toArray();
      } catch (e) {
        throw new Error(
          'No se pudo tomar el snapshot de "' +
            t +
            '" para el rollback; importación abortada sin tocar los datos: ' +
            (e instanceof Error ? e.message : String(e))
        );
      }
    }

    try {
      // La cfg del archivo se sanea campo a campo y NUNCA trae pin ni
      // pinActivo: el PIN de este teléfono se conserva siempre (1.2).
      const { cfg: cfgSaneada, avisos: avisosCfg } = d.cfg
        ? sanearCfgImportada(d.cfg)
        : { cfg: {}, avisos: [] as string[] };
      if (avisosCfg.length) console.warn('Import: ajustes ignorados:', avisosCfg);
      const cfgFinal = { ...configStore.cfg, ...cfgSaneada };
      await db.transaction('rw', [...tables, 'config', 'cambios'], async () => {
        for (const t of tables) {
          await db.table(t).clear();
          if (Array.isArray(d[t])) await db.table(t).bulkPut(clean(d[t]));
        }
        if (d.cfg) await P(db.config, { key: 'cfg', value: cfgFinal });
      });
      // Object.assign IN-PLACE (no spread): mantener vivas las referencias capturadas
      if (d.cfg) Object.assign(configStore.cfg, cfgSaneada);
    } catch (err) {
      try {
        await db.transaction('rw', [...tables, 'cambios'], async () => {
          for (const t of tables) {
            await db.table(t).clear();
            if (respaldo[t] && respaldo[t].length) await db.table(t).bulkPut(respaldo[t]);
          }
        });
        throw new Error(
          'Fallo la importacion (rollback aplicado): ' + (err instanceof Error ? err.message : String(err))
        );
      } catch {
        throw new Error('Fallo la importacion Y el rollback: ' + (err instanceof Error ? err.message : String(err)));
      }
    }
    // La cfg ya se fusionó (saneada, sin PIN) dentro de la transacción.
    await recargarTodoStores();
    // (a) 2026-12-09: avisar al shell de que los datos ya están. El
    // detector de pérdida (H-E1) solo corre al arrancar: si el aviso ya
    // estaba visible, la importación lo dejaría obsoleto (los datos ya
    // están y el banner seguiría diciendo que se perdieron). App.vue lo
    // escucha y apaga el aviso.
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('datos:restaurados'));
    // P1-B: pausar la sync tras restaurar (ver pausarSyncTrasRestaurar).
    // Solo en éxito: si la importación falló y se hizo rollback, los
    // datos son los de antes y no hay nada que proteger.
    await pausarSyncTrasRestaurar();
  } finally {
    importando.value = false;
  }
}
