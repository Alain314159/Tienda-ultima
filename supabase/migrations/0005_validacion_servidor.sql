-- Migración 0005: validación de contenido en el servidor (Lote A12, pendiente 3b).
--
-- Fecha: 2026-12-07. Base: 0003_miembros_tienda.sql (`sync_empujar` /
-- `sync_tirar`, membresía, CHECK de 21 tablas) y 0004_tiempo_real.sql
-- (política SELECT por tienda, publicación `supabase_realtime`).
-- Plan: PLAN-LOTES.md Lote A12; plan-backend-supabase.md paso 9
-- (pendiente 3b); diseño §5.1–§5.2.
--
-- QUÉ HACE
-- 1. `validar_fila_contenido(fila, ts_existente)`: espejo en PL/pgSQL de
--    `validarFilaRemota` (`src/sync/validacionRemota.ts`), con las MISMAS
--    reglas y los MISMOS motivos: tabla sincronizable, id, marca temporal
--    (no negativa; no futura: 5 min para filas nuevas, 24 h para filas
--    reconciliadas —la que ya está guardada con esa misma marca—),
--    dispositivo, lápida, datos objeto, id dentro de los datos, campos
--    por tabla (fechas 2000–2100, montos finitos y >= 0 donde aplica,
--    porcentajes 0–100, nombre obligatorio) y coherencia entre campos
--    (lotes, ventas, compras, cierres, arqueos, turnos, distribuciones,
--    fiados). Cada check solo se aplica cuando la fila trae todos los
--    campos que necesita: una fila vieja sin un campo opcional no se
--    rechaza por no poder comprobarse. Devuelve el motivo o NULL si es
--    válida. Es pura (no toca ninguna tabla): la marca existente se la
--    pasa `sync_empujar` como parámetro.
-- 2. `sync_empujar` (reescrito, MISMA firma `sync_empujar(filas jsonb)
--    returns integer`): valida cada fila con (1) ANTES de insertarla. Una
--    fila con contenido inválido se SALTA (no se inserta), se cuenta y
--    se deja rastro con `raise notice` (queda en el registro de
--    Postgres); el resto del lote sigue. La firma, los errores de lote
--    ('sin-sesion', 'lote-invalido', 'fila-invalida' por forma) y la
--    resolución de tienda por membresía NO cambian: la app no se toca.
-- 3. Funciones auxiliares puras (`sync_numero`, `sync_fecha_ms`,
--    `sync_fecha_en_rango`, `sync_es_numero`, `sync_es_no_negativo`,
--    `sync_es_porcentaje`, `sync_es_verdadero`): el espejo de los
--    ayudantes de `validacionRemota.ts` (`num`, `fechaMs`,
--    `fechaEnRango`, `esNumero`, `esNoNegativo`, `esPorcentaje`) y de
--    la veracidad de JS (para `anulado`/`borrado`).
--
-- POR QUÉ SALTAR Y NO ABORTAR (decisión de diseño, no accidente)
-- Hoy `sync_empujar` aborta el lote entero con 'fila-invalida' si UNA
-- fila viene sin tabla/id/dispositivo/marca (eso NO cambia: es forma,
-- no contenido, y el cliente nunca produce una fila así). Pero abortar
-- por CONTENIDO dejaría la sync atascada: el teléfono reintentaría el
-- mismo lote para siempre, porque no tiene camino para descartar una
-- fila que el servidor rechaza (el cursor solo avanza al completar el
-- push). Un solo total con redondeo distinto en una versión vieja de
-- la app bloquearía TODA la sync de ese teléfono. Por eso el contenido
-- inválido se salta por fila, como ya hace el cliente al recibir
-- (filas inválidas a `descartes`, motivo 'remoto-invalido'): el dato
-- malo se pierde en la nube, pero la sync sigue y el resto llega.
-- El teléfono conserva su copia local; si el dato era legítimo y el
-- check es el que está mal, se corrige el check, no la sync.
--
-- DIVERGENCIAS CONOCIDAS CON EL CLIENTE (a propósito, todas hacia el
-- lado seguro: el servidor NUNCA rechaza lo que el cliente acepta)
-- - JSON no puede llevar Infinito/NaN: un número así no llega al
--   servidor (el parseo del JSONB lo impide antes de llamar). Los
--   textos numéricos 'Infinity'/'NaN' sí llegan y se rechazan como el
--   cliente (no finitos).
-- - Textos numéricos con exponente ('1e3'): el cliente los acepta
--   (Number('1e3') = 1000). El servidor también (el cast a numeric los
--   acepta); un exponente desbordado ('1e9999') se trata como "no se
--   puede comprobar" y el check se salta, como un campo ausente.
-- - Booleanos donde va un número: el cliente los lee como 1/0
--   (Number(true) = 1). El servidor hace lo mismo.
-- - Fechas: se evalúan en UTC (el servidor Supabase corre en UTC, y
--   el script de verificación local fija `SET timezone = 'UTC'`).
--   Una fecha escrita como texto sin zona horaria se lee en UTC, como
--   hace `new Date()` en el cliente.
-- - `borrado`/`anulado` con valores raros (texto 'false', objeto):
--   el servidor usa veracidad de JS (todo es verdadero salvo false,
--   0, '' y null). La 0003 usaba un cast a boolean que ABORTABA el
--   lote con un objeto; ahora no aborta. El cliente ya usaba
--   veracidad, así que esto ALINEA servidor y cliente.
-- - La marca temporal tiene que ser un entero (la columna es bigint):
--   una marca con decimales se salta; la 0003 abortaba el lote entero
--   al castear (el cliente acepta decimales, pero no puede guardarse).
--
-- QUÉ NO HACE (a propósito)
-- - NO cambia `sync_tirar`, `miembros_tienda`, `agregar_miembro`,
--   `revocar_miembro`, `tienda_de`, `rol_en_tienda`, `mi_tienda`,
--   `mi_rol`, la política SELECT ni la publicación Realtime: la 0003
--   y la 0004 quedan intactas. Tampoco toca el CHECK de tablas (la
--   validación lo replica: una tabla que no viaja se salta antes de
--   llegar al CHECK, así que el CHECK ya no puede abortar un lote).
-- - NO abre escritura directa ni lectura nueva: no hay políticas
--   nuevas ni GRANTs sobre tablas. Las funciones nuevas se revocan a
--   `public` y `anon` y NO se conceden a `authenticated`: solo las
--   llama `sync_empujar` (SECURITY DEFINER, corre como el dueño).
-- - NO cambia el contrato RPC: `sync_empujar` sigue devolviendo un
--   entero (aceptadas). La app vieja y la nueva siguen funcionando
--   igual contra el servidor viejo y el nuevo (el cliente ignora el
--   valor devuelto: cuenta los enviados, no los aceptados).
-- - NO comprueba que los ítems de una venta referencien un producto
--   que exista (igual que el cliente): una venta puede llegar ANTES
--   que la fila de su producto.
--
-- VERIFICACIÓN
-- - Local (sin tocar el proyecto real): `tests/validacion-servidor.test.js`
--   (análisis estático del SQL + simulación en JS de la regla + batería
--   de equivalencia contra `validarFilaRemota`: mismo veredicto y mismo
--   motivo en cada caso) y `tests/validacion-servidor-verificacion-local.sql`
--   (ejecuta las migraciones 0001–0005 en un Postgres local vacío, con
--   el andamio `auth` falso de la 0003; hace falta `psql`).
-- - Real (contra el proyecto, usuarios de prueba que se borran):
--   `tests/validacion-servidor-verificacion-real.mjs` (requiere
--   CONFIRM_REAL_PROJECT=1): empuja filas válidas e inválidas y
--   comprueba aceptadas/rechazadas, y RE-EJECUTA los 5 casos de
--   aislamiento de la 0004 (aislamiento por tienda, revocación
--   instantánea, 403 directo, Realtime por tienda) para probar que la
--   0005 no rompió la 0003 ni la 0004.
--
-- APLICACIÓN: NO APLICADA. Escribir la migración es todo el trabajo de
-- este lote (Lote A12): NO se aplica sin autorización explícita de
-- Alain, como la 0003 y la 0004. Aplicar por Management API con el
-- conector custom.supabase (POST /v1/projects/{ref}/database/query).
-- Se puede ejecutar varias veces sin romper nada (CREATE OR REPLACE).
-- Hasta que se aplique, el servidor sigue sin validar el contenido
-- (ver docs/SINCRONIZACION.md «Filas remotas inválidas»).

