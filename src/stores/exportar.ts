/**
 * Instantánea consolidada de todos los stores para exportar/respaldar.
 * Fuente única de verdad para buildData(): nadie debe depender de window.__app.
 */
import { db, VERSION_RESPALDO } from '../db';
import { clean } from '../utils/persistencia';
import { TABLAS_NO_RESPALDABLES, TABLAS_RESPALDABLES } from '../tablasDatos';
import { CLAVES_CFG_NUNCA_EN_RESPALDO } from '../configCampos';

/**
 * Construye el objeto de datos completo leyendo directamente de Dexie
 * (W-M2: `db.tabla.toArray()` por tabla), NO de los stores Pinia en
 * memoria.
 *
 * Antes se leía de los stores: si un cargador tragaba su error dejando el
 * array vacío (p. ej. `useCierresStore.ts:cargarCierres`, `catch` con solo
 * `console.error`), el respaldo salía con esa tabla vacía y al restaurar
 * (`importarData`: `clear()` + `bulkPut()` por tabla) esa tabla se
 * borraba. Dexie es la fuente de verdad — los stores solo son una vista
 * en memoria de lo mismo — así que un fallo de carga en memoria ya no
 * puede vaciar un respaldo. Además ya no hace falta asegurar las tablas
 * diferidas (arqueos, distribuciones, turnos, fiados, clientes)
 * antes de fotografiar: se leen de Dexie aunque el
 * arranque no las haya cargado.
 *
 * Es async porque todo se lee de IndexedDB. No necesita Pinia activo.
 *
 * NOTA — asientos NO se exportan (van como []): el libro diario se
 * reconstruye localmente desde las tablas de origen (ventas, compras,
 * gastos, capital...) al recargar los stores, así que un respaldo no
 * necesita guardarlos y no puede quedar inconsistente con ellos.
 *
 * NOTA — cambios y descartes (tablas de sync) TAMPOCO viajan: son el
 * registro de transporte, no datos del usuario. Sus entradas se
 * interpretan contra los cursores por dispositivo de syncMeta (que no
 * se exporta), así que restaurar el registro sin sus cursores es
 * inconsistente: unas entradas nunca se reenviarían y otras reenviarían
 * operaciones viejas (incluidas lápidas de borrado) contra una nube que
 * ya avanzó. La regla (ts, dispositivo) protege en casi todos los
 * casos, pero el contrato seguro es: el respaldo son solo datos; tras
 * restaurar, el motor reenvía el estado completo la primera vez que el
 * dispositivo se une a una cuenta y las mutaciones nuevas se registran
 * desde el estado restaurado.
 */
export async function datosDeStores() {
  // Las tablas salen de la lista única (`src/tablasDatos.ts`,
  // respaldables): añadir o retirar una tabla del respaldo es cambiar
  // su marca allí, no tocar este archivo.
  const [cfgRec, ...filasPorTabla] = await Promise.all([
    db.config.get('cfg'),
    ...TABLAS_RESPALDABLES.map((t) => db.table(t).toArray()),
  ]);
  const datos: Record<string, unknown> = {};
  TABLAS_RESPALDABLES.forEach((t, i) => {
    datos[t] = filasPorTabla[i];
  });
  // Equipo (auditoría #6): viaja SIN hashes de PIN/clave, igual que el
  // PIN de la cfg. Al restaurar quedan «sin PIN» y el jefe lo reasigna;
  // un archivo perdido no expone hashes para fuerza bruta offline.
  if (Array.isArray(datos.empleados)) {
    datos.empleados = (datos.empleados as Record<string, unknown>[]).map((e) => ({
      ...e,
      pinHash: '',
      claveHash: null,
    }));
  }

  // El PIN NUNCA viaja en un respaldo: ni el hash ni el flag (las claves
  // marcadas `nuncaEnRespaldo` en `src/configCampos.ts`). Un respaldo
  // importado jamás cambia el PIN del teléfono que lo recibe (1.2), y un
  // archivo plano perdido no expone ni siquiera el hash para fuerza bruta
  // offline (1.11). El export cifrado tampoco lo necesita: al importar, el
  // PIN local se conserva tal cual.
  // La cfg en Dexie puede no existir aún (primera apertura antes de que
  // App.vue la persista): en ese caso el respaldo lleva cfg vacía, que
  // importarData trata como «sin cambios de config».
  const cfgSinPin: Record<string, unknown> = { ...((cfgRec?.value ?? {}) as Record<string, unknown>) };
  for (const clave of CLAVES_CFG_NUNCA_EN_RESPALDO) delete cfgSinPin[clave];

  return clean({
    // Versión del esquema Dexie que describe este respaldo (VERSION_RESPALDO,
    // v17 hoy: la v17 borra la tabla `devoluciones`). Se sube con cada versión nueva del
    // esquema, como hizo la v14 con `clientes`. Equipo v15 se exporta
    // saneado (sin hashes, ver arriba).
    version: VERSION_RESPALDO,
    fecha: new Date().toISOString(),
    cfg: cfgSinPin,
    ...datos,
    asientos: [],
  });
}

/**
 * Aviso honesto al exportar (P2-5): las tablas retiradas del respaldo
 * (`pasivos`/`auditorias`, fuera de sync y de respaldo desde el
 * 2026-12-22) pueden tener filas locales viejas que NO van en el
 * archivo ni se sincronizan: si se pierde el teléfono, se pierden.
 * Antes el export salía en silencio y el usuario creía que todo
 * viajaba. Devuelve el texto del aviso, o null si no hay filas.
 * No reintroduce sync ni respaldo de esas tablas: solo avisa.
 * (El aviso de deuda vencida sigue leyendo `pasivos` local a
 * propósito: es un recordatorio sobre datos de este teléfono, no
 * una promesa de que viajen.)
 */
export async function avisoFilasLocalesNoRespaldables(): Promise<string | null> {
  const conteos = await Promise.all(
    TABLAS_NO_RESPALDABLES.map(async (t) => ({
      etiqueta: t.etiqueta.toLowerCase(),
      n: await db.table(t.nombre).count(),
    }))
  );
  const conFilas = conteos.filter((c) => c.n > 0);
  if (!conFilas.length) return null;
  const detalle = conFilas.map((c) => `${c.n} ${c.etiqueta}`).join(' y ');
  return (
    `Ojo: tienes ${detalle} guardadas solo en este teléfono: no van en el respaldo ` +
    'ni se sincronizan con la nube. Si pierdes el teléfono, esas filas se pierden.'
  );
}
