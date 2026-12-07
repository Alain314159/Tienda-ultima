/**
 * Migración 0004: tiempo real por tienda (Lote A9a, opción A / D8).
 *
 * Qué verifica este archivo (sin tocar el proyecto real de Supabase):
 *  A. Análisis estático del SQL de `supabase/migrations/0004_tiempo_real.sql`:
 *     los resolutores sin parámetros, la política SELECT estrecha por tienda
 *     con el cerrojo por rol, la publicación `supabase_realtime`, los
 *     permisos (SELECT solo a authenticated, nada a anon, sin escritura
 *     directa) y la idempotencia están escritos como dice el plan.
 *  B. Simulación en JS ("política SELECT por tienda") que replica la regla
 *     del SQL fila por fila (resolución de tienda, cerrojo por rol,
 *     revocación inmediata, aislamiento entre tiendas) y comprueba los 5
 *     casos de la verificación: dueño, miembro activo, otra tienda, sin
 *     membresía y revocado. La entrega Realtime se simula como la misma
 *     regla aplicada al evento: Realtime evalúa la política en cada cambio,
 *     así que quien no puede leer la fila tampoco recibe su evento.
 *  C. Coherencia con la 0003: la política usa el mismo resolutor y la misma
 *     lista de 8 tablas que `sync_tirar`; Realtime y el tirón nunca
 *     discrepan sobre qué ve cada uno.
 *
 * HONESTIDAD: A verifica el TEXTO del SQL; B verifica la LÓGICA tal como
 * está replicada en JS. Ninguno ejecuta el SQL en Postgres. La verificación
 * real (aplicar la 0004 en el proyecto y correr los 5 casos con usuarios de
 * prueba, con suscripción Realtime de verdad) está en
 * `tests/migracion-0004-verificacion-real.mjs`: se corre con node contra el
 * proyecto real (requiere CONFIRM_REAL_PROJECT=1) y borra sus usuarios y
 * filas de prueba al terminar. Lo que NO se puede verificar sin el proyecto
 * real: el JWT de Supabase Auth (aquí `auth.uid()` es un stub), la RLS vía
 * PostgREST y la entrega `postgres_changes`.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { TABLAS_SINCRONIZABLES } from '../src/sync/tipos';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SQL = readFileSync(join(RAIZ, 'supabase/migrations/0004_tiempo_real.sql'), 'utf8');
const SQL_0003 = readFileSync(join(RAIZ, 'supabase/migrations/0003_miembros_tienda.sql'), 'utf8');

/** Tablas que el empleado ve: las mismas 8 del cerrojo por rol de la 0003 (D2). */
const TABLAS_EMPLEADO = ['productos', 'lotes', 'ventas', 'fiados', 'empleados', 'dispositivos', 'miembros', 'avisos'];