-- ---------------------------------------------------------------------------
-- 0. Auxiliares puros (espejo de validacionRemota.ts). Sin acceso a
--    tablas: no necesitan SECURITY DEFINER. Se revocan a public/anon y
--    no se conceden a authenticated: solo las llama sync_empujar.
--    Regla común (igual que el cliente): un campo AUSENTE, null o ''
--    no se puede comprobar y NO se rechaza; un campo PRESENTE pero no
--    numérico / no fecha SÍ se rechaza.
-- ---------------------------------------------------------------------------

-- Número de un valor JSON, o NULL si no se puede comprobar (ausente,
-- null, '', texto no numérico, array/objeto). Espejo de `num()`:
-- Number(true) = 1, Number(false) = 0; un texto con exponente
-- desbordado ('1e9999') o no finito ('Infinity'/'NaN') da NULL.
create or replace function public.sync_numero(v jsonb)
returns numeric
language plpgsql
immutable
set search_path = public
as $$
declare
  t text;
  n numeric;
begin
  if v is null or v = 'null'::jsonb then return null; end if;
  if jsonb_typeof(v) = 'number' then return (v #>> '{}')::numeric; end if;
  if jsonb_typeof(v) = 'string' then
    t := v #>> '{}';
    if t = '' then return null; end if;
    begin
      n := t::numeric;
    exception when others then
      return null;
    end;
    if n <> 'Infinity'::numeric and n <> '-Infinity'::numeric and n = n then
      return n;
    end if;
    return null;
  end if;
  if jsonb_typeof(v) = 'boolean' then
    return case when (v #>> '{}')::boolean then 1 else 0 end;
  end if;
  return null;
end;
$$;

-- Milisegundos de una fecha JSON, o NULL si no se puede comprobar.
-- Espejo de `fechaMs()`: texto ISO o número de ms; booleano true = 1 ms.
create or replace function public.sync_fecha_ms(v jsonb)
returns bigint
language plpgsql
immutable
set search_path = public
as $$
declare
  t text;
  n numeric;
begin
  if v is null or v = 'null'::jsonb then return null; end if;
  if jsonb_typeof(v) = 'number' then
    n := (v #>> '{}')::numeric;
    return trunc(n)::bigint;
  end if;
  if jsonb_typeof(v) = 'string' then
    t := v #>> '{}';
    if t = '' then return null; end if;
    begin
      return trunc(extract(epoch from (t::timestamptz)) * 1000)::bigint;
    exception when others then
      return null;
    end;
  end if;
  if jsonb_typeof(v) = 'boolean' then
    return case when (v #>> '{}')::boolean then 1 else 0 end;
  end if;
  return null;
end;
$$;

-- Fecha en rango 2000–2100 (evaluada en UTC). Espejo de `fechaEnRango()`.
create or replace function public.sync_fecha_en_rango(v jsonb)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  t text;
  n numeric;
  anio integer;
begin
  if v is null or v = 'null'::jsonb then return true; end if;
  if jsonb_typeof(v) = 'string' then
    t := v #>> '{}';
    if t = '' then return true; end if;
    begin
      anio := extract(year from ((t::timestamptz) at time zone 'UTC'));
      return anio >= 2000 and anio <= 2100;
    exception when others then
      return false;
    end;
  end if;
  if jsonb_typeof(v) = 'number' then
    begin
      n := (v #>> '{}')::numeric;
      anio := extract(year from (to_timestamp(trunc(n) / 1000) at time zone 'UTC'));
      return anio >= 2000 and anio <= 2100;
    exception when others then
      return false;
    end;
  end if;
  if jsonb_typeof(v) = 'boolean' then return false; end if; -- new Date(true) = 1970
  return false; -- array/objeto: new Date() inválido
end;
$$;

-- Número finito. Espejo de `esNumero()`.
create or replace function public.sync_es_numero(v jsonb)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
begin
  if v is null or v = 'null'::jsonb then return true; end if;
  if jsonb_typeof(v) = 'string' and (v #>> '{}') = '' then return true; end if;
  -- Booleano y número JSON: siempre finitos (Number(true) = 1).
  if jsonb_typeof(v) in ('boolean', 'number') then return true; end if;
  -- Texto: tiene que castear a un número finito.
  return public.sync_numero(v) is not null;
end;
$$;

-- Número finito y >= 0. Espejo de `esNoNegativo()`.
create or replace function public.sync_es_no_negativo(v jsonb)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  n numeric;
begin
  if v is null or v = 'null'::jsonb then return true; end if;
  if jsonb_typeof(v) = 'string' and (v #>> '{}') = '' then return true; end if;
  if jsonb_typeof(v) = 'boolean' then return true; end if; -- 1 y 0 son >= 0
  if jsonb_typeof(v) = 'number' then return (v #>> '{}')::numeric >= 0; end if;
  if jsonb_typeof(v) = 'string' then
    n := public.sync_numero(v);
    if n is null then return false; end if; -- texto no numérico: se rechaza
    return n >= 0;
  end if;
  return false; -- array/objeto donde va un número: Number() = NaN
end;
$$;

-- Porcentaje 0–100. Espejo de `esPorcentaje()`.
create or replace function public.sync_es_porcentaje(v jsonb)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  n numeric;
begin
  if v is null or v = 'null'::jsonb then return true; end if;
  if jsonb_typeof(v) = 'string' and (v #>> '{}') = '' then return true; end if;
  if jsonb_typeof(v) = 'boolean' then
    return case when (v #>> '{}')::boolean then 1 else 0 end between 0 and 100;
  end if;
  if jsonb_typeof(v) = 'number' then
    return (v #>> '{}')::numeric between 0 and 100;
  end if;
  if jsonb_typeof(v) = 'string' then
    n := public.sync_numero(v);
    if n is null then return false; end if;
    return n between 0 and 100;
  end if;
  return false;
end;
$$;

-- Veracidad de JS: todo es verdadero salvo false, 0, '' y null.
-- Para `anulado`/`borrado`, donde el cliente usa `if (valor)`.
create or replace function public.sync_es_verdadero(v jsonb)
returns boolean
language sql
immutable
set search_path = public
as $$
  select not (
    v is null
    or v = 'null'::jsonb
    or v = 'false'::jsonb
    or v = '0'::jsonb
    or v = '""'::jsonb
  )
$$;

-- ---------------------------------------------------------------------------
-- 1. Validador de contenido por fila (espejo de validarFilaRemota).
--    Devuelve el motivo o NULL si es válida. Puro: no toca tablas; la
--    marca ya guardada se la pasa sync_empujar (reconciliada = misma
--    marca que la guardada: tolerancia 24 h; nueva: 5 min). El orden de
--    los checks es el mismo que en el cliente, para que el motivo que
--    devuelve sea el mismo ante una fila con varios problemas.
-- ---------------------------------------------------------------------------

create or replace function public.validar_fila_contenido(f jsonb, ts_existente bigint)
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  tabla text := f ->> 'tabla';
  id text := f ->> 'id';
  ts_txt text := f ->> 'ts';
  ts bigint;
  dispositivo jsonb := f -> 'dispositivo';
  es_borrado boolean := public.sync_es_verdadero(f -> 'borrado');
  datos jsonb := f -> 'datos';
  futuro_max_ms bigint;
  espec jsonb;
  espec_tabla jsonb;
  campo text;
  total numeric;
  ganancia numeric;
  suma numeric;
  n_activos integer;
  n_sin_valorar integer;
  cantidad numeric;
  costo numeric;
  inicial numeric;
  vendida numeric;
  ventas_n numeric;
  cogs numeric;
  bruta numeric;
  gastos_n numeric;
  mermas numeric;
  ganancia_c numeric;
  sobrantes numeric;
  ajustes_arqueo numeric;
  inicio_ms bigint;
  fin_ms bigint;
  contado numeric;
  esperado numeric;
  diferencia numeric;
  apertura_ms bigint;
  cierre_ms bigint;
  monto numeric;
  monto_total numeric;
  porcentaje numeric;
  fisica numeric;
  suma_billetes numeric := 0;
  denom numeric;
  conteo numeric;
  abonado numeric;
  saldo numeric;
  suma_abonos numeric := 0;
  clave text;
  valor jsonb;
begin
  -- La especificación por tabla: el mismo ESPEC_TABLAS de
  -- validacionRemota.ts (fechas, noNeg, finitos, porcentajes, nombre).
  espec := '{
    "productos": {"fechas": ["fechaCreacion"], "noNeg": ["precio", "stockMinimo", "stockMin"], "nombre": true},
    "lotes": {"fechas": ["fecha"], "noNeg": ["cantidadInicial", "cantidadVendida", "costo"]},
    "ventas": {"fechas": ["fecha", "fechaAnulacion"], "noNeg": ["total"], "finitos": ["ganancia"]},
    "compras": {"fechas": ["fecha", "fechaAnulacion"], "noNeg": ["cantidad", "costo", "total"]},
    "ajustes": {"fechas": ["fecha"], "finitos": ["cantidad"], "noNeg": ["costoPerdida"]},
    "arqueos": {"fechas": ["fecha"], "noNeg": ["cajaSistema", "cajaFisica"], "finitos": ["faltanteSobrante"]},
    "movCaja": {"fechas": ["fecha"], "noNeg": ["monto"]},
    "cierres": {"fechas": ["fechaCierre", "periodoInicio", "periodoFin", "fecha"], "noNeg": ["totalVentas", "cogs", "gastos", "mermas", "numVentas", "ventas", "compras", "gananciaBruta", "valorInventario", "cajaFinal"], "finitos": ["ganancia"]},
    "capital": {"fechas": ["fecha"], "noNeg": ["monto"]},
    "retiros": {"fechas": ["fecha"], "noNeg": ["monto"]},
    "socios": {"fechas": ["fecha"], "noNeg": ["aporte"], "porcentajes": ["porcentaje"], "nombre": true},
    "distribuciones": {"fechas": ["fecha"], "noNeg": ["monto", "montoTotal"], "porcentajes": ["porcentaje"]},
    "gastos": {"fechas": ["fecha"], "noNeg": ["monto"]},
    "pasivos": {"fechas": ["fecha", "vencimiento"], "noNeg": ["monto"]},
    "auditorias": {"fechas": ["fechaInicio", "fecha"]},
    "fiados": {"fechas": ["fechaVenta", "fechaVencimiento"], "noNeg": ["total", "abonado", "saldoPendiente"]},
    "turnos": {"fechas": ["fechaApertura", "fechaCierre"], "noNeg": ["efectivoInicial", "ventas", "numVentas", "efectivoEsperado", "efectivoContado"], "finitos": ["diferencia"]},
    "empleados": {"fechas": ["fechaRevocacion", "caducidadCredencial"], "nombre": true},
    "dispositivos": {"fechas": ["ultimaVezVisto"], "nombre": true},
    "miembros": {"fechas": ["fechaAlta"]},
    "avisos": {"fechas": ["fecha", "leidoEn"]}
  }'::jsonb;

  -- Tabla sincronizable (la misma lista del CHECK de sync_registros, 0003).
  -- El id y la tabla tienen que ser texto JSON, como exige el cliente
  -- (un id numérico no es el mismo id que su texto).
  if tabla is null or jsonb_typeof(f -> 'tabla') <> 'string' or not (espec ? tabla) then return 'tabla no sincronizable'; end if;
  if id is null or jsonb_typeof(f -> 'id') <> 'string' or id = '' then return 'id inválido'; end if;
  -- Marca temporal: tiene que ser un entero >= 0 (el cast no puede
  -- fallar: el texto se comprueba con regex antes).
  if ts_txt is null or ts_txt !~ '^-?[0-9]+$' then return 'marca temporal inválida'; end if;
  ts := ts_txt::bigint;
  if ts < 0 then return 'marca temporal inválida'; end if;
  -- Futuro: 24 h si la fila ya está guardada con esa misma marca
  -- (reconciliada), 5 min si es nueva. Igual que el cliente (W-P3).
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
  -- La lápida solo necesita tabla, id y marca válidos.
  if es_borrado then return null; end if;
  if datos is null or datos = 'null'::jsonb or jsonb_typeof(datos) <> 'object' then return 'datos inválidos'; end if;
  if datos ? 'id' and (jsonb_typeof(datos -> 'id') <> 'string' or (datos ->> 'id') <> id) then return 'id incoherente con la fila'; end if;
  espec_tabla := espec -> tabla;
  if espec_tabla is null then return 'tabla sin especificación de validación'; end if;

  -- Ítems de venta (antes que el resto de campos, como el cliente).
  if tabla = 'ventas' then
    if datos -> 'items' is null or jsonb_typeof(datos -> 'items') <> 'array' then return 'items no es un array'; end if;
    for valor in select jsonb_array_elements(datos -> 'items') loop
      if valor is null or jsonb_typeof(valor) <> 'object' then return 'ítem de venta inválido'; end if;
      if not public.sync_es_no_negativo(valor -> 'precio')
        or not public.sync_es_no_negativo(valor -> 'cantidad')
        or not public.sync_es_no_negativo(valor -> 'costo') then
        return 'ítem de venta con precio/cantidad/costo negativos o no finitos';
      end if;
      if jsonb_typeof(valor -> 'nombre') <> 'string' or btrim(valor ->> 'nombre') = '' then
        return 'ítem de venta sin nombre';
      end if;
    end loop;
  end if;

  -- Nombre obligatorio (si la tabla lo tiene y el campo viene).
  if coalesce((espec_tabla ->> 'nombre')::boolean, false)
    and datos ? 'nombre'
    and (jsonb_typeof(datos -> 'nombre') <> 'string' or btrim(datos ->> 'nombre') = '') then
    return 'nombre vacío';
  end if;

  -- Campos por tabla (fechas, noNeg, finitos, porcentajes).
  for campo in select jsonb_array_elements_text(coalesce(espec_tabla -> 'fechas', '[]'::jsonb)) loop
    if not public.sync_fecha_en_rango(datos -> campo) then
      return format('fecha inválida en "%s"', campo);
    end if;
  end loop;
  for campo in select jsonb_array_elements_text(coalesce(espec_tabla -> 'noNeg', '[]'::jsonb)) loop
    if not public.sync_es_no_negativo(datos -> campo) then
      return format('monto inválido en "%s": negativo o valores no finitos', campo);
    end if;
  end loop;
  for campo in select jsonb_array_elements_text(coalesce(espec_tabla -> 'finitos', '[]'::jsonb)) loop
    if not public.sync_es_numero(datos -> campo) then
      return format('número no finito en "%s"', campo);
    end if;
  end loop;
  for campo in select jsonb_array_elements_text(coalesce(espec_tabla -> 'porcentajes', '[]'::jsonb)) loop
    if not public.sync_es_porcentaje(datos -> campo) then
      return format('porcentaje inválido en "%s"', campo);
    end if;
  end loop;

  -- Coherencia entre campos (P1-B): solo cuando TODOS los campos que
  -- necesita están presentes y son numéricos. Igual que el cliente.
  if tabla = 'lotes' then
    inicial := public.sync_numero(datos -> 'cantidadInicial');
    vendida := public.sync_numero(datos -> 'cantidadVendida');
    if inicial is not null and vendida is not null and vendida > inicial + 0.000001 then
      return 'cantidad vendida mayor que la inicial';
    end if;
  end if;

  if tabla = 'ventas' then
    -- Total: solo se comprueba si TODOS los ítems activos traen
    -- precio y cantidad numéricos (el cliente devuelve null si
    -- alguno no se puede valorar). La tolerancia (0,01 + 0,001 por
    -- ítem) cubre el redondeo a 4 decimales de `m()`.
    select
      count(*) filter (where public.sync_numero(it -> 'precio') is null or public.sync_numero(it -> 'cantidad') is null),
      count(*),
      coalesce(sum(public.sync_numero(it -> 'precio') * public.sync_numero(it -> 'cantidad')), 0)
    into n_sin_valorar, n_activos, suma
    from jsonb_array_elements(datos -> 'items') as it
    where not public.sync_es_verdadero(it -> 'anulado');
    total := public.sync_numero(datos -> 'total');
    if total is not null and n_sin_valorar = 0 and abs(total - suma) > 0.01 + 0.001 * n_activos then
      return 'total incoherente con los ítems';
    end if;
    -- Ganancia: igual, con su propio conteo (todos los ítems activos
    -- tienen que traer ganancia numérica para poder comprobarse).
    ganancia := public.sync_numero(datos -> 'ganancia');
    if ganancia is not null then
      select
        count(*) filter (where public.sync_numero(it -> 'ganancia') is null),
        coalesce(sum(public.sync_numero(it -> 'ganancia')), 0)
      into n_sin_valorar, suma
      from jsonb_array_elements(datos -> 'items') as it
      where not public.sync_es_verdadero(it -> 'anulado');
      if n_sin_valorar = 0 and abs(ganancia - suma) > 0.01 + 0.001 * n_activos then
        return 'ganancia incoherente con los ítems';
      end if;
    end if;
  end if;

  if tabla = 'compras' then
    total := public.sync_numero(datos -> 'total');
    cantidad := public.sync_numero(datos -> 'cantidad');
    costo := public.sync_numero(datos -> 'costo');
    if total is not null and cantidad is not null and costo is not null
      and abs(total - cantidad * costo) > 0.01 then
      return 'total incoherente con cantidad y costo';
    end if;
  end if;

  if tabla = 'cierres' then
    ventas_n := coalesce(public.sync_numero(datos -> 'ventas'), public.sync_numero(datos -> 'totalVentas'));
    cogs := public.sync_numero(datos -> 'cogs');
    bruta := public.sync_numero(datos -> 'gananciaBruta');
    if ventas_n is not null and cogs is not null and bruta is not null
      and abs(bruta - (ventas_n - cogs)) > 0.01 then
      return 'ganancia bruta incoherente con ventas y cogs';
    end if;
    gastos_n := public.sync_numero(datos -> 'gastos');
    mermas := public.sync_numero(datos -> 'mermas');
    ganancia_c := public.sync_numero(datos -> 'ganancia');
    sobrantes := coalesce(public.sync_numero(datos -> 'sobrantes'), 0);
    ajustes_arqueo := coalesce(public.sync_numero(datos -> 'ajustesArqueo'), 0);
    if bruta is not null and gastos_n is not null and mermas is not null and ganancia_c is not null
      and abs(ganancia_c - (bruta - gastos_n - mermas + sobrantes + ajustes_arqueo)) > 0.01 then
      return 'ganancia incoherente con bruta, gastos y mermas';
    end if;
    inicio_ms := public.sync_fecha_ms(datos -> 'periodoInicio');
    fin_ms := public.sync_fecha_ms(datos -> 'periodoFin');
    if inicio_ms is not null and fin_ms is not null and fin_ms < inicio_ms then
      return 'periodoFin anterior a periodoInicio';
    end if;
  end if;

  if tabla = 'arqueos' then
    if datos ? 'billetes' and (datos -> 'billetes') is not null and (datos -> 'billetes') <> 'null'::jsonb then
      if jsonb_typeof(datos -> 'billetes') <> 'object' then return 'billetes inválidos en arqueo'; end if;
      suma_billetes := 0;
      for clave, valor in select * from jsonb_each(datos -> 'billetes') loop
        begin
          denom := clave::numeric;
        exception when others then
          return 'conteo de billetes inválido en arqueo';
        end;
        if denom is null or denom <= 0 or denom = 'Infinity'::numeric or denom = '-Infinity'::numeric or denom <> denom then
          return 'conteo de billetes inválido en arqueo';
        end if;
        conteo := public.sync_numero(valor);
        if conteo is null or conteo < 0 then return 'conteo de billetes inválido en arqueo'; end if;
        suma_billetes := suma_billetes + denom * conteo;
      end loop;
      fisica := public.sync_numero(datos -> 'cajaFisica');
      if fisica is not null and abs(suma_billetes - fisica) > 0.01 then
        return 'conteo de billetes incoherente con cajaFisica';
      end if;
    end if;
  end if;

  if tabla = 'turnos' then
    contado := public.sync_numero(datos -> 'efectivoContado');
    esperado := public.sync_numero(datos -> 'efectivoEsperado');
    diferencia := public.sync_numero(datos -> 'diferencia');
    if contado is not null and esperado is not null and diferencia is not null
      and abs(diferencia - (contado - esperado)) > 0.01 then
      return 'diferencia incoherente con contado y esperado';
    end if;
    apertura_ms := public.sync_fecha_ms(datos -> 'fechaApertura');
    cierre_ms := public.sync_fecha_ms(datos -> 'fechaCierre');
    if apertura_ms is not null and cierre_ms is not null and cierre_ms < apertura_ms then
      return 'fechaCierre anterior a fechaApertura';
    end if;
  end if;

  if tabla = 'distribuciones' then
    monto := public.sync_numero(datos -> 'monto');
    monto_total := public.sync_numero(datos -> 'montoTotal');
    porcentaje := public.sync_numero(datos -> 'porcentaje');
    if monto is not null and monto_total is not null and porcentaje is not null
      and abs(monto - (monto_total * porcentaje) / 100) > 0.01 then
      return 'monto incoherente con montoTotal y porcentaje';
    end if;
    if jsonb_typeof(datos -> 'detalles') = 'array' then
      for valor in select jsonb_array_elements(datos -> 'detalles') loop
        if valor is null or jsonb_typeof(valor) <> 'object' then return 'detalle de distribución inválido'; end if;
        if not public.sync_es_no_negativo(valor -> 'monto')
          or not public.sync_es_porcentaje(valor -> 'porcentaje') then
          return 'detalle de distribución inválido';
        end if;
      end loop;
    end if;
  end if;

  if tabla = 'fiados' then
    if datos -> 'cliente' is null or (datos -> 'cliente') = 'null'::jsonb
      or jsonb_typeof(datos -> 'cliente') <> 'string' or btrim(datos ->> 'cliente') = '' then
      return 'cliente vacío';
    end if;
    total := public.sync_numero(datos -> 'total');
    abonado := public.sync_numero(datos -> 'abonado');
    saldo := public.sync_numero(datos -> 'saldoPendiente');
    if total is not null and abonado is not null and abonado > total + 0.01 then
      return 'abonado mayor que el total';
    end if;
    if total is not null and abonado is not null and saldo is not null
      and abs(saldo - (total - abonado)) > 0.01 then
      return 'saldo pendiente incoherente con total y abonado';
    end if;
    if jsonb_typeof(datos -> 'abonos') = 'array' then
      suma_abonos := 0;
      for valor in select jsonb_array_elements(datos -> 'abonos') loop
        if valor is null or jsonb_typeof(valor) <> 'object' then return 'abono de fiado inválido'; end if;
        if not public.sync_es_no_negativo(valor -> 'monto') then return 'abono de fiado con monto inválido'; end if;
        if not public.sync_fecha_en_rango(valor -> 'fecha') then return 'abono de fiado con fecha inválida'; end if;
        conteo := public.sync_numero(valor -> 'monto');
        if conteo is not null then suma_abonos := suma_abonos + conteo; end if;
      end loop;
      if abonado is not null and abs(suma_abonos - abonado) > 0.01 then
        return 'suma de abonos incoherente con abonado';
      end if;
    end if;
  end if;

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. sync_empujar con validación de contenido (reescrito, misma firma).
--    Solo cambia el cuerpo del bucle: antes del insert, la fila pasa
--    por validar_fila_contenido; si es inválida se salta (con aviso en
--    el registro de Postgres) y el resto del lote sigue. El resto es
--    idéntico a la 0003: membresía una sola vez, lote <= 5000, forma
--    con 'fila-invalida', upsert con LWW (ts, dispositivo), devuelve
--    aceptadas. `borrado` usa veracidad de JS (no el cast a boolean
--    de la 0003, que abortaba el lote con un objeto): alinea servidor
--    y cliente, sin cambiar el resultado para booleanos.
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
  motivo text;
  ts_existente bigint;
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
    -- Marca ya guardada para esta fila (reconciliada = misma marca).
    ts_existente := null;
    select r.ts into ts_existente from public.sync_registros r
      where r.user_id = tienda and r.tabla = f->>'tabla' and r.registro_id = f->>'id';
    -- Validación de contenido (0005): la fila inválida se salta, el
    -- lote NO se aborta (ver la cabecera: abortar atascaría la sync).
    motivo := public.validar_fila_contenido(f, ts_existente);
    if motivo is not null then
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
  return aceptadas;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Permisos: las funciones nuevas NO son un RPC nuevo. Solo las llama
--    sync_empujar (SECURITY DEFINER, corre como el dueño). Se revocan a
--    public y anon y no se conceden a authenticated.
-- ---------------------------------------------------------------------------

revoke all on function public.sync_numero(jsonb) from public, anon;
revoke all on function public.sync_fecha_ms(jsonb) from public, anon;
revoke all on function public.sync_fecha_en_rango(jsonb) from public, anon;
revoke all on function public.sync_es_numero(jsonb) from public, anon;
revoke all on function public.sync_es_no_negativo(jsonb) from public, anon;
revoke all on function public.sync_es_porcentaje(jsonb) from public, anon;
revoke all on function public.sync_es_verdadero(jsonb) from public, anon;
revoke all on function public.validar_fila_contenido(jsonb, bigint) from public, anon;

notify pgrst, 'reload schema';
