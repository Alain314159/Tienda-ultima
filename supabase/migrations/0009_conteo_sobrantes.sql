-- Migración 0009: conteo físico y sobrantes fuera de la ganancia
-- (frente 44, 2026-12-24).
--
-- QUÉ HACE
-- Reescribe `validar_fila_contenido` (0005) con dos cambios y nada más:
-- 1. Coherencia de `cierres`: los cierres nuevos llevan
--    `sobrantesEnGanancia=false` y `aporteAjustes`; su ganancia ya no
--    suma los sobrantes de inventario (la mercancía que apareció no
--    es ganancia hasta venderla) y resta `diferenciasCobro` (falta
--    confirmada, que el cliente ya restaba y esta fórmula no). Sin
--    esto el servidor rechazaba por fila todo cierre nuevo con
--    sobrantes o con falta de cobro. Los cierres anteriores, sin
--    esos campos, se comprueban con la fórmula de su época.
-- 2. La especificación tipa los campos nuevos del conteo en
--    `ajustes` (esperado, contado, aporteGanancia finitos) y
--    `aporteAjustes` en `cierres`. `conteoId` viaja como texto libre
--    igual que otros ids opcionales.
--
-- COMPATIBILIDAD
-- - App vieja contra servidor nuevo: sus cierres no traen los campos
--   nuevos y se validan como antes; todo igual.
-- - App nueva contra servidor viejo (sin esta migración): los
--   ajustes del conteo suben bien, pero un cierre nuevo con
--   sobrantes o falta de cobro se rechaza por fila y queda en
--   cuarentena visible en el cliente hasta aplicar esta migración.
--   Aplicarla ANTES de publicar la OTA del frente 44.
--
-- APLICACIÓN: por Management API con el conector custom.supabase,
-- como las anteriores. Idempotente (CREATE OR REPLACE). Verificación:
-- tests/migracion-0009.test.js (análisis estático + equivalencia de
-- la fórmula contra validarFilaRemota) y lectura posterior de la
-- función en el proyecto real.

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
  aporte_ajustes numeric;
  diferencias_cobro numeric;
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
    "ajustes": {"fechas": ["fecha"], "finitos": ["cantidad", "esperado", "contado", "aporteGanancia"], "noNeg": ["costoPerdida"]},
    "arqueos": {"fechas": ["fecha"], "noNeg": ["cajaSistema", "cajaFisica"], "finitos": ["faltanteSobrante"]},
    "movCaja": {"fechas": ["fecha"], "noNeg": ["monto"]},
    "cierres": {"fechas": ["fechaCierre", "periodoInicio", "periodoFin", "fecha"], "noNeg": ["totalVentas", "cogs", "gastos", "mermas", "numVentas", "ventas", "compras", "gananciaBruta", "valorInventario", "cajaFinal"], "finitos": ["ganancia", "aporteAjustes"]},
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
    -- Frente 44: los cierres nuevos llevan sobrantesEnGanancia=false
    -- y aporteAjustes (mermas en negativo, sobrantes 0, compensatorios
    -- con su aporte): su ganancia NO suma los sobrantes de inventario
    -- (no son ganancia hasta venderlos) y resta las diferencias de
    -- cobro. Los cierres anteriores, sin esos campos, se comprueban
    -- con la fórmula de su época.
    sobrantes := case when datos -> 'sobrantesEnGanancia' = 'false'::jsonb then 0
                      else coalesce(public.sync_numero(datos -> 'sobrantes'), 0) end;
    aporte_ajustes := public.sync_numero(datos -> 'aporteAjustes');
    diferencias_cobro := coalesce(public.sync_numero(datos -> 'diferenciasCobro'), 0);
    ajustes_arqueo := coalesce(public.sync_numero(datos -> 'ajustesArqueo'), 0);
    if bruta is not null and gastos_n is not null and mermas is not null and ganancia_c is not null
      and abs(ganancia_c - (bruta - gastos_n
        + coalesce(aporte_ajustes, -mermas + sobrantes)
        + ajustes_arqueo - diferencias_cobro)) > 0.01 then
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
