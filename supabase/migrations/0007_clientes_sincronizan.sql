-- Migración 0007: los clientes sincronizan (oleada 1, punto 2).
--
-- Fecha: 2026-12-15. Base: 0003 (CHECK de tablas, sync_tirar con
-- cerrojo por rol), 0004 (política SELECT de tiempo real), 0005
-- (validar_fila_contenido y sus ayudantes sync_*) y 0006
-- (sync_empujar_detalle con cerrojo por rol en la subida).
--
-- QUÉ HACE
-- 1. CHECK de tablas: 21 -> 22 valores, entra `clientes`. Sin esto el
--    servidor rechazaba (o abortaba) cualquier lote con un cliente: el
--    directorio de deudores era local y el fiado llegaba al segundo
--    teléfono sin teléfono, límite ni notas.
-- 2. Validación de contenido para `clientes`
--    (`validar_cliente_contenido`, mismos ayudantes y mismas reglas
--    que el cliente en src/sync/validacionRemota.ts: nombre
--    obligatorio, teléfono/notas texto si vienen, limiteCredito >= 0,
--    creadoEn fecha en rango, marca no futura con la misma tolerancia
--    reconciliada de la 0005). Función aparte en vez de reescribir
--    `validar_fila_contenido` entera: `sync_empujar_detalle` despacha
--    por tabla. La fusión por nombre normalizado es del cliente
--    (motor.ts): el servidor guarda filas por id como siempre.
-- 3. Cerrojo por rol: el empleado puede subir y bajar `clientes`
--    (crea el cliente al vender fiado y necesita su teléfono/límite
--    para cobrar abonos y recordar por WhatsApp). Listas: subida
--    6 -> 7 tablas, bajada y tiempo real 8 -> 9 tablas.
--
-- QUÉ NO HACE
-- - No toca membresía, latido, revocación ni el contrato RPC:
--   `sync_empujar` sigue devolviendo el entero (delega en detalle) y
--   `sync_empujar_detalle` el mismo jsonb de la 0006.
-- - No fusiona clientes en el servidor ni cambia ids: eso es del
--   cliente, determinista por id menor.
--
-- COMPATIBILIDAD
-- - App vieja contra servidor nuevo: no manda clientes; todo igual.
-- - App nueva contra servidor viejo (sin esta migración): las filas
--   de clientes se rechazan y quedan en cuarentena visible en el
--   cliente (oleada 1, punto 1) hasta aplicar esta migración; el
--   resto de tablas sube con normalidad.
--
-- APLICACIÓN: por Management API con el conector custom.supabase
-- (POST /v1/projects/{ref}/database/query), como las anteriores. Se
-- puede ejecutar varias veces sin romper nada (CREATE OR REPLACE y
-- DROP CONSTRAINT IF EXISTS). Verificación: tests/migracion-0007.test.js
-- (análisis estático + simulación) y lectura posterior del CHECK y de
-- las funciones en el proyecto real.

-- ---------------------------------------------------------------------------
-- 1. CHECK de tablas: 21 -> 22 (entra clientes).
-- ---------------------------------------------------------------------------

alter table public.sync_registros drop constraint if exists sync_registros_tabla_chk;
alter table public.sync_registros add constraint sync_registros_tabla_chk check (
  tabla = any (array[
    'productos', 'lotes', 'ventas', 'compras', 'ajustes', 'arqueos', 'movCaja',
    'cierres', 'capital', 'retiros', 'socios', 'distribuciones', 'gastos',
    'pasivos', 'auditorias', 'turnos', 'fiados', 'clientes',
    'empleados', 'dispositivos', 'miembros', 'avisos'
  ])
);

-- ---------------------------------------------------------------------------
-- 2. Validación de contenido de clientes (espejo de validacionRemota.ts).
--    Devuelve el motivo del rechazo o null si la fila vale. Solo la
--    llama sync_empujar_detalle: sin GRANT a authenticated.
-- ---------------------------------------------------------------------------

create or replace function public.validar_cliente_contenido(f jsonb, ts_existente bigint)
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  id text := f ->> 'id';
  ts_txt text := f ->> 'ts';
  ts bigint;
  dispositivo jsonb := f -> 'dispositivo';
  es_borrado boolean := public.sync_es_verdadero(f -> 'borrado');
  datos jsonb := f -> 'datos';
  futuro_max_ms bigint;
