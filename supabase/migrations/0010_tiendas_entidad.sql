-- Migración 0010: entidad tienda para multi-tienda (frente 04, zona sync).
--
-- ESTADO: PREPARADA, NO APLICADA. No aplicar a producción sin autorización
-- explícita de Alain y sin verificar antes el estado aplicado real de
-- Supabase (las migraciones 0001-0009 se leyeron del repo, no de
-- producción). Hasta que esta migración esté aplicada Y verificada, el
-- cliente bloquea la nube de toda tienda que no sea la principal
-- (src/sync/tiendaSync.ts): el servidor de hoy es tienda = uid.
--
-- POR QUÉ: hoy no hay entidad tienda. `sync_registros` tiene PK
-- (user_id, tabla, registro_id) (0001) y `tienda_de(uid)` devuelve el uid
-- del jefe o el propio (0003): todas las tiendas de un dueño caerían bajo
-- el mismo user_id y se fusionarían fila a fila. La principal es la única
-- tienda que el servidor actual distingue, y es la que conoce el teléfono
-- viejo.
--
-- QUÉ HACE
-- 1. Tabla `tiendas`: (owner_id, id) con id de texto ('principal' para la
--    de siempre, uuid para las nuevas, el mismo id del registro local),
--    nombre, rol ('independiente' hoy; 'matriz'/'sucursal' es solo la
--    costura, sin jerarquía construida), matriz_id y lápida borrada_en.
--    RLS activado y acceso directo revocado, como el resto: solo se llega
--    por las funciones de abajo.
-- 2. `sync_registros` gana `tienda_id text not null default 'principal'`
--    y la PK pasa a (user_id, tienda_id, tabla, registro_id). Todo lo ya
--    guardado queda como principal sin reescribir filas. Se siembra la
--    fila 'principal' de cada dueño con datos o miembros.
-- 3. RPC v2 con tienda: `sync_empujar_detalle_v2(filas, tienda_id)` y
--    `sync_tirar_v2(desde, limite, tienda_id)`, sobre núcleos internos
--    compartidos con las RPC viejas (mismo cuerpo de la 0008: validación
--    de contenido, tope 256 KiB, cerrojos de empleado #30, detalle de
--    rechazadas), acotados a la tienda pedida en cada búsqueda, inserción
--    y tirón.
-- 4. Las RPC viejas quedan filtrando SOLO 'principal' para siempre:
--    `sync_empujar_detalle(filas)` y `sync_tirar(desde, limite)` delegan
--    en el núcleo con tienda_id='principal', y `sync_empujar` ya delegaba
--    en el detalle (0006). Un teléfono viejo (OTA sin multi-tienda) solo
--    ve y solo toca la tienda de siempre, aunque en el servidor haya
--    filas de otra tienda: no se mezcla ni se entera.
-- 5. Registro de tiendas por RPC: `registrar_tienda(id, nombre, rol,
--    matriz_id)` (alta/renombre del dueño), `listar_tiendas()` y
--    `borrar_tienda(id)` (lápida + borrado de sus filas; la principal no
--    se borra por este camino). El empleado solo accede a la principal de
--    su jefe: la membresía (0003) es de esa tienda y no se despierta
--    ninguna jerarquía.
-- 6. Resolver interno `tienda_sync_resolver(tienda_id)`: valida formato,
--    sesión y permiso, y devuelve el uid dueño. Una tienda no principal
--    tiene que estar registrada y no borrada ('tienda-no-registrada'):
--    un id tecleado mal no crea datos huérfanos en silencio. La principal
--    se asegura sola (alta perezosa) para que el camino viejo no dependa
--    de que alguien la registrara.
--
-- QUÉ NO HACE (a propósito)
-- - NO toca `miembros_tienda` ni su índice «un usuario, una tienda activa»
--   (0003): los empleados dormidos (ADR-0015) siguen en la principal; si
--   un día hay empleados por tienda, eso es otra migración.
-- - NO cambia la política SELECT de tiempo real (0004/0008): sigue por
--   user_id = mi_tienda(). Realtime es solo la campana; el tirón filtra
--   por tienda, así que un cambio de otra tienda despierta y no baja
--   nada. Filtrar la campana por tienda exige saber la tienda activa del
--   cliente en la política, que el servidor no conoce.
-- - NO desbloquea nada en el cliente por sí sola: tras aplicarla hay que
--   verificarla (ver abajo) y solo entonces retirar el bloqueo de
--   tiendaSync.ts en un cambio aparte.
--
-- VERIFICACIÓN ANTES DE DESBLOQUEAR EL CLIENTE (puerta dura, frente 04)
-- - Aplicar en un proyecto de pruebas o transacción revertida y ejecutar
--   tests/migracion-0010-verificacion-local.sql adaptado, o su equivalente
--   contra producción con dos cuentas de prueba: empujar la misma fila
--   (tabla, id) en principal y en otra tienda sin que se pisen; tirar v2
--   de cada una devuelve solo lo suyo; tirar/empujar viejos devuelven y
--   tocan solo principal con datos de la otra en el servidor; empleado
--   contra tienda no principal rechazado; tienda no registrada rechazada;
--   borrar una tienda no toca la otra y no resucita al tirar.
-- - Reaplicarla no rompe nada (idempotente: IF NOT EXISTS / CREATE OR
--   REPLACE / guardas en la PK).
--
-- ORDEN DE DESPLIEGUE: aplicar y verificar esta migración ANTES de
-- publicar un cliente que use las RPC v2. El cliente actual (con el
-- bloqueo) funciona igual antes y después de aplicarla, porque la
-- principal sigue por las RPC viejas.

