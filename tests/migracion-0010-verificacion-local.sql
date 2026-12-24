-- Verificación LOCAL de la migración 0010 (entidad tienda, multi-tienda).
-- SOLO para Postgres local. NUNCA correr contra el proyecto real de
-- Supabase: crea un esquema `auth` falso y roles que en Supabase ya
-- existen, igual que tests/migracion-0006-verificacion-local.sql.
--
-- Uso (desde la raíz del worktree, con un Postgres local vacío):
--   createdb tienda_0010 && psql -d tienda_0010 -v ON_ERROR_STOP=1 \
--     -f tests/migracion-0010-verificacion-local.sql
-- Si todo pasa, termina con "VERIFICACION 0010: TODO OK".
--
-- Qué cubre (ejecutando el SQL, no solo leyéndolo):
--   * la misma fila (tabla, id) en principal y en otra tienda no se pisa;
--   * tirar v2 de cada tienda devuelve solo lo suyo;
--   * las RPC viejas (teléfono viejo) solo ven y tocan la principal,
--     aunque haya datos de otra tienda en el servidor;
--   * tienda no registrada y empleado contra tienda ajena: rechazados;
--   * borrar una tienda deja lápida, fuera sus filas, la otra intacta,
--     y no resucita al tirar; la principal no se borra por ese camino;
--   * la 0010 se puede aplicar dos veces sin romper nada.

\pset pager off
\set ON_ERROR_STOP on
set timezone = 'UTC';

-- 0. Andamio local: esquema auth falso + roles de Supabase.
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
create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('app.uid', true), '')::uuid
$$;
do $$ begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end $$;

-- 1. Migraciones 0001-0010 en orden; la 0010 dos veces (idempotente).
\i supabase/migrations/0001_sync_nube.sql
\i supabase/migrations/0002_sync_turnos.sql
\i supabase/migrations/0003_miembros_tienda.sql
\i supabase/migrations/0004_tiempo_real.sql
\i supabase/migrations/0005_validacion_servidor.sql
\i supabase/migrations/0006_cierres_revision_final.sql
\i supabase/migrations/0007_clientes_sincronizan.sql
\i supabase/migrations/0008_seguridad_auditoria.sql
\i supabase/migrations/0009_conteo_sobrantes.sql
\i supabase/migrations/0010_tiendas_entidad.sql
\i supabase/migrations/0010_tiendas_entidad.sql

do $$
declare
  jefe uuid := '11111111-1111-1111-1111-111111111111';
  emp uuid := '33333333-3333-3333-3333-333333333333';
  v_n integer;
  v_detalle jsonb;
