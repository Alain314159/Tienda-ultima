/**
 * Respaldo de todas las tiendas (multi-tienda 2026-12-24): el archivo es
 * un array con un respaldo identificado por tienda y al restaurarlo cada
 * copia vuelve a la base de su tienda. La tienda cargada en esta
 * pestaña (identidad congelada junto a la base, P1-1; no la activa que
 * otra pestaña haya dejado en el registro) solo se toca si su copia
 * viene en el archivo (y entonces por el camino normal de importación,
 * con recarga de stores); las demás se escriben en su base sin cambiar
 * de tienda ni recargar la app, con su seguimiento de cambios
 * instalado —altas y lápidas como en la cargada, o la sync de esa
 * tienda nunca se enteraría de lo restaurado ni de lo borrado— y
 * purgando su carrito, esperas y diario de intención, que son de los
 * datos anteriores.
 *
 * Una tienda del archivo que no existe en el registro de este teléfono
 * se da de alta con su mismo id y nombre: restaurar el archivo completo
 * en un teléfono nuevo recrea las tiendas, no las funde en la principal.
 */
import type { Ref } from 'vue';
import { TiendaProDB } from '../../db';
import { P, clean } from '../../utils/persistencia';
import type { Respaldo } from '../../types';
import { TABLAS_RESPALDABLES } from '../../tablasDatos';
import {
  DB_TIENDA_PRINCIPAL,
  ID_TIENDA_PRINCIPAL,
  guardarRegistro,
  leerRegistro,
  purgarCarritoEsperaDiarioDeTienda,
  reponerClavesLocalesPurgadas,
  tiendaCargada,
  type TiendaRegistro,
} from '../../services/registroTiendas';
import { instalarSeguimiento } from '../../sync/seguimiento';
import { identidadRespaldo, validarRespaldoTodas } from './identidadTienda';
import { validarEsquema } from './validarEsquema';
import { importarData, reemplazarDatosEnBase } from './importar';
import { datosDeBase } from '../exportar';
import { cifrarRespaldo } from '../../services/claveRespaldo';
import { CLAVE_SYNC_PAUSADA } from '../useNubeStore';
import { Log } from '../../services/logger';

export interface TiendaRestaurada {
  tiendaId: string;
  tiendaNombre: string;
  /** No existía en este teléfono: se creó en el registro al restaurar. */
  creada: boolean;
  /** Es la tienda abierta: se restauró con recarga de la app. */
  esActiva: boolean;
}

/**
 * Da de alta en el registro la tienda de un respaldo si no existe, con
 * su id y nombre del archivo. La principal conserva su base histórica;
 * las demás, `TiendaProDB-<id>`, como manda el contrato del registro.
 */
export function asegurarTiendaEnRegistro(d: Respaldo): { tienda: TiendaRegistro; creada: boolean } {
  const identidad = identidadRespaldo(d);
  const registro = leerRegistro();
  const existente = registro.tiendas.find((t) => t.id === identidad.tiendaId);
  if (existente) return { tienda: existente, creada: false };
  const tienda: TiendaRegistro = {
    id: identidad.tiendaId,
    nombre: identidad.tiendaNombre,
    dbNombre:
      identidad.tiendaId === ID_TIENDA_PRINCIPAL ? DB_TIENDA_PRINCIPAL : `${DB_TIENDA_PRINCIPAL}-${identidad.tiendaId}`,
    rol: identidad.rol,
    ...(identidad.matrizId ? { matrizId: identidad.matrizId } : {}),
    creadaEn: new Date().toISOString(),
  };
  registro.tiendas.push(tienda);
  guardarRegistro(registro);
  return { tienda, creada: true };
}

/** Foto de las tablas respaldables de una base, para poder volver atrás. */
async function fotografiar(base: TiendaProDB): Promise<Record<string, unknown[]>> {
  const foto: Record<string, unknown[]> = {};
  for (const t of TABLAS_RESPALDABLES) foto[t] = await base.table(t).toArray();
  return foto;
}

