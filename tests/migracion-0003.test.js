/**
 * Migración 0003: membresía de tienda + CHECK + cerrojo por rol (Lote A3).
 *
 * Qué verifica este archivo (sin tocar el proyecto real de Supabase):
 *  A. Análisis estático del SQL de `supabase/migrations/0003_miembros_tienda.sql`:
 *     la tabla, los resolutores, el CHECK, las funciones reescritas, el cerrojo
 *     por rol, los índices y la idempotencia están escritos como dice el plan.
 *  B. Simulación en JS ("nube con membresía") que replica las reglas del SQL
 *     fila por fila (resolución de tienda, guardado bajo el uid del dueño,
 *     cerrojo por rol, revocación inmediata, aislamiento entre tiendas) y
 *     comprueba cada escenario del plan backend §3.2 y la decisión D2.
 *  C. Rendimiento: la migración crea los índices que evitan el escaneo completo
 *     en el tirón por tienda y en el resolutor de membresía; el archivo
 *     `tests/migracion-0003-explain.sql` deja las consultas EXPLAIN listas para
 *     medir el plan real contra Postgres (local o proyecto real, tras aplicar).
 *
 * HONESTIDAD: A y C verifican el TEXTO del SQL; B verifica la LÓGICA tal como
 * está replicada en JS. Ninguno ejecuta el SQL en Postgres. La verificación
 * real (aplicar 0001+0002+0003 en Postgres y correr los escenarios con
 * usuarios de prueba, más el EXPLAIN con datos) está en
 * `tests/migracion-0003-verificacion-local.sql`: se corre con psql contra un
 * Postgres local vacío (con un stub de auth) y falla a la primera
 * comprobación que no pase. Lo que NO se puede verificar sin el proyecto
 * real: el JWT de Supabase Auth (aquí `auth.uid()` es un stub), la RLS vía
 * PostgREST y el Realtime. Eso queda para cuando Alain autorice aplicar.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SQL = readFileSync(join(RAIZ, 'supabase/migrations/0003_miembros_tienda.sql'), 'utf8');
const SQL_0001 = readFileSync(join(RAIZ, 'supabase/migrations/0001_sync_nube.sql'), 'utf8');

/** Tablas nuevas del Lote A1: aún no están en TABLAS_SINCRONIZABLES, pero el servidor ya las acepta. */
const TABLAS_PENDIENTES_A1 = ['empleados', 'dispositivos', 'miembros', 'avisos'];

/** Tablas que el empleado baja por el cerrojo por rol (decisión D2). */
const TABLAS_EMPLEADO = ['productos', 'lotes', 'ventas', 'fiados', 'empleados', 'dispositivos', 'miembros', 'avisos'];

