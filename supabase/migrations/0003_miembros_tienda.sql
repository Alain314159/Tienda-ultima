-- Migración 0003: membresía de tienda + CHECK de tablas + cerrojo por rol (Lote A3).
--
-- Fecha: 2026-12-06. Base: 0001_sync_nube.sql + 0002_sync_turnos.sql.
-- Plan: ~/workspace/your_files/plan-backend-supabase.md §3 (modelo RLS/membresía)
-- y §2.3 punto 4 (hueco del CHECK); PLAN-LOTES.md Lote A3, §1.3, decisión D2.
--
-- QUÉ HACE
-- 1. Tabla `miembros_tienda`: quién pertenece a cada tienda. La tienda del jefe es
--    su propio uid de Auth (decisión D11: no hay tabla `tiendas` en v1); el empleado
--    no tiene datos propios en la nube, tiene MEMBRESÍA para leer y escribir los
--    datos de la tienda del jefe. Revocar = `activo = false`: corta el acceso al
--    instante en el servidor, sin depender de que el teléfono sincronice.
-- 2. `sync_empujar` / `sync_tirar` resuelven la tienda con `tienda_de(auth.uid())`:
--    miembro activo -> la tienda del jefe; si no, tu propio uid (eres dueño de tu
--    propia tienda, aunque esté vacía). Las filas que sube un empleado se guardan
--    bajo el `user_id` del DUEÑO, con su `dispositivo` como marca.
-- 3. Cierra el hueco del CHECK (§2.3 punto 4): la lista tenía 16 valores y no
--    incluía `fiados`, aunque la app ya sincroniza 17 tablas; un lote con un fiado
--    lo rechazaba el servidor entero. La lista pasa a 21 valores: las 17 de la app
--    + `empleados`, `dispositivos`, `miembros`, `avisos` (tablas nuevas del Lote A1,
--    que aún no existen en local; el servidor las acepta desde ya para no tener
--    que hacer otra migración cuando A1 aterrice).
-- 4. Segundo cerrojo por rol (decisión D2): `sync_tirar` solo devuelve al empleado
--    las tablas que necesita (productos, lotes, ventas, fiados, empleados,
--    dispositivos, miembros, avisos). El jefe baja todo. El rol NO lo declara el
--    cliente: lo resuelve el servidor desde `miembros_tienda`.
-- 5. Funciones de gestión de la membresía (`agregar_miembro`, `revocar_miembro`):
--    el jefe solo puede añadir/revocar miembros de SU tienda (`tienda_id` siempre
--    es `auth.uid()`; nunca se acepta de parámetro). Sin estas funciones la tabla
--    sería de solo lectura, porque el acceso directo está revocado.
-- 6. Índices para que el camino con internet no haga escaneos completos
--    (skill supabase-postgres-best-practices, regla query-missing-indexes, y
--    supabase-vue: índice en cada columna que filtra una política o una función):
--    - `miembros_tienda (miembro_id) WHERE activo`: el resolutor busca por miembro
--      y el índice parcial, además, impone "un usuario, una sola tienda activa"
--      (decisión D1) sin incluir filas revocadas.
--    - `sync_registros (user_id, version)`: `sync_tirar` filtra por tienda y ordena
--      por versión; con este índice el tirón es un Index Scan por tienda, no un
--      Seq Scan de toda la tabla. El empuje sigue usando la PK
--      (user_id, tabla, registro_id) para el upsert.
--
-- QUÉ NO HACE (a propósito)
-- - NO abre lectura directa de `sync_registros`: RLS sigue activado y el acceso
--   directo revocado, como en la 0001. La política SELECT estrecha por tienda y
--   la publicación `supabase_realtime` que necesita el Lote A9 (tiempo real) van
--   en una migración 0004 propia de A9, con su propia verificación; mezclarlas
--   aquí cambiaría la garantía del 403 de noviembre dentro del cambio más
--   delicado del servidor. El borrador exacto de la 0004 está en
--   docs/SINCRONIZACION.md ("Tiempo real (Lote A9, migración 0004)").
-- - NO valida el contenido en el servidor (pendiente 3b, Lote A12): `sync_empujar`
--   sigue comprobando solo forma (tabla, id, dispositivo, marca, lote <= 5000);
--   la validación de contenido vive en el cliente (`validarFilaRemota`).
-- - NO filtra por rol lo que EMPUJA un empleado (D2 es solo del tirón): un
--   cliente modificado podría subir filas de otras tablas bajo el uid del dueño.
--   El teléfono del jefe las rechaza al validarlas (`remoto-invalido`), y el
--   cierre de ese hueco es trabajo del Lote A12 (validación en el servidor).
--   Se deja así para no acoplar la 0003 a tablas que la app aún no tiene (A1).
--
-- APLICACIÓN: NO aplicar al proyecto real sin autorización explícita de Alain
-- (la pega él en el editor SQL o autoriza aplicarla por API). Se puede ejecutar
-- varias veces sin romper nada.
--
-- MODO CON INTERNET: este es el lado servidor del modo con internet de la app
-- (backend Supabase + tiempo real), un camino de pleno derecho, no un respaldo
-- del offline. Sin internet la app sigue vendiendo igual; con internet, la
-- membresía decide quién ve qué en la nube.

