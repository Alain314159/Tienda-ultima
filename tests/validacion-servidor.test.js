/**
 * Migración 0005: validación de contenido en el servidor (Lote A12, pendiente 3b).
 *
 * Qué verifica este archivo (sin tocar el proyecto real de Supabase):
 *  A. Análisis estático del SQL de `supabase/migrations/0005_validacion_servidor.sql`:
 *     `sync_empujar` mantiene firma, errores de lote y resolución de tienda;
 *     la validación de contenido corre por fila ANTES del insert y SALTA
 *     (no aborta el lote); la especificación por tabla cubre las 21 tablas
 *     sincronizables y coincide con el CHECK de la 0003; los motivos y las
 *     tolerancias son los de `validarFilaRemota`; no se abre ningún acceso
 *     nuevo (ni políticas, ni GRANTs, ni redefiniciones de la 0003/0004).
 *  B. Simulación en JS ("validador del servidor") que replica la regla del
 *     SQL fila por fila (ayudantes, especificación extraída DEL SQL,
 *     coherencia) y batería de equivalencia contra `validarFilaRemota`
 *     (el cliente): mismo veredicto y mismo motivo en cada caso. La
 *     especificación la lee el test del propio SQL, así que si el SQL
 *     olvida un campo, la simulación acepta lo que el cliente rechaza y
 *     la batería falla.
 *  C. Coherencia con la 0003/0004: la 0005 solo reescribe `sync_empujar`;
 *     el resto del servidor queda intacto.
 *  D. Existen los scripts de verificación (local con `psql` y real con
 *     `CONFIRM_REAL_PROJECT=1`) para ejecutar el SQL de verdad.
 *
 * HONESTIDAD: A verifica el TEXTO del SQL; B verifica la LÓGICA tal como
 * está replicada en JS (la simulación se escribió siguiendo el SQL, no
 * ejecutándolo). Ninguno ejecuta el SQL en Postgres. La ejecución real
 * está en `tests/validacion-servidor-verificacion-local.sql` (Postgres
 * local vacío, andamio `auth` falso como en la 0003) y en
 * `tests/validacion-servidor-verificacion-real.mjs` (proyecto real,
 * DESPUÉS de aplicar la 0005 con autorización). Lo que NO se puede
 * verificar sin Postgres: la sintaxis PL/pgSQL al ejecutarse, el
 * comportamiento de `raise notice` y el plan de ejecución.
 *
 * REGLA DE LA BATERÍA: todos los casos son representables en JSONB
 * (JSON.stringify los devuelve idénticos). Un número Infinito/NaN como
 * valor JS no viaja por JSONB (el parseo lo impide antes de llamar);
 * esos casos se prueban con su forma de texto ('Infinity', 'NaN', 'abc').
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';
import { validarFilaRemota } from '../src/sync/motor';

// ADR-0015: este archivo prueba el sistema de cuentas dormido, así que
// corre con la llave encendida (en la app está apagada).
vi.mock('../src/features', () => ({ CUENTAS_EMPLEADOS_ACTIVO: true }));

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SQL = readFileSync(join(RAIZ, 'supabase/migrations/0005_validacion_servidor.sql'), 'utf8');
const SQL_0003 = readFileSync(join(RAIZ, 'supabase/migrations/0003_miembros_tienda.sql'), 'utf8');
const SQL_0004 = readFileSync(join(RAIZ, 'supabase/migrations/0004_tiempo_real.sql'), 'utf8');

/** La especificación por tabla, extraída DEL SQL (no copiada a mano). */
function extraerEspec(sql) {
  const m = /espec := '(\{[\s\S]*?\})'::jsonb/.exec(sql);
  expect(m, 'la especificación por tabla debe estar en el SQL como espec := {...}::jsonb').not.toBeNull();
  return JSON.parse(m[1]);
}
const ESPEC = extraerEspec(SQL);

