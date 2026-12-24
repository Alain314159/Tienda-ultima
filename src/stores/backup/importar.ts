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
import { db, type TiendaProDB } from '../../db';
import { P, clean } from '../../utils/persistencia';
import { recargarTodoStores } from '../recarga';
import { useConfigStore } from '../useConfigStore';
import { useNubeStore, CLAVE_SYNC_PAUSADA } from '../useNubeStore';
import type { Respaldo } from '../../types';
import { validarEsquema, type TablaDatos } from './validarEsquema';
import { sanearCfgImportada } from './sanearCfg';
import { TABLAS_RESPALDABLES } from '../../tablasDatos';
import { purgarIntenciones } from '../../services/diarioIntencion';
import { useVentasStore } from '../useVentasStore';
import { CLAVE_CARRITO } from '../ventas/carrito';
import { CLAVE_ESPERA, CLAVE_ESPERA_AVISO_CIERRE } from '../ventas/espera';
import { esRespaldoDeOtraTienda, textoAvisoOtraTienda } from './identidadTienda';

/**
 * Tablas que se reemplazan al importar (equipo incluido: se reemplaza,
 * no se mezcla con el anterior). Deriva de la lista única
 * (`src/tablasDatos.ts`): una tabla marcada no respaldable no se toca
 * al importar, aunque un respaldo viejo la traiga.
 */
const TABLAS_IMPORT: readonly TablaDatos[] = TABLAS_RESPALDABLES;

/**
 * Fusiona las filas del archivo con las locales que se conservan al
 * importar una copia vieja sin `pasivos`. En un id compartido manda la
 * fila local: es la que sigue vinculada al pasivo conservado (la copia
 * vieja puede traer una versión anterior del mismo gasto).
 */
function fusionarConConservadas(importadas: unknown, conservadas: unknown[]): unknown[] {
  const porId = new Map<string, unknown>();
  const sinId: unknown[] = [];
  for (const fila of [...(Array.isArray(importadas) ? importadas : []), ...conservadas]) {
    const id = (fila as { id?: unknown } | null)?.id;
    if (typeof id === 'string' && id) porId.set(id, fila);
    else sinId.push(fila);
  }
  return [...porId.values(), ...sinId];
}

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
    const nube = useNubeStore();
    await nube.pausarSyncFondo();
    // Esperar a que la vuelta en curso caiga: pausar no la corta a
    // mitad, y la transacción de importación no puede correr con una
    // sync aplicando filas remotas encima (o subiendo lo restaurado
    // a mitad de reemplazo). La vuelta tiene sus timeouts; esto
    // espera lo que tarde en terminar, sin inventar un corte.
    while (nube.sincronizando) {
      await new Promise((r) => setTimeout(r, 50));
    }
  } catch {
    try {
      await P(db.config, { key: CLAVE_SYNC_PAUSADA, value: true });
    } catch {
      // Sin BD: no hay nada que pausar.
    }
  }
}

/** Levanta la pausa de la importación sin disparar una vuelta. */
async function levantarPausaImportacion(): Promise<void> {
  try {
    const nube = useNubeStore();
    nube.syncPausada = false;
    await P(db.config, { key: CLAVE_SYNC_PAUSADA, value: false });
  } catch {
    // Queda pausada: el usuario la reanuda desde «Nube y cuenta».
  }
}

/**
 * Núcleo del reemplazo: escribe el respaldo validado sobre una base
 * concreta en una sola transacción (tablas respaldables + cfg saneada
 * sin PIN). Lo comparten la importación en la tienda activa
 * (`importarData`, con pausa de sync, rollback y recarga de stores) y la
 * restauración de todas las tiendas, que escribe cada copia en la base
 * de su tienda sin tocar la activa. `cfgActual` es la cfg vigente de esa
 * base: la del archivo se fusiona sobre ella y el PIN local se conserva.
 */
