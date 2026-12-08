-- Verificación LOCAL de la migración 0006 (revisión final, lote FIX-G).
-- SOLO para Postgres local.
--
-- NUNCA correr contra el proyecto real de Supabase: crea un esquema `auth`
-- falso (tabla auth.users + función auth.uid() que lee la sesión) y roles
-- `anon` / `authenticated` que en Supabase ya existen. Es solo un andamio
-- para probar el SQL sin tocar la nube.
--
-- Uso (desde la raíz del worktree, con un Postgres local vacío):
--   createdb tienda_0006 && psql -d tienda_0006 -v ON_ERROR_STOP=1 \
--     -f tests/migracion-0006-verificacion-local.sql
-- Si todo pasa, termina con "VERIFICACION 0006: TODO OK". Si algo falla,
-- psql se detiene con el mensaje del check que falló.
--
-- Qué cubre (lo mismo que tests/migracion-0006.test.js, pero EJECUTANDO el SQL):
--   * R6 E2: intento de secuestro rechazado ('miembro-con-tienda-propia'
--     con datos y con empleados; 'solo-dueno' si quien llama es empleado);
--     `salir_de_tienda()` desactiva la propia membresía y el jefe puede
--     volver a agregar; 'miembro-en-otra-tienda' sigue igual;
--   * R6 P1: el empleado solo sube sus 6 tablas (ventas, lotes, fiados,
--     empleados, dispositivos, avisos); cualquier otra se rechaza por fila
--     (también la lápida) sin abortar el lote; el jefe sube las 21;
--   * R6 M1: `sync_latido` con sesión devuelve now(), sin sesión falla con
--     'sin-sesion', y `anon` ya no tiene EXECUTE (solo `authenticated`);
--   * R2 P4: `sync_empujar_detalle` devuelve aceptadas + rechazadas con
--     tabla, id y motivo (por rol y por contenido); `sync_empujar` sigue
--     devolviendo el mismo entero; lo que pierde el LWW no es un rechazo;
--   * regreso de la 0003 (membresía, cerrojo por rol en el tirón,
--     revocación), de la 0004 (política y publicación) y de la 0005
--     (una fila con contenido inválido se salta por la envoltura);
--   * la 0006 se puede aplicar dos veces sin romper nada.
--
-- La zona horaria es UTC (como en Supabase): las fechas se evalúan en UTC.

\pset pager off
\set ON_ERROR_STOP on
set timezone = 'UTC';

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

-- La publicación `supabase_realtime` la crea Supabase en el proyecto
-- real; en un Postgres vacío no existe y la 0004 fallaría al añadir la
-- tabla (`alter publication ...` sobre una publicación inexistente).
-- El andamio la crea vacía, igual que el esquema `auth` falso (el
-- script de la 0005 tiene el mismo hueco latente: en un Postgres vacío
-- se detiene en el mismo punto; no se toca aquí porque no es de este
-- lote).
do $$ begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end $$;

-- 1. Migraciones 0001 + 0002 + 0003 + 0004 + 0005 + 0006, en orden.
--    La 0006 se aplica DOS veces para probar que es idempotente
--    (CREATE OR REPLACE).
\i supabase/migrations/0001_sync_nube.sql
\i supabase/migrations/0002_sync_turnos.sql
\i supabase/migrations/0003_miembros_tienda.sql
\i supabase/migrations/0004_tiempo_real.sql
\i supabase/migrations/0005_validacion_servidor.sql
\i supabase/migrations/0006_cierres_revision_final.sql
\i supabase/migrations/0006_cierres_revision_final.sql

do $$
declare
  jefe uuid := '11111111-1111-1111-1111-111111111111';
  jefe2 uuid := '22222222-2222-2222-2222-222222222222';
  jefe3 uuid := '66666666-6666-6666-6666-666666666666';
  emp uuid := '33333333-3333-3333-3333-333333333333';
  emp2 uuid := '44444444-4444-4444-4444-444444444444';
  emp3 uuid := '77777777-7777-7777-7777-777777777777';
  victima uuid := '88888888-8888-8888-8888-888888888888';
  nadie uuid := '55555555-5555-5555-5555-555555555555';
  v_n integer;
  v_detalle jsonb;
  v_ts timestamptz;
