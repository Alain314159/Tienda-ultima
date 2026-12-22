/**
 * Instantánea consolidada de todos los stores para exportar/respaldar.
 * Fuente única de verdad para buildData(): nadie debe depender de window.__app.
 */
import { db, VERSION_RESPALDO } from '../db';
import { clean } from '../utils/persistencia';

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
 * NOTA — pasivos y auditorias NO se exportan (recorte 2026-12-22,
 * QUITAR 1): ningún flujo las escribe. Las tablas Dexie se conservan y
 * un respaldo viejo que las traiga se importa sin romper: esas claves
 * se ignoran con aviso (validarEsquema) y las filas locales que ya
 * existan no se tocan al importar.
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
  const [
    cfgRec,
    productos,
    lotes,
    ventas,
    compras,
    ajustes,
    arqueos,
    movCaja,
    cierres,
    capital,
    retiros,
    socios,
    distribuciones,
    gastos,
    turnos,
    fiados,
    clientes,
    empleadosCrudos,
    dispositivos,
    miembros,
    avisos,
  ] = await Promise.all([
    db.config.get('cfg'),
    db.productos.toArray(),
    db.lotes.toArray(),
    db.ventas.toArray(),
    db.compras.toArray(),
    db.ajustes.toArray(),
    db.arqueos.toArray(),
    db.movCaja.toArray(),
    db.cierres.toArray(),
    db.capital.toArray(),
    db.retiros.toArray(),
    db.socios.toArray(),
    db.distribuciones.toArray(),
    db.gastos.toArray(),
    db.turnos.toArray(),
    db.fiados.toArray(),
    db.clientes.toArray(),
    db.empleados.toArray(),
    db.dispositivos.toArray(),
    db.miembros.toArray(),
    db.avisos.toArray(),
  ]);
  // Equipo (auditoría #6): viaja SIN hashes de PIN/clave, igual que el
  // PIN de la cfg. Al restaurar quedan «sin PIN» y el jefe lo reasigna;
  // un archivo perdido no expone hashes para fuerza bruta offline.
  const empleados = empleadosCrudos.map((e) => ({ ...e, pinHash: '', claveHash: null }));

  // El PIN NUNCA viaja en un respaldo: ni el hash ni el flag. Un respaldo
  // importado jamás cambia el PIN del teléfono que lo recibe (1.2), y un
  // archivo plano perdido no expone ni siquiera el hash para fuerza bruta
  // offline (1.11). El export cifrado tampoco lo necesita: al importar, el
  // PIN local se conserva tal cual.
  // La cfg en Dexie puede no existir aún (primera apertura antes de que
  // App.vue la persista): en ese caso el respaldo lleva cfg vacía, que
  // importarData trata como «sin cambios de config».
  const cfgGuardada = (cfgRec?.value ?? {}) as Record<string, unknown>;
  const { pin: _pin, pinActivo: _pinActivo, ...cfgSinPin } = cfgGuardada;

  return clean({
    // Versión del esquema Dexie que describe este respaldo (VERSION_RESPALDO,
    // v17 hoy: la v17 borra la tabla `devoluciones`). Se sube con cada versión nueva del
    // esquema, como hizo la v14 con `clientes`. Equipo v15 se exporta
    // saneado (sin hashes, ver arriba).
    version: VERSION_RESPALDO,
    fecha: new Date().toISOString(),
    cfg: cfgSinPin,
    productos,
    lotes,
    ventas,
    compras,
    ajustes,
    arqueos,
    movCaja,
    cierres,
    capital,
    retiros,
    socios,
    distribuciones,
    gastos,
    asientos: [],
    turnos,
    fiados,
    clientes,
    empleados,
    dispositivos,
    miembros,
    avisos,
  });
}