export async function reemplazarDatosEnBase(
  base: TiendaProDB,
  d: Respaldo,
  v: ReturnType<typeof validarEsquema>,
  cfgActual: Record<string, unknown>
): Promise<{ cfgSaneada: Record<string, unknown> }> {
  const tables: readonly TablaDatos[] = TABLAS_IMPORT;
  // La cfg del archivo se sanea campo a campo y NUNCA trae pin ni
  // pinActivo: el PIN de este teléfono se conserva siempre (1.2).
  const { cfg: cfgSaneada, avisos: avisosCfg } = d.cfg
    ? sanearCfgImportada(d.cfg)
    : { cfg: {}, avisos: [] as string[] };
  if (avisosCfg.length) console.warn('Import: ajustes ignorados:', avisosCfg);
  const cfgFinal = { ...cfgActual, ...cfgSaneada };
  // Copia vieja sin `pasivos` (versión anterior a Proveedores):
  // la clave ausente no es una decisión de vaciar, es que esa
  // versión no conocía la tabla. Se conservan las cuentas por
  // pagar y gastos fijos de este teléfono; un `pasivos: []`
  // explícito de una copia nueva sí reemplaza, como el resto.
  // Conservar solo la tabla pasivos dejaba la deuda sin su gasto
  // devengado y el gasto fijo sin los gastos de sus ciclos (la
  // copia vieja reemplaza `gastos`): el vínculo completo se
  // conserva, incluidos los espejos de caja de los pagos de la
  // deuda y de cada gasto vinculado — sin ellos el saldo por
  // pagar quedaba bien pero la caja resucitaba lo ya pagado.
  const conservarPasivos = d.pasivos === undefined;
  await base.transaction('rw', [...tables, 'config', 'cambios'], async () => {
    const conservadas: Partial<Record<TablaDatos, unknown[]>> = {};
    if (conservarPasivos) {
      const pasivosLocales = await base.pasivos.toArray();
      const idsPasivos = new Set(pasivosLocales.map((p) => p.id));
      const idsGastos = new Set<string>();
      const idsMovCaja = new Set<string>();
      for (const p of pasivosLocales) {
        if (p.gastoId) idsGastos.add(p.gastoId);
        if (p.ultimoGastoId) idsGastos.add(p.ultimoGastoId);
        for (const c of p.ciclosCubiertos || []) if (c.gastoId) idsGastos.add(c.gastoId);
        for (const pago of p.pagos || []) if (pago.movId) idsMovCaja.add(pago.movId);
      }
      const gastosConservados = (await base.gastos.toArray()).filter(
        (g) => idsGastos.has(g.id) || (!!g.pasivoId && idsPasivos.has(g.pasivoId))
      );
      const idsAportes = new Set<string>();
      for (const g of gastosConservados) {
        if (g.movId) idsMovCaja.add(g.movId);
        if (g.aporteId) idsAportes.add(g.aporteId);
      }
      conservadas.gastos = gastosConservados;
      conservadas.movCaja = (await base.movCaja.toArray()).filter((mov) => idsMovCaja.has(mov.id));
      if (gastosConservados.length > 0) {
        const idsGastosConservados = new Set(gastosConservados.map((g) => g.id));
        conservadas.capital = (await base.capital.toArray()).filter(
          (aporte) => idsAportes.has(aporte.id) || (!!aporte.gastoId && idsGastosConservados.has(aporte.gastoId))
        );
      }
    }
    for (const t of tables) {
      if (t === 'pasivos' && conservarPasivos) continue;
      await base.table(t).clear();
      // Puertas: se guarda el dato PARSEADO por la frontera
      // (normalizado, desconocidas preservadas), no el crudo.
      const filasArchivo = v.datosParseados?.[t] ?? d[t];
      const filasConservadas = conservadas[t];
      const filas = filasConservadas?.length ? fusionarConConservadas(filasArchivo, filasConservadas) : filasArchivo;
      if (Array.isArray(filas)) await base.table(t).bulkPut(clean(filas));
    }
    if (d.cfg) await P(base.config, { key: 'cfg', value: cfgFinal });
    // El pendiente de deshacer un saldar es local y de su época:
    // restaurar una copia jamás lo reofrece (frente 43).
    await base.config.delete('deshacerPendiente');
    await base.config.delete('planNotifFiadoVencido');
  });
  return { cfgSaneada: cfgSaneada as Record<string, unknown> };
}

export interface OpcionesImportar {
  /**
   * Confirmación explícita de importar en la tienda activa un respaldo
   * de otra tienda, tras mostrar `textoAvisoOtraTienda`. Sin ella, un
   * respaldo de otra tienda se rechaza: nunca se mezcla en silencio.
   */
  confirmarOtraTienda?: boolean;
}

