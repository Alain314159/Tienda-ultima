-- Migración 0006: cierres de la revisión final (R6 E2/P1/M1, R2 P4/M7).
--
-- Fecha: 2026-12-08. Base: 0003_miembros_tienda.sql (`sync_empujar` /
-- `sync_tirar`, membresía, CHECK de 21 tablas), 0004_tiempo_real.sql
-- (política SELECT por tienda, publicación `supabase_realtime`) y
-- 0005_validacion_servidor.sql (`validar_fila_contenido`, `sync_empujar`
-- con validación por fila). Revisión final, lote FIX-G.
--
-- QUÉ HACE
-- 1. R6 E2 — `agregar_miembro` ya no acepta cualquier uuid: el secuestro
--    de tienda queda cerrado. Antes, cualquier dueño B podía llamar
--    `agregar_miembro(A)` con el uid de OTRO dueño A (o de cualquier
--    cuenta): la membresía tiene precedencia sobre la propiedad
--    (`tienda_de` devuelve la tienda del jefe si hay membresía activa),
--    así que A perdía su propia tienda y no tenía cómo salir (no existía
--    función "salir de la tienda"). Ahora `agregar_miembro` rechaza:
--    - 'solo-dueno': quien llama es empleado de otra tienda (rol
--      'empleado'): solo el dueño puede agregar miembros. El flujo
--      legítimo (el jefe crea la cuenta del empleado con su cliente
--      principal, `crearCuentaEmpleadoNube` en
--      `src/services/sesionEmpleado.ts`) nunca lo llama como empleado.
--    - 'miembro-con-tienda-propia': el objetivo ya es dueño de una
--      tienda con datos (filas en `sync_registros` bajo su uid) o con
--      empleados (filas en `miembros_tienda` con `tienda_id` = él). Las
--      cuentas de empleado que crea el jefe son frescas (sin filas ni
--      empleados), así que el flujo legítimo no se toca.
--    Sigue vigente 'miembro-en-otra-tienda' (ya miembro activo de otra
--    tienda). Y se añade `salir_de_tienda()`: el usuario que llama
--    desactiva su PROPIA membresía activa (idempotente; el dueño, que
--    no tiene fila de membresía, no hace nada). Es la salida para un
--    usuario agregado sin querer y para un empleado que se va: salir no
--    borra lo que ya subió (vive bajo el uid del dueño) ni cierra su
--    sesión; la app aplica la revocación al detectarla (comprobación
--    post-sync con `mi_rol`, lote FIX-B).
-- 2. R6 P1 — cerrojo por rol en la SUBIDA. La 0005 no lo cerraba: un
--    empleado con un cliente modificado podía escribir en las 21 tablas
--    bajo el uid del dueño (el teléfono del jefe las rechazaba al
--    validarlas, pero el servidor las guardaba). Ahora `sync_empujar`
--    (vía `sync_empujar_detalle`, punto 4) rechaza por fila lo que el
--    empleado no escribe legítimamente, con motivo 'tabla no permitida
--    para el rol empleado'. La lista se verificó en el código cliente:
--    el empleado vende y anula ventas (ventas, lotes por el consumo
--    FIFO, fiados por el fiado de la venta y los abonos), renueva su
--    credencial (empleados: `renovarCredencialSiToca`, tras cada sync),
--    marca avisos como leídos (avisos: `marcarLeido`) y actualiza
--    presencia (dispositivos: `persistirUltimoContacto`). NO escribe
--    productos (catálogo, solo jefe) ni miembros (membresía, solo jefe
--    por RPC), ni compras, ajustes, arqueos, movCaja, cierres, capital,
--    retiros, socios, distribuciones, gastos, pasivos, auditorias ni
--    turnos (desactivados). La lista permitida es, pues: ventas, lotes,
--    fiados, empleados, dispositivos, avisos (6 de las 8 del tirón).
--    El jefe no tiene filtro (las 21). Una cuenta SIN aprobar aún no
--    es 'empleado' (no tiene membresía activa: `rol_en_tienda` = 'jefe'
--    de su propia tienda vacía), así que el flujo previo a la
--    aprobación no se toca; al aprobar, el cursor de subida se resetea
--    y todo se re-sube ya como empleado.
-- 3. R6 M1 — `sync_latido` deja de ser público. La 0001 lo creó sin
--    `SECURITY DEFINER` ni revocación: cualquier anónimo podía
--    ejecutarlo (PostgREST lo expone con la clave publicable). Ahora
--    exige sesión ('sin-sesion' sin `auth.uid()`), se revoca a public
--    y anon y solo se concede a authenticated. El latido solo devuelve
--    `now()`, sin datos, así que el cambio es de superficie, no de
--    fuga: lo que se cierra es que cualquiera (incluido anónimo)
--    pudiera usar el proyecto como reloj/oráculo y gastar su cuota.
--    PRECONDICIÓN ANTES DE APLICAR (leer): el keep-alive de GitHub
--    (`.github/workflows/supabase-keepalive.yml`) llama a `sync_latido`
--    ANÓNIMO 4 veces al día para que el proyecto gratis no se pause;
--    con esta migración ese flujo empieza a dar 401 y el proyecto
--    podría pausarse tras una semana sin actividad. ANTES de aplicar
--    la 0006 hay que cambiar ese workflow para que se autentique
--    (cuenta dedicada + secreto de GitHub) o mover el keep-alive a
--    otro extremo que siga siendo público. La app no se rompe: la
--    vuelta de fondo solo late si hay sesión guardada, y si el token
--    aún no está puesto en el cliente la vuelta se salta como
--    'sin-nada' (sin error) y se reintenta al siguiente tick; la
--    medida del reloj tiene además el fallback por cabecera `Date`.
-- 4. R2 P4 — el rechazo ya no es silencioso. `sync_empujar` seguía
--    devolviendo solo un entero (aceptadas): una fila rechazada por
--    rol (punto 2) o por contenido (0005) se perdía sin que el
--    teléfono lo supiera (el cliente cuenta los enviados, no los
--    aceptados). Nueva función `sync_empujar_detalle(filas jsonb)
--    returns jsonb`: el mismo bucle que `sync_empujar`, pero devuelve
--    `{"aceptadas": n, "rechazadas": [{"tabla", "id", "motivo"}]}`
--    con el motivo de cada fila saltada (el de `validar_fila_contenido`
--    o 'tabla no permitida para el rol empleado'). `sync_empujar`
--    queda como envoltura fina que devuelve solo `aceptadas`: MISMA
--    firma, MISMOS errores ('sin-sesion', 'lote-invalido',
--    'fila-invalida'), MISMO comportamiento para la app vieja y la
--    nueva. Lo que pierde el LWW (una versión más nueva ya guardada)
--    NO es un rechazo: no entra en la lista (igual que antes no
--    contaba como aceptada). El cliente AÚN NO consume el detalle
--    (eso es cambio de código de sync y queda para después): cuando
--    lo haga, tras cada push debe leer `rechazadas` y dejar rastro
--    (p. ej. en `descartes` con motivo 'rechazado-servidor' o aviso
--    visible) en vez de contar la fila como enviada.
-- 5. R2 M7 — `borrado` como string "false": DOCUMENTADO, NO
--    normalizado (a propósito). Verificado en el código: la app
--    NUNCA produce `borrado` como texto — `motor.ts` escribe
--    booleanos reales (`borrado: false` / `borrado: true` al construir
--    el sobre y las lápidas) y `tipos.ts` declara `borrado: boolean`.
--    El caso solo puede llegar por una llamada RPC hecha a mano. Y
--    servidor y cliente COINCIDEN: ambos usan veracidad de JS (`if
--    (f.borrado)` en `validacionRemota.ts` y en `motor.ts`; la 0005
--    usa `sync_es_verdadero`), así que el string "false" cuenta como
--    LÁPIDA en los dos lados: el servidor guarda la fila como
--    borrada y el teléfono que la baja también la borra. Normalizar
--    solo el servidor DIVERGIRÍA (el servidor guardaría la fila viva
--    y el cliente la trataría como borrada al bajarla): cualquier
--    normalización tiene que cambiar cliente y servidor juntos, en
--    otro lote. Hasta entonces, el comportamiento real es este y
--    queda aquí documentado.
-- 6. Defensa en profundidad EVALUADA y NO incluida: que `sync_tirar`
--    entregue al propio usuario su fila de revocación (activo:false).
--    No encaja limpio: el jefe YA empuja esa fila — al revocar,
--    `useEquipoStore.revocarEmpleado` escribe la fila `miembros` con
--    `activo: false` en la misma transacción que la fila `empleados`,
--    viaja por `cambios` como cualquier fila y el tirón del empleado
--    ya incluye 'miembros' entre sus 8 tablas. Sintetizarla en el
--    servidor obligaría a `sync_tirar` a devolver una fila de OTRA
--    tienda a un usuario que ya no pertenece a ella (rompe el
--    invariante "el tirón solo trae tu tienda"), con versión y marca
--    inventadas que chocarían por LWW con la fila real que empuja el
--    jefe. Y el hueco de tiempo (el jefe aún no empujó) ya lo cubre
--    la comprobación post-sync con `mi_rol` (lote FIX-B). Queda
--    pendiente documentado, no en esta migración.
--
-- QUÉ NO HACE (a propósito)
-- - NO toca `sync_tirar`, `mi_tienda`, `mi_rol`, `revocar_miembro`,
--   `tienda_de`, `rol_en_tienda`, `validar_fila_contenido`, la
--   política SELECT ni la publicación Realtime: la 0003, la 0004 y la
--   0005 quedan intactas (salvo `sync_empujar`, que se reescribe como
--   envoltura de la nueva `sync_empujar_detalle` con el mismo
--   contrato, y `agregar_miembro` / `sync_latido`, que se reescriben
--   con las guardas de arriba). Tampoco toca el CHECK de tablas.
-- - NO abre escritura directa ni lectura nueva: no hay políticas
--   nuevas ni GRANTs sobre tablas. Las funciones nuevas
--   (`sync_empujar_detalle`, `salir_de_tienda`) se conceden solo a
--   `authenticated`, como las demás RPC; `sync_latido` pasa de
--   público a authenticated.
-- - NO cambia el contrato RPC que usa la app: `sync_empujar` sigue
--   devolviendo un entero (aceptadas). La app vieja y la nueva siguen
--   funcionando igual contra el servidor viejo y el nuevo.
-- - NO mapea los códigos nuevos en el cliente: `crearCuentaEmpleadoNube`
--   solo traduce 'miembro-ya-activo' y 'miembro-en-otra-tienda'; un
--   'solo-dueno' o 'miembro-con-tienda-propia' llega al jefe como el
--   genérico 'No se pudo entrar. Inténtalo de nuevo.' (vía
--   `mensajeErrorEntrarCorreo`). Mapearlos con mensajes propios es
--   trabajo de cliente, para después (en el flujo legítimo no se dan:
--   el jefe solo agrega cuentas frescas que él mismo creó).
-- - NO valida que el uuid de `agregar_miembro` exista en `auth.users`
--   con un error propio: la FK de `miembros_tienda` ya lo impide (un
--   uuid inexistente falla cerrado con el error de FK, sin insertar
--   nada). El mensaje es feo; no se pule aquí para no engordar la
--   revisión.
-- - NO normaliza `borrado` como string "false" (punto 5): queda
--   documentado, no cambiado.
--
-- VERIFICACIÓN
-- - Local (sin tocar el proyecto real): `tests/migracion-0006.test.js`
--   (análisis estático del SQL + simulación en JS de las guardas) y
--   `tests/migracion-0006-verificacion-local.sql` (ejecuta las
--   migraciones 0001–0006 en un Postgres local vacío, con el andamio
--   `auth` falso de la 0003; hace falta `psql`).
-- - Real (contra el proyecto, usuarios de prueba que se borran):
--   PENDIENTE de escribir al aplicar, siguiendo
--   `tests/validacion-servidor-verificacion-real.mjs`: intento de
--   secuestro rechazado, empleado que no puede subir tablas fuera de
--   su rol, anónimo que no puede ejecutar `sync_latido`, y
--   `sync_empujar_detalle` devolviendo los rechazados; más el regreso
--   de la 0003/0004/0005. Solo con autorización explícita de Alain.
--
-- APLICACIÓN: NO APLICADA. Escribir la migración es todo el trabajo de
-- este lote (revisión final, FIX-G): NO se aplica sin autorización
-- explícita de Alain. ANTES de aplicar, resolver la precondición del
-- punto 3 (el keep-alive anónimo de GitHub). Aplicar por Management API
-- con el conector custom.supabase (POST /v1/projects/{ref}/database/query).
-- Se puede ejecutar varias veces sin romper nada (CREATE OR REPLACE).
-- Hasta que se aplique, el servidor sigue sin las guardas de esta
-- migración (ver docs/SINCRONIZACION.md «Migración 0006»).