/** Las listas `array[...]` del SQL, como arrays de strings. */
function listasArray(sql) {
  return [...sql.matchAll(/array\[([\s\S]*?)\]/g)].map((m) => [...m[1].matchAll(/'([^']+)'/g)].map((s) => s[1]));
}

describe('0005: análisis estático del SQL', () => {
  it('la especificación cubre las tablas sincronizables (clientes va en la 0007)', () => {
    const tablasEspec = Object.keys(ESPEC).sort();
    // Oleada 1, punto 2: clientes sincroniza y su validación de servidor
    // vive en la migración 0007 (validar_cliente_contenido), no en la
    // especificación de la 0005. Recorte 2026-12-22: pasivos/auditorias
    // ya no sincronizan desde el cliente, pero la especificación del
    // servidor las conserva (un teléfono viejo en OTA aún puede
    // empujarlas y deben validarse igual). Entre las dos cubren las
    // sincronizables de hoy más esas dos históricas.
    expect([...tablasEspec, 'clientes'].sort()).toEqual([...TABLAS_SINCRONIZABLES, 'pasivos', 'auditorias'].sort());
    const check0003 = listasArray(SQL_0003).find((l) => l.length === 21);
    expect(check0003, 'el CHECK de la 0003 debe tener 21 tablas').toBeDefined();
    expect([...check0003].sort()).toEqual(tablasEspec);
    const SQL_0007 = readFileSync(join(RAIZ, 'supabase/migrations/0007_clientes_sincronizan.sql'), 'utf8');
    const check0007 = listasArray(SQL_0007).find((l) => l.length === 22);
    expect(check0007, 'el CHECK de la 0007 debe tener 22 tablas').toBeDefined();
    expect([...check0007].sort()).toEqual([...TABLAS_SINCRONIZABLES, 'pasivos', 'auditorias'].sort());
    // Cada tabla tiene al menos un campo de fecha o de monto (o nombre):
    // una entrada vacía sería una tabla sin validar.
    for (const [tabla, espec] of Object.entries(ESPEC)) {
      expect(
        (espec.fechas?.length ?? 0) +
          (espec.noNeg?.length ?? 0) +
          (espec.finitos?.length ?? 0) +
          (espec.porcentajes?.length ?? 0) +
          (espec.nombre ? 1 : 0),
        `la especificación de ${tabla} no puede estar vacía`
      ).toBeGreaterThan(0);
    }
  });

  it('los campos clave de cada tabla están en la especificación', () => {
    const esperado = {
      productos: { fechas: ['fechaCreacion'], noNeg: ['precio', 'stockMinimo', 'stockMin'], nombre: true },
      lotes: { fechas: ['fecha'], noNeg: ['cantidadInicial', 'cantidadVendida', 'costo'] },
      ventas: { fechas: ['fecha', 'fechaAnulacion'], noNeg: ['total'], finitos: ['ganancia'] },
      compras: { fechas: ['fecha', 'fechaAnulacion'], noNeg: ['cantidad', 'costo', 'total'] },
      ajustes: { fechas: ['fecha'], finitos: ['cantidad'], noNeg: ['costoPerdida'] },
      arqueos: { fechas: ['fecha'], noNeg: ['cajaSistema', 'cajaFisica'], finitos: ['faltanteSobrante'] },
      movCaja: { fechas: ['fecha'], noNeg: ['monto'] },
      cierres: {
        fechas: ['fechaCierre', 'periodoInicio', 'periodoFin', 'fecha'],
        noNeg: [
          'totalVentas',
          'cogs',
          'gastos',
          'mermas',
          'numVentas',
          'ventas',
          'compras',
          'gananciaBruta',
          'valorInventario',
          'cajaFinal',
        ],
        finitos: ['ganancia'],
      },
      capital: { fechas: ['fecha'], noNeg: ['monto'] },
      retiros: { fechas: ['fecha'], noNeg: ['monto'] },
      socios: { fechas: ['fecha'], noNeg: ['aporte'], porcentajes: ['porcentaje'], nombre: true },
      distribuciones: { fechas: ['fecha'], noNeg: ['monto', 'montoTotal'], porcentajes: ['porcentaje'] },
      gastos: { fechas: ['fecha'], noNeg: ['monto'] },
      pasivos: { fechas: ['fecha', 'vencimiento'], noNeg: ['monto'] },
      auditorias: { fechas: ['fechaInicio', 'fecha'] },
      fiados: { fechas: ['fechaVenta', 'fechaVencimiento'], noNeg: ['total', 'abonado', 'saldoPendiente'] },
      turnos: {
        fechas: ['fechaApertura', 'fechaCierre'],
        noNeg: ['efectivoInicial', 'ventas', 'numVentas', 'efectivoEsperado', 'efectivoContado'],
        finitos: ['diferencia'],
      },
      empleados: { fechas: ['fechaRevocacion', 'caducidadCredencial'], nombre: true },
      dispositivos: { fechas: ['ultimaVezVisto'], nombre: true },
      miembros: { fechas: ['fechaAlta'] },
      avisos: { fechas: ['fecha', 'leidoEn'] },
    };
    for (const [tabla, esp] of Object.entries(esperado)) {
      expect(ESPEC[tabla], `falta la especificación de ${tabla}`).toBeDefined();
      for (const [clave, valores] of Object.entries(esp)) {
        if (clave === 'nombre') {
          expect(ESPEC[tabla].nombre, `${tabla} debe tener nombre obligatorio`).toBe(true);
        } else {
          expect([...(ESPEC[tabla][clave] ?? [])].sort()).toEqual([...valores].sort());
        }
      }
    }
  });

  it('sync_empujar mantiene firma, errores de lote y resolución de tienda (la app no se toca)', () => {
    expect(SQL).toContain('create or replace function public.sync_empujar(filas jsonb)');
    expect(SQL).toContain('returns integer');
    expect(SQL).toContain('security definer');
    expect(SQL).toContain("raise exception 'sin-sesion'");
    expect(SQL).toContain("raise exception 'lote-invalido'");
    expect(SQL).toContain("raise exception 'fila-invalida'");
    // La membresía se resuelve una sola vez por llamada, como en la 0003.
    expect(SQL).toContain('tienda := public.tienda_de(yo)');
    // El upsert con LWW (ts, dispositivo) es idéntico al de la 0003.
    expect(SQL).toContain('on conflict (user_id, tabla, registro_id) do update');
    expect(SQL).toContain('where (excluded.ts, excluded.dispositivo) > (r.ts, r.dispositivo)');
    expect(SQL).toContain('return aceptadas');
  });

  it('la validación corre por fila ANTES del insert y SALTA (no aborta el lote)', () => {
    // La llamada al validador está dentro del bucle, antes del insert.
    const cuerpo = SQL.slice(SQL.indexOf('for f in select jsonb_array_elements(filas)'));
    const posValidar = cuerpo.indexOf('validar_fila_contenido(f, ts_existente)');
    const posInsert = cuerpo.indexOf('insert into sync_registros');
    expect(posValidar).toBeGreaterThan(-1);
    expect(posInsert).toBeGreaterThan(-1);
    expect(posValidar).toBeLessThan(posInsert);
    // Al rechazar: aviso en el registro de Postgres y `continue`.
    expect(cuerpo).toContain("raise notice 'sync: fila rechazada en empujar");
    expect(cuerpo).toMatch(/if motivo is not null then[\s\S]*?continue;/);
    // El contenido inválido NUNCA aborta con excepción: los únicos
    // `raise exception` del archivo son los tres de lote/forma.
    const raises = [...SQL.matchAll(/raise exception '([^']+)'/g)].map((m) => m[1]);
    expect([...raises].sort()).toEqual(['fila-invalida', 'lote-invalido', 'sin-sesion']);
    // La marca ya guardada se consulta para la regla de reconciliado.
    expect(cuerpo).toContain('select r.ts into ts_existente from public.sync_registros r');
  });

  it('el validador tiene las reglas de validarFilaRemota: futuro, lápida, coherencia y tolerancias', () => {
    expect(SQL).toContain('create or replace function public.validar_fila_contenido(f jsonb, ts_existente bigint)');
    expect(SQL).toContain('returns text');
    // Futuro: 24 h reconciliada, 5 min nueva (W-P3).
    expect(SQL).toContain('24 * 60 * 60 * 1000');
    expect(SQL).toContain('5 * 60 * 1000');
    // La lápida solo necesita forma.
    expect(SQL).toMatch(/if es_borrado then return null; end if;/);
    // Coherencia (P1-B): los 8 bloques y sus motivos.
    for (const motivo of [
      'cantidad vendida mayor que la inicial',
      'total incoherente con los ítems',
      'ganancia incoherente con los ítems',
      'total incoherente con cantidad y costo',
      'ganancia bruta incoherente con ventas y cogs',
      'ganancia incoherente con bruta, gastos y mermas',
      'periodoFin anterior a periodoInicio',
      'conteo de billetes incoherente con cajaFisica',
      'diferencia incoherente con contado y esperado',
      'fechaCierre anterior a fechaApertura',
      'monto incoherente con montoTotal y porcentaje',
      'cliente vacío',
      'abonado mayor que el total',
      'saldo pendiente incoherente con total y abonado',
      'suma de abonos incoherente con abonado',
    ]) {
      expect(SQL).toContain(`return '${motivo}'`);
    }
    // Tolerancias: 0,01 general, 0,001 por ítem en ventas, 1e-6 en lotes.
    expect(SQL).toContain('0.01 + 0.001 * n_activos');
    expect(SQL).toContain('inicial + 0.000001');
    // Los ayudantes existen (espejo de validacionRemota.ts).
    for (const fn of [
      'public.sync_numero(v jsonb)',
      'public.sync_fecha_ms(v jsonb)',
      'public.sync_fecha_en_rango(v jsonb)',
      'public.sync_es_numero(v jsonb)',
      'public.sync_es_no_negativo(v jsonb)',
      'public.sync_es_porcentaje(v jsonb)',
      'public.sync_es_verdadero(v jsonb)',
    ]) {
      expect(SQL).toContain(`create or replace function ${fn}`);
    }
  });

  it('no se abre ningún acceso nuevo ni se toca la 0003/0004', () => {
    // Sin políticas, sin GRANTs sobre la tabla, sin EXECUTE a los
    // resolutores parametrizados, sin DDL/DML sobre tablas.
    expect(SQL).not.toMatch(/create policy/i);
    expect(SQL).not.toContain('grant select on table public.sync_registros');
    expect(SQL).not.toContain('grant insert on table public.sync_registros');
    expect(SQL).not.toContain('grant execute on function public.tienda_de');
    expect(SQL).not.toContain('grant execute on function public.rol_en_tienda');
    expect(SQL).not.toMatch(/alter table/i);
    expect(SQL).not.toMatch(/^\s*insert into (?!sync_registros)/im);
    expect(SQL).not.toContain('drop function');
    expect(SQL).not.toContain('drop table');
    // Las funciones nuevas se revocan a public/anon y NO se conceden
    // a authenticated: solo las llama sync_empujar.
    for (const fn of [
      'sync_numero(jsonb)',
      'sync_fecha_ms(jsonb)',
      'sync_fecha_en_rango(jsonb)',
      'sync_es_numero(jsonb)',
      'sync_es_no_negativo(jsonb)',
      'sync_es_porcentaje(jsonb)',
      'sync_es_verdadero(jsonb)',
      'validar_fila_contenido(jsonb, bigint)',
    ]) {
      expect(SQL).toContain(`revoke all on function public.${fn} from public, anon`);
      expect(SQL).not.toContain(`grant execute on function public.${fn}`);
    }
    // Solo se reescribe sync_empujar: nada de sync_tirar, mi_tienda,
    // mi_rol, agregar/revocar miembro ni miembros_tienda.
    expect(SQL).not.toContain('create or replace function public.sync_tirar');
    expect(SQL).not.toContain('create or replace function public.mi_tienda');
    expect(SQL).not.toContain('create or replace function public.mi_rol');
    expect(SQL).not.toContain('create or replace function public.agregar_miembro');
    expect(SQL).not.toContain('create or replace function public.revocar_miembro');
    expect(SQL).not.toContain('create table if not exists public.miembros_tienda');
    // La 0004 queda intacta (este test lee su archivo, no lo cambia).
    expect(SQL_0004).toContain('create policy sync_registros_select_tienda');
    // Idempotente y avisa a PostgREST al final.
    expect(SQL).toContain("notify pgrst, 'reload schema'");
  });

  it('existen los scripts de verificación local y real', () => {
    const local = join(RAIZ, 'tests/validacion-servidor-verificacion-local.sql');
    expect(existsSync(local)).toBe(true);
    const localSql = readFileSync(local, 'utf8');
    for (const marca of [
      '0005_validacion_servidor.sql',
      'VERIFICACION 0005: TODO OK',
      'sync_empujar',
      'validar_fila_contenido',
    ]) {
      expect(localSql).toContain(marca);
    }
    // El script local NUNCA apunta al proyecto real.
    expect(localSql).not.toContain('chstqhjoizljlpgehdkn');
    expect(localSql).not.toContain('supabase.co');
    const real = join(RAIZ, 'tests/validacion-servidor-verificacion-real.mjs');
    expect(existsSync(real)).toBe(true);
    const realJs = readFileSync(real, 'utf8');
    for (const marca of ['CONFIRM_REAL_PROJECT', 'sync_empujar', 'prueba-a12-', 'finally']) {
      expect(realJs).toContain(marca);
    }
    // El script real exige que la 0005 esté aplicada antes de correr.
    expect(realJs).toMatch(/0005/);
  });
});

/**
 * B. Simulación del validador del servidor (espejo del SQL, no del cliente).
 *
 * Se escribió siguiendo `validar_fila_contenido` y sus ayudantes, con la
 * especificación extraída DEL SQL (ESPEC, arriba). Si el SQL y el cliente
 * discrepan, la batería de abajo lo muestra: mismo veredicto y mismo
 * motivo en cada caso, o el test falla y hay que arreglar el SQL.
 *
 * Los valores que recibe son los que viajarían por JSONB: nada de
 * Infinity/NaN como números (el parseo JSONB los impide); esos casos van
 * como texto ('Infinity', 'NaN', 'abc').
 */
function numeroSQL(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    if (v.trim() === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof v === 'boolean') return v ? 1 : 0;
  return null;
}

function fechaMsSQL(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number') return Math.trunc(v);
  if (typeof v === 'string') {
    if (v.trim() === '') return null;
    const t = new Date(v).getTime();
    return Number.isNaN(t) ? null : t;
  }
  if (typeof v === 'boolean') return v ? 1 : 0;
  return null;
}

function fechaEnRangoSQL(v) {
  if (v === undefined || v === null || v === '') return true;
  const t = new Date(v).getTime();
  if (Number.isNaN(t)) return false;
  const anio = new Date(t).getUTCFullYear();
  return anio >= 2000 && anio <= 2100;
}

function esNumeroSQL(v) {
  if (v === undefined || v === null || v === '') return true;
  if (typeof v === 'boolean' || typeof v === 'number') return true;
  return numeroSQL(v) !== null;
}

function esNoNegativoSQL(v) {
  if (v === undefined || v === null || v === '') return true;
  if (typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0;
  if (typeof v === 'string') {
    const n = numeroSQL(v);
    if (n === null) return false;
    return n >= 0;
  }
  return false;
}

function esPorcentajeSQL(v) {
  if (v === undefined || v === null || v === '') return true;
  if (typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v <= 100;
  if (typeof v === 'string') {
    const n = numeroSQL(v);
    if (n === null) return false;
    return n >= 0 && n <= 100;
  }
  return false;
}

function esVerdaderoSQL(v) {
  return !!v;
}

function validarEnServidor(f, tsExistente = null) {
  const tabla = f.tabla;
  const id = f.id;
  if (tabla === undefined || tabla === null || typeof tabla !== 'string' || !ESPEC[tabla]) {
    return 'tabla no sincronizable';
  }
  if (id === undefined || id === null || typeof id !== 'string' || id === '') return 'id inválido';
  if (f.ts === undefined || f.ts === null) return 'marca temporal inválida';
  const tsTxt =
    typeof f.ts === 'number' ? (Number.isInteger(f.ts) ? String(f.ts) : null) : typeof f.ts === 'string' ? f.ts : null;
  if (tsTxt === null || !/^-?[0-9]+$/.test(tsTxt)) return 'marca temporal inválida';
  const ts = parseInt(tsTxt, 10);
  if (ts < 0) return 'marca temporal inválida';
  const futuroMaxMs = tsExistente !== null && tsExistente === ts ? 24 * 60 * 60 * 1000 : 5 * 60 * 1000;
  if (ts > Date.now() + futuroMaxMs) return 'marca temporal en el futuro';
  if (typeof f.dispositivo !== 'string') return 'dispositivo inválido';
  if (ts !== 0 && f.dispositivo === '') return 'dispositivo vacío con marca temporal';
  if (esVerdaderoSQL(f.borrado)) return null;
  const datos = f.datos;
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return 'datos inválidos';
  if ('id' in datos && datos.id !== f.id) return 'id incoherente con la fila';
  const espec = ESPEC[tabla];
  if (!espec) return 'tabla sin especificación de validación';

  if (tabla === 'ventas') {
    if (!Array.isArray(datos.items)) return 'items no es un array';
    for (const item of datos.items) {
      if (!item || typeof item !== 'object') return 'ítem de venta inválido';
      if (!esNoNegativoSQL(item.precio) || !esNoNegativoSQL(item.cantidad) || !esNoNegativoSQL(item.costo)) {
        return 'ítem de venta con precio/cantidad/costo negativos o no finitos';
      }
      if (typeof item.nombre !== 'string' || !item.nombre.trim()) return 'ítem de venta sin nombre';
    }
  }
  if (espec.nombre && 'nombre' in datos) {
    if (typeof datos.nombre !== 'string' || !datos.nombre.trim()) return 'nombre vacío';
  }
  for (const campo of espec.fechas ?? []) {
    if (!fechaEnRangoSQL(datos[campo])) return `fecha inválida en "${campo}"`;
  }
  for (const campo of espec.noNeg ?? []) {
    if (!esNoNegativoSQL(datos[campo])) return `monto inválido en "${campo}": negativo o valores no finitos`;
  }
  for (const campo of espec.finitos ?? []) {
    if (!esNumeroSQL(datos[campo])) return `número no finito en "${campo}"`;
  }
  for (const campo of espec.porcentajes ?? []) {
    if (!esPorcentajeSQL(datos[campo])) return `porcentaje inválido en "${campo}"`;
  }

  const sumaItems = (items, fn) => {
    let s = 0;
    for (const item of items) {
      const v = fn(item);
      if (v === null) return null;
      s += v;
    }
    return s;
  };

  if (tabla === 'lotes') {
    const inicial = numeroSQL(datos.cantidadInicial);
    const vendida = numeroSQL(datos.cantidadVendida);
    if (inicial !== null && vendida !== null && vendida > inicial + 0.000001) {
      return 'cantidad vendida mayor que la inicial';
    }
  }
  if (tabla === 'ventas') {
    const activos = datos.items.filter((item) => !esVerdaderoSQL(item.anulado));
    const total = numeroSQL(datos.total);
    if (total !== null) {
      const suma = sumaItems(activos, (item) => {
        const precio = numeroSQL(item.precio);
        const cantidad = numeroSQL(item.cantidad);
        return precio === null || cantidad === null ? null : precio * cantidad;
      });
      if (suma !== null && Math.abs(total - suma) > 0.01 + 0.001 * activos.length) {
        return 'total incoherente con los ítems';
      }
    }
    const ganancia = numeroSQL(datos.ganancia);
    if (ganancia !== null) {
      const suma = sumaItems(activos, (item) => numeroSQL(item.ganancia));
      if (suma !== null && Math.abs(ganancia - suma) > 0.01 + 0.001 * activos.length) {
        return 'ganancia incoherente con los ítems';
      }
    }
  }
  if (tabla === 'compras') {
    const total = numeroSQL(datos.total);
    const cantidad = numeroSQL(datos.cantidad);
    const costo = numeroSQL(datos.costo);
    if (total !== null && cantidad !== null && costo !== null && Math.abs(total - cantidad * costo) > 0.01) {
      return 'total incoherente con cantidad y costo';
    }
  }
  if (tabla === 'cierres') {
    const ventas = numeroSQL(datos.ventas) ?? numeroSQL(datos.totalVentas);
    const cogs = numeroSQL(datos.cogs);
    const bruta = numeroSQL(datos.gananciaBruta);
    if (ventas !== null && cogs !== null && bruta !== null && Math.abs(bruta - (ventas - cogs)) > 0.01) {
      return 'ganancia bruta incoherente con ventas y cogs';
    }
    const gastos = numeroSQL(datos.gastos);
    const mermas = numeroSQL(datos.mermas);
    const ganancia = numeroSQL(datos.ganancia);
    const sobrantes = numeroSQL(datos.sobrantes) ?? 0;
    const ajustesArqueo = numeroSQL(datos.ajustesArqueo) ?? 0;
    if (
      bruta !== null &&
      gastos !== null &&
      mermas !== null &&
      ganancia !== null &&
      Math.abs(ganancia - (bruta - gastos - mermas + sobrantes + ajustesArqueo)) > 0.01
    ) {
      return 'ganancia incoherente con bruta, gastos y mermas';
    }
    const inicio = fechaMsSQL(datos.periodoInicio);
    const fin = fechaMsSQL(datos.periodoFin);
    if (inicio !== null && fin !== null && fin < inicio) return 'periodoFin anterior a periodoInicio';
  }
  if (tabla === 'arqueos') {
    if (datos.billetes !== undefined && datos.billetes !== null) {
      const billetes = datos.billetes;
      if (typeof billetes !== 'object' || Array.isArray(billetes)) return 'billetes inválidos en arqueo';
      let suma = 0;
      for (const [denom, conteo] of Object.entries(billetes)) {
        const d = Number(denom);
        const c = numeroSQL(conteo);
        if (!Number.isFinite(d) || d <= 0 || c === null || c < 0) return 'conteo de billetes inválido en arqueo';
        suma += d * c;
      }
      const fisica = numeroSQL(datos.cajaFisica);
      if (fisica !== null && Math.abs(suma - fisica) > 0.01) {
        return 'conteo de billetes incoherente con cajaFisica';
      }
    }
  }
  if (tabla === 'turnos') {
    const contado = numeroSQL(datos.efectivoContado);
    const esperado = numeroSQL(datos.efectivoEsperado);
    const diferencia = numeroSQL(datos.diferencia);
    if (
      contado !== null &&
      esperado !== null &&
      diferencia !== null &&
      Math.abs(diferencia - (contado - esperado)) > 0.01
    ) {
      return 'diferencia incoherente con contado y esperado';
    }
    const apertura = fechaMsSQL(datos.fechaApertura);
    const cierre = fechaMsSQL(datos.fechaCierre);
    if (apertura !== null && cierre !== null && cierre < apertura) {
      return 'fechaCierre anterior a fechaApertura';
    }
  }
  if (tabla === 'distribuciones') {
    const monto = numeroSQL(datos.monto);
    const total = numeroSQL(datos.montoTotal);
    const porcentaje = numeroSQL(datos.porcentaje);
    if (
      monto !== null &&
      total !== null &&
      porcentaje !== null &&
      Math.abs(monto - (total * porcentaje) / 100) > 0.01
    ) {
      return 'monto incoherente con montoTotal y porcentaje';
    }
  }
  if (tabla === 'distribuciones' && Array.isArray(datos.detalles)) {
    for (const d of datos.detalles) {
      if (!d || typeof d !== 'object') return 'detalle de distribución inválido';
      if (!esNoNegativoSQL(d.monto) || !esPorcentajeSQL(d.porcentaje)) {
        return 'detalle de distribución inválido';
      }
    }
  }
  if (tabla === 'fiados') {
    if (typeof datos.cliente !== 'string' || !datos.cliente.trim()) return 'cliente vacío';
    const total = numeroSQL(datos.total);
    const abonado = numeroSQL(datos.abonado);
    const saldo = numeroSQL(datos.saldoPendiente);
    if (total !== null && abonado !== null && abonado > total + 0.01) {
      return 'abonado mayor que el total';
    }
    if (total !== null && abonado !== null && saldo !== null && Math.abs(saldo - (total - abonado)) > 0.01) {
      return 'saldo pendiente incoherente con total y abonado';
    }
    if (Array.isArray(datos.abonos)) {
      let suma = 0;
      for (const a of datos.abonos) {
        if (!a || typeof a !== 'object') return 'abono de fiado inválido';
        if (!esNoNegativoSQL(a.monto)) return 'abono de fiado con monto inválido';
        if (!fechaEnRangoSQL(a.fecha)) return 'abono de fiado con fecha inválida';
        const mAb = numeroSQL(a.monto);
        if (mAb !== null) suma += mAb;
      }
      if (abonado !== null && Math.abs(suma - abonado) > 0.01) {
        return 'suma de abonos incoherente con abonado';
      }
    }
  }
  return null;
}

// --- Batería de equivalencia -------------------------------------------------

const AHORA = Date.now();
const HORA = 60 * 60 * 1000;

/** Fila remota con forma válida; `datos` lleva su propio id, como escribe la app. */
function fila(tabla, id, datos, extra = {}) {
  return { tabla, id, dispositivo: 'dev_test', ts: AHORA - 1000, datos: { id, ...datos }, ...extra };
}

const item = (nombre, precio, cantidad, costo, ganancia) => ({ nombre, precio, cantidad, costo, ganancia });

const CASOS = [
  // Filas válidas (una por familia, como las escribe la app).
  {
    nombre: 'producto válido',
    fila: fila('productos', 'p1', { nombre: 'Café', precio: 100, stockMinimo: 2, fechaCreacion: '2026-11-01' }),
  },
  {
    nombre: 'lote válido',
    fila: fila('lotes', 'l1', {
      productoId: 'p1',
      cantidadInicial: 10,
      cantidadVendida: 3,
      costo: 50,
      fecha: '2026-11-01',
    }),
  },
  {
    nombre: 'venta válida',
    fila: fila('ventas', 'v1', {
      fecha: '2026-12-01',
      total: 200,
      ganancia: 60,
      items: [item('Café', 100, 2, 70, 60)],
    }),
  },
  {
    nombre: 'venta válida con ítem anulado (no cuenta en el total)',
    fila: fila('ventas', 'v2', {
      fecha: '2026-12-01',
      total: 100,
      ganancia: 30,
      items: [item('Café', 100, 1, 70, 30), { ...item('Azúcar', 50, 1, 40, 10), anulado: true }],
    }),
  },
  {
    nombre: 'compra válida',
    fila: fila('compras', 'c1', { fecha: '2026-11-20', productoId: 'p1', cantidad: 5, costo: 20, total: 100 }),
  },
  {
    nombre: 'cierre válido',
    fila: fila('cierres', 'ci1', {
      fechaCierre: '2026-12-01',
      periodoInicio: '2026-11-01',
      periodoFin: '2026-11-30',
      ventas: 1000,
      cogs: 600,
      gananciaBruta: 400,
      gastos: 100,
      mermas: 50,
      ganancia: 250,
      totalVentas: 1000,
      numVentas: 10,
      cajaFinal: 500,
    }),
  },
  {
    nombre: 'arqueo válido con billetes',
    fila: fila('arqueos', 'a1', { fecha: '2026-12-01', cajaSistema: 500, cajaFisica: 500, billetes: { 100: 5 } }),
  },
  {
    nombre: 'turno abierto válido (efectivoContado null, sin diferencia que comprobar)',
    fila: fila('turnos', 't1', {
      fechaApertura: '2026-12-01T08:00:00Z',
      estado: 'abierto',
      efectivoInicial: 100,
      ventas: 200,
      numVentas: 4,
      efectivoEsperado: 300,
      efectivoContado: null,
    }),
  },
  {
    nombre: 'turno cerrado válido',
    fila: fila('turnos', 't2', {
      fechaApertura: '2026-12-01T08:00:00Z',
      estado: 'cerrado',
      fechaCierre: '2026-12-01T18:00:00Z',
      efectivoInicial: 100,
      ventas: 200,
      numVentas: 4,
      efectivoEsperado: 300,
      efectivoContado: 290,
      diferencia: -10,
    }),
  },
  {
    nombre: 'distribución válida con detalles',
    fila: fila('distribuciones', 'd1', {
      fecha: '2026-12-01',
      concepto: 'Reparto',
      montoTotal: 1000,
      porcentaje: 50,
      monto: 500,
      detalles: [{ monto: 500, porcentaje: 50 }],
    }),
  },
  {
    nombre: 'fiado válido con abonos',
    fila: fila('fiados', 'f1', {
      ventaId: 'v1',
      estado: 'pendiente',
      cliente: 'Luis',
      fechaVenta: '2026-11-15',
      total: 300,
      abonado: 100,
      saldoPendiente: 200,
      abonos: [{ monto: 100, fecha: '2026-11-20' }],
    }),
  },
  {
    nombre: 'gasto válido',
    fila: fila('gastos', 'g1', { fecha: '2026-11-10', categoria: 'otros', concepto: 'Gasto', monto: 25 }),
  },
  {
    nombre: 'empleado válido',
    fila: fila('empleados', 'e1', { nombre: 'Luis', pinHash: '', activo: true, fechaRevocacion: null }),
  },
  {
    nombre: 'aviso válido',
    fila: fila('avisos', 'av1', {
      texto: 'Hola',
      destinatarioEmpleadoId: 'e1',
      leido: false,
      fecha: '2026-12-01',
      leidoEn: null,
    }),
  },
  {
    nombre: 'movCaja válido',
    fila: fila('movCaja', 'm1', { fecha: '2026-12-01', tipo: 'ingreso', concepto: 'X', monto: 50 }),
  },
  {
    nombre: 'socio válido',
    fila: fila('socios', 's1', { nombre: 'Ana', aporte: 1000, porcentaje: 50, fecha: '2026-01-01' }),
  },
  { nombre: 'capital válido', fila: fila('capital', 'k1', { fecha: '2026-01-01', monto: 5000 }) },
  // Forma: tabla, id, marca, dispositivo, lápida, datos.
  // clientes SÍ viaja desde la oleada 1 (validación en la 0007, no en esta simulación de la 0005).
  { nombre: 'tabla que no viaja (config)', fila: fila('config', 'cfg', { modoEmpleado: false }) },
  { nombre: 'id vacío', fila: fila('productos', '', { nombre: 'Café', precio: 10 }) },
  { nombre: 'id numérico (no es texto)', fila: fila('productos', 123, { nombre: 'Café', precio: 10 }) },
  { nombre: 'marca temporal negativa', fila: fila('productos', 'p1', { nombre: 'Café', precio: 10 }, { ts: -5 }) },
  {
    nombre: 'marca futura 1 h (nueva: solo 5 min)',
    fila: fila('productos', 'p1', { nombre: 'Café', precio: 10 }, { ts: AHORA + HORA }),
  },
  {
    nombre: 'marca futura 1 h pero reconciliada (misma marca guardada: 24 h)',
    fila: fila('productos', 'p1', { nombre: 'Café', precio: 10 }, { ts: AHORA + HORA }),
    tsExistente: AHORA + HORA,
  },
  {
    nombre: 'marca futura 25 h aunque sea reconciliada (más de 24 h)',
    fila: fila('productos', 'p1', { nombre: 'Café', precio: 10 }, { ts: AHORA + 25 * HORA }),
    tsExistente: AHORA + 25 * HORA,
  },
  {
    nombre: 'dispositivo vacío con marca',
    fila: fila('productos', 'p1', { nombre: 'Café', precio: 10 }, { dispositivo: '' }),
  },
  {
    nombre: 'dispositivo no es texto',
    fila: fila('productos', 'p1', { nombre: 'Café', precio: 10 }, { dispositivo: 7 }),
  },
  {
    nombre: 'lápida válida (solo necesita forma)',
    fila: fila('productos', 'p1', {}, { borrado: true }),
  },
  {
    nombre: 'datos no es objeto',
    fila: { tabla: 'productos', id: 'p1', dispositivo: 'dev_test', ts: AHORA - 1000, datos: [1, 2] },
  },
  {
    nombre: 'datos.id distinto del id de la fila',
    fila: fila('productos', 'p1', { id: 'p2', nombre: 'Café', precio: 10 }),
  },
  // Ítems de venta.
  {
    nombre: 'venta sin items',
    fila: fila('ventas', 'v1', { fecha: '2026-12-01', total: 0, ganancia: 0 }),
  },
  {
    nombre: 'venta con ítem sin nombre',
    fila: fila('ventas', 'v1', { fecha: '2026-12-01', total: 100, ganancia: 30, items: [item('', 100, 1, 70, 30)] }),
  },
  {
    nombre: 'venta con ítem de precio negativo',
    fila: fila('ventas', 'v1', {
      fecha: '2026-12-01',
      total: -100,
      ganancia: -30,
      items: [item('Café', -100, 1, 70, -30)],
    }),
  },
  {
    nombre: 'venta con ítem de costo en texto no numérico',
    fila: fila('ventas', 'v1', {
      fecha: '2026-12-01',
      total: 100,
      ganancia: 30,
      items: [item('Café', 100, 1, 'abc', 30)],
    }),
  },
  // Campos por tabla.
  { nombre: 'producto sin nombre (vacío)', fila: fila('productos', 'p1', { nombre: '   ', precio: 10 }) },
  {
    nombre: 'producto sin nombre (ausente: no se rechaza)',
    clienteEstricto: true,
    fila: fila('productos', 'p1', { precio: 10 }),
  },
  {
    nombre: 'fecha basura',
    fila: fila('gastos', 'g1', { fecha: 'basura', categoria: 'otros', concepto: 'Gasto', monto: 10 }),
  },
  {
    nombre: 'fecha fuera de rango (9999)',
    fila: fila('gastos', 'g1', { fecha: '9999-01-01', categoria: 'otros', concepto: 'Gasto', monto: 10 }),
  },
  {
    nombre: 'fecha fuera de rango (1969)',
    fila: fila('gastos', 'g1', { fecha: '1969-01-01', categoria: 'otros', concepto: 'Gasto', monto: 10 }),
  },
  {
    nombre: 'fecha como ms numérico válido',
    clienteEstricto: true,
    fila: fila('gastos', 'g1', { fecha: AHORA - 1000, categoria: 'otros', concepto: 'Gasto', monto: 10 }),
  },
  {
    nombre: 'monto negativo',
    fila: fila('gastos', 'g1', { fecha: '2026-11-10', categoria: 'otros', concepto: 'Gasto', monto: -1 }),
  },
  {
    nombre: 'monto en texto no numérico',
    fila: fila('gastos', 'g1', { fecha: '2026-11-10', categoria: 'otros', concepto: 'Gasto', monto: 'abc' }),
  },
  {
    nombre: 'monto en texto numérico (el cliente lo acepta)',
    fila: fila('gastos', 'g1', { fecha: '2026-11-10', categoria: 'otros', concepto: 'Gasto', monto: '50' }),
  },
  {
    nombre: 'monto en texto Infinito',
    fila: fila('gastos', 'g1', { fecha: '2026-11-10', categoria: 'otros', concepto: 'Gasto', monto: 'Infinity' }),
  },
  {
    nombre: 'porcentaje mayor que 100',
    fila: fila('socios', 's1', { nombre: 'Ana', aporte: 1000, porcentaje: 150, fecha: '2026-01-01' }),
  },
  {
    nombre: 'porcentaje 100 (límite, válido)',
    fila: fila('socios', 's1', { nombre: 'Ana', aporte: 1000, porcentaje: 100, fecha: '2026-01-01' }),
  },
  // Coherencia.
  {
    nombre: 'lote con vendida mayor que inicial',
    fila: fila('lotes', 'l1', {
      productoId: 'p1',
      cantidadInicial: 5,
      cantidadVendida: 6,
      costo: 10,
      fecha: '2026-11-01',
    }),
  },
  {
    nombre: 'venta con total incoherente',
    fila: fila('ventas', 'v1', {
      fecha: '2026-12-01',
      total: 250,
      ganancia: 60,
      items: [item('Café', 100, 2, 70, 60)],
    }),
  },
  {
    nombre: 'venta con ganancia incoherente',
    fila: fila('ventas', 'v1', {
      fecha: '2026-12-01',
      total: 200,
      ganancia: 99,
      items: [item('Café', 100, 2, 70, 60)],
    }),
  },
  {
    nombre: 'venta con total desviado 0,005 (tolerancia de redondeo: válido)',
    fila: fila('ventas', 'v1', {
      fecha: '2026-12-01',
      total: 200.005,
      ganancia: 60,
      items: [item('Café', 100, 2, 70, 60)],
    }),
  },
  {
    nombre: 'venta con total desviado 0,05 (fuera de tolerancia)',
    fila: fila('ventas', 'v1', {
      fecha: '2026-12-01',
      total: 200.05,
      ganancia: 60,
      items: [item('Café', 100, 2, 70, 60)],
    }),
  },
  {
    nombre: 'venta sin ganancia (campo ausente: no se comprueba)',
    clienteEstricto: true,
    fila: fila('ventas', 'v1', { fecha: '2026-12-01', total: 200, items: [item('Café', 100, 2, 70, 60)] }),
  },
  {
    nombre: 'compra con total incoherente',
    fila: fila('compras', 'c1', { fecha: '2026-11-20', productoId: 'p1', cantidad: 5, costo: 20, total: 101 }),
  },
  {
    nombre: 'cierre con ganancia bruta incoherente',
    fila: fila('cierres', 'ci1', {
      fechaCierre: '2026-12-01',
      periodoInicio: '2026-11-01',
      periodoFin: '2026-11-30',
      ventas: 1000,
      cogs: 600,
      gananciaBruta: 399,
      gastos: 100,
      mermas: 50,
      ganancia: 249,
    }),
  },
  {
    nombre: 'cierre con periodoFin anterior a periodoInicio',
    fila: fila('cierres', 'ci1', {
      fechaCierre: '2026-12-01',
      periodoInicio: '2026-11-30',
      periodoFin: '2026-11-01',
      ventas: 1000,
      cogs: 600,
      gananciaBruta: 400,
      gastos: 100,
      mermas: 50,
      ganancia: 250,
    }),
  },
  {
    nombre: 'cierre sin sobrantes (ausentes = 0: válido)',
    fila: fila('cierres', 'ci1', {
      fechaCierre: '2026-12-01',
      periodoInicio: '2026-11-01',
      periodoFin: '2026-11-30',
      ventas: 1000,
      cogs: 600,
      gananciaBruta: 400,
      gastos: 100,
      mermas: 50,
      ganancia: 250,
    }),
  },
  {
    nombre: 'arqueo con billetes que no suman cajaFisica',
    fila: fila('arqueos', 'a1', { fecha: '2026-12-01', cajaSistema: 500, cajaFisica: 500, billetes: { 100: 4 } }),
  },
  {
    nombre: 'arqueo con conteo de billetes negativo',
    fila: fila('arqueos', 'a1', { fecha: '2026-12-01', cajaSistema: 500, cajaFisica: 500, billetes: { 100: -1 } }),
  },
  {
    nombre: 'turno con diferencia incoherente',
    fila: fila('turnos', 't2', {
      fechaApertura: '2026-12-01T08:00:00Z',
      estado: 'cerrado',
      fechaCierre: '2026-12-01T18:00:00Z',
      efectivoInicial: 100,
      ventas: 200,
      numVentas: 4,
      efectivoEsperado: 300,
      efectivoContado: 290,
      diferencia: 0,
    }),
  },
  {
    nombre: 'turno con fechaCierre anterior a fechaApertura',
    fila: fila('turnos', 't2', {
      fechaApertura: '2026-12-01T18:00:00Z',
      estado: 'cerrado',
      fechaCierre: '2026-12-01T08:00:00Z',
      efectivoInicial: 100,
      ventas: 200,
      numVentas: 4,
      efectivoEsperado: 300,
      efectivoContado: 290,
      diferencia: -10,
    }),
  },
  {
    nombre: 'distribución con monto incoherente',
    fila: fila('distribuciones', 'd1', {
      fecha: '2026-12-01',
      concepto: 'Reparto',
      montoTotal: 1000,
      porcentaje: 50,
      monto: 400,
    }),
  },
  {
    nombre: 'distribución con detalle inválido (porcentaje > 100)',
    fila: fila('distribuciones', 'd1', {
      fecha: '2026-12-01',
      concepto: 'Reparto',
      montoTotal: 1000,
      porcentaje: 50,
      monto: 500,
      detalles: [{ monto: 500, porcentaje: 150 }],
    }),
  },
  {
    nombre: 'fiado sin cliente',
    fila: fila('fiados', 'f1', {
      ventaId: 'v1',
      estado: 'pendiente',
      abonos: [],
      fechaVenta: '2026-11-15',
      total: 300,
      abonado: 0,
      saldoPendiente: 300,
    }),
  },
  {
    nombre: 'fiado con abonado mayor que el total',
    fila: fila('fiados', 'f1', {
      ventaId: 'v1',
      estado: 'pendiente',
      cliente: 'Luis',
      fechaVenta: '2026-11-15',
      total: 300,
      abonado: 400,
      saldoPendiente: -100,
      abonos: [],
    }),
  },
  {
    nombre: 'fiado con saldo incoherente',
    fila: fila('fiados', 'f1', {
      ventaId: 'v1',
      estado: 'pendiente',
      cliente: 'Luis',
      fechaVenta: '2026-11-15',
      total: 300,
      abonado: 100,
      saldoPendiente: 150,
      abonos: [{ monto: 100, fecha: '2026-11-20' }],
    }),
  },
  {
    nombre: 'fiado con abono de monto negativo',
    fila: fila('fiados', 'f1', {
      ventaId: 'v1',
      estado: 'pendiente',
      cliente: 'Luis',
      fechaVenta: '2026-11-15',
      total: 300,
      abonado: 100,
      saldoPendiente: 200,
      abonos: [{ monto: -100, fecha: '2026-11-20' }],
    }),
  },
  {
    nombre: 'fiado con suma de abonos incoherente con abonado',
    fila: fila('fiados', 'f1', {
      ventaId: 'v1',
      estado: 'pendiente',
      cliente: 'Luis',
      fechaVenta: '2026-11-15',
      total: 300,
      abonado: 100,
      saldoPendiente: 200,
      abonos: [{ monto: 60, fecha: '2026-11-20' }],
    }),
  },
  {
    nombre: 'fiado sin abonos (ausentes: no se comprueba la suma)',
    clienteEstricto: true,
    fila: fila('fiados', 'f1', {
      ventaId: 'v1',
      estado: 'pendiente',
      cliente: 'Luis',
      fechaVenta: '2026-11-15',
      total: 300,
      abonado: 0,
      saldoPendiente: 300,
    }),
  },
];

describe('0005: equivalencia servidor-cliente (simulación del SQL contra validarFilaRemota)', () => {
  it('todos los casos son representables en JSONB (sin Infinity/NaN como números)', () => {
    for (const caso of CASOS) {
      expect(
        JSON.parse(JSON.stringify(caso.fila)),
        `el caso "${caso.nombre}" tiene valores que no viajarían por JSONB`
      ).toEqual(caso.fila);
    }
  });

  it('cada caso da el mismo veredicto y el mismo motivo en el servidor y en el cliente', () => {
    const desacuerdos = [];
    for (const caso of CASOS) {
      const reconciliada =
        caso.tsExistente !== undefined && caso.tsExistente !== null && caso.tsExistente === caso.fila.ts;
      const delServidor = validarEnServidor(caso.fila, caso.tsExistente ?? null);
      const delCliente = validarFilaRemota(caso.fila, { reconciliada });
      // Puertas (tanda 1): el cliente exige obligatorios y fecha en
      // texto; el espejo SQL 0005 aún no. Esas divergencias van marcadas
      // `clienteEstricto`: el servidor acepta y el cliente manda a
      // cuarentena (dirección segura). Pendiente espejar en migración.
      if (caso.clienteEstricto) {
        if (delCliente === null) {
          desacuerdos.push(`${caso.nombre}: marcado clienteEstricto pero el cliente acepta`);
        }
        continue;
      }
      if (delServidor !== delCliente) {
        desacuerdos.push(
          `${caso.nombre}: servidor=${JSON.stringify(delServidor)} cliente=${JSON.stringify(delCliente)}`
        );
      }
    }
    expect(desacuerdos, 'el SQL y el cliente discrepan en estos casos').toEqual([]);
  });

  it('la simulación rechaza al menos un caso de cada familia (la batería no es vacía)', () => {
    const rechazados = CASOS.filter((c) => validarEnServidor(c.fila, c.tsExistente ?? null) !== null);
    expect(rechazados.length).toBeGreaterThan(30);
    const aceptados = CASOS.filter((c) => validarEnServidor(c.fila, c.tsExistente ?? null) === null);
    expect(aceptados.length).toBeGreaterThan(10);
  });

  it('divergencia documentada: la marca con decimales la salta el servidor y la acepta el cliente', () => {
    // La columna `ts` es bigint: una marca con decimales no se puede
    // guardar (la 0003 abortaba el lote entero al castear). El servidor
    // la salta; el cliente la acepta (es un número finito). La app
    // siempre escribe ms enteros (Date.now()), así que el caso solo
    // puede venir de una llamada RPC hecha a mano. Ver la cabecera de
    // la migración 0005 («DIVERGENCIAS CONOCIDAS»).
    const caso = fila('productos', 'p1', { nombre: 'Café', precio: 10 }, { ts: AHORA - 1000.5 });
    expect(validarEnServidor(caso)).toBe('marca temporal inválida');
    expect(validarFilaRemota(caso)).toBeNull();
  });
});
