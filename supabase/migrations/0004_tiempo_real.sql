-- Migración 0004: tiempo real por tienda (Lote A9a, opción A / decisión D8).
--
-- Fecha: 2026-12-07. Base: 0003_miembros_tienda.sql (miembros_tienda,
-- tienda_de / rol_en_tienda, cerrojo por rol en sync_tirar) y el borrador de
-- docs/SINCRONIZACION.md ("Tiempo real (Lote A9, migración 0004)").
-- Plan: PLAN-LOTES.md Lote A9, §3.4, decisión D8; plan-backend-supabase.md
-- paso 7 (Realtime postgres_changes, obligatorio desde 2026-12-06).
--
-- QUÉ HACE
-- 1. Resolutores propios sin parámetros (`mi_tienda`, `mi_rol`): devuelven la
--    tienda y el rol DEL USUARIO QUE LLAMA, resolviendo por membresía con
--    `tienda_de` / `rol_en_tienda` (0003). Son SECURITY DEFINER porque la
--    política se evalúa como el usuario que llama y `miembros_tienda` tiene
--    el acceso directo revocado: sin elevar, la política no podría leerla.
--    DESVIACIÓN DEL BORRADOR (a propósito, más estrecha): el borrador daba
--    EXECUTE sobre `tienda_de(uuid)` / `rol_en_tienda(uuid)` a authenticated.
--    Esos resolutores aceptan CUALQUIER uuid como parámetro: cualquier cuenta
--    autenticada podría llamarlos por RPC con el uid de otro usuario y
--    averiguar a qué tienda pertenece. Los envoltorios sin parámetros solo
--    responden sobre uno mismo (no revelan nada de nadie más), así que
--    `tienda_de` / `rol_en_tienda` siguen sin EXECUTE para authenticated:
--    solo los llaman las funciones SECURITY DEFINER del servidor.
-- 2. Política SELECT estrecha `sync_registros_select_tienda`: solo filas de
--    TU tienda (dueño o miembro activo; un revocado o un sin-membresía
--    resuelve su propio uid, o sea su tienda propia vacía) y, si eres
--    empleado, solo las 8 tablas del cerrojo por rol (D2: productos, lotes,
--    ventas, fiados, empleados, dispositivos, miembros, avisos). El jefe ve
--    todo lo de su tienda. Es LA MISMA regla que `sync_tirar` (0003), con el
--    mismo resolutor y la misma lista: Realtime y el tirón nunca discrepan.
-- 3. Tabla en la publicación `supabase_realtime`: sin esto, `postgres_changes`
--    no entrega nada de `sync_registros` aunque la política lo permita.
-- 4. `GRANT SELECT ... TO authenticated` (y nada a `anon`): la lectura
--    directa por PostgREST pasa a estar permitida, pero SOLO dentro de la
--    política. Sin sesión sigue sin verse nada; otra tienda sigue sin ver
--    nada; un revocado deja de ver al instante (la política se evalúa en
--    cada lectura y en cada evento Realtime).
--
-- QUÉ NO HACE (a propósito)
-- - NO abre escritura directa: no hay políticas INSERT/UPDATE/DELETE. Escribir
--   sigue siendo solo por `sync_empujar` (SECURITY DEFINER). La app tampoco
--   escribe por Realtime: Realtime es solo la campana; al llegar un cambio,
--   la app vuelve a tirar con `sync_tirar` (Lote A9b: tiempoReal.ts).
-- - NO cambia `sync_empujar` / `sync_tirar` / `miembros_tienda` ni el CHECK:
--   la 0003 queda intacta. Tampoco toca `canalSenalWifi` (Broadcast WiFi):
--   ese canal vive en `src/sync/nube.ts` y A9b lo evita tocándolo.
-- - NO pone `REPLICA IDENTITY FULL`: con la identidad por defecto, el
--   INSERT trae la fila completa y el UPDATE/DELETE trae la clave; basta,
--   porque la app re-tira la fila completa con `sync_tirar` al sonar la
--   campana. Poner FULL duplicaría cada fila borrada en el canal sin ganar
--   nada (y expondría el contenido de la fila borrada en el evento).
-- - NO es la opción B (Broadcast por trigger): la A pasa si la verificación
--   de aislamiento (5 casos, tests/migracion-0004.test.js + script de
--   verificación real) sale en verde; solo si falla se reconsidera la B.
--
-- VERIFICACIÓN (contra el proyecto real, usuarios de prueba que se borran):
-- (1) el dueño ve sus filas por Realtime; (2) un miembro activo ve las
-- filas de su tienda por Realtime; (3) una cuenta de OTRA tienda NO ve nada
-- ni por Realtime ni por lectura directa; (4) una cuenta sin membresía no ve
-- nada; (5) un miembro revocado deja de ver al instante. Script:
-- tests/migracion-0004-verificacion-real.mjs. La garantía del 403 de
-- noviembre (nadie lee la tabla sin pasar por las funciones) queda
-- SUSTITUIDA por esta garantía más fina: lectura directa permitida solo
-- dentro de la política por tienda; fuera de ella, sigue sin verse nada.
--
-- APLICACIÓN: autorizada por Alain 2026-12-07 11:54 («La auttorizo»).
-- Aplicar por Management API con el conector custom.supabase
-- (POST /v1/projects/{ref}/database/query). Se puede ejecutar varias veces
-- sin romper nada.
--
-- MODO CON INTERNET: este es el lado servidor del modo con internet de la
-- app (backend Supabase + tiempo real). Sin internet la app sigue vendiendo
-- igual; con internet, "La tienda ahora mismo" se actualiza en vivo.