-- ---------------------------------------------------------------------------
-- 1. R6 E2 — `agregar_miembro` con guardas contra el secuestro de tienda,
--    y `salir_de_tienda()` como salida propia.
--    Solo el dueño agrega miembros: quien llama como empleado de otra
--    tienda no puede; el objetivo no puede ser dueño de una tienda con
--    datos o con empleados. La FK a auth.users sigue impidiendo un uuid
--    inexistente (falla cerrada, sin insertar).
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
  -- Solo el dueño agrega miembros: un empleado (miembro activo de otra
  -- tienda) no puede agregar a nadie, ni siquiera a su propia tienda
  -- vacía (su uid). El flujo legítimo siempre llama como jefe.
  if public.rol_en_tienda(yo) = 'empleado' then
    raise exception 'solo-dueno';
  end if;
  -- El objetivo no puede ser dueño de una tienda con datos (filas en
  -- sync_registros bajo su uid) ni con empleados (filas en
  -- miembros_tienda con tienda_id = él): agregarlo le robaría su
  -- tienda (la membresía tiene precedencia sobre la propiedad en
  -- tienda_de). Una cuenta de empleado fresca no tiene ni lo uno ni
  -- lo otro, así que el flujo legítimo no se toca. Un dueño con la
  -- tienda VACÍA (sin filas ni empleados) sí se puede agregar: no
  -- pierde nada y puede salir con salir_de_tienda().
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
  insert into public.miembros_tienda (tienda_id, miembro_id, rol, activo)
  values (yo, miembro, 'empleado', true)
  on conflict (tienda_id, miembro_id) do update
    set activo = true, rol = 'empleado';