/** Reemplaza todos los datos con los del archivo (con rollback automático). */
export async function importarData(d: Respaldo, importando: Ref<boolean>, opciones: OpcionesImportar = {}) {
  const configStore = useConfigStore();
  const v = validarEsquema(d);
  if (!v.ok) throw new Error('Datos invalidos:\n· ' + v.errores.join('\n· '));
  if (v.avisos && v.avisos.length) console.warn('Import con avisos:', v.avisos);
  // Multi-tienda: la copia de otra tienda no entra en la activa sin que
  // el usuario lo confirme sabiendo de qué tienda es y cuál se pisa.
  // La pantalla muestra el aviso y pasa la confirmación; esta guarda es
  // la última línea para cualquier otro camino de restauración.
  if (esRespaldoDeOtraTienda(d) && !opciones.confirmarOtraTienda) {
    throw new Error(textoAvisoOtraTienda(d) + ' No se importó nada.');
  }

  // Estado de carga (2.9): cubre la escritura de la importación, venga
  // de un archivo, del backup automático o de deshacer la importación.
  importando.value = true;
  try {
    const tables: readonly TablaDatos[] = TABLAS_IMPORT;
    // Pausar ANTES del snapshot y de la transacción (y esperar a que
    // la vuelta en curso caiga): restaurar con la sync corriendo
    // dejaba que lo restaurado subiera — o que lo remoto pisara el
    // reemplazo — a mitad de importación. Si la importación falla y
    // el rollback deja los datos de antes, se vuelve a la pausa que
    // hubiera.
    let pausaPrevia = false;
    try {
      pausaPrevia = useNubeStore().syncPausada;
    } catch {
      pausaPrevia = false;
    }
    await pausarSyncTrasRestaurar();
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
      } catch {
        if (!pausaPrevia) await levantarPausaImportacion();
        // Antes de tocar nada: se puede afirmar que no se tocó.
        throw new Error('No se pudo preparar la importación. Tus datos quedaron como estaban.');
      }
    }

    try {
      const { cfgSaneada } = await reemplazarDatosEnBase(db, d, v, configStore.cfg);
      // Diario de intención: otra tienda, otro diario. Solo tras la
      // transacción exitosa — si la importación falla y el rollback
      // deja los datos de antes, las intenciones de esos datos siguen
      // siendo válidas y no se purgan. Antes de recargar stores: si
      // la recarga fallara, los datos ya son los del respaldo y una
      // intención vieja podría «completar» contra otra tienda.
      purgarIntenciones();
      // Frente 45 (seq 281): el carrito y las esperas son de la
      // tienda anterior; tras una importación exitosa se limpian en
      // clave y en memoria (si no, el watcher de App.vue re-persistiría
      // el carrito viejo y una espera resucitaría productos ajenos).
      // En rollback no se toca nada: los datos de antes siguen vivos.
      try {
        localStorage.removeItem(CLAVE_CARRITO);
        localStorage.removeItem(CLAVE_ESPERA);
        localStorage.removeItem(CLAVE_ESPERA_AVISO_CIERRE);
      } catch {
        /* sin localStorage */
      }
      try {
        useVentasStore().vaciarCarritoYEsperas();
      } catch {
        /* sin store de ventas (tests parciales) */
      }
      // Object.assign IN-PLACE (no spread): mantener vivas las referencias capturadas
      if (d.cfg) Object.assign(configStore.cfg, cfgSaneada);
    } catch {
      // Dos estados que no se funden (frente 41): volver atrás bien
      // («quedaron como estaban») frente a no poder volver atrás
      // («revisa tus datos»). El detalle técnico no va a superficie.
      let volvioAtras = false;
      try {
        await db.transaction('rw', [...tables, 'cambios'], async () => {
          for (const t of tables) {
            await db.table(t).clear();
            if (respaldo[t] && respaldo[t].length) await db.table(t).bulkPut(respaldo[t]);
          }
        });
        volvioAtras = true;
      } catch {
        volvioAtras = false;
      }
      // Datos de antes otra vez (o intento hecho): la pausa de la
      // importación ya no protege nada y se levanta sin disparar una vuelta.
      if (!pausaPrevia) await levantarPausaImportacion();
      throw new Error(
        volvioAtras
          ? 'No se pudo importar la copia. Tus datos quedaron como estaban.'
          : 'No se pudo importar la copia ni volver atrás. Revisa tus datos y, si falta algo, restaura la copia anterior.'
      );
    }
    // La cfg ya se fusionó (saneada, sin PIN) dentro de la transacción.
    await recargarTodoStores();
    // (a) 2026-12-09: avisar al shell de que los datos ya están. El
    // detector de pérdida (H-E1) solo corre al arrancar: si el aviso ya
    // estaba visible, la importación lo dejaría obsoleto (los datos ya
    // están y el banner seguiría diciendo que se perdieron). App.vue lo
    // escucha y apaga el aviso.
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('datos:restaurados'));
    // P1-B: la sync ya quedó pausada antes de la transacción y sigue
    // pausada tras restaurar: nada se sube ni se baja hasta que el
    // usuario revise lo restaurado y reanude.
  } finally {
    importando.value = false;
  }
}
