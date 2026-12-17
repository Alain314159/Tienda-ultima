-- Migración 0008: seguridad de la auditoría 2026-12-17 (#27, #29, #30).
--
-- QUÉ HACE
-- 1. #27 Consentimiento de membresía: `agregar_miembro` ya no basta con
--    conocer el uuid de una cuenta vacía. La cuenta objetivo debe haber
--    llamado antes, con SU sesión, a `consentir_membresia(tienda)` (vale
--    7 días, un solo uso: se consume al agregar). Sin consentimiento
--    vigente, `agregar_miembro` falla con 'requiere-consentimiento'.
--    El flujo legítimo no se toca: el jefe crea la cuenta del empleado
--    y, con la sesión de esa cuenta (cliente secundario), consiente
--    antes de que el jefe agregue (ver crearCuentaEmpleadoNube).
--    Re-agregar a quien YA es miembro activo de la misma tienda sigue
--    siendo idempotente sin consentimiento (no cambia nada); reactivar
--    a un revocado SÍ exige consentimiento nuevo.
-- 2. #29 Tamaño por fila en `sync_empujar_detalle`: una fila de más de
--    256 KiB (octet_length del jsonb) se rechaza por fila con motivo
--    'fila-demasiado-grande', sin abortar el lote. Las filas reales de
--    la app son de pocos KB; 256 KiB deja crecer de sobra y cierra el
--    llenado de sync_registros con filas gigantes bajo el uid del jefe.
-- 3. #30 Hashes de empleados: el empleado ya no baja los pinHash/
--    claveHash ajenos ni puede sobrescribirlos.
--    - `sync_tirar`: para el rol empleado, las filas `empleados` que no
--      son la suya viajan con pinHash/claveHash vaciados. La suya se
--      identifica por la fila `miembros` cuyo datos.authUserId = su uid
--      (datos.empleadoId = registro_id). Sin fila miembros que lo
--      identifique, TODAS viajan vaciadas (fail-closed).
--    - Tiempo real: `empleados` sale de la lista del empleado en la
--      política SELECT (la política no puede vaciar campos; la bajada
--      por sync_tirar sigue llegando, redactada).
--    - Subida: el empleado solo sube SU fila de empleados (misma
--      identificación) y sin cambiar pinHash/claveHash/activo respecto
--      a la guardada (renovar credencial solo toca caducidad). Sin fila
--      guardada o sin identificación, se rechaza.
--
-- COMPATIBILIDAD
-- - App vieja contra servidor nuevo: crear cuenta de empleado fallará
--   con 'requiere-consentimiento' hasta actualizar la app (las cuentas
--   están desactivadas en cliente, ADR-0015: nadie crea empleados hoy).
-- - App nueva contra servidor viejo: consentir_membresia no existe; el
--   cliente lo trata como error de red/servidor y no crea la membresía.
--   Aplicar esta migración ANTES de publicar la app nueva.
--
-- APLICACIÓN: Management API (POST /v1/projects/{ref}/database/query),
-- como las anteriores. Idempotente (CREATE OR REPLACE / IF NOT EXISTS).

-- ---------------------------------------------------------------------------
-- 1. Consentimientos de membresía.
-- ---------------------------------------------------------------------------

create table if not exists public.consentimientos_membresia (
  miembro_id uuid not null references auth.users (id) on delete cascade,
  tienda_id uuid not null references auth.users (id) on delete cascade,
  creado_en timestamptz not null default now(),
  expira_en timestamptz not null default (now() + interval '7 days'),
  primary key (miembro_id, tienda_id)
);

comment on table public.consentimientos_membresia is
  'Consentimiento de una cuenta para ser agregada como empleado de una tienda (0008, #27). Lo crea la propia cuenta con consentir_membresia(); lo consume agregar_miembro. Sin políticas: solo funciones SECURITY DEFINER.';

alter table public.consentimientos_membresia enable row level security;
revoke all on table public.consentimientos_membresia from public, anon, authenticated;

create or replace function public.consentir_membresia(tienda uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  yo uuid := auth.uid();
begin
  if yo is null then
    raise exception 'sin-sesion';
  end if;
  if tienda is null or tienda = yo then
    raise exception 'tienda-invalida';
  end if;
  -- Consentir no crea membresía: solo autoriza a ESE jefe a agregarme.
  -- Si ya soy miembro activo de otra tienda, agregar_miembro seguirá
  -- rechazando con 'miembro-en-otra-tienda'.
  insert into public.consentimientos_membresia (miembro_id, tienda_id, creado_en, expira_en)
  values (yo, tienda, now(), now() + interval '7 days')
  on conflict (miembro_id, tienda_id) do update
    set creado_en = now(), expira_en = now() + interval '7 days';
end;
$$;

comment on function public.consentir_membresia(uuid) is
  'La cuenta que llama consiente ser agregada como empleado de la tienda indicada (0008, #27). Vale 7 días y un solo uso.';

revoke all on function public.consentir_membresia(uuid) from public, anon;
grant execute on function public.consentir_membresia(uuid) to authenticated;

-- agregar_miembro (0006) + consentimiento obligatorio.
create or replace function public.agregar_miembro(miembro uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  yo uuid := auth.uid();
begin
  if yo is null then
    raise exception 'sin-sesion';
  end if;
  if miembro is null or miembro = yo then
    raise exception 'miembro-invalido';
  end if;
  if public.rol_en_tienda(yo) = 'empleado' then
    raise exception 'solo-dueno';
  end if;
  if exists (select 1 from public.sync_registros r where r.user_id = miembro)
    or exists (select 1 from public.miembros_tienda m where m.tienda_id = miembro) then
    raise exception 'miembro-con-tienda-propia';
  end if;
  if exists (
    select 1 from public.miembros_tienda m
    where m.miembro_id = miembro and m.activo and m.tienda_id <> yo
  ) then
    raise exception 'miembro-en-otra-tienda';
  end if;
  -- Ya miembro activo de MI tienda: idempotente, no cambia nada y no
  -- consume consentimiento.
  if exists (
    select 1 from public.miembros_tienda m
    where m.miembro_id = miembro and m.activo and m.tienda_id = yo
  ) then
    return;
  end if;
  -- #27: sin consentimiento vigente de la propia cuenta, no se agrega.
  -- Conocer el uuid ya no basta para secuestrar una cuenta vacía.
  if not exists (
    select 1 from public.consentimientos_membresia c
    where c.miembro_id = miembro and c.tienda_id = yo and c.expira_en > now()
  ) then
    raise exception 'requiere-consentimiento';
  end if;
  insert into public.miembros_tienda (tienda_id, miembro_id, rol, activo)
  values (yo, miembro, 'empleado', true)
  on conflict (tienda_id, miembro_id) do update
    set activo = true, rol = 'empleado';
  -- Un solo uso: el consentimiento se consume.
  delete from public.consentimientos_membresia
  where miembro_id = miembro and tienda_id = yo;
end;
$$;

comment on function public.agregar_miembro(uuid) is
  'El jefe añade (o re-activa) un empleado en SU tienda. Exige consentimiento vigente de la cuenta objetivo (consentir_membresia, 0008 #27), además de las guardas de la 0006.';

revoke all on function public.agregar_miembro(uuid) from public, anon;
grant execute on function public.agregar_miembro(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2+3. sync_empujar_detalle (0007) + tamaño por fila (#29) + cerrojo de
--      hashes en la subida de empleados (#30).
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
  datos_existentes jsonb;
  mi_empleado_id text;
begin
  if yo is null then
    raise exception 'sin-sesion';
  end if;
  tienda := public.tienda_de(yo);
  es_empleado := public.rol_en_tienda(yo) = 'empleado';
  if jsonb_typeof(filas) <> 'array' or jsonb_array_length(filas) > 5000 then
    raise exception 'lote-invalido';
  end if;
  -- #30: qué fila de empleados es la del que llama (vía miembros).
  if es_empleado then
    select r.datos ->> 'empleadoId' into mi_empleado_id
    from public.sync_registros r
    where r.user_id = tienda and r.tabla = 'miembros' and not r.borrado
      and r.datos ->> 'authUserId' = yo::text
    limit 1;
  end if;
  for f in select jsonb_array_elements(filas) loop
    if f->>'tabla' is null or f->>'id' is null or f->>'dispositivo' is null or f->>'ts' is null then
      raise exception 'fila-invalida';
    end if;
    -- #29: tope de tamaño por fila (256 KiB), rechazo por fila.
    if octet_length(f::text) > 262144 then
      motivo := 'fila-demasiado-grande';
      rechazadas := rechazadas || jsonb_build_object('tabla', f->>'tabla', 'id', f->>'id', 'motivo', motivo);
      raise notice 'sync: fila rechazada en empujar (tabla=%, id=%, motivo=%)', f->>'tabla', f->>'id', motivo;
      continue;
    end if;
    if es_empleado and not (f->>'tabla' = any (array[
      'ventas', 'lotes', 'fiados', 'clientes', 'empleados', 'dispositivos', 'avisos'
    ])) then
      motivo := 'tabla no permitida para el rol empleado';
      rechazadas := rechazadas || jsonb_build_object('tabla', f->>'tabla', 'id', f->>'id', 'motivo', motivo);
      raise notice 'sync: fila rechazada en empujar (tabla=%, id=%, motivo=%)', f->>'tabla', f->>'id', motivo;
      continue;
    end if;
    -- #30 subida: el empleado solo sube SU fila de empleados y sin
    -- tocar hashes ni activo (renovar credencial solo caducidad).
    if es_empleado and f->>'tabla' = 'empleados' then
      datos_existentes := null;
      select r.datos into datos_existentes from public.sync_registros r
        where r.user_id = tienda and r.tabla = 'empleados' and r.registro_id = f->>'id';
      if mi_empleado_id is null or f->>'id' <> mi_empleado_id
        or datos_existentes is null
        or coalesce(f->'datos'->>'pinHash', '') <> coalesce(datos_existentes->>'pinHash', '')
        or coalesce(f->'datos'->>'claveHash', '') <> coalesce(datos_existentes->>'claveHash', '')
        or coalesce(f->'datos'->>'activo', '') <> coalesce(datos_existentes->>'activo', '') then
        motivo := 'empleados: solo la propia fila sin tocar hashes';
        rechazadas := rechazadas || jsonb_build_object('tabla', f->>'tabla', 'id', f->>'id', 'motivo', motivo);
        raise notice 'sync: fila rechazada en empujar (tabla=%, id=%, motivo=%)', f->>'tabla', f->>'id', motivo;
        continue;
      end if;
    end if;
    ts_existente := null;
    select r.ts into ts_existente from public.sync_registros r
      where r.user_id = tienda and r.tabla = f->>'tabla' and r.registro_id = f->>'id';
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
  'Sube un lote devolviendo aceptadas + rechazadas con motivo. 0008: tope 256 KiB por fila (#29) y el empleado solo sube su fila de empleados sin tocar hashes (#30).';

revoke all on function public.sync_empujar_detalle(jsonb) from public, anon;
grant execute on function public.sync_empujar_detalle(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. sync_tirar (0007) con hashes ajenos vaciados para el empleado (#30).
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
  mi_empleado_id text;
begin
  if yo is null then
    return;
  end if;
  tienda := public.tienda_de(yo);
  es_empleado := public.rol_en_tienda(yo) = 'empleado';
  if es_empleado then
    select r.datos ->> 'empleadoId' into mi_empleado_id
    from public.sync_registros r
    where r.user_id = tienda and r.tabla = 'miembros' and not r.borrado
      and r.datos ->> 'authUserId' = yo::text
    limit 1;
  end if;
  return query
    select r.user_id, r.tabla, r.registro_id, r.dispositivo, r.ts, r.borrado,
      case
        when es_empleado and r.tabla = 'empleados' and r.datos is not null
          and (mi_empleado_id is null or r.registro_id <> mi_empleado_id)
        then (r.datos - 'pinHash' - 'claveHash')
             || jsonb_build_object('pinHash', '', 'claveHash', null)
        else r.datos
      end,
      r.version, r.actualizado_en
    from public.sync_registros r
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

comment on function public.sync_tirar(bigint, integer) is
  'Baja filas de la tienda desde una versión. 0008 (#30): al empleado los pinHash/claveHash de empleados ajenos le viajan vaciados.';

revoke all on function public.sync_tirar(bigint, integer) from public, anon;
grant execute on function public.sync_tirar(bigint, integer) to authenticated;

-- Tiempo real: empleados fuera de la lista del empleado (la política no
-- puede vaciar hashes; sync_tirar sí). Quedan 8 tablas.
drop policy if exists sync_registros_select_tienda on public.sync_registros;

create policy sync_registros_select_tienda on public.sync_registros
  for select to authenticated
  using (
    user_id = (select public.mi_tienda())
    and (
      (select public.mi_rol()) = 'jefe'
      or tabla = any (array[
        'productos', 'lotes', 'ventas', 'fiados', 'clientes',
        'dispositivos', 'miembros', 'avisos'
      ])
    )
  );

comment on policy sync_registros_select_tienda on public.sync_registros is
  'Tiempo real (0004/0007; 0008 #30): el empleado ya no lee empleados en vivo (hashes ajenos); los baja redactados por sync_tirar.';