begin
  if id is null or jsonb_typeof(f -> 'id') <> 'string' or id = '' then return 'id inválido'; end if;
  if ts_txt is null or ts_txt !~ '^-?[0-9]+$' then return 'marca temporal inválida'; end if;
  ts := ts_txt::bigint;
  if ts < 0 then return 'marca temporal inválida'; end if;
  if ts_existente is not null and ts_existente = ts then
    futuro_max_ms := 24 * 60 * 60 * 1000;
  else
    futuro_max_ms := 5 * 60 * 1000;
  end if;
  if ts > floor(extract(epoch from now()) * 1000)::bigint + futuro_max_ms then
    return 'marca temporal en el futuro';
  end if;
  if jsonb_typeof(dispositivo) is null or dispositivo = 'null'::jsonb or jsonb_typeof(dispositivo) <> 'string' then return 'dispositivo inválido'; end if;
  if ts <> 0 and (dispositivo #>> '{}') = '' then return 'dispositivo vacío con marca temporal'; end if;
  if es_borrado then return null; end if;
  if datos is null or datos = 'null'::jsonb or jsonb_typeof(datos) <> 'object' then return 'datos inválidos'; end if;
  if datos ? 'id' and (jsonb_typeof(datos -> 'id') <> 'string' or (datos ->> 'id') <> id) then return 'id incoherente con la fila'; end if;
  -- El cliente nace siempre con nombre: es la clave de fusión.
  if jsonb_typeof(datos -> 'nombre') <> 'string' or btrim(datos ->> 'nombre') = '' then
    return 'cliente sin nombre';
  end if;
  if datos ? 'telefono' and (datos -> 'telefono') is not null and (datos -> 'telefono') <> 'null'::jsonb
    and jsonb_typeof(datos -> 'telefono') <> 'string' then
    return 'teléfono de cliente inválido';
  end if;
  if datos ? 'notas' and (datos -> 'notas') is not null and (datos -> 'notas') <> 'null'::jsonb
    and jsonb_typeof(datos -> 'notas') <> 'string' then
    return 'notas de cliente inválidas';
  end if;
  if not public.sync_es_no_negativo(datos -> 'limiteCredito') then
    return 'monto inválido en "limiteCredito": negativo o valores no finitos';
  end if;
  if not public.sync_fecha_en_rango(datos -> 'creadoEn') then
    return 'fecha inválida en "creadoEn"';
  end if;
  return null;
end;
$$;

comment on function public.validar_cliente_contenido(jsonb, bigint) is
  'Validación de contenido de una fila de clientes (0007): espejo de validacionRemota.ts. Devuelve el motivo del rechazo o null. Solo la llama sync_empujar_detalle.';

revoke all on function public.validar_cliente_contenido(jsonb, bigint) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. sync_empujar_detalle (0006) con clientes: el empleado también sube
--    clientes (7 tablas) y la validación despacha por tabla.
-- ---------------------------------------------------------------------------

create or replace function public.sync_empujar_detalle(filas jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  aceptadas integer := 0;
  rechazadas jsonb := '[]'::jsonb;
  f jsonb;
  yo uuid := auth.uid();
  tienda uuid;
  es_empleado boolean;
  es_borrado boolean;
  motivo text;
  ts_existente bigint;
begin
  if yo is null then
    raise exception 'sin-sesion';
  end if;
  tienda := public.tienda_de(yo);
  es_empleado := public.rol_en_tienda(yo) = 'empleado';
  if jsonb_typeof(filas) <> 'array' or jsonb_array_length(filas) > 5000 then
    raise exception 'lote-invalido';
  end if;
  for f in select jsonb_array_elements(filas) loop
    if f->>'tabla' is null or f->>'id' is null or f->>'dispositivo' is null or f->>'ts' is null then
      raise exception 'fila-invalida';
    end if;
    -- Cerrojo por rol en la SUBIDA (0006 + clientes en la 0007): el
    -- empleado solo sube lo que escribe legítimamente (ventas, lotes,
    -- fiados, clientes, empleados, dispositivos, avisos).
    if es_empleado and not (f->>'tabla' = any (array[
      'ventas', 'lotes', 'fiados', 'clientes', 'empleados', 'dispositivos', 'avisos'
    ])) then
      motivo := 'tabla no permitida para el rol empleado';
      rechazadas := rechazadas || jsonb_build_object('tabla', f->>'tabla', 'id', f->>'id', 'motivo', motivo);
      raise notice 'sync: fila rechazada en empujar (tabla=%, id=%, motivo=%)', f->>'tabla', f->>'id', motivo;
      continue;
    end if;
    ts_existente := null;
    select r.ts into ts_existente from public.sync_registros r
      where r.user_id = tienda and r.tabla = f->>'tabla' and r.registro_id = f->>'id';
    -- Validación de contenido: clientes tiene la suya (0007); el resto,
    -- la de la 0005.
    if f->>'tabla' = 'clientes' then
      motivo := public.validar_cliente_contenido(f, ts_existente);
    else
      motivo := public.validar_fila_contenido(f, ts_existente);
    end if;
    if motivo is not null then
      rechazadas := rechazadas || jsonb_build_object('tabla', f->>'tabla', 'id', f->>'id', 'motivo', motivo);
      raise notice 'sync: fila rechazada en empujar (tabla=%, id=%, motivo=%)', f->>'tabla', f->>'id', motivo;
      continue;
    end if;
    es_borrado := public.sync_es_verdadero(f -> 'borrado');
    insert into sync_registros as r (user_id, tabla, registro_id, dispositivo, ts, borrado, datos)
      values (tienda, f->>'tabla', f->>'id', f->>'dispositivo', (f->>'ts')::bigint, es_borrado,
              case when es_borrado then null else f->'datos' end)
    on conflict (user_id, tabla, registro_id) do update
      set dispositivo = excluded.dispositivo,
          ts = excluded.ts,
          borrado = excluded.borrado,
          datos = excluded.datos,
          version = nextval('public.sync_version_seq'),
          actualizado_en = now()
      where (excluded.ts, excluded.dispositivo) > (r.ts, r.dispositivo);
    if found then
      aceptadas := aceptadas + 1;
    end if;
  end loop;
  return jsonb_build_object('aceptadas', aceptadas, 'rechazadas', rechazadas);
end;
$$;

comment on function public.sync_empujar_detalle(jsonb) is
  'Sube un lote como sync_empujar, pero devuelve {"aceptadas": n, "rechazadas": [{"tabla", "id", "motivo"}]}: cada fila saltada por rol (empleado) o por contenido (0005/0007) con su motivo. El cliente lo consume desde la oleada 1 (cuarentena visible).';

-- ---------------------------------------------------------------------------
-- 4. sync_tirar (0003) con clientes en la lista del empleado (9 tablas).
-- ---------------------------------------------------------------------------

create or replace function public.sync_tirar(desde bigint, limite integer)
returns setof public.sync_registros
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  yo uuid := auth.uid();
  tienda uuid;
  es_empleado boolean;
begin
  if yo is null then
    return;
  end if;
  tienda := public.tienda_de(yo);
  es_empleado := public.rol_en_tienda(yo) = 'empleado';
  return query
    select * from public.sync_registros r
    where r.user_id = tienda
      and r.version > desde
      and (not es_empleado
        or r.tabla = any (array[
          'productos', 'lotes', 'ventas', 'fiados', 'clientes',
          'empleados', 'dispositivos', 'miembros', 'avisos'
        ]))
    order by r.version
    limit least(coalesce(limite, 5000), 5000);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Política SELECT de tiempo real (0004) con clientes (9 tablas).
-- ---------------------------------------------------------------------------

drop policy if exists sync_registros_select_tienda on public.sync_registros;

create policy sync_registros_select_tienda on public.sync_registros
  for select to authenticated
  using (
    user_id = (select public.mi_tienda())
    and (
      (select public.mi_rol()) = 'jefe'
      or tabla = any (array[
        'productos', 'lotes', 'ventas', 'fiados', 'clientes',
        'empleados', 'dispositivos', 'miembros', 'avisos'
      ])
    )
  );

comment on policy sync_registros_select_tienda on public.sync_registros is
  'Tiempo real (0004, clientes en la 0007): cada cuenta solo lee las filas de su tienda, y el empleado solo las 9 tablas que necesita. La misma regla que sync_tirar.';

-- Permisos: como en la 0003/0006, solo authenticated ejecuta las RPC.
revoke all on function public.sync_empujar_detalle(jsonb) from public, anon;
revoke all on function public.sync_tirar(bigint, integer) from public, anon;
grant execute on function public.sync_empujar_detalle(jsonb) to authenticated;
grant execute on function public.sync_tirar(bigint, integer) to authenticated;