/**
 * Vuelve una base a su foto anterior (rollback de una tienda). Con el
 * seguimiento instalado en ESTA instancia: la vuelta atrás también
 * registra altas y lápidas, o `cambios` seguiría diciendo que vale lo
 * restaurado mientras los datos son los de antes y la sync empujaría
 * eso. Se espera la siembra del reloj para que las marcas superen a
 * las ya guardadas en esa base.
 */
async function volverAFoto(base: TiendaProDB, foto: Record<string, unknown[]>): Promise<void> {
  await instalarSeguimiento(base).sembrado;
  await base.transaction('rw', [...TABLAS_RESPALDABLES, 'cambios'], async () => {
    for (const t of TABLAS_RESPALDABLES) {
      await base.table(t).clear();
      if (foto[t]?.length) await base.table(t).bulkPut(clean(foto[t]));
    }
  });
}

/**
 * Restaura en su base una tienda que no es la activa, con la misma red
 * de seguridad que la importación normal: copia previa cifrada en su
 * propia base (`preImportBackup`, para poder deshacer al entrar en esa
 * tienda) y foto en memoria para volver atrás si algo falla a mitad.
 * La sincronización de esa tienda queda en pausa, igual que al importar
 * en la activa: lo restaurado no debe subir ni bajar hasta revisarlo.
 */
async function restaurarEnBaseNoActiva(
  tienda: TiendaRegistro,
  d: Respaldo,
  fotoPrevia: Record<string, unknown[]>
): Promise<Map<string, string>> {
  const base = new TiendaProDB(tienda.dbNombre);
  try {
    // Seguimiento en esta instancia ANTES de escribir: sin él, el
    // reemplazo no dejaba ni altas ni lápidas en `cambios` y la sync
    // de esa tienda (WiFi/nube al abrirla) resucitaría lo borrado y
    // nunca subiría lo restaurado. La siembra del reloj se espera
    // para que las marcas nuevas superen a las ya guardadas.
    await instalarSeguimiento(base).sembrado;
    try {
      const estadoActual = await datosDeBase(base, tienda);
      const sobre = await cifrarRespaldo(JSON.stringify(estadoActual));
      await P(base.config, { key: 'preImportBackup', value: sobre, fecha: new Date().toISOString() });
    } catch (e) {
      // Igual que en la importación normal: si la red de seguridad no se
      // pudo guardar no se guarda en claro y la restauración sigue; la
      // foto en memoria sigue protegiendo esta operación.
      Log.warn('Restaurar todas: no se pudo guardar la copia previa de «' + tienda.nombre + '»', e);
    }
    const cfgRec = await base.config.get('cfg');
    const cfgActual = (cfgRec?.value ?? {}) as Record<string, unknown>;
    await reemplazarDatosEnBase(base, d, validarEsquema(d), cfgActual);
    await P(base.config, { key: CLAVE_SYNC_PAUSADA, value: true });
    // Carrito, esperas y diario de ESA tienda: son de los datos
    // anteriores (como en la importación en la cargada) y contra los
    // restaurados se cobrarían o reconciliarían mal al abrirla. Se
    // devuelve lo purgado para reponerlo si el archivo completo se
    // revierte por otra tienda.
    return purgarCarritoEsperaDiarioDeTienda(tienda.id);
  } catch (e) {
    try {
      await volverAFoto(base, fotoPrevia);
    } catch (e2) {
      Log.warn('Restaurar todas: no se pudo volver atrás en «' + tienda.nombre + '»', e2);
      throw new Error(
        'No se pudo restaurar la tienda «' +
          tienda.nombre +
          '» ni volver atrás. Revisa sus datos al entrar en ella y, si falta algo, restaura la copia anterior.'
      );
    }
    throw e;
  } finally {
    base.close();
  }
}

