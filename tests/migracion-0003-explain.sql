-- Verificación de rendimiento de la migración 0003 (Lote A3).
--
-- NO es una migración: no se aplica al proyecto. Son las consultas EXPLAIN de
-- las dos rutas calientes del camino con internet, para medir que el tirón por
-- tienda y el resolutor de membresía usan índices y NO hacen un Seq Scan de
-- sync_registros (skill supabase-postgres-best-practices, query-missing-indexes).
--
-- Cómo se usa:
--   A. En un Postgres local (recomendado antes de pedirle a Alain que aplique
--      la 0003): arrancar un clúster, aplicar 0001 + 0002 + 0003 con un stub de
--      auth (ver el encabezado de tests/migracion-0003.test.js), cargar datos
--      de prueba y correr este archivo con psql. Las variables :jefe y
--      :empleado se pasan con -v.
--        psql -v jefe="'11111111-1111-1111-1111-111111111111'" \
--             -v empleado="'22222222-2222-2222-2222-222222222222'" \
--             -f tests/migracion-0003-explain.sql
--   B. En el proyecto real (SQL editor, DESPUÉS de aplicar la 0003 y con
--      datos reales): sustituir los literales por el uid del jefe y del
--      empleado y correr cada EXPLAIN por separado. No escribe nada.
--
-- Qué se espera (si sale otra cosa, la migración tiene un problema de índices):
--   1. Tirón por tienda: "Index Scan using sync_registros_tienda_version_idx",
--      sin "Seq Scan on sync_registros". El índice (user_id, version) sirve la
--      igualdad por tienda + el rango y el orden por version en una sola pasada.
--   2. Resolutor de membresía: "Index Scan using
--      miembros_tienda_miembro_activo_idx", sin Seq Scan. El índice parcial
--      (miembro_id) WHERE activo casa exacto con el filtro de tienda_de().
--   3. Empuje (upsert): "Index Scan" sobre la PK (user_id, tabla, registro_id)
--      para el ON CONFLICT; el índice nuevo no interviene aquí.
--
-- PENDIENTE de verificación real: estas consultas solo se han revisado en
-- estático (tests/migracion-0003.test.js). El plan EXPLAIN con datos reales
-- queda pendiente de un Postgres local o del proyecto real tras aplicar.

-- 1. Tirón por tienda (lo que ejecuta sync_tirar por dentro, con el uid
--    del jefe ya resuelto; el `desde` es el punto de lectura del cliente).
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM public.sync_registros r
WHERE r.user_id = :jefe
  AND r.version > 0
ORDER BY r.version
LIMIT 500;

-- 2. Resolutor de membresía (lo que ejecuta tienda_de por dentro).
EXPLAIN (ANALYZE, BUFFERS)
SELECT m.tienda_id
FROM public.miembros_tienda m
WHERE m.miembro_id = :empleado AND m.activo
LIMIT 1;

-- 3. Empuje (lo que ejecuta sync_empujar por dentro, una fila de ejemplo).
--    Sustituir el literal por un registro_id real si se quiere medir con datos.
EXPLAIN (ANALYZE, BUFFERS)
INSERT INTO public.sync_registros AS r
  (user_id, tabla, registro_id, dispositivo, ts, borrado, datos)
VALUES (:jefe, 'ventas', 'explicar-solo-no-insertar', 'dev_prueba', 1, false, '{"id":"explicar-solo-no-insertar"}'::jsonb)
ON CONFLICT (user_id, tabla, registro_id) DO UPDATE
  SET dispositivo = excluded.dispositivo,
      ts = excluded.ts,
      borrado = excluded.borrado,
      datos = excluded.datos,
      version = nextval('public.sync_version_seq'),
      actualizado_en = now()
WHERE (excluded.ts, excluded.dispositivo) > (r.ts, r.dispositivo);
-- NOTA: la consulta 3 INSERTA una fila de prueba si se ejecuta tal cual.
-- Para medir solo el plan sin escribir, envolverla en una transacción y
-- hacer ROLLBACK, o usar EXPLAIN sin ANALYZE. Borrar la fila de prueba
-- después con: DELETE FROM public.sync_registros WHERE registro_id = 'explicar-solo-no-insertar';