begin
  insert into auth.users (id) values (jefe), (emp) on conflict (id) do nothing;

  -- La PK incluye tienda_id.
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.sync_registros'::regclass and contype = 'p'
      and pg_get_constraintdef(oid) like '%tienda_id%'
  ) then
    raise exception 'FALLO: la PK de sync_registros debería incluir tienda_id';
  end if;

  -- 2. Principal por el camino viejo y tienda B registrada + v2.
  perform set_config('app.uid', jefe::text, false);
  if public.sync_empujar('[{"tabla":"productos","id":"p1","dispositivo":"dev_jefe","ts":100,"datos":{"id":"p1","nombre":"Café principal","precio":100}}]'::jsonb) <> 1 then
    raise exception 'FALLO: el empuje viejo a la principal debería aceptar 1';
  end if;
  perform public.registrar_tienda('tienda-b', 'Tienda B');
  v_detalle := public.sync_empujar_detalle_v2(
    '[{"tabla":"productos","id":"p1","dispositivo":"dev_jefe","ts":200,"datos":{"id":"p1","nombre":"Café B","precio":50}}]'::jsonb,
    'tienda-b');
  if (v_detalle ->> 'aceptadas')::integer <> 1 then
    raise exception 'FALLO: el empuje v2 a tienda-b debería aceptar 1: %', v_detalle;
  end if;

  -- La misma fila en las dos tiendas no se pisa.
  select count(*) into v_n from public.sync_registros
    where user_id = jefe and tabla = 'productos' and registro_id = 'p1';
  if v_n <> 2 then
    raise exception 'FALLO: p1 debería existir en las dos tiendas, hay %', v_n;
  end if;

  -- 3. Tirones: viejo y v2-principal solo principal; v2-B solo B.
  select count(*) into v_n from public.sync_tirar(0, 5000)
    where tienda_id <> 'principal';
  if v_n <> 0 then
    raise exception 'FALLO: sync_tirar viejo devolvió filas de otra tienda';
  end if;
  select count(*) into v_n from public.sync_tirar_v2(0, 5000, 'tienda-b')
    where tienda_id = 'tienda-b' and datos ->> 'nombre' = 'Café B';
  if v_n <> 1 then
    raise exception 'FALLO: sync_tirar_v2 de tienda-b debería traer su p1';
  end if;
  select count(*) into v_n from public.sync_tirar_v2(0, 5000, 'principal')
    where datos ->> 'nombre' = 'Café principal';
  if v_n <> 1 then
    raise exception 'FALLO: la principal debería conservar su p1 sin pisar';
  end if;

  -- 4. Tienda no registrada: ni empujar ni tirar.
  begin
    perform public.sync_empujar_detalle_v2('[]'::jsonb, 'tienda-fantasma');
    raise exception 'FALLO: empujar a tienda no registrada debería fallar';
  exception when others then
    if sqlerrm <> 'tienda-no-registrada' then raise; end if;
  end;
  begin
    perform * from public.sync_tirar_v2(0, 10, 'tienda-fantasma');
    raise exception 'FALLO: tirar de tienda no registrada debería fallar';
  exception when others then
    if sqlerrm <> 'tienda-no-registrada' then raise; end if;
  end;

  -- 5. Empleado: solo la principal de su jefe.
  perform set_config('app.uid', emp::text, false);
  perform public.consentir_membresia(jefe);
  perform set_config('app.uid', jefe::text, false);
  perform public.agregar_miembro(emp);
  perform set_config('app.uid', emp::text, false);
  begin
    perform * from public.sync_tirar_v2(0, 10, 'tienda-b');
    raise exception 'FALLO: el empleado no debería tirar de tienda-b';
  exception when others then
    if sqlerrm <> 'tienda-no-permitida' then raise; end if;
  end;
  select count(*) into v_n from public.sync_tirar(0, 5000)
    where tienda_id <> 'principal';
  if v_n <> 0 then
    raise exception 'FALLO: el empleado vio filas de otra tienda por el tirón viejo';
  end if;
  select count(*) into v_n from public.listar_tiendas();
  if v_n <> 1 then
    raise exception 'FALLO: el empleado solo debería listar la principal, lista %', v_n;
  end if;

  -- 6. Borrar tienda B: lápida, fuera sus filas, principal intacta.
  perform set_config('app.uid', jefe::text, false);
  begin
    perform public.borrar_tienda('principal');
    raise exception 'FALLO: la principal no se debería poder borrar';
  exception when others then
    if sqlerrm <> 'principal-no-se-borra' then raise; end if;
  end;
  perform public.borrar_tienda('tienda-b');
  perform public.borrar_tienda('tienda-b'); -- idempotente
  select count(*) into v_n from public.sync_registros
    where user_id = jefe and tienda_id = 'tienda-b';
  if v_n <> 0 then
    raise exception 'FALLO: las filas de tienda-b deberían haber desaparecido';
  end if;
  select count(*) into v_n from public.sync_tirar(0, 5000)
    where datos ->> 'nombre' = 'Café principal';
  if v_n <> 1 then
    raise exception 'FALLO: borrar tienda-b no debería tocar la principal';
  end if;
  if not exists (
    select 1 from public.listar_tiendas()
    where id = 'tienda-b' and borrada_en is not null
  ) then
    raise exception 'FALLO: tienda-b debería quedar como lápida en listar_tiendas';
  end if;
  begin
    perform * from public.sync_tirar_v2(0, 10, 'tienda-b');
    raise exception 'FALLO: tirar de una tienda borrada debería fallar, no resucitarla';
  exception when others then
    if sqlerrm <> 'tienda-no-registrada' then raise; end if;
  end;

  raise notice 'VERIFICACION 0010: TODO OK';
end $$;
