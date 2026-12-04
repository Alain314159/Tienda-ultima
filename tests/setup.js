import 'fake-indexeddb/auto';
import { beforeEach } from 'vitest';

// ============================================================
// Limpieza global entre tests (P1-D, 6.1)
// ============================================================
// Antes solo se importaba fake-indexeddb y cada archivo limpiaba las
// tablas que recordaba: nadie limpiaba `cambios`, `descartes`, `syncMeta`,
// `pasivos` ni `auditorias`, y el estado sucio de un archivo se colaba en
// el siguiente (causa documentada de los flakes de orden). Ahora cada test
// arranca con la base vacía: se limpian TODAS las tablas del esquema
// (derivadas de `db.tables`, así un cambio de esquema no deja tablas
// fuera), con las de sync/respaldo al final para que ningún gancho de
// seguimiento vuelva a ensuciarlas al limpiar las demás, y dentro de
// `sinRegistrar` para que la limpieza no deje entradas en `cambios`.
//
// OJO: `db` se importa DENTRO del beforeEach, no arriba. Un import
// estático aquí cargaría `../src/db` (y con él `@capacitor/core`,
// `@capacitor/filesystem`, `toast`, …) ANTES de que los `vi.mock` de cada
// archivo se registren, y el módulo real quedaría cacheado: los tests que
// mockean Capacitor (pdf.test.js) o toast (sync-fondo.test.js) recibirían
// la implementación real y fallarían. El import dinámico corre cuando el
// test ya cargó con sus mocks.
const TABLAS_SYNC = new Set(['cambios', 'descartes', 'syncMeta']);

beforeEach(async () => {
  const { db, seguimiento } = await import('../src/db');
  const tablas = db.tables.map((t) => t.name);
  const negocio = tablas.filter((t) => !TABLAS_SYNC.has(t));
  const sync = tablas.filter((t) => TABLAS_SYNC.has(t));
  await seguimiento.sinRegistrar(async () => {
    for (const nombre of [...negocio, ...sync]) {
      await db.table(nombre).clear();
    }
  });
});
