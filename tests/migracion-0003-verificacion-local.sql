-- Verificación LOCAL de la migración 0003 (Lote A3). SOLO para Postgres local.
--
-- NUNCA correr contra el proyecto real de Supabase: crea un esquema `auth`
-- falso (tabla auth.users + función auth.uid() que lee la sesión) y roles
-- `anon` / `authenticated` que en Supabase ya existen. Es solo un andamio
-- para probar el SQL sin tocar la nube.
--
-- Uso (desde la raíz del worktree, con un Postgres local vacío):
--   createdb tienda_0003 && psql -d tienda_0003 -v ON_ERROR_STOP=1 \
--     -f tests/migracion-0003-verificacion-local.sql
-- Si todo pasa, termina con "VERIFICACION 0003: TODO OK". Si algo falla,
-- psql se detiene con el mensaje del check que falló.
--
-- Qué cubre (lo mismo que tests/migracion-0003.test.js, pero EJECUTANDO el SQL):
--   * el hueco de fiados está cerrado y el CHECK sigue rechazando lo que no viaja;
--   * el jefe empuja/tira como en la 0001; el empleado empuja bajo el uid del dueño;
--   * el cerrojo por rol (D2): el empleado solo baja sus 8 tablas;
--   * revocar corta al instante; sin membresía no se ve nada; otra tienda nada;
--   * un empleado, una sola tienda activa; agregar/revocar solo la propia tienda;
--   * EXPLAIN: el tirón por tienda y el resolutor usan sus índices (sin Seq Scan).

\pset pager off
\set ON_ERROR_STOP on

-- 0. Andamio local: esquema auth falso + roles que en Supabase ya existen.
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key);
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
end $$;

-- auth.uid() falso: lee el usuario "en sesión" de una variable de sesión.
-- En Supabase lo lee del JWT; aquí lo pone el script con set_config().
create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('app.uid', true), '')::uuid
$$;

-- 1. Migraciones 0001 + 0002 + 0003, en orden. La 0003 se aplica DOS veces
--    para probar que es idempotente (las funciones usan CREATE OR REPLACE).
\i supabase/migrations/0001_sync_nube.sql
\i supabase/migrations/0002_sync_turnos.sql
\i supabase/migrations/0003_miembros_tienda.sql
\i supabase/migrations/0003_miembros_tienda.sql

-- 2. Usuarios de prueba (jefe, jefe2, empleado, empleado2, nadie).
do $$
declare
  jefe uuid := '11111111-1111-1111-1111-111111111111';
  jefe2 uuid := '22222222-2222-2222-2222-222222222222';
  emp uuid := '33333333-3333-3333-3333-333333333333';
  emp2 uuid := '44444444-4444-4444-4444-444444444444';
  nadie uuid := '55555555-5555-5555-5555-555555555555';
  v_uid uuid;
  v_n integer;
  v_txt text;
  v_plan jsonb;