-- ---------------------------------------------------------------------------
-- 1. Resolutores propios sin parámetros (solo para uso de la política)
--    SECURITY DEFINER para leer miembros_tienda (acceso directo revocado).
--    Sin parámetros: no revelan la tienda ni el rol de ningún otro usuario.
-- ---------------------------------------------------------------------------

create or replace function public.mi_tienda()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select public.tienda_de((select auth.uid()))
$$;

comment on function public.mi_tienda() is
  'Tienda del usuario que llama: si es miembro activo, la tienda del jefe; si no, su propio uid (dueño de su propia tienda). Sin parámetros: solo responde sobre uno mismo.';

create or replace function public.mi_rol()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select public.rol_en_tienda((select auth.uid()))
$$;

comment on function public.mi_rol() is
  'Rol del usuario que llama en su tienda: empleado si tiene membresía activa, jefe si no. Sin parámetros: solo responde sobre uno mismo.';

revoke all on function public.mi_tienda() from public, anon;
revoke all on function public.mi_rol() from public, anon;
grant execute on function public.mi_tienda() to authenticated;
grant execute on function public.mi_rol() to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Política SELECT estrecha por tienda + cerrojo por rol (D2)
--    La misma regla que sync_tirar (0003): mismo resolutor, misma lista de
--    8 tablas. auth.uid() va envuelto en (select ...) para que Postgres lo
--    evalúe una sola vez por sentencia (skill supabase-vue).
-- ---------------------------------------------------------------------------

drop policy if exists sync_registros_select_tienda on public.sync_registros;

create policy sync_registros_select_tienda on public.sync_registros
  for select to authenticated
  using (
    user_id = (select public.mi_tienda())
    and (
      (select public.mi_rol()) = 'jefe'
      or tabla = any (array[
        'productos', 'lotes', 'ventas', 'fiados',
        'empleados', 'dispositivos', 'miembros', 'avisos'
      ])
    )
  );

comment on policy sync_registros_select_tienda on public.sync_registros is
  'Tiempo real (0004): cada cuenta solo lee las filas de su tienda, y el empleado solo las 8 tablas que necesita. La misma regla que sync_tirar.';

-- ---------------------------------------------------------------------------
-- 3. Publicación Realtime (idempotente: si ya está, no se vuelve a añadir)
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'sync_registros'
  ) then
    alter publication supabase_realtime add table public.sync_registros;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Permisos: lectura directa solo para authenticated (bajo la política) y
--    nada para anon. Sin la política, este GRANT no entregaría nada; con
--    ella, entrega exactamente lo de tu tienda. La escritura directa sigue
--    revocada (0001): solo sync_empujar escribe.
-- ---------------------------------------------------------------------------

grant select on table public.sync_registros to authenticated;
revoke all on table public.sync_registros from anon;

notify pgrst, 'reload schema';
