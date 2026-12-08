-- Verificación LOCAL de la migración 0005 (Lote A12). SOLO para Postgres local.
--
-- NUNCA correr contra el proyecto real de Supabase: crea un esquema `auth`
-- falso (tabla auth.users + función auth.uid() que lee la sesión) y roles
-- `anon` / `authenticated` que en Supabase ya existen. Es solo un andamio
-- para probar el SQL sin tocar la nube.
--
-- Uso (desde la raíz del worktree, con un Postgres local vacío):
--   createdb tienda_0005 && psql -d tienda_0005 -v ON_ERROR_STOP=1 \
--     -f tests/validacion-servidor-verificacion-local.sql
-- Si todo pasa, termina con "VERIFICACION 0005: TODO OK". Si algo falla,
-- psql se detiene con el mensaje del check que falló.
--
-- Qué cubre (lo mismo que tests/validacion-servidor.test.js, pero EJECUTANDO el SQL):
--   * `validar_fila_contenido` (llamado por `sync_empujar` en cada fila):
--     filas válidas de las 21 tablas se aceptan (una por familia);
--   * filas con contenido inválido se SALTAN (no se insertan) y el resto
--     del lote sigue (el lote no se aborta);
--   * una tabla que no viaja ('clientes') se salta sin que el CHECK aborte
--     el lote; la marca futura (5 min nueva / 24 h reconciliada) se cumple;
--   * los errores de lote/forma ('sin-sesion', 'lote-invalido',
--     'fila-invalida') siguen igual que en la 0003;
--   * regreso de la 0003 (membresía, cerrojo por rol, revocación) y de la
--     0004 (la política y la publicación siguen ahí) tras aplicar la 0005;
--   * la 0005 se puede aplicar dos veces sin romper nada.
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

-- 1. Migraciones 0001 + 0002 + 0003 + 0004 + 0005, en orden. La 0005 se
--    aplica DOS veces para probar que es idempotente (CREATE OR REPLACE).
\i supabase/migrations/0001_sync_nube.sql
\i supabase/migrations/0002_sync_turnos.sql
\i supabase/migrations/0003_miembros_tienda.sql
\i supabase/migrations/0004_tiempo_real.sql
\i supabase/migrations/0005_validacion_servidor.sql
\i supabase/migrations/0005_validacion_servidor.sql

do $$
declare
  jefe uuid := '11111111-1111-1111-1111-111111111111';
  jefe2 uuid := '22222222-2222-2222-2222-222222222222';
  emp uuid := '33333333-3333-3333-3333-333333333333';
  nadie uuid := '55555555-5555-5555-5555-555555555555';
  v_n integer;
  v_ahora_ms bigint := floor(extract(epoch from now()) * 1000)::bigint;