begin
  insert into auth.users (id) values (jefe), (jefe2), (emp), (emp2), (nadie)
  on conflict (id) do nothing;

  -- 2a. El jefe empuja y tira como en la 0001 (back-compat).
  perform set_config('app.uid', jefe::text, false);
  if public.sync_empujar('[{"tabla":"productos","id":"p1","dispositivo":"dev_j","ts":100,"datos":{"id":"p1"}}]'::jsonb) <> 1 then
    raise exception 'FALLO: el jefe debería empujar 1 fila';
  end if;
  select count(*) into v_n from public.sync_tirar(0, 5000);
  if v_n <> 1 then raise exception 'FALLO: el jefe debería tirar 1 fila, tira %', v_n; end if;

  -- 2b. Hueco de fiados cerrado: un fiado se acepta...
  if public.sync_empujar('[{"tabla":"fiados","id":"f1","dispositivo":"dev_j","ts":101,"datos":{"id":"f1"}}]'::jsonb) <> 1 then
    raise exception 'FALLO: el fiado debería aceptarse tras la 0003';
  end if;
  -- ...y el CHECK sigue rechazando lo que no viaja.
  begin
    perform public.sync_empujar('[{"tabla":"clientes","id":"c1","dispositivo":"dev_j","ts":102,"datos":{"id":"c1"}}]'::jsonb);
    raise exception 'FALLO: clientes debería rechazarlo el CHECK';
  exception when check_violation then
    -- esperado
  end;

  -- 2c. Sin sesión: empujar falla, tirar devuelve vacío.
  perform set_config('app.uid', '', false);
  begin
    perform public.sync_empujar('[{"tabla":"productos","id":"px","dispositivo":"dev_j","ts":103,"datos":{}}]'::jsonb);
    raise exception 'FALLO: sin sesión debería fallar con sin-sesion';
  exception when others then
    if sqlerrm <> 'sin-sesion' then raise; end if;
  end;
  select count(*) into v_n from public.sync_tirar(0, 5000);
  if v_n <> 0 then raise exception 'FALLO: sin sesión el tirón debería ser vacío'; end if;

  -- 2d. El empleado con membresía empuja bajo el uid del DUEÑO.
  perform set_config('app.uid', jefe::text, false);
  perform public.agregar_miembro(emp);
  perform set_config('app.uid', emp::text, false);
  if public.sync_empujar('[{"tabla":"ventas","id":"v1","dispositivo":"dev_emp","ts":200,"datos":{"id":"v1"}}]'::jsonb) <> 1 then
    raise exception 'FALLO: el empleado debería empujar 1 fila';
  end if;
  select user_id, dispositivo into v_uid, v_txt from public.sync_registros where tabla = 'ventas' and registro_id = 'v1';
  if v_uid <> jefe then raise exception 'FALLO: la venta del empleado debe guardarse bajo el uid del jefe, no %', v_uid; end if;
  if v_txt <> 'dev_emp' then raise exception 'FALLO: debe conservarse el dispositivo del empleado'; end if;

  -- 2e. Cerrojo por rol (D2): el empleado solo baja sus 8 tablas.
  perform set_config('app.uid', jefe::text, false);
  perform public.sync_empujar('[
    {"tabla":"compras","id":"c1","dispositivo":"dev_j","ts":110,"datos":{"id":"c1"}},
    {"tabla":"arqueos","id":"a1","dispositivo":"dev_j","ts":111,"datos":{"id":"a1"}},
    {"tabla":"cierres","id":"ci1","dispositivo":"dev_j","ts":112,"datos":{"id":"ci1"}},
    {"tabla":"movCaja","id":"m1","dispositivo":"dev_j","ts":113,"datos":{"id":"m1"}},
    {"tabla":"capital","id":"k1","dispositivo":"dev_j","ts":114,"datos":{"id":"k1"}},
    {"tabla":"turnos","id":"t1","dispositivo":"dev_j","ts":115,"datos":{"id":"t1"}}
  ]'::jsonb);
  perform set_config('app.uid', emp::text, false);
  select count(*) into v_n from public.sync_tirar(0, 5000);
  -- productos, fiados, ventas: 3 de las 8 permitidas; las 6 de caja/turnos no llegan.
  if v_n <> 3 then raise exception 'FALLO: el empleado debería bajar 3 filas, baja %', v_n; end if;
  if exists (select 1 from public.sync_tirar(0, 5000) where tabla in ('compras','arqueos','cierres','movCaja','capital','turnos')) then
    raise exception 'FALLO: el empleado bajó una tabla del jefe';
  end if;
  perform set_config('app.uid', jefe::text, false);
  select count(*) into v_n from public.sync_tirar(0, 5000);
  if v_n <> 9 then raise exception 'FALLO: el jefe debería bajar 9 filas, baja %', v_n; end if;

  -- 2f. Revocar corta al instante.
  perform public.revocar_miembro(emp);
  perform set_config('app.uid', emp::text, false);
  select count(*) into v_n from public.sync_tirar(0, 5000);
  if v_n <> 0 then raise exception 'FALLO: revocado, el empleado debería bajar 0 filas'; end if;
  perform public.sync_empujar('[{"tabla":"ventas","id":"v-revocado","dispositivo":"dev_emp","ts":201,"datos":{"id":"v-revocado"}}]'::jsonb);
  perform set_config('app.uid', jefe::text, false);
  if exists (select 1 from public.sync_tirar(0, 5000) where registro_id = 'v-revocado') then
    raise exception 'FALLO: lo que sube un revocado no debe llegar a la tienda';
  end if;
  -- Re-activar devuelve el acceso.
  perform public.agregar_miembro(emp);
  perform set_config('app.uid', emp::text, false);
  select count(*) into v_n from public.sync_tirar(0, 5000);
  if v_n <> 3 then raise exception 'FALLO: re-activado, el empleado debería bajar 3 filas'; end if;

  -- 2g. Sin membresía no se ve nada; otra tienda tampoco.
  perform set_config('app.uid', nadie::text, false);
  select count(*) into v_n from public.sync_tirar(0, 5000);
  if v_n <> 0 then raise exception 'FALLO: sin membresía no se ve nada de la tienda'; end if;
  perform set_config('app.uid', jefe2::text, false);
  perform public.sync_empujar('[{"tabla":"productos","id":"p2","dispositivo":"dev_j2","ts":100,"datos":{"id":"p2"}}]'::jsonb);
  select count(*) into v_n from public.sync_tirar(0, 5000);
  if v_n <> 1 then raise exception 'FALLO: el jefe2 debería ver solo su fila'; end if;
  perform public.agregar_miembro(emp2);
  perform set_config('app.uid', emp2::text, false);
  select count(*) into v_n from public.sync_tirar(0, 5000);
  if v_n <> 1 then raise exception 'FALLO: el miembro del jefe2 debería ver solo la tienda del jefe2'; end if;

  -- 2h. Un empleado, una sola tienda activa (D1).
  perform set_config('app.uid', jefe2::text, false);
  begin
    perform public.agregar_miembro(emp);
    raise exception 'FALLO: un empleado activo en una tienda no puede unirse a otra';
  exception when others then
    if sqlerrm <> 'miembro-en-otra-tienda' then raise; end if;
  end;
  -- Tras revocarlo, sí puede cambiar de tienda.
  perform set_config('app.uid', jefe::text, false);
  perform public.revocar_miembro(emp);
  perform set_config('app.uid', jefe2::text, false);
  perform public.agregar_miembro(emp);
  if public.tienda_de(emp) <> jefe2 then raise exception 'FALLO: tras el cambio, la tienda del empleado debe ser la del jefe2'; end if;
  -- Volver a dejarlo en la tienda del jefe para los checks siguientes.
  perform public.revocar_miembro(emp);
  perform set_config('app.uid', jefe::text, false);
  perform public.agregar_miembro(emp);

  -- 2i. agregar_miembro no se puede añadir a uno mismo; revocar de otra tienda no hace nada.
  begin
    perform public.agregar_miembro(jefe);
    raise exception 'FALLO: no se puede añadir uno mismo como miembro';
  exception when others then
    if sqlerrm <> 'miembro-invalido' then raise; end if;
  end;
  perform set_config('app.uid', jefe2::text, false);
  perform public.revocar_miembro(emp);
  if public.tienda_de(emp) <> jefe then raise exception 'FALLO: el jefe2 no puede revocar un miembro del jefe'; end if;

  raise notice 'CHECKS DE COMPORTAMIENTO: TODO OK';