-- ---------------------------------------------------------------------------
-- 1. Entidad tienda
-- ---------------------------------------------------------------------------

create table if not exists public.tiendas (
  owner_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  nombre text not null,
  rol text not null default 'independiente',
  matriz_id text,
  borrada_en timestamptz,
  creada_en timestamptz not null default now(),
  constraint tiendas_pk primary key (owner_id, id),
  constraint tiendas_id_chk check (id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
  constraint tiendas_nombre_chk check (char_length(nombre) between 1 and 300),
  constraint tiendas_rol_chk check (rol = any (array['independiente', 'matriz', 'sucursal'])),
  constraint tiendas_matriz_distinta_chk check (matriz_id is null or matriz_id <> id),
  constraint tiendas_matriz_fk foreign key (owner_id, matriz_id)
    references public.tiendas (owner_id, id) on delete set null
);

comment on table public.tiendas is
  'Entidad tienda (0010): una fila por tienda de cada dueño. id=principal es la de siempre; las nuevas llevan el uuid del registro local. Sin políticas: solo funciones SECURITY DEFINER.';

alter table public.tiendas enable row level security;

revoke all on table public.tiendas from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. sync_registros por tienda
-- ---------------------------------------------------------------------------

alter table public.sync_registros
  add column if not exists tienda_id text not null default 'principal';

-- Siembra de la principal de cada dueño conocido (con filas o con
-- miembros). Los dueños sin nada la crean al primer empujón (resolver).
insert into public.tiendas (owner_id, id, nombre)
select distinct user_id, 'principal', 'Tienda principal' from public.sync_registros
on conflict (owner_id, id) do nothing;

insert into public.tiendas (owner_id, id, nombre)
select distinct tienda_id, 'principal', 'Tienda principal' from public.miembros_tienda
on conflict (owner_id, id) do nothing;

-- PK nueva (user_id, tienda_id, tabla, registro_id), solo si la actual
-- aún no incluye tienda_id: reaplicar no reconstruye el índice.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.sync_registros'::regclass
      and contype = 'p'
      and pg_get_constraintdef(oid) like '%tienda_id%'
  ) then
    alter table public.sync_registros drop constraint sync_registros_pk;
    alter table public.sync_registros
      add constraint sync_registros_pk primary key (user_id, tienda_id, tabla, registro_id);
  end if;