/** Extrae todas las listas `array[...]` del SQL, como arrays de strings. */
function listasArray(sql) {
  return [...sql.matchAll(/array\[([\s\S]*?)\]/g)].map((m) => [...m[1].matchAll(/'([^']+)'/g)].map((s) => s[1]));
}

describe('0003: análisis estático del SQL', () => {
  it('el CHECK cubre las 17 tablas de la app + las 4 nuevas de A1 (21 valores)', () => {
    const listas = listasArray(SQL);
    // La lista larga es el CHECK; la corta (8), el cerrojo por rol.
    const check = listas.find((l) => l.length === 21);
    expect(check, 'el CHECK debe tener 21 valores').toBeDefined();
    expect(new Set(check).size).toBe(21);
    // clientes entra en el CHECK recién en la 0007 (oleada 1): en la
    // 0003 histórica todavía no viajaba.
    for (const t of TABLAS_SINCRONIZABLES.filter((tabla) => tabla !== 'clientes')) expect(check).toContain(t);
    expect(check).not.toContain('clientes');
    for (const t of TABLAS_PENDIENTES_A1) expect(check).toContain(t);
    // Sin extras: todo valor del CHECK es una tabla de la app o una de A1.
    for (const t of check) {
      // pasivos/auditorias: históricas en el CHECK; ya no sincronizan
      // desde el cliente (recorte 2026-12-22) pero el servidor las
      // sigue aceptando de un teléfono viejo en OTA.
      expect(
        TABLAS_SINCRONIZABLES.includes(t) || TABLAS_PENDIENTES_A1.includes(t) || ['pasivos', 'auditorias'].includes(t)
      ).toBe(true);
    }
  });

  it('cierra el hueco de fiados: la 0001 no lo tenía y la 0003 sí', () => {
    const check0001 = listasArray(SQL_0001).find((l) => l.length >= 15);
    expect(check0001).not.toContain('fiados');
    const check = listasArray(SQL).find((l) => l.length === 21);
    expect(check).toContain('fiados');
  });

  it('la tabla miembros_tienda tiene las columnas y reglas del plan §3.2', () => {
    expect(SQL).toContain('create table if not exists public.miembros_tienda');
    for (const col of [
      'tienda_id uuid',
      'miembro_id uuid',
      "rol text not null default 'empleado'",
      'activo boolean not null default true',
      'creado_en timestamptz',
    ]) {
      expect(SQL).toContain(col);
    }
    expect(SQL).toContain('constraint miembros_tienda_pk primary key (tienda_id, miembro_id)');
    expect(SQL).toContain("check (rol = 'empleado')");
    expect(SQL).toContain('check (tienda_id <> miembro_id)');
    expect(SQL).toContain('alter table public.miembros_tienda enable row level security');
    expect(SQL).toContain('revoke all on table public.miembros_tienda from anon, authenticated');
  });

  it('los resolutores existen, son SECURITY DEFINER y no se pueden llamar desde el cliente', () => {
    for (const fn of ['public.tienda_de(uid uuid)', 'public.rol_en_tienda(uid uuid)']) {
      expect(SQL).toContain(`create or replace function ${fn}`);
    }
    for (const fn of ['public.tienda_de(uuid)', 'public.rol_en_tienda(uuid)']) {
      expect(SQL).toContain(`revoke all on function ${fn} from public, anon`);
    }
    expect(SQL).toContain('security definer');
    // tienda_de: miembro activo -> tienda del jefe; si no, el propio uid.
    expect(SQL).toMatch(/miembro_id = uid and m\.activo/);
    expect(SQL).toContain('coalesce(');
    // rol_en_tienda: empleado con membresía activa, jefe si no.
    expect(SQL).toContain("then 'empleado' else 'jefe'");
  });

  it('sync_empujar guarda bajo el uid del DUEÑO y mantiene las reglas de la 0001', () => {
    expect(SQL).toContain('create or replace function public.sync_empujar(filas jsonb)');
    expect(SQL).toContain('tienda := public.tienda_de(yo)');
    expect(SQL).toContain("values (tienda, f->>'tabla'");
    expect(SQL).not.toMatch(/values \(dueno, f->>'tabla'/);
    // Reglas que no cambian: sin sesión, lote, fila, LWW, borrado como lápida.
    expect(SQL).toContain("raise exception 'sin-sesion'");
    expect(SQL).toContain("raise exception 'lote-invalido'");
    expect(SQL).toContain("raise exception 'fila-invalida'");
    expect(SQL).toContain('jsonb_array_length(filas) > 5000');
    expect(SQL).toContain('where (excluded.ts, excluded.dispositivo) > (r.ts, r.dispositivo)');
    expect(SQL).toContain("case when es_borrado then null else f->'datos' end");
  });

  it('sync_tirar baja solo lo del dueño de tu tienda y aplica el cerrojo por rol (D2)', () => {
    expect(SQL).toContain('create or replace function public.sync_tirar(desde bigint, limite integer)');
    expect(SQL).toContain('r.user_id = tienda');
    expect(SQL).toContain('r.version > desde');
    expect(SQL).toContain('order by r.version');
    expect(SQL).toContain('limit least(coalesce(limite, 5000), 5000)');
    // El rol se resuelve una sola vez por llamada, no por fila (skill supabase-vue).
    expect(SQL).toContain("es_empleado := public.rol_en_tienda(yo) = 'empleado'");
    expect(SQL).toContain('(not es_empleado');
    const listas = listasArray(SQL);
    const cerrojo = listas.find((l) => l.length === 8);
    expect(cerrojo, 'el cerrojo por rol debe tener 8 tablas').toBeDefined();
    expect([...cerrojo].sort()).toEqual([...TABLAS_EMPLEADO].sort());
    // El empleado NO baja caja, cierres, compras ni el resto de tablas del jefe.
    for (const t of [
      'compras',
      'ajustes',
      'arqueos',
      'movCaja',
      'cierres',
      'capital',
      'retiros',
      'socios',
      'distribuciones',
      'gastos',
      'pasivos',
      'auditorias',
      'turnos',
    ]) {
      expect(cerrojo).not.toContain(t);
    }
  });

  it('la gestión de membresía solo toca la propia tienda y es fail-closed', () => {
    expect(SQL).toContain('create or replace function public.agregar_miembro(miembro uuid)');
    expect(SQL).toContain('create or replace function public.revocar_miembro(miembro uuid)');
    // tienda_id siempre es auth.uid(): nunca viene de parámetro.
    expect(SQL).toContain("values (yo, miembro, 'empleado', true)");
    expect(SQL).toContain('where tienda_id = yo and miembro_id = miembro');
    expect(SQL).toContain("raise exception 'miembro-en-otra-tienda'");
    expect(SQL).toContain("raise exception 'miembro-invalido'");
    // Permisos como en la 0001: solo authenticated ejecuta.
    for (const fn of [
      'sync_empujar(jsonb)',
      'sync_tirar(bigint, integer)',
      'agregar_miembro(uuid)',
      'revocar_miembro(uuid)',
    ]) {
      expect(SQL).toContain(`grant execute on function public.${fn} to authenticated`);
      expect(SQL).toContain(`revoke all on function public.${fn} from public, anon`);
    }
  });

  it('la 0003 NO abre lectura directa ni Realtime: eso es la 0004 del Lote A9', () => {
    expect(SQL).not.toContain('grant select on table public.sync_registros');
    // Sin `alter publication` ni política: la 0003 no toca Realtime (el
    // nombre `supabase_realtime` solo aparece en los comentarios, como
    // referencia a la 0004 que lo hará).
    expect(SQL).not.toMatch(/alter publication/i);
    expect(SQL).not.toMatch(/create policy/i);
    expect(SQL).toContain('0004');
  });

  it('la migración es idempotente y avisa a PostgREST al final', () => {
    for (const marca of [
      'create table if not exists',
      // CREATE OR REPLACE (no DROP): si se re-ejecuta, el DROP de un helper
      // fallaría porque sync_empujar/sync_tirar dependen de él.
      'create or replace function',
      'drop constraint if exists',
      'create unique index if not exists',
      'create index if not exists',
      "notify pgrst, 'reload schema'",
    ]) {
      expect(SQL).toContain(marca);
    }
    expect(SQL).not.toContain('drop function');
  });

  it('no toca la app ni la versión: solo SQL + docs', () => {
    // Este test vive fuera de src/ y el SQL no referencia archivos de la app.
    expect(SQL).not.toContain('src/');
    expect(SQL).not.toContain('package.json');
  });
});

describe('0003: índices (rendimiento del camino con internet)', () => {
  it('el tirón por tienda usa (user_id, version): sin Seq Scan de sync_registros', () => {
    expect(SQL).toContain(
      'create index if not exists sync_registros_tienda_version_idx\n  on public.sync_registros (user_id, version)'
    );
  });

  it('el resolutor usa el índice parcial (miembro_id) WHERE activo, que además impone una sola tienda activa', () => {
    expect(SQL).toContain(
      'create unique index if not exists miembros_tienda_miembro_activo_idx\n  on public.miembros_tienda (miembro_id)\n  where activo'
    );
  });

  it('existe el archivo de verificación EXPLAIN con las dos consultas calientes', () => {
    const ruta = join(RAIZ, 'tests/migracion-0003-explain.sql');
    expect(existsSync(ruta)).toBe(true);
    const explain = readFileSync(ruta, 'utf8');
    // Tirón por tienda: igualdad por user_id + rango por version + orden por version.
    expect(explain).toMatch(/user_id = .* AND r\.version > .*ORDER BY r\.version/s);
    expect(explain).toContain('sync_registros_tienda_version_idx');
    // Resolutor: miembro_id + activo.
    expect(explain).toMatch(/miembro_id = .* AND m\.activo/s);
    expect(explain).toContain('miembros_tienda_miembro_activo_idx');
    // La expectativa queda escrita: Index Scan, sin Seq Scan.
    expect(explain).toContain('Index Scan');
    expect(explain).toContain('Seq Scan');
  });
});

/**
 * Nube falsa con membresía: replica las reglas del SQL 0003 en JS, con la
 * misma firma y los mismos errores ('sin-sesion', 'lote-invalido',
 * 'fila-invalida', 'miembro-invalido', 'miembro-en-otra-tienda'). Si el SQL
 * y esta simulación discrepan, el que manda es el SQL: hay que corregir la
 * simulación (o el SQL) hasta que digan lo mismo.
 */
const CHECK_0003 = [...TABLAS_SINCRONIZABLES, ...TABLAS_PENDIENTES_A1];

function nubeConMembresia() {
  const porTienda = new Map(); // tienda_id -> Map('tabla|id' -> fila)
  const miembros = new Map(); // miembro_id -> { tienda_id, activo }
  let version = 0;

  const filasDe = (tienda) => {
    if (!porTienda.has(tienda)) porTienda.set(tienda, new Map());
    return porTienda.get(tienda);
  };
  const tiendaDe = (yo) => {
    const m = miembros.get(yo);
    return m && m.activo ? m.tienda_id : yo;
  };
  const esEmpleado = (yo) => {
    const m = miembros.get(yo);
    return !!(m && m.activo);
  };

  return {
    tiendaDe,
    esEmpleado,
    agregarMiembro(yo, miembro) {
      if (!yo) throw new Error('sin-sesion');
      if (!miembro || miembro === yo) throw new Error('miembro-invalido');
      const actual = miembros.get(miembro);
      if (actual && actual.activo && actual.tienda_id !== yo) {
        throw new Error('miembro-en-otra-tienda');
      }
      miembros.set(miembro, { tienda_id: yo, activo: true });
    },
    revocarMiembro(yo, miembro) {
      if (!yo) throw new Error('sin-sesion');
      if (!miembro) throw new Error('miembro-invalido');
      const actual = miembros.get(miembro);
      if (actual && actual.tienda_id === yo) actual.activo = false;
    },
    empujar(yo, lote) {
      if (!yo) throw new Error('sin-sesion');
      if (!Array.isArray(lote) || lote.length > 5000) throw new Error('lote-invalido');
      const tienda = tiendaDe(yo);
      let aceptadas = 0;
      for (const f of lote) {
        if (!f.tabla || !f.id || !f.dispositivo || f.ts == null) throw new Error('fila-invalida');
        if (!CHECK_0003.includes(f.tabla)) throw new Error('tabla-no-permitida');
        const m = filasDe(tienda);
        const clave = `${f.tabla}|${f.id}`;
        const actual = m.get(clave);
        const gana = !actual || f.ts > actual.ts || (f.ts === actual.ts && f.dispositivo > actual.dispositivo);
        if (gana) {
          m.set(clave, {
            ...f,
            user_id: tienda,
            borrado: !!f.borrado,
            datos: f.borrado ? null : f.datos,
            version: ++version,
          });
          aceptadas += 1;
        }
      }
      return aceptadas;
    },
    tirar(yo, desde = 0, limite = 5000) {
      if (!yo) return [];
      const tienda = tiendaDe(yo);
      const empleado = esEmpleado(yo);
      return [...filasDe(tienda).values()]
        .filter((f) => f.version > desde)
        .filter((f) => !empleado || TABLAS_EMPLEADO.includes(f.tabla))
        .sort((a, b) => a.version - b.version)
        .slice(0, Math.min(limite ?? 5000, 5000));
    },
  };
}

const JEFE = 'uid-jefe-1';
const JEFE2 = 'uid-jefe-2';
const EMPLEADO = 'uid-empleado-1';
const EMPLEADO2 = 'uid-empleado-2';
const NADIE = 'uid-sin-tienda';

const fila = (tabla, id, ts, dispositivo = 'dev_jefe', datos = { id }) => ({ tabla, id, ts, dispositivo, datos });

describe('0003: comportamiento (simulación de las reglas del SQL)', () => {
  it('el jefe sigue igual que en la 0001: empuja y tira de su propia tienda', () => {
    const nube = nubeConMembresia();
    expect(nube.empujar(JEFE, [fila('productos', 'p1', 100)])).toBe(1);
    const bajadas = nube.tirar(JEFE, 0);
    expect(bajadas.map((f) => f.id)).toEqual(['p1']);
    expect(bajadas[0].user_id).toBe(JEFE);
    // Sin sesión: empujar falla, tirar devuelve vacío (como la 0001).
    expect(() => nube.empujar(null, [fila('productos', 'p1', 100)])).toThrow('sin-sesion');
    expect(nube.tirar(null, 0)).toEqual([]);
  });

  it('un lote con un fiado ya no se rechaza (hueco del CHECK cerrado)', () => {
    const nube = nubeConMembresia();
    expect(nube.empujar(JEFE, [fila('fiados', 'f1', 100)])).toBe(1);
    expect(nube.tirar(JEFE, 0).map((f) => f.tabla)).toContain('fiados');
    // El CHECK sigue existiendo: una tabla que no viaja se rechaza.
    // clientes sí viaja desde la 0007; config sigue sin viajar nunca.
    expect(() => nube.empujar(JEFE, [fila('config', 'cfg', 100)])).toThrow('tabla-no-permitida');
  });

  it('el empleado con membresía empuja bajo el uid del DUEÑO, con su dispositivo como marca', () => {
    const nube = nubeConMembresia();
    nube.agregarMiembro(JEFE, EMPLEADO);
    expect(nube.empujar(EMPLEADO, [fila('ventas', 'v1', 200, 'dev_empleado')])).toBe(1);
    const delJefe = nube.tirar(JEFE, 0);
    expect(delJefe.map((f) => f.id)).toEqual(['v1']);
    expect(delJefe[0].user_id).toBe(JEFE);
    expect(delJefe[0].dispositivo).toBe('dev_empleado');
    // El otro miembro de la tienda también la ve.
    nube.agregarMiembro(JEFE, EMPLEADO2);
    expect(nube.tirar(EMPLEADO2, 0).map((f) => f.id)).toEqual(['v1']);
  });

  it('el empleado solo baja sus 8 tablas (D2): ni caja ni cierres ni compras', () => {
    const nube = nubeConMembresia();
    nube.agregarMiembro(JEFE, EMPLEADO);
    nube.empujar(JEFE, [
      fila('productos', 'p1', 100),
      fila('ventas', 'v1', 101),
      fila('fiados', 'f1', 102),
      fila('compras', 'c1', 103),
      fila('arqueos', 'a1', 104),
      fila('cierres', 'ci1', 105),
      fila('movCaja', 'm1', 106),
      fila('capital', 'k1', 107),
      fila('socios', 's1', 108),
      fila('turnos', 't1', 109),
    ]);
    const delEmpleado = nube
      .tirar(EMPLEADO, 0)
      .map((f) => f.tabla)
      .sort();
    expect(delEmpleado).toEqual(['fiados', 'productos', 'ventas']);
    // El jefe baja todo, incluidas las de caja.
    expect(nube.tirar(JEFE, 0)).toHaveLength(10);
  });

  it('revocar corta al instante: el empleado ya no ve ni sube nada a la tienda', () => {
    const nube = nubeConMembresia();
    nube.agregarMiembro(JEFE, EMPLEADO);
    nube.empujar(JEFE, [fila('productos', 'p1', 100)]);
    expect(nube.tirar(EMPLEADO, 0)).toHaveLength(1);
    nube.revocarMiembro(JEFE, EMPLEADO);
    // Ya no baja nada de la tienda...
    expect(nube.tirar(EMPLEADO, 0)).toEqual([]);
    // ...y lo que sube va a su tienda propia vacía, no a la del jefe.
    nube.empujar(EMPLEADO, [fila('ventas', 'v-revocado', 200, 'dev_empleado')]);
    expect(nube.tirar(JEFE, 0).map((f) => f.id)).toEqual(['p1']);
    expect(nube.tirar(EMPLEADO, 0).map((f) => f.id)).toEqual(['v-revocado']);
    // Re-activar vuelve a dar acceso (misma fila, activo=true).
    nube.agregarMiembro(JEFE, EMPLEADO);
    expect(nube.tirar(EMPLEADO, 0).map((f) => f.id)).toEqual(['p1']);
  });

  it('sin membresía no se ve nada de la tienda, y otra tienda tampoco', () => {
    const nube = nubeConMembresia();
    nube.empujar(JEFE, [fila('productos', 'p1', 100)]);
    nube.empujar(JEFE2, [fila('productos', 'p2', 100)]);
    expect(nube.tirar(NADIE, 0)).toEqual([]);
    expect(nube.tirar(JEFE, 0).map((f) => f.id)).toEqual(['p1']);
    expect(nube.tirar(JEFE2, 0).map((f) => f.id)).toEqual(['p2']);
    // Un miembro del jefe 2 no ve la tienda del jefe 1.
    nube.agregarMiembro(JEFE2, EMPLEADO);
    expect(nube.tirar(EMPLEADO, 0).map((f) => f.id)).toEqual(['p2']);
  });

  it('un empleado, una sola tienda activa (D1)', () => {
    const nube = nubeConMembresia();
    nube.agregarMiembro(JEFE, EMPLEADO);
    expect(() => nube.agregarMiembro(JEFE2, EMPLEADO)).toThrow('miembro-en-otra-tienda');
    // Tras revocarlo en la primera, sí puede unirse a la segunda.
    nube.revocarMiembro(JEFE, EMPLEADO);
    nube.agregarMiembro(JEFE2, EMPLEADO);
    expect(nube.tiendaDe(EMPLEADO)).toBe(JEFE2);
  });

  it('agregar_miembro solo toca la propia tienda y no se puede añadir uno mismo', () => {
    const nube = nubeConMembresia();
    expect(() => nube.agregarMiembro(JEFE, JEFE)).toThrow('miembro-invalido');
    expect(() => nube.agregarMiembro(null, EMPLEADO)).toThrow('sin-sesion');
    nube.agregarMiembro(JEFE, EMPLEADO);
    expect(nube.tiendaDe(EMPLEADO)).toBe(JEFE);
    // El jefe 2 no puede revocar un miembro del jefe 1.
    nube.revocarMiembro(JEFE2, EMPLEADO);
    expect(nube.tiendaDe(EMPLEADO)).toBe(JEFE);
  });

  it('el punto de lectura y el LWW siguen como en la 0001', () => {
    const nube = nubeConMembresia();
    nube.agregarMiembro(JEFE, EMPLEADO);
    nube.empujar(JEFE, [fila('productos', 'p1', 100, 'dev_a', { id: 'p1', nombre: 'Arroz' })]);
    const v1 = nube.tirar(EMPLEADO, 0)[0].version;
    // Nada nuevo desde ese punto.
    expect(nube.tirar(EMPLEADO, v1)).toEqual([]);
    // Una edición más vieja no gana; una más nueva sí (gana el más nuevo).
    expect(nube.empujar(EMPLEADO, [fila('productos', 'p1', 90, 'dev_empleado', { id: 'p1', nombre: 'Viejo' })])).toBe(
      0
    );
    expect(nube.empujar(EMPLEADO, [fila('productos', 'p1', 110, 'dev_empleado', { id: 'p1', nombre: 'Nuevo' })])).toBe(
      1
    );
    expect(nube.tirar(JEFE, 0)[0].datos.nombre).toBe('Nuevo');
    // El borrado viaja como lápida (datos a null) y el empleado lo ve.
    expect(nube.empujar(EMPLEADO, [{ ...fila('productos', 'p1', 120, 'dev_empleado'), borrado: true }])).toBe(1);
    const bajas = nube.tirar(JEFE, v1).filter((f) => f.id === 'p1');
    const baja = bajas[bajas.length - 1];
    expect(baja.borrado).toBe(true);
    expect(baja.datos).toBeNull();
  });

  it('el límite de 5000 filas por lote y la fila inválida siguen rechazando el lote', () => {
    const nube = nubeConMembresia();
    const lote = Array.from({ length: 5001 }, (_, i) => fila('productos', `p${i}`, i));
    expect(() => nube.empujar(JEFE, lote)).toThrow('lote-invalido');
    expect(() => nube.empujar(JEFE, [{ tabla: 'productos', id: 'x' }])).toThrow('fila-invalida');
  });
});