end;
$$;

comment on function public.agregar_miembro(uuid) is
  'El jefe añade (o re-activa) un empleado en SU tienda. Falla si quien llama es empleado de otra tienda (solo-dueno), si el objetivo ya es dueño de una tienda con datos o empleados (miembro-con-tienda-propia) o si ya es miembro activo de otra tienda (miembro-en-otra-tienda).';

-- Salida propia de la tienda: el usuario que llama desactiva SU
-- membresía activa. Idempotente (salir dos veces es lo mismo que una)
-- y sin efecto para el dueño (no tiene fila de membresía). No borra lo
-- que el usuario ya subió (vive bajo el uid del dueño) ni cierra su
-- sesión: la app aplica la revocación al detectarla (mi_rol).
create or replace function public.salir_de_tienda()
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
  update public.miembros_tienda
  set activo = false
  where miembro_id = yo and activo;
end;
$$;

comment on function public.salir_de_tienda() is
  'El usuario que llama abandona su tienda: desactiva su propia membresía activa. Idempotente; sin efecto para el dueño.';

-- ---------------------------------------------------------------------------
-- 2. + 4. R6 P1 y R2 P4 — `sync_empujar_detalle` (el bucle real) y
--    `sync_empujar` como envoltura fina con el contrato de siempre.
--    El empleado solo sube las 6 tablas que escribe legítimamente
--    (ventas, lotes, fiados, empleados, dispositivos, avisos); el resto
--    se rechaza por fila con motivo, sin abortar el lote. El detalle
--    devuelve aceptadas + rechazadas con motivo; la envoltura devuelve
--    solo aceptadas, como la 0005. El orden por fila es: forma
--    ('fila-invalida', aborta como siempre), rol, contenido (0005).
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
  -- La membresía y el rol se resuelven una sola vez por llamada, no por
  -- fila (como en la 0003).
  tienda := public.tienda_de(yo);
  es_empleado := public.rol_en_tienda(yo) = 'empleado';
  if jsonb_typeof(filas) <> 'array' or jsonb_array_length(filas) > 5000 then
    raise exception 'lote-invalido';
  end if;
  for f in select jsonb_array_elements(filas) loop
    if f->>'tabla' is null or f->>'id' is null or f->>'dispositivo' is null or f->>'ts' is null then
      raise exception 'fila-invalida';
    end if;
    -- R6 P1: cerrojo por rol en la SUBIDA. El empleado solo sube lo que
    -- escribe legítimamente (ver la cabecera: ventas, lotes, fiados,
    -- empleados, dispositivos, avisos). Cualquier otra tabla se rechaza
    -- por fila, con motivo, y el resto del lote sigue. El jefe no tiene
    -- filtro. La lápida también se rechaza si es de una tabla que el
    -- empleado no escribe: nunca borra legítimamente un producto ni
    -- una fila de membresía.
    if es_empleado and not (f->>'tabla' = any (array[
      'ventas', 'lotes', 'fiados', 'empleados', 'dispositivos', 'avisos'
    ])) then
      motivo := 'tabla no permitida para el rol empleado';
      rechazadas := rechazadas || jsonb_build_object('tabla', f->>'tabla', 'id', f->>'id', 'motivo', motivo);
      raise notice 'sync: fila rechazada en empujar (tabla=%, id=%, motivo=%)', f->>'tabla', f->>'id', motivo;
      continue;
    end if;
    -- Marca ya guardada para esta fila (reconciliada = misma marca).
    ts_existente := null;
    select r.ts into ts_existente from public.sync_registros r
      where r.user_id = tienda and r.tabla = f->>'tabla' and r.registro_id = f->>'id';
    -- Validación de contenido (0005): la fila inválida se salta, el
    -- lote NO se aborta; ahora además queda en la lista de rechazadas
    -- (R2 P4) para que el cliente pueda saberlo cuando la consuma.
    motivo := public.validar_fila_contenido(f, ts_existente);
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
    -- Lo que pierde el LWW (una versión más nueva ya guardada) no es
    -- un rechazo: no entra en la lista, igual que antes no contaba
    -- como aceptada.
  end loop;
  return jsonb_build_object('aceptadas', aceptadas, 'rechazadas', rechazadas);