/** Extrae todas las listas `array[...]` del SQL, como arrays de strings. */
function listasArray(sql) {
  return [...sql.matchAll(/array\[([\s\S]*?)\]/g)].map((m) => [...m[1].matchAll(/'([^']+)'/g)].map((s) => s[1]));
}

describe('0004: análisis estático del SQL', () => {
  it('los resolutores propios no tienen parámetros y son SECURITY DEFINER', () => {
    for (const fn of ['public.mi_tienda()', 'public.mi_rol()']) {
      expect(SQL).toContain(`create or replace function ${fn}`);
    }
    expect(SQL).toContain('security definer');
    // Sin parámetros: no revelan la tienda ni el rol de otro usuario.
    expect(SQL).not.toMatch(/mi_tienda\(uid/);
    expect(SQL).not.toMatch(/mi_rol\(uid/);
    expect(SQL).toContain('select public.tienda_de((select auth.uid()))');
    expect(SQL).toContain('select public.rol_en_tienda((select auth.uid()))');
    // Solo authenticated los ejecuta; nadie más (ni anon ni public).
    for (const fn of ['mi_tienda()', 'mi_rol()']) {
      expect(SQL).toContain(`revoke all on function public.${fn} from public, anon`);
      expect(SQL).toContain(`grant execute on function public.${fn} to authenticated`);
    }
  });

  it('NO da EXECUTE sobre tienda_de/rol_en_tienda (desviación del borrador, más estrecha)', () => {
    // El borrador de SINCRONIZACION.md daba EXECUTE sobre los resolutores
    // parametrizados; la 0004 usa envoltorios sin parámetros en su lugar,
    // para que nadie pueda averiguar la tienda de otro usuario por RPC.
    expect(SQL).not.toContain('grant execute on function public.tienda_de');
    expect(SQL).not.toContain('grant execute on function public.rol_en_tienda');
    // Y los resolutores de la 0003 siguen sin tocarse.
    expect(SQL_0003).not.toContain('grant execute on function public.tienda_de');
    expect(SQL_0003).not.toContain('grant execute on function public.rol_en_tienda');
  });

  it('la política SELECT es por tienda y con el cerrojo por rol (D2)', () => {
    expect(SQL).toContain('create policy sync_registros_select_tienda on public.sync_registros');
    expect(SQL).toContain('for select to authenticated');
    expect(SQL).toContain('user_id = (select public.mi_tienda())');
    expect(SQL).toContain("(select public.mi_rol()) = 'jefe'");
    const listas = listasArray(SQL);
    const cerrojo = listas.find((l) => l.length === 8);
    expect(cerrojo, 'el cerrojo por rol debe tener 8 tablas').toBeDefined();
    expect([...cerrojo].sort()).toEqual([...TABLAS_EMPLEADO].sort());
    // El empleado NO ve por Realtime ni por lectura directa las tablas del jefe.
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

  it('la política coincide con sync_tirar: mismo resolutor, misma lista de 8 tablas', () => {
    // Si Realtime y el tirón discreparan, el jefe vería en vivo algo que el
    // tirón no le trae (o al revés). La lista larga de la 0003 es el CHECK
    // (21); la corta (8), el cerrojo por rol: tiene que ser la misma que aquí.
    const cerrojo0003 = listasArray(SQL_0003).find((l) => l.length === 8);
    const cerrojo0004 = listasArray(SQL).find((l) => l.length === 8);
    expect(cerrojo0003).toBeDefined();
    expect(cerrojo0004).toBeDefined();
    expect([...cerrojo0004].sort()).toEqual([...cerrojo0003].sort());
    expect(SQL_0003).toContain('r.user_id = tienda');
    expect(SQL).toContain('user_id = (select public.mi_tienda())');
  });

  it('la tabla entra en la publicación supabase_realtime (idempotente)', () => {
    expect(SQL).toContain('alter publication supabase_realtime add table public.sync_registros');
    // Idempotente: solo se añade si no está ya (re-ejecutar no rompe nada).
    expect(SQL).toMatch(/pg_publication_tables[\s\S]*?pubname = 'supabase_realtime'/);
    expect(SQL).toMatch(/tablename = 'sync_registros'/);
  });

  it('permisos: SELECT solo a authenticated, nada a anon, sin escritura directa', () => {
    expect(SQL).toContain('grant select on table public.sync_registros to authenticated');
    expect(SQL).toContain('revoke all on table public.sync_registros from anon');
    expect(SQL).not.toContain('grant select on table public.sync_registros to anon');
    expect(SQL).not.toContain('grant select on table public.sync_registros to public');
    // Solo política SELECT: ningún INSERT/UPDATE/DELETE. Escribir sigue
    // siendo solo por sync_empujar (SECURITY DEFINER).
    expect(SQL).not.toMatch(/create policy \S+ on public\.sync_registros\s*\n?\s*for (insert|update|delete)/i);
    expect(SQL).not.toContain('grant insert on table public.sync_registros');
    expect(SQL).not.toContain('grant update on table public.sync_registros');
    expect(SQL).not.toContain('grant delete on table public.sync_registros');
  });

  it('la 0004 NO toca la 0003: no redefine sus funciones ni su tabla ni su CHECK', () => {
    // A nivel de sentencia (los nombres aparecen en los comentarios del
    // encabezado, que explican qué NO se toca: por eso se comprueban las
    // definiciones, no las menciones).
    expect(SQL).not.toContain('create or replace function public.sync_empujar');
    expect(SQL).not.toContain('create or replace function public.sync_tirar');
    expect(SQL).not.toContain('create or replace function public.agregar_miembro');
    expect(SQL).not.toContain('create or replace function public.revocar_miembro');
    expect(SQL).not.toContain('create table if not exists public.miembros_tienda');
    expect(SQL).not.toContain('sync_registros_tabla_chk');
  });

  it('no hace falta REPLICA IDENTITY FULL: Realtime es solo la campana', () => {
    // La sentencia, no la mención: el encabezado del SQL explica POR QUÉ
    // no se pone (con la identidad por defecto basta, porque la app re-tira
    // la fila completa con sync_tirar). Un /replica identity full/ a secas
    // daría falso positivo con ese comentario.
    expect(SQL).not.toMatch(/alter\s+table\s+\S+\s+replica\s+identity\s+full/i);
    expect(SQL).toContain('sync_tirar');
  });

  it('la migración es idempotente y avisa a PostgREST al final', () => {
    for (const marca of [
      'create or replace function',
      'drop policy if exists sync_registros_select_tienda',
      "notify pgrst, 'reload schema'",
    ]) {
      expect(SQL).toContain(marca);
    }
    expect(SQL).not.toContain('drop function');
    expect(SQL).not.toContain('drop table');
  });

  it('no toca la app ni la versión: solo SQL de servidor (funciones, política, publicación, permisos)', () => {
    // Este lote es SOLO servidor: ni tiempoReal.ts ni TiendaAhoraView (A9b)
    // ni nube.ts ni ningún archivo de src/ se crean ni se modifican aquí.
    // A nivel de sentencia: sin DDL de tablas ni DML; solo funciones,
    // política, publicación y permisos (los nombres de la app aparecen en
    // los comentarios del encabezado, que explican qué NO se toca).
    expect(SQL).not.toMatch(/alter table/i);
    expect(SQL).not.toMatch(/insert into/i);
    expect(SQL).not.toMatch(/^\s*update\s+\w+/im);
    expect(SQL).not.toContain('package.json');
  });

  it('existe el script de verificación real con los 5 casos', () => {
    const ruta = join(RAIZ, 'tests/migracion-0004-verificacion-real.mjs');
    expect(existsSync(ruta)).toBe(true);
    const script = readFileSync(ruta, 'utf8');
    for (const marca of [
      'CONFIRM_REAL_PROJECT',
      'postgres',
      'sync_registros',
      'agregar_miembro',
      'revocar_miembro',
      'sync_empujar',
    ]) {
      expect(script).toContain(marca);
    }
    // El script borra sus usuarios y filas de prueba al terminar.
    expect(script).toMatch(/prueba-a9a-/);
    expect(script).toContain('finally');
  });
});

/**
 * Política SELECT por tienda: replica la regla del SQL 0004 en JS.
 * `puedeLeer` es la lectura directa (PostgREST); `recibeRealtime` es la
 * entrega `postgres_changes` del mismo cambio: Realtime evalúa la política
 * en cada evento, así que ambas son la misma regla. Si el SQL y esta
 * simulación discrepan, el que manda es el SQL.
 */
function politicaPorTienda() {
  const filas = []; // { user_id, tabla, registro_id, datos }
  const miembros = new Map(); // miembro_id -> { tienda_id, activo }

  const tiendaDe = (yo) => {
    const m = miembros.get(yo);
    return m && m.activo ? m.tienda_id : yo;
  };
  const rolDe = (yo) => {
    const m = miembros.get(yo);
    return m && m.activo ? 'empleado' : 'jefe';
  };
  const puedeLeer = (yo, fila) => {
    if (!yo) return false;
    if (fila.user_id !== tiendaDe(yo)) return false;
    if (rolDe(yo) === 'jefe') return true;
    return TABLAS_EMPLEADO.includes(fila.tabla);
  };

  return {
    tiendaDe,
    rolDe,
    puedeLeer,
    // Realtime entrega el evento exactamente cuando la política deja leer la fila.
    recibeRealtime: (yo, fila) => puedeLeer(yo, fila),
    agregarMiembro(yo, miembro) {
      if (!yo) throw new Error('sin-sesion');
      if (!miembro || miembro === yo) throw new Error('miembro-invalido');
      miembros.set(miembro, { tienda_id: yo, activo: true });
    },
    revocarMiembro(yo, miembro) {
      if (!yo) throw new Error('sin-sesion');
      const actual = miembros.get(miembro);
      if (actual && actual.tienda_id === yo) actual.activo = false;
    },
    // Subida por sync_empujar (0003): se guarda bajo el uid del dueño.
    empujar(yo, fila) {
      if (!yo) throw new Error('sin-sesion');
      const guardada = { ...fila, user_id: tiendaDe(yo) };
      filas.push(guardada);
      return guardada;
    },
    leerDirecto(yo) {
      return filas.filter((f) => puedeLeer(yo, f));
    },
  };
}

const JEFE = 'uid-jefe-1';
const JEFE2 = 'uid-jefe-2';
const EMPLEADO = 'uid-empleado-1';
const NADIE = 'uid-sin-tienda';

describe('0004: comportamiento (simulación de la política SELECT por tienda)', () => {
  it('caso 1: el dueño ve sus filas por Realtime y por lectura directa, incluidas las de caja', () => {
    const nube = politicaPorTienda();
    const venta = nube.empujar(JEFE, { tabla: 'ventas', registro_id: 'v1' });
    const arqueo = nube.empujar(JEFE, { tabla: 'arqueos', registro_id: 'a1' });
    expect(nube.recibeRealtime(JEFE, venta)).toBe(true);
    expect(nube.recibeRealtime(JEFE, arqueo)).toBe(true);
    expect(
      nube
        .leerDirecto(JEFE)
        .map((f) => f.registro_id)
        .sort()
    ).toEqual(['a1', 'v1']);
  });

  it('caso 2: un miembro activo ve las filas de su tienda por Realtime, pero no las de caja', () => {
    const nube = politicaPorTienda();
    nube.agregarMiembro(JEFE, EMPLEADO);
    const venta = nube.empujar(JEFE, { tabla: 'ventas', registro_id: 'v1' });
    const arqueo = nube.empujar(JEFE, { tabla: 'arqueos', registro_id: 'a1' });
    const producto = nube.empujar(EMPLEADO, { tabla: 'productos', registro_id: 'p1' });
    // Lo que sube el empleado se guarda bajo el uid del dueño y lo ve el jefe.
    expect(producto.user_id).toBe(JEFE);
    expect(nube.recibeRealtime(EMPLEADO, venta)).toBe(true);
    expect(nube.recibeRealtime(EMPLEADO, producto)).toBe(true);
    expect(nube.recibeRealtime(EMPLEADO, arqueo)).toBe(false);
    expect(
      nube
        .leerDirecto(EMPLEADO)
        .map((f) => f.registro_id)
        .sort()
    ).toEqual(['p1', 'v1']);
    expect(
      nube
        .leerDirecto(JEFE)
        .map((f) => f.registro_id)
        .sort()
    ).toEqual(['a1', 'p1', 'v1']);
  });

  it('caso 3: una cuenta de OTRA tienda NO ve nada, ni por Realtime ni por lectura directa', () => {
    const nube = politicaPorTienda();
    nube.agregarMiembro(JEFE2, EMPLEADO);
    const venta = nube.empujar(JEFE, { tabla: 'ventas', registro_id: 'v1' });
    const propia = nube.empujar(JEFE2, { tabla: 'ventas', registro_id: 'v2' });
    expect(nube.recibeRealtime(JEFE2, venta)).toBe(false);
    expect(nube.recibeRealtime(EMPLEADO, venta)).toBe(false);
    expect(nube.leerDirecto(JEFE2).map((f) => f.registro_id)).toEqual(['v2']);
    expect(nube.leerDirecto(EMPLEADO).map((f) => f.registro_id)).toEqual(['v2']);
    // Ni siquiera el 403 de noviembre cambia de sentido: fuera de tu tienda,
    // la política no deja pasar ninguna fila.
    expect(nube.leerDirecto(JEFE).map((f) => f.registro_id)).toEqual(['v1']);
  });

  it('caso 4: una cuenta sin membresía no ve nada de la tienda (solo su tienda propia vacía)', () => {
    const nube = politicaPorTienda();
    const venta = nube.empujar(JEFE, { tabla: 'ventas', registro_id: 'v1' });
    expect(nube.recibeRealtime(NADIE, venta)).toBe(false);
    expect(nube.leerDirecto(NADIE)).toEqual([]);
    // Sin sesión, tampoco: la política es `to authenticated`.
    expect(nube.puedeLeer(null, venta)).toBe(false);
    expect(nube.recibeRealtime(null, venta)).toBe(false);
  });

  it('caso 5: un miembro revocado deja de ver al instante (Realtime y lectura directa)', () => {
    const nube = politicaPorTienda();
    nube.agregarMiembro(JEFE, EMPLEADO);
    const venta = nube.empujar(JEFE, { tabla: 'ventas', registro_id: 'v1' });
    expect(nube.recibeRealtime(EMPLEADO, venta)).toBe(true);
    expect(nube.leerDirecto(EMPLEADO)).toHaveLength(1);
    nube.revocarMiembro(JEFE, EMPLEADO);
    // La política se evalúa en cada lectura y en cada evento: el corte es
    // inmediato, sin esperar a que el teléfono sincronice ni a que caduque nada.
    expect(nube.recibeRealtime(EMPLEADO, venta)).toBe(false);
    expect(nube.leerDirecto(EMPLEADO)).toEqual([]);
    // Lo que suba revocado ya no va a la tienda del jefe (resuelve su uid).
    const suya = nube.empujar(EMPLEADO, { tabla: 'ventas', registro_id: 'v-revocado' });
    expect(suya.user_id).toBe(EMPLEADO);
    expect(nube.leerDirecto(JEFE).map((f) => f.registro_id)).toEqual(['v1']);
    // Re-activar devuelve el acceso al instante.
    nube.agregarMiembro(JEFE, EMPLEADO);
    expect(nube.recibeRealtime(EMPLEADO, venta)).toBe(true);
  });

  it('la política no deja ver filas de otra tabla por el rol: el cerrojo es por tabla, no por fila', () => {
    const nube = politicaPorTienda();
    nube.agregarMiembro(JEFE, EMPLEADO);
    const tablasJefe = [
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
    ];
    for (const tabla of tablasJefe) {
      const fila = nube.empujar(JEFE, { tabla, registro_id: `${tabla}-1` });
      expect(nube.recibeRealtime(EMPLEADO, fila)).toBe(false);
      expect(nube.recibeRealtime(JEFE, fila)).toBe(true);
    }
    expect(nube.leerDirecto(EMPLEADO)).toEqual([]);
    expect(nube.leerDirecto(JEFE)).toHaveLength(tablasJefe.length);
  });
});