/**
 * Restaura un archivo de todas las tiendas. Todo se valida antes de
 * tocar ninguna base. Las tiendas que no son la cargada se restauran
 * primero, cada una en su base; la cargada, si viene en el archivo,
 * la última y por el camino normal (pausa de sync, rollback y
 * recarga). Si algo falla, las tiendas ya restauradas vuelven a como
 * estaban (datos y carrito/espera/diario purgados).
 */
export async function restaurarTodasLasTiendas(datos: unknown, importando: Ref<boolean>): Promise<TiendaRestaurada[]> {
  const validacion = validarRespaldoTodas(datos);
  if (!validacion.ok) {
    throw new Error('Ese archivo no sirve como copia de todas las tiendas:\n· ' + validacion.errores.join('\n· '));
  }
  const activa = tiendaCargada();
  const entradas = validacion.respaldos.map((respaldo) => {
    const { tienda, creada } = asegurarTiendaEnRegistro(respaldo);
    return { respaldo, tienda, creada, esActiva: tienda.id === activa.id };
  });
  const noActivas = entradas.filter((e) => !e.esActiva);
  const entradaActiva = entradas.find((e) => e.esActiva);

  importando.value = true;
  const fotos = new Map<string, Record<string, unknown[]>>();
  const restauradas: ((typeof entradas)[number] & { purgado?: Map<string, string> })[] = [];
  try {
    // Fotos de todas las bases no activas ANTES de escribir ninguna:
    // si una no se puede fotografiar, no se toca nada.
    for (const entrada of noActivas) {
      const base = new TiendaProDB(entrada.tienda.dbNombre);
      try {
        fotos.set(entrada.tienda.id, await fotografiar(base));
      } catch {
        throw new Error(
          'No se pudo preparar la restauración de la tienda «' +
            entrada.tienda.nombre +
            '». No se modificó ninguna tienda.'
        );
      } finally {
        base.close();
      }
    }
    for (const entrada of noActivas) {
      const purgado = await restaurarEnBaseNoActiva(
        entrada.tienda,
        entrada.respaldo,
        fotos.get(entrada.tienda.id) ?? {}
      );
      restauradas.push({ ...entrada, purgado });
    }
    if (entradaActiva) {
      // La activa por el camino normal: su copia es de la tienda
      // abierta, así que no necesita confirmación de otra tienda.
      await importarData(entradaActiva.respaldo, importando);
      restauradas.push(entradaActiva);
    }
  } catch (e) {
    // Volver atrás las no activas ya restauradas (la activa, si llegó a
    // intentarse, ya hizo su propio rollback dentro de importarData).
    let volvioTodo = true;
    for (const entrada of restauradas.filter((r) => !r.esActiva)) {
      const base = new TiendaProDB(entrada.tienda.dbNombre);
      try {
        await volverAFoto(base, fotos.get(entrada.tienda.id) ?? {});
        // Los datos volvieron: su carrito/espera/diario purgados también.
        if (entrada.purgado) reponerClavesLocalesPurgadas(entrada.purgado);
      } catch (e2) {
        volvioTodo = false;
        Log.warn('Restaurar todas: no se pudo volver atrás en «' + entrada.tienda.nombre + '»', e2);
      } finally {
        base.close();
      }
    }
    if (e instanceof Error && /ni volver atrás/.test(e.message)) throw e;
    throw new Error(
      volvioTodo
        ? 'No se pudo restaurar el archivo completo. Todas las tiendas quedaron como estaban.'
        : 'No se pudo restaurar el archivo completo ni volver atrás en todas las tiendas. Revisa los datos de cada tienda y, si falta algo, restaura la copia anterior.'
    );
  } finally {
    importando.value = false;
  }
  return entradas.map((e) => ({
    tiendaId: e.tienda.id,
    tiendaNombre: e.tienda.nombre,
    creada: e.creada,
    esActiva: e.esActiva,
  }));
}