end;
$$;

comment on function public.sync_empujar_detalle(jsonb) is
  'Sube un lote como sync_empujar, pero devuelve {"aceptadas": n, "rechazadas": [{"tabla", "id", "motivo"}]}: cada fila saltada por rol (empleado) o por contenido (0005) con su motivo. El cliente aún no lo consume; sync_empujar sigue devolviendo solo el entero.';

-- Envoltura fina: MISMA firma y MISMO contrato que en la 0005. Los
-- errores de lote/forma ('sin-sesion', 'lote-invalido', 'fila-invalida')
-- se lanzan dentro de sync_empujar_detalle y llegan tal cual.
create or replace function public.sync_empujar(filas jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
begin
  return (public.sync_empujar_detalle(filas) ->> 'aceptadas')::integer;
end;
$$;

comment on function public.sync_empujar(jsonb) is
  'Sube un lote y devuelve aceptadas (contrato de la 0001/0005, sin cambios). Delega en sync_empujar_detalle; los rechazados con motivo están en esa función para cuando el cliente los consuma.';

-- ---------------------------------------------------------------------------
-- 3. R6 M1 — `sync_latido` solo para autenticados. Antes era ejecutable
--    por cualquiera, incluido anónimo (sin revocación en la 0001).
--    Solo devuelve now(), sin datos: el cambio es de superficie.
--    PRECONDICIÓN: el keep-alive de GitHub lo llama anónimo (ver la
--    cabecera): hay que autenticarlo ANTES de aplicar esta migración.
--    En el modelo, todo autenticado resuelve una tienda (tienda_de
--    devuelve su propio uid si no tiene membresía), así que la
--    validación dentro es "hay sesión"; un revocado sigue pudiendo
--    latir (su app cierra la sesión al revocarlo), pero el latido no
--    entrega datos.
-- ---------------------------------------------------------------------------

create or replace function public.sync_latido()
returns timestamptz
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'sin-sesion';
  end if;
  return now();
end;
$$;

comment on function public.sync_latido() is
  'Latido: devuelve now(). Solo para usuarios autenticados (desde la 0006; antes era público). Sin datos: solo dice que el servicio responde.';

-- ---------------------------------------------------------------------------
-- 4. Permisos: las funciones nuevas y `sync_latido` solo para
--    authenticated; nada para public ni anon. `sync_empujar` mantiene
--    su permiso (authenticated) y su contrato. Los resolutores
--    parametrizados (`tienda_de`, `rol_en_tienda`) siguen sin EXECUTE
--    para authenticated (0004): solo los llaman las funciones del
--    servidor. `salir_de_tienda` solo responde sobre quien llama (sin
--    parámetros: no puede tocar la membresía de nadie más).
-- ---------------------------------------------------------------------------

revoke all on function public.sync_latido() from public, anon;
revoke all on function public.sync_empujar_detalle(jsonb) from public, anon;
revoke all on function public.agregar_miembro(uuid) from public, anon;
revoke all on function public.revocar_miembro(uuid) from public, anon;
revoke all on function public.salir_de_tienda() from public, anon;
revoke all on function public.sync_empujar(jsonb) from public, anon;
grant execute on function public.sync_latido() to authenticated;
grant execute on function public.sync_empujar_detalle(jsonb) to authenticated;
grant execute on function public.agregar_miembro(uuid) to authenticated;
grant execute on function public.revocar_miembro(uuid) to authenticated;
grant execute on function public.salir_de_tienda() to authenticated;
grant execute on function public.sync_empujar(jsonb) to authenticated;

notify pgrst, 'reload schema';