begin
  insert into auth.users (id) values (jefe), (jefe2), (emp), (nadie)
  on conflict (id) do nothing;

  -- 2a. Filas válidas de las 21 tablas: se aceptan todas.
  perform set_config('app.uid', jefe::text, false);
  if public.sync_empujar('[
    {"tabla":"productos","id":"ok-p1","dispositivo":"dev_j","ts":100,"datos":{"id":"ok-p1","nombre":"Café","precio":100,"stockMinimo":2,"fechaCreacion":"2026-11-01"}},
    {"tabla":"lotes","id":"ok-l1","dispositivo":"dev_j","ts":101,"datos":{"id":"ok-l1","cantidadInicial":10,"cantidadVendida":3,"costo":50,"fecha":"2026-11-01"}},
    {"tabla":"ventas","id":"ok-v1","dispositivo":"dev_j","ts":102,"datos":{"id":"ok-v1","fecha":"2026-12-01","total":200,"ganancia":60,"items":[{"nombre":"Café","precio":100,"cantidad":2,"costo":70,"ganancia":60}]}},
    {"tabla":"compras","id":"ok-c1","dispositivo":"dev_j","ts":103,"datos":{"id":"ok-c1","fecha":"2026-11-20","cantidad":5,"costo":20,"total":100}},
    {"tabla":"ajustes","id":"ok-aj1","dispositivo":"dev_j","ts":104,"datos":{"id":"ok-aj1","fecha":"2026-11-01","cantidad":-2,"costoPerdida":10}},
    {"tabla":"arqueos","id":"ok-a1","dispositivo":"dev_j","ts":105,"datos":{"id":"ok-a1","fecha":"2026-12-01","cajaSistema":500,"cajaFisica":500,"billetes":{"100":5}}},
    {"tabla":"movCaja","id":"ok-m1","dispositivo":"dev_j","ts":106,"datos":{"id":"ok-m1","fecha":"2026-12-01","monto":50}},
    {"tabla":"cierres","id":"ok-ci1","dispositivo":"dev_j","ts":107,"datos":{"id":"ok-ci1","fechaCierre":"2026-12-01","periodoInicio":"2026-11-01","periodoFin":"2026-11-30","ventas":1000,"cogs":600,"gananciaBruta":400,"gastos":100,"mermas":50,"ganancia":250}},
    {"tabla":"capital","id":"ok-k1","dispositivo":"dev_j","ts":108,"datos":{"id":"ok-k1","fecha":"2026-01-01","monto":5000}},
    {"tabla":"retiros","id":"ok-r1","dispositivo":"dev_j","ts":109,"datos":{"id":"ok-r1","fecha":"2026-11-01","monto":100}},
    {"tabla":"socios","id":"ok-s1","dispositivo":"dev_j","ts":110,"datos":{"id":"ok-s1","nombre":"Ana","aporte":1000,"porcentaje":50,"fecha":"2026-01-01"}},
    {"tabla":"distribuciones","id":"ok-d1","dispositivo":"dev_j","ts":111,"datos":{"id":"ok-d1","fecha":"2026-12-01","montoTotal":1000,"porcentaje":50,"monto":500}},
    {"tabla":"gastos","id":"ok-g1","dispositivo":"dev_j","ts":112,"datos":{"id":"ok-g1","fecha":"2026-11-10","monto":25}},
    {"tabla":"pasivos","id":"ok-pa1","dispositivo":"dev_j","ts":113,"datos":{"id":"ok-pa1","fecha":"2026-11-01","vencimiento":"2026-12-01","monto":200}},
    {"tabla":"auditorias","id":"ok-au1","dispositivo":"dev_j","ts":114,"datos":{"id":"ok-au1","fechaInicio":"2026-11-01","fecha":"2026-11-02"}},
    {"tabla":"turnos","id":"ok-t1","dispositivo":"dev_j","ts":115,"datos":{"id":"ok-t1","fechaApertura":"2026-12-01T08:00:00Z","efectivoInicial":100,"ventas":200,"numVentas":4,"efectivoEsperado":300,"efectivoContado":null}},
    {"tabla":"fiados","id":"ok-f1","dispositivo":"dev_j","ts":116,"datos":{"id":"ok-f1","cliente":"Luis","fechaVenta":"2026-11-15","total":300,"abonado":100,"saldoPendiente":200,"abonos":[{"monto":100,"fecha":"2026-11-20"}]}},
    {"tabla":"empleados","id":"ok-e1","dispositivo":"dev_j","ts":117,"datos":{"id":"ok-e1","nombre":"Luis"}},
    {"tabla":"dispositivos","id":"ok-disp1","dispositivo":"dev_j","ts":118,"datos":{"id":"ok-disp1","nombre":"Teléfono de Luis","ultimaVezVisto":"2026-12-01T10:00:00Z"}},
    {"tabla":"miembros","id":"ok-mb1","dispositivo":"dev_j","ts":119,"datos":{"id":"ok-mb1","fechaAlta":"2026-12-01"}},
    {"tabla":"avisos","id":"ok-av1","dispositivo":"dev_j","ts":120,"datos":{"id":"ok-av1","fecha":"2026-12-01","leidoEn":null}}
  ]'::jsonb) <> 21 then
    raise exception 'FALLO: las 21 filas válidas deberían aceptarse';
  end if;
  select count(*) into v_n from public.sync_registros where user_id = jefe and registro_id like 'ok-%';
  if v_n <> 21 then raise exception 'FALLO: deberían haber 21 filas guardadas, hay %', v_n; end if;

  -- 2b. Una fila inválida NO aborta el lote: el lote sigue y solo se
  --     guarda la válida. Se prueba una inválida de cada familia.
  --     (El control 'ok-ctl' es válido y tiene que guardarse siempre.)
  if public.sync_empujar('[
    {"tabla":"ventas","id":"bad-v-total","dispositivo":"dev_j","ts":200,"datos":{"id":"bad-v-total","fecha":"2026-12-01","total":250,"ganancia":60,"items":[{"nombre":"Café","precio":100,"cantidad":2,"costo":70,"ganancia":60}]}},
    {"tabla":"productos","id":"ok-ctl1","dispositivo":"dev_j","ts":201,"datos":{"id":"ok-ctl1","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: venta con total incoherente debería saltarse y guardarse solo el control';
  end if;
  if exists (select 1 from public.sync_registros where registro_id = 'bad-v-total') then
    raise exception 'FALLO: la venta incoherente no debería estar guardada';
  end if;

  if public.sync_empujar('[
    {"tabla":"ventas","id":"bad-v-item","dispositivo":"dev_j","ts":202,"datos":{"id":"bad-v-item","fecha":"2026-12-01","total":-100,"ganancia":-30,"items":[{"nombre":"Café","precio":-100,"cantidad":1,"costo":70,"ganancia":-30}]}},
    {"tabla":"productos","id":"ok-ctl2","dispositivo":"dev_j","ts":203,"datos":{"id":"ok-ctl2","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: venta con ítem negativo debería saltarse';
  end if;
  if exists (select 1 from public.sync_registros where registro_id = 'bad-v-item') then
    raise exception 'FALLO: la venta con ítem negativo no debería estar guardada';
  end if;

  if public.sync_empujar('[
    {"tabla":"lotes","id":"bad-lote","dispositivo":"dev_j","ts":204,"datos":{"id":"bad-lote","cantidadInicial":5,"cantidadVendida":6,"costo":10,"fecha":"2026-11-01"}},
    {"tabla":"productos","id":"ok-ctl3","dispositivo":"dev_j","ts":205,"datos":{"id":"ok-ctl3","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: lote con vendida mayor que inicial debería saltarse';
  end if;

  if public.sync_empujar('[
    {"tabla":"compras","id":"bad-compra","dispositivo":"dev_j","ts":206,"datos":{"id":"bad-compra","fecha":"2026-11-20","cantidad":5,"costo":20,"total":101}},
    {"tabla":"productos","id":"ok-ctl4","dispositivo":"dev_j","ts":207,"datos":{"id":"ok-ctl4","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: compra con total incoherente debería saltarse';
  end if;

  if public.sync_empujar('[
    {"tabla":"cierres","id":"bad-cierre","dispositivo":"dev_j","ts":208,"datos":{"id":"bad-cierre","fechaCierre":"2026-12-01","periodoInicio":"2026-11-01","periodoFin":"2026-11-30","ventas":1000,"cogs":600,"gananciaBruta":399,"gastos":100,"mermas":50,"ganancia":249}},
    {"tabla":"productos","id":"ok-ctl5","dispositivo":"dev_j","ts":209,"datos":{"id":"ok-ctl5","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: cierre con ganancia bruta incoherente debería saltarse';
  end if;

  if public.sync_empujar('[
    {"tabla":"arqueos","id":"bad-arqueo","dispositivo":"dev_j","ts":210,"datos":{"id":"bad-arqueo","fecha":"2026-12-01","cajaSistema":500,"cajaFisica":500,"billetes":{"100":4}}},
    {"tabla":"productos","id":"ok-ctl6","dispositivo":"dev_j","ts":211,"datos":{"id":"ok-ctl6","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: arqueo con billetes que no suman debería saltarse';
  end if;

  if public.sync_empujar('[
    {"tabla":"turnos","id":"bad-turno","dispositivo":"dev_j","ts":212,"datos":{"id":"bad-turno","fechaApertura":"2026-12-01T08:00:00Z","fechaCierre":"2026-12-01T18:00:00Z","efectivoInicial":100,"ventas":200,"numVentas":4,"efectivoEsperado":300,"efectivoContado":290,"diferencia":0}},
    {"tabla":"productos","id":"ok-ctl7","dispositivo":"dev_j","ts":213,"datos":{"id":"ok-ctl7","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: turno con diferencia incoherente debería saltarse';
  end if;

  if public.sync_empujar('[
    {"tabla":"distribuciones","id":"bad-dist","dispositivo":"dev_j","ts":214,"datos":{"id":"bad-dist","fecha":"2026-12-01","montoTotal":1000,"porcentaje":50,"monto":400}},
    {"tabla":"productos","id":"ok-ctl8","dispositivo":"dev_j","ts":215,"datos":{"id":"ok-ctl8","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: distribución con monto incoherente debería saltarse';
  end if;

  if public.sync_empujar('[
    {"tabla":"fiados","id":"bad-fiado","dispositivo":"dev_j","ts":216,"datos":{"id":"bad-fiado","cliente":"Luis","fechaVenta":"2026-11-15","total":300,"abonado":100,"saldoPendiente":150}},
    {"tabla":"productos","id":"ok-ctl9","dispositivo":"dev_j","ts":217,"datos":{"id":"ok-ctl9","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: fiado con saldo incoherente debería saltarse';
  end if;

  if public.sync_empujar('[
    {"tabla":"fiados","id":"bad-fiado2","dispositivo":"dev_j","ts":218,"datos":{"id":"bad-fiado2","fechaVenta":"2026-11-15","total":300,"abonado":0,"saldoPendiente":300}},
    {"tabla":"productos","id":"ok-ctl10","dispositivo":"dev_j","ts":219,"datos":{"id":"ok-ctl10","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: fiado sin cliente debería saltarse';
  end if;

  if public.sync_empujar('[
    {"tabla":"gastos","id":"bad-gasto","dispositivo":"dev_j","ts":220,"datos":{"id":"bad-gasto","fecha":"2026-11-10","monto":-1}},
    {"tabla":"productos","id":"ok-ctl11","dispositivo":"dev_j","ts":221,"datos":{"id":"ok-ctl11","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: gasto con monto negativo debería saltarse';
  end if;

  if public.sync_empujar('[
    {"tabla":"gastos","id":"bad-fecha","dispositivo":"dev_j","ts":222,"datos":{"id":"bad-fecha","fecha":"basura","monto":10}},
    {"tabla":"productos","id":"ok-ctl12","dispositivo":"dev_j","ts":223,"datos":{"id":"ok-ctl12","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: gasto con fecha basura debería saltarse';
  end if;

  if public.sync_empujar('[
    {"tabla":"productos","id":"bad-nombre","dispositivo":"dev_j","ts":224,"datos":{"id":"bad-nombre","nombre":"   ","precio":10}},
    {"tabla":"productos","id":"ok-ctl13","dispositivo":"dev_j","ts":225,"datos":{"id":"ok-ctl13","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: producto con nombre vacío debería saltarse';
  end if;

  if public.sync_empujar('[
    {"tabla":"ventas","id":"bad-datosid","dispositivo":"dev_j","ts":226,"datos":{"id":"otro-id","fecha":"2026-12-01","total":0,"ganancia":0,"items":[]}},
    {"tabla":"productos","id":"ok-ctl14","dispositivo":"dev_j","ts":227,"datos":{"id":"ok-ctl14","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: fila con datos.id distinto debería saltarse';
  end if;

  -- 2c. Un lote con SOLO una fila inválida devuelve 0 (nada que guardar).
  if public.sync_empujar('[{"tabla":"gastos","id":"bad-solo","dispositivo":"dev_j","ts":228,"datos":{"id":"bad-solo","fecha":"2026-11-10","monto":-1}}]'::jsonb) <> 0 then
    raise exception 'FALLO: un lote con solo una fila inválida debería devolver 0';
  end if;

  -- 2d. Una tabla que no viaja ('clientes') se salta SIN que el CHECK
  --     aborte el lote (antes de la 0005, el CHECK tumbaba el push entero).
  if public.sync_empujar('[
    {"tabla":"clientes","id":"bad-clientes","dispositivo":"dev_j","ts":229,"datos":{"id":"bad-clientes","nombre":"Luis"}},
    {"tabla":"productos","id":"ok-ctl15","dispositivo":"dev_j","ts":230,"datos":{"id":"ok-ctl15","nombre":"Control","precio":1}}
  ]'::jsonb) <> 1 then
    raise exception 'FALLO: clientes debería saltarse sin abortar el lote';
  end if;
  if exists (select 1 from public.sync_registros where registro_id = 'bad-clientes') then
    raise exception 'FALLO: la fila de clientes no debería estar guardada';
  end if;

  -- 2e. Marca temporal futura: nueva (1 h) se salta; reconciliada (misma
  --     marca ya guardada, 1 h) se acepta; reconciliada a 25 h se salta.
  if public.sync_empujar(format('[{"tabla":"productos","id":"bad-futuro","dispositivo":"dev_j","ts":%s,"datos":{"id":"bad-futuro","nombre":"Futuro","precio":1}}]', v_ahora_ms + 3600000)::jsonb) <> 0 then
    raise exception 'FALLO: marca futura 1 h (nueva) debería saltarse';
  end if;
  -- Guardar directamente una fila con marca futura 1 h (bypass: el
  -- servidor no la habría aceptado por push), y re-empujarla con la
  -- MISMA marca pero otro dispositivo: reconciliada (24 h) y gana LWW.
  insert into public.sync_registros (user_id, tabla, registro_id, dispositivo, ts, borrado, datos, version)
    values (jefe, 'productos', 'ok-reconciliado', 'dev_a', v_ahora_ms + 3600000, false,
            jsonb_build_object('id', 'ok-reconciliado', 'nombre', 'Reconciliado', 'precio', 1),
            nextval('public.sync_version_seq'));
  if public.sync_empujar(format('[{"tabla":"productos","id":"ok-reconciliado","dispositivo":"dev_z","ts":%s,"datos":{"id":"ok-reconciliado","nombre":"Reconciliado","precio":1}}]', v_ahora_ms + 3600000)::jsonb) <> 1 then
    raise exception 'FALLO: marca futura 1 h reconciliada debería aceptarse';
  end if;
  insert into public.sync_registros (user_id, tabla, registro_id, dispositivo, ts, borrado, datos, version)
    values (jefe, 'productos', 'bad-reconciliado25', 'dev_a', v_ahora_ms + 25 * 3600000, false,
            jsonb_build_object('id', 'bad-reconciliado25', 'nombre', 'Lejos', 'precio', 1),
            nextval('public.sync_version_seq'));
  if public.sync_empujar(format('[{"tabla":"productos","id":"bad-reconciliado25","dispositivo":"dev_z","ts":%s,"datos":{"id":"bad-reconciliado25","nombre":"Lejos","precio":1}}]', v_ahora_ms + 25 * 3600000)::jsonb) <> 0 then
    raise exception 'FALLO: marca futura 25 h aunque sea reconciliada debería saltarse';
  end if;

  -- 2f. Marca negativa se salta (no aborta).
  if public.sync_empujar('[{"tabla":"productos","id":"bad-neg","dispositivo":"dev_j","ts":-5,"datos":{"id":"bad-neg","nombre":"Neg","precio":1}}]'::jsonb) <> 0 then
    raise exception 'FALLO: marca negativa debería saltarse';
  end if;

  -- 2g. Los errores de lote/forma siguen igual que en la 0003.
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
  perform set_config('app.uid', jefe::text, false);

  -- 3. Regreso de la 0003: membresía, cerrojo por rol, revocación.
  perform public.agregar_miembro(emp);
  perform set_config('app.uid', emp::text, false);
  if public.sync_empujar('[{"tabla":"ventas","id":"ok-v-emp","dispositivo":"dev_emp","ts":300,"datos":{"id":"ok-v-emp","fecha":"2026-12-01","total":50,"ganancia":10,"items":[{"nombre":"Café","precio":50,"cantidad":1,"costo":40,"ganancia":10}]}}]'::jsonb) <> 1 then
    raise exception 'FALLO: el empleado debería empujar 1 venta válida bajo el uid del dueño';
  end if;
  -- El empleado baja solo sus 8 tablas: de todo lo guardado, ve
  -- productos, ventas, fiados, empleados, dispositivos, miembros y
  -- avisos (no compras, arqueos, cierres, movCaja, capital, turnos...).
  if exists (select 1 from public.sync_tirar(0, 5000) where tabla in ('compras','arqueos','cierres','movCaja','capital','turnos')) then
    raise exception 'FALLO: el empleado bajó una tabla del jefe tras la 0005';
  end if;
  perform set_config('app.uid', jefe::text, false);
  perform public.revocar_miembro(emp);
  perform set_config('app.uid', emp::text, false);
  select count(*) into v_n from public.sync_tirar(0, 5000);
  if v_n <> 0 then raise exception 'FALLO: revocado, el empleado debería bajar 0 filas tras la 0005'; end if;
  perform set_config('app.uid', jefe::text, false);

  -- 4. Regreso de la 0004: la política y la publicación siguen ahí.
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'sync_registros' and policyname = 'sync_registros_select_tienda') then
    raise exception 'FALLO: la política SELECT por tienda de la 0004 desapareció tras la 0005';
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sync_registros') then
    raise exception 'FALLO: sync_registros salió de la publicación supabase_realtime tras la 0005';
  end if;
  if public.mi_tienda() <> jefe then
    raise exception 'FALLO: mi_tienda() debería resolver el jefe tras la 0005';
  end if;

  raise notice 'VERIFICACION 0005: TODO OK';
end $$;