-- ---------------------------------------------------------------------------
-- 1. Tabla de membresía
-- ---------------------------------------------------------------------------

create table if not exists public.miembros_tienda (
  tienda_id uuid not null references auth.users (id) on delete cascade,
  miembro_id uuid not null references auth.users (id) on delete cascade,
  rol text not null default 'empleado',
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  constraint miembros_tienda_pk primary key (tienda_id, miembro_id),
  constraint miembros_tienda_rol_chk check (rol = 'empleado'),
  constraint miembros_tienda_no_auto_chk check (tienda_id <> miembro_id)
);

comment on table public.miembros_tienda is
  'Membresía de tienda: tienda_id es el uid del jefe (dueño), miembro_id el uid del empleado. Revocar = activo=false.';

alter table public.miembros_tienda enable row level security;

revoke all on table public.miembros_tienda from anon, authenticated;

-- Un usuario, una sola tienda activa (D1). Parcial: solo cubre filas activas,
-- así un empleado revocado puede volver a unirse sin chocar con su fila vieja.
-- Además es el índice que usa el resolutor de tienda (búsqueda por miembro_id).
create unique index if not exists miembros_tienda_miembro_activo_idx
  on public.miembros_tienda (miembro_id)
  where activo;

-- ---------------------------------------------------------------------------
-- 2. Resolutores de tienda y rol (solo para uso interno de las funciones)
--    SECURITY DEFINER para leer miembros_tienda (acceso directo revocado).
--    Sin GRANT a authenticated: un cliente no puede llamarlos directamente.
-- ---------------------------------------------------------------------------

create or replace function public.tienda_de(uid uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select m.tienda_id
       from public.miembros_tienda m
      where m.miembro_id = uid and m.activo
      limit 1),
    uid)
$$;

comment on function public.tienda_de(uuid) is
  'Tienda de un usuario: si es miembro activo, la tienda del jefe; si no, su propio uid (dueño de su propia tienda). Si un usuario es dueño y además miembro activo de otra tienda, manda la membresía (un usuario, una tienda: D1).';