end $$;

-- El tirón filtra dueño + tienda y ordena por versión.
create index if not exists sync_registros_tienda_version_idx
  on public.sync_registros (user_id, tienda_id, version);

-- ---------------------------------------------------------------------------
-- 3. Resolver interno: qué dueño y si esta tienda se puede tocar
-- ---------------------------------------------------------------------------

create or replace function public.tienda_sync_resolver(p_tienda_id text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  yo uuid := auth.uid();
  dueno uuid;
begin
  if yo is null then
    raise exception 'sin-sesion';
  end if;
  if p_tienda_id is null or p_tienda_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' then
    raise exception 'tienda-invalida';
  end if;
  dueno := public.tienda_de(yo);
  if public.rol_en_tienda(yo) = 'empleado' then
    -- La membresía es de la tienda principal del jefe (0003). Un
    -- empleado no toca ninguna otra tienda del dueño.
    if p_tienda_id <> 'principal' then
      raise exception 'tienda-no-permitida';
    end if;
    return dueno;
  end if;
  if p_tienda_id = 'principal' then
    -- Alta perezosa: el camino viejo (y el primer empujón de una cuenta
    -- nueva) no depende de que la principal se registrara antes.
    insert into public.tiendas (owner_id, id, nombre)
    values (dueno, 'principal', 'Tienda principal')
    on conflict (owner_id, id) do nothing;
    return dueno;
  end if;
  if not exists (
    select 1 from public.tiendas t
    where t.owner_id = dueno and t.id = p_tienda_id and t.borrada_en is null
  ) then
    raise exception 'tienda-no-registrada';
  end if;
  return dueno;
end;
$$;

comment on function public.tienda_sync_resolver(text) is
  'Interno (0010): valida sesión, formato y permiso de la tienda pedida y devuelve el uid dueño. Empleado solo principal; tienda nueva exige registro previo; la principal se asegura sola. Sin EXECUTE para authenticated.';

revoke all on function public.tienda_sync_resolver(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Registro de tiendas (alta, lista, borrado con lápida)
-- ---------------------------------------------------------------------------

create or replace function public.registrar_tienda(
  p_id text,
  p_nombre text,
  p_rol text default 'independiente',
  p_matriz_id text default null
)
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
  if public.rol_en_tienda(yo) = 'empleado' then
    raise exception 'solo-dueno';
  end if;
  if p_id is null or p_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' then
    raise exception 'tienda-invalida';
  end if;
  if p_nombre is null or char_length(btrim(p_nombre)) not between 1 and 300 then
    raise exception 'nombre-invalido';
  end if;
  if coalesce(p_rol, 'independiente') <> all (array['independiente', 'matriz', 'sucursal']) then
    raise exception 'rol-invalido';
  end if;
  if p_matriz_id is not null and not exists (
    select 1 from public.tiendas t
    where t.owner_id = yo and t.id = p_matriz_id and t.borrada_en is null
  ) then
    raise exception 'matriz-no-registrada';
  end if;
  -- Alta o renombre. Registrar una tienda borrada la revive a propósito
  -- (es una acción expresa del dueño; sus filas ya se borraron al
  -- borrarla y volverán a subir desde el teléfono que la revive).
  insert into public.tiendas (owner_id, id, nombre, rol, matriz_id)
  values (yo, p_id, btrim(p_nombre), coalesce(p_rol, 'independiente'), p_matriz_id)
  on conflict (owner_id, id) do update
    set nombre = excluded.nombre,
        rol = excluded.rol,
        matriz_id = excluded.matriz_id,
        borrada_en = null;
end;
$$;

comment on function public.registrar_tienda(text, text, text, text) is
  'El dueño registra o renombra una tienda suya (0010). El id es el del registro local (principal o uuid).';

revoke all on function public.registrar_tienda(text, text, text, text) from public, anon;
grant execute on function public.registrar_tienda(text, text, text, text) to authenticated;

create or replace function public.listar_tiendas()
returns setof public.tiendas
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  yo uuid := auth.uid();
begin
  if yo is null then
    return;
  end if;
  if public.rol_en_tienda(yo) = 'empleado' then
    return query
      select * from public.tiendas t
      where t.owner_id = public.tienda_de(yo) and t.id = 'principal';
  else
    return query
      select * from public.tiendas t
      where t.owner_id = yo
      order by t.creada_en, t.id;
  end if;
end;
$$;

comment on function public.listar_tiendas() is
  'Tiendas del dueño que llama (0010), incluidas las borradas (lápida) para que el otro teléfono las oculte. El empleado solo ve la principal de su jefe.';

revoke all on function public.listar_tiendas() from public, anon;
grant execute on function public.listar_tiendas() to authenticated;

create or replace function public.borrar_tienda(p_id text)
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
  if public.rol_en_tienda(yo) = 'empleado' then
    raise exception 'solo-dueno';
  end if;
  if p_id = 'principal' then
    -- La de siempre no se borra por este camino: es la que conocen el
    -- teléfono viejo y las RPC viejas. Vaciarla sigue siendo el borrado
    -- de datos de siempre.
    raise exception 'principal-no-se-borra';
  end if;
  update public.tiendas t
    set borrada_en = now()
    where t.owner_id = yo and t.id = p_id and t.borrada_en is null;
  if not found and not exists (
    select 1 from public.tiendas t where t.owner_id = yo and t.id = p_id
  ) then
    raise exception 'tienda-no-registrada';
  end if;
  delete from public.sync_registros r
    where r.user_id = yo and r.tienda_id = p_id;
end;
$$;

comment on function public.borrar_tienda(text) is
  'Borra una tienda del dueño (0010): lápida en tiendas y fuera sus filas de sync_registros. La principal no se borra por aquí. Idempotente si ya estaba borrada.';

revoke all on function public.borrar_tienda(text) from public, anon;
grant execute on function public.borrar_tienda(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Núcleos de sync por tienda (cuerpo de la 0008, acotado a la tienda)
-- ---------------------------------------------------------------------------

create or replace function public.sync_empujar_detalle_tienda(filas jsonb, p_tienda_id text)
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
  tienda := public.tienda_sync_resolver(p_tienda_id);
  es_empleado := public.rol_en_tienda(yo) = 'empleado';
  if jsonb_typeof(filas) <> 'array' or jsonb_array_length(filas) > 5000 then
    raise exception 'lote-invalido';
  end if;
  -- #30: qué fila de empleados es la del que llama (vía miembros).
  if es_empleado then
    select r.datos ->> 'empleadoId' into mi_empleado_id
    from public.sync_registros r
    where r.user_id = tienda and r.tienda_id = p_tienda_id and r.tabla = 'miembros' and not r.borrado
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
        where r.user_id = tienda and r.tienda_id = p_tienda_id and r.tabla = 'empleados' and r.registro_id = f->>'id';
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
      where r.user_id = tienda and r.tienda_id = p_tienda_id and r.tabla = f->>'tabla' and r.registro_id = f->>'id';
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
    insert into sync_registros as r (user_id, tienda_id, tabla, registro_id, dispositivo, ts, borrado, datos)
      values (tienda, p_tienda_id, f->>'tabla', f->>'id', f->>'dispositivo', (f->>'ts')::bigint, es_borrado,
              case when es_borrado then null else f->'datos' end)
    on conflict (user_id, tienda_id, tabla, registro_id) do update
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

comment on function public.sync_empujar_detalle_tienda(jsonb, text) is
  'Interno (0010): sync_empujar_detalle de la 0008 acotado a una tienda. Sin EXECUTE para authenticated; se llega por sync_empujar_detalle (principal) o sync_empujar_detalle_v2.';

revoke all on function public.sync_empujar_detalle_tienda(jsonb, text) from public, anon, authenticated;

-- La RPC vieja queda en la principal para siempre (teléfono viejo).
create or replace function public.sync_empujar_detalle(filas jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.sync_empujar_detalle_tienda(filas, 'principal');
end;
$$;

comment on function public.sync_empujar_detalle(jsonb) is
  'Sube un lote a la tienda principal y devuelve aceptadas + rechazadas (0010: delega en el núcleo por tienda con principal; un teléfono viejo nunca toca otra tienda).';

revoke all on function public.sync_empujar_detalle(jsonb) from public, anon;
grant execute on function public.sync_empujar_detalle(jsonb) to authenticated;

create or replace function public.sync_empujar_detalle_v2(filas jsonb, tienda_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.sync_empujar_detalle_tienda(filas, tienda_id);
end;
$$;

comment on function public.sync_empujar_detalle_v2(jsonb, text) is
  'Sube un lote a la tienda indicada (0010). La tienda tiene que estar registrada (registrar_tienda) salvo la principal; el empleado solo puede la principal de su jefe.';

revoke all on function public.sync_empujar_detalle_v2(jsonb, text) from public, anon;
grant execute on function public.sync_empujar_detalle_v2(jsonb, text) to authenticated;

create or replace function public.sync_tirar_tienda(desde bigint, limite integer, p_tienda_id text)
returns setof public.sync_registros
language plpgsql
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
  tienda := public.tienda_sync_resolver(p_tienda_id);
  es_empleado := public.rol_en_tienda(yo) = 'empleado';
  if es_empleado then
    select r.datos ->> 'empleadoId' into mi_empleado_id
    from public.sync_registros r
    where r.user_id = tienda and r.tienda_id = p_tienda_id and r.tabla = 'miembros' and not r.borrado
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
      r.version, r.actualizado_en, r.tienda_id
    from public.sync_registros r
    where r.user_id = tienda
      and r.tienda_id = p_tienda_id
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

comment on function public.sync_tirar_tienda(bigint, integer, text) is
  'Interno (0010): sync_tirar de la 0008 acotado a una tienda. No es STABLE porque el resolver puede asegurar la fila principal. Sin EXECUTE para authenticated; se llega por sync_tirar (principal) o sync_tirar_v2.';

revoke all on function public.sync_tirar_tienda(bigint, integer, text) from public, anon, authenticated;

-- La RPC vieja queda en la principal para siempre (teléfono viejo).
create or replace function public.sync_tirar(desde bigint, limite integer)
returns setof public.sync_registros
language plpgsql
security definer
set search_path = public
as $$
begin
  return query select * from public.sync_tirar_tienda(desde, limite, 'principal');
end;
$$;

comment on function public.sync_tirar(bigint, integer) is
  'Baja filas de la tienda principal desde una versión (0010: delega en el núcleo por tienda con principal; un teléfono viejo nunca baja otra tienda).';

revoke all on function public.sync_tirar(bigint, integer) from public, anon;
grant execute on function public.sync_tirar(bigint, integer) to authenticated;

create or replace function public.sync_tirar_v2(desde bigint, limite integer, tienda_id text)
returns setof public.sync_registros
language plpgsql
security definer
set search_path = public
as $$
begin
  return query select * from public.sync_tirar_tienda(desde, limite, tienda_id);
end;
$$;

comment on function public.sync_tirar_v2(bigint, integer, text) is
  'Baja filas de la tienda indicada desde una versión (0010). Misma puerta que el empuje v2: registrada o principal; empleado solo principal.';

revoke all on function public.sync_tirar_v2(bigint, integer, text) from public, anon;
grant execute on function public.sync_tirar_v2(bigint, integer, text) to authenticated;

notify pgrst, 'reload schema';