end $$;

-- 3. Volumen para que el planificador tenga algo que elegir, y EXPLAIN real.
insert into auth.users (id) select gen_random_uuid() from generate_series(1, 2000);
insert into public.miembros_tienda (tienda_id, miembro_id, rol, activo)
select '11111111-1111-1111-1111-111111111111'::uuid, id, 'empleado', false
from auth.users
where id not in ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','44444444-4444-4444-4444-444444444444','55555555-5555-5555-5555-555555555555')
limit 2000;
insert into public.sync_registros (user_id, tabla, registro_id, dispositivo, ts, borrado, datos, version)
select '11111111-1111-1111-1111-111111111111'::uuid, 'productos', 'bulk-p' || g, 'dev_bulk', 1000 + g, false,
  jsonb_build_object('id', 'bulk-p' || g), nextval('public.sync_version_seq')
from generate_series(1, 5000) g;
insert into public.sync_registros (user_id, tabla, registro_id, dispositivo, ts, borrado, datos, version)
select '22222222-2222-2222-2222-222222222222'::uuid, 'productos', 'bulk-q' || g, 'dev_bulk', 1000 + g, false,
  jsonb_build_object('id', 'bulk-q' || g), nextval('public.sync_version_seq')
from generate_series(1, 5000) g;
analyze public.sync_registros;
analyze public.miembros_tienda;

do $$
declare
  v_plan jsonb;
  v_txt text;
begin
  -- Tirón por tienda: debe usar el índice (user_id, version), sin Seq Scan.
  -- (En formato JSON el plan trae "Node Type" e "Index Name" por separado.)
  execute format('EXPLAIN (FORMAT JSON) SELECT * FROM public.sync_registros r WHERE r.user_id = %L AND r.version > 0 ORDER BY r.version LIMIT 500',
    '11111111-1111-1111-1111-111111111111'::uuid) into v_plan;
  v_txt := v_plan::text;
  if v_txt not like '%"Node Type": "Index Scan"%' or v_txt not like '%"Index Name": "sync_registros_tienda_version_idx"%' then
    raise exception 'FALLO EXPLAIN tirón: no usa el índice de tienda/version: %', v_txt;
  end if;
  if v_txt like '%"Node Type": "Seq Scan"%' then
    raise exception 'FALLO EXPLAIN tirón: hace Seq Scan: %', v_txt;
  end if;
  -- Resolutor de membresía: debe usar el índice parcial (miembro_id) WHERE activo.
  execute format('EXPLAIN (FORMAT JSON) SELECT m.tienda_id FROM public.miembros_tienda m WHERE m.miembro_id = %L AND m.activo LIMIT 1',
    '33333333-3333-3333-3333-333333333333'::uuid) into v_plan;
  v_txt := v_plan::text;
  if v_txt not like '%"Node Type": "Index Scan"%' or v_txt not like '%"Index Name": "miembros_tienda_miembro_activo_idx"%' then
    raise exception 'FALLO EXPLAIN resolutor: no usa el índice parcial: %', v_txt;
  end if;
  if v_txt like '%"Node Type": "Seq Scan"%' then
    raise exception 'FALLO EXPLAIN resolutor: hace Seq Scan: %', v_txt;
  end if;
  raise notice 'CHECKS EXPLAIN: TODO OK (Index Scan en ambas consultas, sin Seq Scan)';
end $$;

-- Limpieza opcional de los datos de volumen (descomentar si se quiere dejar
-- la base como después de los checks de comportamiento):
-- delete from public.sync_registros where registro_id like 'bulk-%';
-- delete from public.miembros_tienda where activo = false;

do $$ begin raise notice 'VERIFICACION 0003: TODO OK'; end $$;