create or replace function public.rol_en_tienda(uid uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case when exists (
    select 1 from public.miembros_tienda m
    where m.miembro_id = uid and m.activo
  ) then 'empleado' else 'jefe' end
$$;

comment on function public.rol_en_tienda(uuid) is
  'Rol de un usuario en su tienda: empleado si tiene membresía activa, jefe si no.';

revoke all on function public.tienda_de(uuid) from public, anon;
revoke all on function public.rol_en_tienda(uuid) from public, anon;

-- ---------------------------------------------------------------------------
-- 3. CHECK de tablas: 16 -> 21 valores (precedente exacto: 0002_sync_turnos.sql)
--    Cierra el hueco de `fiados` y adelanta las 4 tablas nuevas del Lote A1.
-- ---------------------------------------------------------------------------

alter table public.sync_registros drop constraint if exists sync_registros_tabla_chk;
alter table public.sync_registros add constraint sync_registros_tabla_chk check (
  tabla = any (array[
    'productos', 'lotes', 'ventas', 'compras', 'ajustes', 'arqueos', 'movCaja',
    'cierres', 'capital', 'retiros', 'socios', 'distribuciones', 'gastos',
    'pasivos', 'auditorias', 'turnos', 'fiados',
    'empleados', 'dispositivos', 'miembros', 'avisos'
  ])
);

-- ---------------------------------------------------------------------------
-- 4. Índice del tirón por tienda: sync_tirar filtra por user_id (tienda) y
--    ordena por version. Sin él, cada tirón es un Seq Scan de sync_registros.
-- ---------------------------------------------------------------------------

create index if not exists sync_registros_tienda_version_idx
  on public.sync_registros (user_id, version);

-- ---------------------------------------------------------------------------
-- 5. sync_empujar: igual que en la 0001, pero la tienda se resuelve por
--    membresía y las filas se guardan bajo el user_id del DUEÑO.
-- ---------------------------------------------------------------------------

create or replace function public.sync_empujar(filas jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  aceptadas integer := 0;
  f jsonb;
  yo uuid := auth.uid();
  tienda uuid;
  es_borrado boolean;
begin
  if yo is null then
    raise exception 'sin-sesion';
  end if;
  -- La membresía se resuelve una sola vez por llamada, no por fila.
  tienda := public.tienda_de(yo);
  if jsonb_typeof(filas) <> 'array' or jsonb_array_length(filas) > 5000 then
    raise exception 'lote-invalido';
  end if;
  for f in select jsonb_array_elements(filas) loop
    if f->>'tabla' is null or f->>'id' is null or f->>'dispositivo' is null or f->>'ts' is null then
      raise exception 'fila-invalida';
    end if;
    es_borrado := coalesce((f->>'borrado')::boolean, false);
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
  return aceptadas;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. sync_tirar: igual que en la 0001, pero baja solo las filas del dueño de
--    TU tienda, desde tu punto de lectura, y con el cerrojo por rol (D2):
--    el empleado solo recibe las 8 tablas que necesita; el jefe, todo.
--    La tienda y el rol se resuelven una sola vez por llamada (no por fila),
--    como pide la skill supabase-vue para auth.uid().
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
    -- Sin sesión, nada: mismo comportamiento observable que en la 0001
    -- (allí `user_id = null` no casaba con ninguna fila). No se lanza
    -- excepción para no convertir un "nada nuevo" en un error de sync.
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
          'productos', 'lotes', 'ventas', 'fiados',
          'empleados', 'dispositivos', 'miembros', 'avisos'
        ]))
    order by r.version
    limit least(coalesce(limite, 5000), 5000);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Gestión de la membresía (el jefe, solo sobre SU tienda)
--    `tienda_id` nunca viene de parámetro: siempre es auth.uid(). Así un jefe
--    no puede añadir ni revocar miembros de otra tienda ni aunque lo intente.
-- ---------------------------------------------------------------------------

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
  if exists (
    select 1 from public.miembros_tienda m
    where m.miembro_id = miembro and m.activo and m.tienda_id <> yo
  ) then
    raise exception 'miembro-en-otra-tienda';
  end if;
  insert into public.miembros_tienda (tienda_id, miembro_id, rol, activo)
  values (yo, miembro, 'empleado', true)
  on conflict (tienda_id, miembro_id) do update
    set activo = true, rol = 'empleado';
end;
$$;

comment on function public.agregar_miembro(uuid) is
  'El jefe añade (o re-activa) un empleado en SU tienda. Falla si el empleado ya es miembro activo de otra tienda.';

create or replace function public.revocar_miembro(miembro uuid)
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
  if miembro is null then
    raise exception 'miembro-invalido';
  end if;
  -- Idempotente: revocar dos veces es lo mismo que una, y revocar a alguien
  -- que no es miembro no hace nada. El corte es inmediato: la próxima
  -- llamada a sync_empujar/sync_tirar ya no resuelve esa tienda.
  update public.miembros_tienda
  set activo = false
  where tienda_id = yo and miembro_id = miembro;
end;
$$;

comment on function public.revocar_miembro(uuid) is
  'El jefe revoca un empleado de SU tienda (activo=false). Efecto inmediato en el servidor.';

-- ---------------------------------------------------------------------------
-- 8. Permisos: como en la 0001, solo authenticated ejecuta las funciones.
--    sync_latido no se toca (sigue como en la 0001).
-- ---------------------------------------------------------------------------

revoke all on function public.sync_empujar(jsonb) from public, anon;
revoke all on function public.sync_tirar(bigint, integer) from public, anon;
revoke all on function public.agregar_miembro(uuid) from public, anon;
revoke all on function public.revocar_miembro(uuid) from public, anon;
grant execute on function public.sync_empujar(jsonb) to authenticated;
grant execute on function public.sync_tirar(bigint, integer) to authenticated;
grant execute on function public.agregar_miembro(uuid) to authenticated;
grant execute on function public.revocar_miembro(uuid) to authenticated;

notify pgrst, 'reload schema';