begin
  insert into auth.users (id) values (jefe), (jefe2), (jefe3), (emp), (emp2), (emp3), (victima), (nadie)
  on conflict (id) do nothing;

  -- 2. R6 E2: el secuestro de tienda queda cerrado.
  -- 2a. El flujo legítimo sigue: el jefe agrega una cuenta fresca.
  perform set_config('app.uid', jefe::text, false);
  perform public.agregar_miembro(emp);
  if not exists (select 1 from public.miembros_tienda where tienda_id = jefe and miembro_id = emp and activo) then
    raise exception 'FALLO: agregar una cuenta fresca debería funcionar';
  end if;

  -- 2b. El objetivo es dueño CON DATOS: otro jefe con filas en su tienda
  --     no se puede agregar (antes, agregarlo le robaba la tienda).
  perform set_config('app.uid', jefe2::text, false);
  if public.sync_empujar('[{"tabla":"productos","id":"j2-p1","dispositivo":"dev_j2","ts":100,"datos":{"id":"j2-p1","nombre":"Café","precio":100}}]'::jsonb) <> 1 then
    raise exception 'FALLO: el jefe2 debería poder subir a su propia tienda';
  end if;
  perform set_config('app.uid', jefe::text, false);
  begin
    perform public.agregar_miembro(jefe2);
    raise exception 'FALLO: agregar a un dueño con datos debería fallar con miembro-con-tienda-propia';
  exception when others then
    if sqlerrm <> 'miembro-con-tienda-propia' then raise; end if;
  end;
  -- La tienda de jefe2 sigue siendo suya (nada cambió).
  perform set_config('app.uid', jefe2::text, false);
  if public.tienda_de(jefe2) <> jefe2 then
    raise exception 'FALLO: tras el intento, la tienda de jefe2 debería seguir siendo suya';
  end if;
  perform set_config('app.uid', jefe::text, false);

  -- 2c. El objetivo es dueño CON EMPLEADOS (sin filas propias): tampoco.
  perform set_config('app.uid', jefe3::text, false);
  perform public.agregar_miembro(emp3);
  perform set_config('app.uid', jefe::text, false);
  begin
    perform public.agregar_miembro(jefe3);
    raise exception 'FALLO: agregar a un dueño con empleados debería fallar con miembro-con-tienda-propia';
  exception when others then
    if sqlerrm <> 'miembro-con-tienda-propia' then raise; end if;
  end;

  -- 2d. Quien llama es empleado de otra tienda: solo el dueño agrega.
  perform set_config('app.uid', emp::text, false);
  begin
    perform public.agregar_miembro(nadie);
    raise exception 'FALLO: un empleado agregando debería fallar con solo-dueno';
  exception when others then
    if sqlerrm <> 'solo-dueno' then raise; end if;
  end;
  perform set_config('app.uid', jefe::text, false);

  -- 2e. 'miembro-en-otra-tienda' sigue igual (emp ya es de jefe; jefe2
  --     no puede llevárselo).
  perform set_config('app.uid', jefe2::text, false);
  begin
    perform public.agregar_miembro(emp);
    raise exception 'FALLO: agregar a alguien de otra tienda debería fallar con miembro-en-otra-tienda';
  exception when others then
    if sqlerrm <> 'miembro-en-otra-tienda' then raise; end if;
  end;
  perform set_config('app.uid', jefe::text, false);

  -- 2f. `salir_de_tienda()`: la víctima agregada sale sola y su tienda
  --     vuelve a ser suya; el jefe puede volver a agregarla (re-activar).
  perform public.agregar_miembro(victima);
  perform set_config('app.uid', victima::text, false);
  if public.tienda_de(victima) <> jefe then
    raise exception 'FALLO: la víctima agregada debería resolver la tienda del jefe';
  end if;
  perform public.salir_de_tienda();
  if exists (select 1 from public.miembros_tienda where tienda_id = jefe and miembro_id = victima and activo) then
    raise exception 'FALLO: salir_de_tienda debería desactivar la membresía';
  end if;
  if public.tienda_de(victima) <> victima then
    raise exception 'FALLO: tras salir, la tienda de la víctima debería volver a ser suya';
  end if;
  -- Salir dos veces es lo mismo que una (idempotente).
  perform public.salir_de_tienda();
  perform set_config('app.uid', jefe::text, false);
  perform public.agregar_miembro(victima);
  if not exists (select 1 from public.miembros_tienda where tienda_id = jefe and miembro_id = victima and activo) then
    raise exception 'FALLO: re-agregar tras salir debería re-activar la membresía';
  end if;
  -- Sin sesión, salir falla con sin-sesion.
  perform set_config('app.uid', '', false);
  begin
    perform public.salir_de_tienda();
    raise exception 'FALLO: salir sin sesión debería fallar con sin-sesion';
  exception when others then
    if sqlerrm <> 'sin-sesion' then raise; end if;
  end;
  perform set_config('app.uid', jefe::text, false);
  -- Limpieza: la víctima no estorba en el resto (se revoca).
  perform public.revocar_miembro(victima);

  -- 3. R6 P1: cerrojo por rol en la SUBIDA.
  -- 3a. El empleado sube sus 6 tablas legítimas (una fila válida de cada
  --     una) y las 6 se aceptan.
  perform set_config('app.uid', emp::text, false);
  v_detalle := public.sync_empujar_detalle('[
    {"tabla":"ventas","id":"e6-v1","dispositivo":"dev_emp","ts":300,"datos":{"id":"e6-v1","fecha":"2026-12-01","total":50,"ganancia":10,"items":[{"nombre":"Café","precio":50,"cantidad":1,"costo":40,"ganancia":10}]}},
    {"tabla":"lotes","id":"e6-l1","dispositivo":"dev_emp","ts":301,"datos":{"id":"e6-l1","cantidadInicial":10,"cantidadVendida":1,"costo":40,"fecha":"2026-11-01"}},
    {"tabla":"fiados","id":"e6-f1","dispositivo":"dev_emp","ts":302,"datos":{"id":"e6-f1","cliente":"Luis","fechaVenta":"2026-11-15","total":50,"abonado":0,"saldoPendiente":50}},
    {"tabla":"empleados","id":"e6-e1","dispositivo":"dev_emp","ts":303,"datos":{"id":"e6-e1","nombre":"Luis"}},
    {"tabla":"dispositivos","id":"e6-d1","dispositivo":"dev_emp","ts":304,"datos":{"id":"e6-d1","nombre":"Teléfono","ultimaVezVisto":"2026-12-01T10:00:00Z"}},
    {"tabla":"avisos","id":"e6-a1","dispositivo":"dev_emp","ts":305,"datos":{"id":"e6-a1","fecha":"2026-12-01"}}
  ]'::jsonb);
  if (v_detalle ->> 'aceptadas')::integer <> 6 then
    raise exception 'FALLO: el empleado debería subir sus 6 tablas, aceptadas=% detalle=%', v_detalle ->> 'aceptadas', v_detalle;
  end if;
  if jsonb_array_length(v_detalle -> 'rechazadas') <> 0 then
    raise exception 'FALLO: ninguna de las 6 tablas del empleado debería rechazarse, detalle=%', v_detalle;
  end if;
  -- Las 6 se guardaron bajo el uid del DUEÑO.
  select count(*) into v_n from public.sync_registros where user_id = jefe and registro_id like 'e6-%';
  if v_n <> 6 then raise exception 'FALLO: deberían haber 6 filas del empleado bajo el dueño, hay %', v_n; end if;

  -- 3b. El empleado NO puede subir tablas del jefe: productos, compras,
  --     cierres y miembros se rechazan por fila con motivo, sin abortar
  --     el lote (la venta válida del mismo lote se guarda).
  v_detalle := public.sync_empujar_detalle('[
    {"tabla":"productos","id":"e6-bad-prod","dispositivo":"dev_emp","ts":310,"datos":{"id":"e6-bad-prod","nombre":"Café","precio":100}},
    {"tabla":"ventas","id":"e6-v2","dispositivo":"dev_emp","ts":311,"datos":{"id":"e6-v2","fecha":"2026-12-01","total":50,"ganancia":10,"items":[{"nombre":"Café","precio":50,"cantidad":1,"costo":40,"ganancia":10}]}},
    {"tabla":"compras","id":"e6-bad-compra","dispositivo":"dev_emp","ts":312,"datos":{"id":"e6-bad-compra","fecha":"2026-11-20","cantidad":5,"costo":20,"total":100}},
    {"tabla":"cierres","id":"e6-bad-cierre","dispositivo":"dev_emp","ts":313,"datos":{"id":"e6-bad-cierre","fechaCierre":"2026-12-01","periodoInicio":"2026-11-01","periodoFin":"2026-11-30","ventas":100,"cogs":60,"gananciaBruta":40,"gastos":10,"mermas":5,"ganancia":25}},
    {"tabla":"miembros","id":"e6-bad-miembro","dispositivo":"dev_emp","ts":314,"datos":{"id":"e6-bad-miembro","fechaAlta":"2026-12-01"}}
  ]'::jsonb);
  if (v_detalle ->> 'aceptadas')::integer <> 1 then
    raise exception 'FALLO: solo la venta debería aceptarse del lote del empleado, aceptadas=% detalle=%', v_detalle ->> 'aceptadas', v_detalle;
  end if;
  if jsonb_array_length(v_detalle -> 'rechazadas') <> 4 then
    raise exception 'FALLO: 4 tablas del jefe deberían rechazarse, detalle=%', v_detalle;
  end if;
  if not exists (select 1 from jsonb_array_elements(v_detalle -> 'rechazadas') r
    where r ->> 'tabla' = 'productos' and r ->> 'id' = 'e6-bad-prod'
      and r ->> 'motivo' = 'tabla no permitida para el rol empleado') then
    raise exception 'FALLO: el rechazo de productos debería llevar tabla, id y motivo, detalle=%', v_detalle;
  end if;
  if exists (select 1 from public.sync_registros where registro_id like 'e6-bad-%') then
    raise exception 'FALLO: ninguna fila rechazada por rol debería estar guardada';
  end if;

  -- 3c. Tampoco la LÁPIDA de una tabla del jefe (borrar un producto).
  v_detalle := public.sync_empujar_detalle('[
    {"tabla":"productos","id":"e6-bad-lapida","dispositivo":"dev_emp","ts":315,"borrado":true}
  ]'::jsonb);
  if (v_detalle ->> 'aceptadas')::integer <> 0 or jsonb_array_length(v_detalle -> 'rechazadas') <> 1 then
    raise exception 'FALLO: la lápida de productos del empleado debería rechazarse, detalle=%', v_detalle;
  end if;

  -- 3d. El jefe sube las 21 sin filtro (una de cada tabla del jefe que
  --     el empleado no puede: productos, compras, cierres, miembros).
  perform set_config('app.uid', jefe::text, false);
  v_detalle := public.sync_empujar_detalle('[
    {"tabla":"productos","id":"j6-p1","dispositivo":"dev_j","ts":320,"datos":{"id":"j6-p1","nombre":"Café","precio":100}},
    {"tabla":"compras","id":"j6-c1","dispositivo":"dev_j","ts":321,"datos":{"id":"j6-c1","fecha":"2026-11-20","cantidad":5,"costo":20,"total":100}},
    {"tabla":"cierres","id":"j6-ci1","dispositivo":"dev_j","ts":322,"datos":{"id":"j6-ci1","fechaCierre":"2026-12-01","periodoInicio":"2026-11-01","periodoFin":"2026-11-30","ventas":100,"cogs":60,"gananciaBruta":40,"gastos":10,"mermas":5,"ganancia":25}},
    {"tabla":"miembros","id":"j6-m1","dispositivo":"dev_j","ts":323,"datos":{"id":"j6-m1","fechaAlta":"2026-12-01"}}
  ]'::jsonb);
  if (v_detalle ->> 'aceptadas')::integer <> 4 then
    raise exception 'FALLO: el jefe debería subir las 4 tablas sin filtro, detalle=%', v_detalle;
  end if;

  -- 4. R6 M1: `sync_latido` solo para autenticados.
  -- 4a. Con sesión devuelve now().
  v_ts := public.sync_latido();
  if v_ts is null then raise exception 'FALLO: sync_latido con sesión debería devolver now()'; end if;
  -- 4b. Sin sesión falla con sin-sesion.
  perform set_config('app.uid', '', false);
  begin
    perform public.sync_latido();
    raise exception 'FALLO: sync_latido sin sesión debería fallar con sin-sesion';
  exception when others then
    if sqlerrm <> 'sin-sesion' then raise; end if;
  end;
  perform set_config('app.uid', jefe::text, false);
  -- 4c. Permisos: anon ya no ejecuta; authenticated sí. (Las nuevas
  --     funciones, igual: detalle y salir solo para authenticated.)
  if has_function_privilege('anon', 'public.sync_latido()', 'execute') then
    raise exception 'FALLO: anon no debería poder ejecutar sync_latido tras la 0006';
  end if;
  if not has_function_privilege('authenticated', 'public.sync_latido()', 'execute') then
    raise exception 'FALLO: authenticated debería poder ejecutar sync_latido tras la 0006';
  end if;
  if has_function_privilege('anon', 'public.sync_empujar_detalle(jsonb)', 'execute') then
    raise exception 'FALLO: anon no debería poder ejecutar sync_empujar_detalle';
  end if;
  if not has_function_privilege('authenticated', 'public.sync_empujar_detalle(jsonb)', 'execute') then
    raise exception 'FALLO: authenticated debería poder ejecutar sync_empujar_detalle';
  end if;
  if has_function_privilege('anon', 'public.salir_de_tienda()', 'execute') then
    raise exception 'FALLO: anon no debería poder ejecutar salir_de_tienda';
  end if;
  if not has_function_privilege('authenticated', 'public.salir_de_tienda()', 'execute') then
    raise exception 'FALLO: authenticated debería poder ejecutar salir_de_tienda';
  end if;
  -- Los resolutores parametrizados siguen sin EXECUTE (0004).
  if has_function_privilege('authenticated', 'public.tienda_de(uuid)', 'execute') then
    raise exception 'FALLO: tienda_de(uuid) no debería tener EXECUTE para authenticated';
  end if;

  -- 5. R2 P4: el detalle devuelve los rechazados con motivo.
  -- 5a. Un lote mixto (válida + contenido inválido + tabla que no viaja):
  --     aceptadas=1 y 2 rechazadas con su motivo cada una.
  v_detalle := public.sync_empujar_detalle('[
    {"tabla":"productos","id":"j6-ok","dispositivo":"dev_j","ts":330,"datos":{"id":"j6-ok","nombre":"Control","precio":1}},
    {"tabla":"gastos","id":"j6-bad-gasto","dispositivo":"dev_j","ts":331,"datos":{"id":"j6-bad-gasto","fecha":"2026-11-10","monto":-1}},
    {"tabla":"clientes","id":"j6-bad-clientes","dispositivo":"dev_j","ts":332,"datos":{"id":"j6-bad-clientes","nombre":"Luis"}}
  ]'::jsonb);
  if (v_detalle ->> 'aceptadas')::integer <> 1 then
    raise exception 'FALLO: el lote mixto debería aceptar 1, detalle=%', v_detalle;
  end if;
  if jsonb_array_length(v_detalle -> 'rechazadas') <> 2 then
    raise exception 'FALLO: el lote mixto debería rechazar 2, detalle=%', v_detalle;
  end if;
  if not exists (select 1 from jsonb_array_elements(v_detalle -> 'rechazadas') r
    where r ->> 'tabla' = 'gastos' and r ->> 'id' = 'j6-bad-gasto'
      and r ->> 'motivo' = 'monto inválido en "monto": negativo o valores no finitos') then
    raise exception 'FALLO: el gasto negativo debería rechazarse con el motivo de la 0005, detalle=%', v_detalle;
  end if;
  if not exists (select 1 from jsonb_array_elements(v_detalle -> 'rechazadas') r
    where r ->> 'tabla' = 'clientes' and r ->> 'id' = 'j6-bad-clientes'
      and r ->> 'motivo' = 'tabla no sincronizable') then
    raise exception 'FALLO: clientes debería rechazarse con tabla no sincronizable, detalle=%', v_detalle;
  end if;

  -- 5b. `sync_empujar` (envoltura) devuelve el mismo entero que el
  --     detalle, y los errores de lote/forma siguen igual.
  if public.sync_empujar('[
    {"tabla":"productos","id":"j6-ok2","dispositivo":"dev_j","ts":333,"datos":{"id":"j6-ok2","nombre":"Control","precio":1}},
    {"tabla":"gastos","id":"j6-bad-gasto2","dispositivo":"dev_j","ts":334,"datos":{"id":"j6-bad-gasto2","fecha":"2026-11-10","monto":-1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: la envoltura debería devolver 1 aceptada del lote mixto';
  end if;
  begin
    perform public.sync_empujar('[{"tabla":"productos","id":"x"}]'::jsonb);
    raise exception 'FALLO: fila sin dispositivo/marca debería fallar con fila-invalida';
  exception when others then
    if sqlerrm <> 'fila-invalida' then raise; end if;
  end;
  begin
    perform public.sync_empujar('"no-es-un-array"'::jsonb);
    raise exception 'FALLO: lote que no es array debería fallar con lote-invalido';
  exception when others then
    if sqlerrm <> 'lote-invalido' then raise; end if;
  end;
  perform set_config('app.uid', '', false);
  begin
    perform public.sync_empujar('[{"tabla":"productos","id":"px","dispositivo":"dev_j","ts":103,"datos":{}}]'::jsonb);
    raise exception 'FALLO: sin sesión debería fallar con sin-sesion';
  exception when others then
    if sqlerrm <> 'sin-sesion' then raise; end if;
  end;
  begin
    perform public.sync_empujar_detalle('[{"tabla":"productos","id":"px","dispositivo":"dev_j","ts":103,"datos":{}}]'::jsonb);
    raise exception 'FALLO: detalle sin sesión debería fallar con sin-sesion';
  exception when others then
    if sqlerrm <> 'sin-sesion' then raise; end if;
  end;
  perform set_config('app.uid', jefe::text, false);

  -- 5c. Lo que pierde el LWW NO es un rechazo: se empuja una fila, se
  --     re-empuja con marca MENOR (pierde) y el detalle trae aceptadas=0
  --     y rechazadas vacías (no es un error: ya hay una versión mejor).
  if public.sync_empujar('[{"tabla":"productos","id":"j6-lww","dispositivo":"dev_j","ts":340,"datos":{"id":"j6-lww","nombre":"Nuevo","precio":5}}]'::jsonb) <> 1 then
    raise exception 'FALLO: la fila LWW inicial debería aceptarse';
  end if;
  v_detalle := public.sync_empujar_detalle('[{"tabla":"productos","id":"j6-lww","dispositivo":"dev_a","ts":339,"datos":{"id":"j6-lww","nombre":"Viejo","precio":5}}]'::jsonb);
  if (v_detalle ->> 'aceptadas')::integer <> 0 or jsonb_array_length(v_detalle -> 'rechazadas') <> 0 then
    raise exception 'FALLO: la versión perdedora del LWW no debería contar ni como aceptada ni como rechazada, detalle=%', v_detalle;
  end if;

  -- 6. Regreso de la 0003: membresía, cerrojo por rol en el tirón,
  --    revocación. (El empleado emp ya es miembro de jefe desde §2a.)
  perform set_config('app.uid', emp::text, false);
  if exists (select 1 from public.sync_tirar(0, 5000) where tabla in ('compras','arqueos','cierres','movCaja','capital','turnos')) then
    raise exception 'FALLO: el empleado bajó una tabla del jefe tras la 0006';
  end if;
  perform set_config('app.uid', jefe::text, false);
  perform public.revocar_miembro(emp);
  perform set_config('app.uid', emp::text, false);
  select count(*) into v_n from public.sync_tirar(0, 5000);
  if v_n <> 0 then raise exception 'FALLO: revocado, el empleado debería bajar 0 filas tras la 0006'; end if;
  perform set_config('app.uid', jefe::text, false);

  -- 7. Regreso de la 0004: la política y la publicación siguen ahí.
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'sync_registros' and policyname = 'sync_registros_select_tienda') then
    raise exception 'FALLO: la política SELECT por tienda de la 0004 desapareció tras la 0006';
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sync_registros') then
    raise exception 'FALLO: sync_registros salió de la publicación supabase_realtime tras la 0006';
  end if;
  if public.mi_tienda() <> jefe then
    raise exception 'FALLO: mi_tienda() debería resolver el jefe tras la 0006';
  end if;

  -- 8. Regreso de la 0005: una fila con contenido inválido se sigue
  --    saltando por la envoltura (sin abortar el lote).
  if public.sync_empujar('[
    {"tabla":"ventas","id":"j6-bad-v","dispositivo":"dev_j","ts":350,"datos":{"id":"j6-bad-v","fecha":"2026-12-01","total":250,"ganancia":60,"items":[{"nombre":"Café","precio":100,"cantidad":2,"costo":70,"ganancia":60}]}},
    {"tabla":"productos","id":"j6-ok3","dispositivo":"dev_j","ts":351,"datos":{"id":"j6-ok3","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: la venta incoherente debería saltarse por la envoltura y guardarse solo el control';
  end if;
  if exists (select 1 from public.sync_registros where registro_id = 'j6-bad-v') then
    raise exception 'FALLO: la venta incoherente no debería estar guardada tras la 0006';
  end if;

  raise notice 'VERIFICACION 0006: TODO OK';
end $$;
