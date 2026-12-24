/**
 * Migración 0006: cierres de la revisión final (R6 E2/P1/M1, R2 P4/M7).
 *
 * Qué verifica este archivo (sin tocar el proyecto real de Supabase):
 *  A. Análisis estático del SQL de `supabase/migrations/0006_cierres_revision_final.sql`:
 *     `agregar_miembro` cierra el secuestro de tienda (solo-dueno,
 *     miembro-con-tienda-propia) y existe `salir_de_tienda`;
 *     `sync_empujar_detalle` aplica el cerrojo por rol en la subida y
 *     devuelve los rechazados con motivo; `sync_empujar` queda como
 *     envoltura con el mismo contrato; `sync_latido` deja de ser
 *     público; la cabecera documenta M7 (borrado "false", sin
 *     normalizar), el punto 6 evaluado y no incluido, y la precondición
 *     del keep-alive; no se abre ningún acceso nuevo ni se toca la
 *     0003/0004/0005 salvo lo declarado.
 *  B. Simulación en JS de las guardas (espejo del SQL, no del cliente):
 *     decisión de `agregar_miembro` y de `salir_de_tienda`, filtro por
 *     rol en la subida y detalle de rechazados (con `validarFilaRemota`
 *     como oráculo de contenido, cuya equivalencia con el servidor la
 *     prueba la 0005). La lista permitida del empleado se extrae DEL
 *     SQL, y se comprueba contra la lista de bajada de la 0003 y contra
 *     lo que el cliente del empleado escribe de verdad.
 *  C. Existe el script de verificación local con `psql`.
 *
 * HONESTIDAD: A verifica el TEXTO del SQL; B verifica la LÓGICA tal como
 * está replicada en JS (la simulación se escribió siguiendo el SQL, no
 * ejecutándolo). Ninguno ejecuta el SQL en Postgres. La ejecución real
 * está en `tests/migracion-0006-verificacion-local.sql` (Postgres local
 * vacío, andamio `auth` falso como en la 0003/0005). Lo que NO se puede
 * verificar sin Postgres: la sintaxis PL/pgSQL al ejecutarse, el
 * comportamiento de `raise notice` y los permisos `has_function_privilege`
 * (esos dos últimos están en el script local, no aquí).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { validarFilaRemota } from '../src/sync/motor';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SQL = readFileSync(join(RAIZ, 'supabase/migrations/0006_cierres_revision_final.sql'), 'utf8');
const SQL_0003 = readFileSync(join(RAIZ, 'supabase/migrations/0003_miembros_tienda.sql'), 'utf8');
const SQL_0005 = readFileSync(join(RAIZ, 'supabase/migrations/0005_validacion_servidor.sql'), 'utf8');

/** Las listas `array[...]` del SQL, como arrays de strings. */
function listasArray(sql) {
  return [...sql.matchAll(/array\[([\s\S]*?)\]/g)].map((m) => [...m[1].matchAll(/'([^']+)'/g)].map((s) => s[1]));
}

/** El cuerpo de una función del SQL (desde su CREATE hasta el siguiente CREATE o el final). */
function cuerpoFuncion(sql, nombre) {
  const inicio = sql.indexOf(`create or replace function public.${nombre}(`);
  expect(inicio, `el SQL debe definir ${nombre}`).toBeGreaterThan(-1);
  const resto = sql.slice(inicio);
  const siguiente = resto.indexOf('create or replace function public.', 10);
  return siguiente === -1 ? resto : resto.slice(0, siguiente);
}

/** La lista permitida del empleado en la subida, extraída DEL SQL. */
function extraerPermitidas(sql) {
  const cuerpo = cuerpoFuncion(sql, 'sync_empujar_detalle');
  const m = /array\[([\s\S]*?)\]/.exec(cuerpo);
  expect(m, 'sync_empujar_detalle debe tener la lista de tablas permitidas como array[...]').not.toBeNull();
  return [...m[1].matchAll(/'([^']+)'/g)].map((s) => s[1]);
}
const PERMITIDAS_EMPLEADO = extraerPermitidas(SQL);

describe('0006: análisis estático del SQL', () => {
  it('agregar_miembro cierra el secuestro: solo-dueno y miembro-con-tienda-propia', () => {
    const cuerpo = cuerpoFuncion(SQL, 'agregar_miembro');
    // El dueño es quien llama: tienda_id nunca viene de parámetro.
    expect(cuerpo).toContain('values (yo, miembro,');
    expect(SQL).toContain('create or replace function public.agregar_miembro(miembro uuid)');
    // Solo el dueño agrega: un empleado no puede agregar a nadie.
    expect(cuerpo).toContain("if public.rol_en_tienda(yo) = 'empleado' then");
    expect(cuerpo).toContain("raise exception 'solo-dueno'");
    // El objetivo no puede ser dueño con datos ni con empleados.
    expect(cuerpo).toContain('select 1 from public.sync_registros r where r.user_id = miembro');
    expect(cuerpo).toContain('select 1 from public.miembros_tienda m where m.tienda_id = miembro');
    expect(cuerpo).toContain("raise exception 'miembro-con-tienda-propia'");
    // Lo viejo sigue: miembro inválido, miembro en otra tienda, upsert.
    expect(cuerpo).toContain("raise exception 'sin-sesion'");
    expect(cuerpo).toContain("raise exception 'miembro-invalido'");
    expect(cuerpo).toContain("raise exception 'miembro-en-otra-tienda'");
    expect(cuerpo).toContain('on conflict (tienda_id, miembro_id) do update');
    expect(cuerpo).toContain('set activo = true, rol = ');
  });

  it('salir_de_tienda desactiva solo la propia membresía (y es idempotente)', () => {
    const cuerpo = cuerpoFuncion(SQL, 'salir_de_tienda');
    expect(cuerpo).toContain('returns void');
    expect(cuerpo).toContain("raise exception 'sin-sesion'");
    // Solo toca la fila del que llama: sin parámetros no puede tocar a nadie más.
    expect(cuerpo).toMatch(/update public\.miembros_tienda\s+set activo = false\s+where miembro_id = yo and activo;/);
    expect(cuerpo).not.toContain('miembro uuid');
  });

  it('sync_empujar_detalle: cerrojo por rol en la subida + rechazados con motivo', () => {
    const cuerpo = cuerpoFuncion(SQL, 'sync_empujar_detalle');
    expect(cuerpo).toContain('returns jsonb');
    expect(cuerpo).toContain('security definer');
    // La lista permitida es exactamente la verificada en el cliente.
    expect([...PERMITIDAS_EMPLEADO].sort()).toEqual(
      ['ventas', 'lotes', 'fiados', 'empleados', 'dispositivos', 'avisos'].sort()
    );
    expect(cuerpo).toContain("if es_empleado and not (f->>'tabla' = any (array[");
    expect(cuerpo).toContain("motivo := 'tabla no permitida para el rol empleado'");
    // Cada rechazo queda en la lista con tabla, id y motivo, y deja
    // rastro en el registro de Postgres; el lote sigue (continue).
    expect(cuerpo).toContain(
      "rechazadas := rechazadas || jsonb_build_object('tabla', f->>'tabla', 'id', f->>'id', 'motivo', motivo);"
    );
    expect(cuerpo).toContain("raise notice 'sync: fila rechazada en empujar");
    expect(cuerpo).toMatch(/if motivo is not null then[\s\S]*?continue;/);
    // La validación de contenido de la 0005 sigue corriendo por fila
    // ANTES del insert, con la marca ya guardada (reconciliada).
    expect(cuerpo).toContain('motivo := public.validar_fila_contenido(f, ts_existente);');
    expect(cuerpo).toContain('select r.ts into ts_existente from public.sync_registros r');
    // El upsert con LWW (ts, dispositivo) es idéntico al de la 0003/0005.
    expect(cuerpo).toContain('on conflict (user_id, tabla, registro_id) do update');
    expect(cuerpo).toContain('where (excluded.ts, excluded.dispositivo) > (r.ts, r.dispositivo)');
    // El retorno es aceptadas + rechazadas.
    expect(cuerpo).toContain("return jsonb_build_object('aceptadas', aceptadas, 'rechazadas', rechazadas);");
    // Los errores de lote/forma siguen igual que en la 0003/0005.
    expect(cuerpo).toContain("raise exception 'sin-sesion'");
    expect(cuerpo).toContain("raise exception 'lote-invalido'");
    expect(cuerpo).toContain("raise exception 'fila-invalida'");
    // La membresía y el rol se resuelven una sola vez por llamada.
    expect(cuerpo).toContain('tienda := public.tienda_de(yo)');
    expect(cuerpo).toContain("es_empleado := public.rol_en_tienda(yo) = 'empleado'");
  });

  it('sync_empujar queda como envoltura fina con el mismo contrato', () => {
    const cuerpo = cuerpoFuncion(SQL, 'sync_empujar');
    expect(cuerpo).toContain('returns integer');
    expect(cuerpo).toContain('security definer');
    expect(cuerpo).toContain("return (public.sync_empujar_detalle(filas) ->> 'aceptadas')::integer;");
    // La envoltura NO tiene bucle propio: el bucle vive en el detalle.
    expect(cuerpo).not.toContain('jsonb_array_elements');
    expect(cuerpo).not.toContain('validar_fila_contenido');
  });

  it('sync_latido deja de ser público: exige sesión y solo authenticated ejecuta', () => {
    const cuerpo = cuerpoFuncion(SQL, 'sync_latido');
    expect(cuerpo).toContain('returns timestamptz');
    expect(cuerpo).toContain("raise exception 'sin-sesion'");
    expect(cuerpo).toContain('return now();');
    expect(SQL).toContain('revoke all on function public.sync_latido() from public, anon;');
    expect(SQL).toContain('grant execute on function public.sync_latido() to authenticated;');
  });

  it('la lista permitida es la de bajada de la 0003 menos productos y miembros', () => {
    // El tirón del empleado (0003) trae 8 tablas; el empleado solo
    // ESCRIBE 6 de ellas: no escribe el catálogo (productos) ni la
    // membresía (miembros, que solo toca el jefe por RPC).
    const bajada0003 = listasArray(SQL_0003).find((l) => l.length === 8 && l.includes('productos'));
    expect(bajada0003, 'la 0003 debe tener la lista de 8 tablas del tirón').toBeDefined();
    const esperadas = bajada0003.filter((t) => t !== 'productos' && t !== 'miembros');
    expect([...PERMITIDAS_EMPLEADO].sort()).toEqual([...esperadas].sort());
  });

  it('la lista permitida coincide con lo que el cliente del empleado escribe de verdad', () => {
    // Ventas: vender/anular toca ventas + lotes (consumo FIFO) + fiados.
    const ventas = readFileSync(join(RAIZ, 'src/stores/useVentasStore.ts'), 'utf8');
    expect(ventas).toContain("db.transaction('rw', db.ventas, db.lotes, db.fiados, db.cambios");
    // Empleados: la renovación de credencial tras cada sync escribe su fila.
    const empleado = readFileSync(join(RAIZ, 'src/stores/useEmpleadoStore.ts'), 'utf8');
    expect(empleado).toContain('async function renovarCredencialSiToca');
    expect(empleado).toContain('await P(db.empleados, renovado);');
    // Avisos: el acuse de lectura del empleado escribe su fila.
    const avisos = readFileSync(join(RAIZ, 'src/stores/useAvisosStore.ts'), 'utf8');
    expect(avisos).toContain('async function marcarLeido');
    expect(avisos).toContain('await P(db.avisos, leido);');
    // Dispositivos: el contacto por la red local actualiza ultimaVezVisto.
    const red = readFileSync(join(RAIZ, 'src/stores/useRedTiendaStore.ts'), 'utf8');
    expect(red).toContain('await P(db.dispositivos, { ...fila, ultimaVezVisto: contacto });');
    // Y ninguna de esas escrituras existe para productos ni miembros
    // desde el lado del empleado: el catálogo y la membresía solo los
    // toca el jefe (Equipo / RPC). Se comprueba por ausencia en los
    // stores del empleado: ni useEmpleadoStore ni useAvisosStore
    // escriben productos o miembros.
    expect(empleado).not.toContain('P(db.productos');
    expect(empleado).not.toContain('P(db.miembros');
    expect(avisos).not.toContain('P(db.productos');
    expect(avisos).not.toContain('P(db.miembros');
  });

  it('la cabecera documenta M7, el punto 6 y la precondición del keep-alive, y dice NO APLICADA', () => {
    const cabecera = SQL.slice(
      0,
      SQL.indexOf('-- ---------------------------------------------------------------------------')
    );
    // M7: borrado como string "false": documentado, NO normalizado.
    expect(cabecera).toContain('borrado');
    expect(cabecera).toContain('"false"');
    expect(cabecera).toMatch(/NO\s*\n--\s*normalizado|NO normalizado/);
    // Punto 6: evaluado y NO incluido, con el motivo (la fila ya viaja).
    expect(cabecera).toMatch(/EVALUADA y NO incluida|evaluada y no incluida/i);
    expect(cabecera).toContain('sync_tirar');
    // Precondición del keep-alive anónimo antes de aplicar.
    expect(cabecera).toContain('keep-alive');
    expect(cabecera).toContain('401');
    expect(cabecera).toMatch(/ANTES de aplicar/);
    // Estado: sin aplicar, pendiente de autorización explícita.
    expect(cabecera).toContain('NO APLICADA');
    expect(cabecera).toContain('NO se aplica sin autorización');
    expect(cabecera).not.toMatch(/APLICADA Y VERIFICADA/);
    // P4: el cliente aún no consume el detalle.
    expect(cabecera).toMatch(/AÚN NO consume|aún no lo consume/i);
  });

  it('no se abre ningún acceso nuevo ni se toca la 0003/0004/0005 salvo lo declarado', () => {
    expect(SQL).not.toMatch(/create policy/i);
    expect(SQL).not.toContain('grant select on table public.sync_registros');
    expect(SQL).not.toContain('grant insert on table public.sync_registros');
    expect(SQL).not.toContain('grant execute on function public.tienda_de');
    expect(SQL).not.toContain('grant execute on function public.rol_en_tienda');
    expect(SQL).not.toMatch(/alter table/i);
    expect(SQL).not.toContain('drop function');
    expect(SQL).not.toContain('drop table');
    // Solo se reescriben agregar_miembro, sync_empujar (envoltura),
    // sync_latido, y se crean sync_empujar_detalle y salir_de_tienda.
    // Nada de sync_tirar, mi_tienda, mi_rol, revocar_miembro,
    // validar_fila_contenido, tienda_de ni rol_en_tienda.
    for (const fn of [
      'sync_tirar',
      'mi_tienda',
      'mi_rol',
      'revocar_miembro',
      'validar_fila_contenido',
      'tienda_de',
      'rol_en_tienda',
    ]) {
      expect(SQL).not.toContain(`create or replace function public.${fn}`);
    }
    // Las funciones nuevas y el latido se revocan a public/anon y se
    // conceden solo a authenticated.
    for (const fn of ['sync_latido()', 'sync_empujar_detalle(jsonb)', 'salir_de_tienda()']) {
      expect(SQL).toContain(`revoke all on function public.${fn} from public, anon;`);
      expect(SQL).toContain(`grant execute on function public.${fn} to authenticated;`);
    }
    // La 0005 queda intacta (este test lee su archivo, no lo cambia).
    expect(SQL_0005).toContain(
      'create or replace function public.validar_fila_contenido(f jsonb, ts_existente bigint)'
    );
    // Idempotente y avisa a PostgREST al final.
    expect(SQL).toContain("notify pgrst, 'reload schema'");
  });

  it('existe el script de verificación local', () => {
    const local = join(RAIZ, 'tests/migracion-0006-verificacion-local.sql');
    expect(existsSync(local)).toBe(true);
    const localSql = readFileSync(local, 'utf8');
    for (const marca of [
      '0006_cierres_revision_final.sql',
      'VERIFICACION 0006: TODO OK',
      'sync_empujar_detalle',
      'salir_de_tienda',
      'miembro-con-tienda-propia',
      'solo-dueno',
      'tabla no permitida para el rol empleado',
      'sync_latido',
    ]) {
      expect(localSql).toContain(marca);
    }
    // El script local NUNCA apunta al proyecto real.
    expect(localSql).not.toContain('chstqhjoizljlpgehdkn');
    expect(localSql).not.toContain('supabase.co');
    // Aplica las 6 migraciones en orden, y la 0006 dos veces.
    const includes = [...localSql.matchAll(/\\i supabase\/migrations\/(\S+)/g)].map((m) => m[1]);
    expect(includes).toEqual([
      '0001_sync_nube.sql',
      '0002_sync_turnos.sql',
      '0003_miembros_tienda.sql',
      '0004_tiempo_real.sql',
      '0005_validacion_servidor.sql',
      '0006_cierres_revision_final.sql',
      '0006_cierres_revision_final.sql',
    ]);
  });
});

/**
 * B. Simulación de las guardas de la 0006 (espejo del SQL).
 *
 * `validarFilaRemota` es el oráculo de contenido (la 0005 probó que el
 * servidor y el cliente coinciden); el filtro por rol y la decisión de
 * membresía se replican aquí siguiendo el SQL, con la lista permitida
 * extraída DEL SQL (PERMITIDAS_EMPLEADO, arriba).
 */

function simularAgregarMiembro(ctx) {
  if (ctx.sinSesion) return 'sin-sesion';
  if (ctx.miembro === null || ctx.miembro === ctx.yo) return 'miembro-invalido';
  if (ctx.llamanteEsEmpleado) return 'solo-dueno';
  if (ctx.objetivoTieneDatos || ctx.objetivoTieneEmpleados) return 'miembro-con-tienda-propia';
  if (ctx.objetivoEnOtraTienda) return 'miembro-en-otra-tienda';
  return null; // se agrega (o se re-activa)
}

function simularSalirDeTienda(miembros, yo) {
  // Devuelve la membresía resultante del que llama (null = sin membresía).
  const m = miembros.find((x) => x.miembroId === yo && x.activo);
  if (!m) return null;
  return { ...m, activo: false };
}

function simularDetalle(filas, rol) {
  const aceptadas = [];
  const rechazadas = [];
  for (const f of filas) {
    if (f.tabla === undefined || f.id === undefined || f.dispositivo === undefined || f.ts === undefined) {
      throw new Error('fila-invalida');
    }
    if (rol === 'empleado' && !PERMITIDAS_EMPLEADO.includes(f.tabla)) {
      rechazadas.push({ tabla: f.tabla, id: f.id, motivo: 'tabla no permitida para el rol empleado' });
      continue;
    }
    const motivo = validarFilaRemota(f, { reconciliada: false });
    if (motivo !== null) {
      rechazadas.push({ tabla: f.tabla, id: f.id, motivo });
      continue;
    }
    aceptadas.push(f);
  }
  return { aceptadas: aceptadas.length, rechazadas };
}

function fila(tabla, id, datos, extra = {}) {
  return { tabla, id, dispositivo: 'dev_test', ts: Date.now() - 1000, datos: { id, ...datos }, ...extra };
}

const item = (nombre, precio, cantidad, costo, ganancia) => ({ nombre, precio, cantidad, costo, ganancia });

describe('0006: simulación de las guardas (E2)', () => {
  it('el jefe agrega una cuenta fresca', () => {
    expect(simularAgregarMiembro({ yo: 'jefe', miembro: 'nuevo', llamanteEsEmpleado: false })).toBeNull();
  });

  it('secuestro rechazado: el objetivo es dueño con datos', () => {
    expect(
      simularAgregarMiembro({ yo: 'jefeB', miembro: 'jefeA', llamanteEsEmpleado: false, objetivoTieneDatos: true })
    ).toBe('miembro-con-tienda-propia');
  });

  it('secuestro rechazado: el objetivo es dueño con empleados aunque no tenga filas', () => {
    expect(
      simularAgregarMiembro({
        yo: 'jefeB',
        miembro: 'jefeA',
        llamanteEsEmpleado: false,
        objetivoTieneEmpleados: true,
      })
    ).toBe('miembro-con-tienda-propia');
  });

  it('dueño con la tienda vacía sí se puede agregar (no pierde nada y puede salir)', () => {
    expect(simularAgregarMiembro({ yo: 'jefeB', miembro: 'jefeA', llamanteEsEmpleado: false })).toBeNull();
  });

  it('un empleado no puede agregar a nadie, ni a su propia tienda vacía', () => {
    expect(simularAgregarMiembro({ yo: 'emp', miembro: 'nuevo', llamanteEsEmpleado: true })).toBe('solo-dueno');
  });

  it('miembro de otra tienda sigue dando miembro-en-otra-tienda', () => {
    expect(
      simularAgregarMiembro({ yo: 'jefeB', miembro: 'emp', llamanteEsEmpleado: false, objetivoEnOtraTienda: true })
    ).toBe('miembro-en-otra-tienda');
  });

  it('agregarse a uno mismo y agregar null siguen siendo miembro-invalido', () => {
    expect(simularAgregarMiembro({ yo: 'jefe', miembro: 'jefe', llamanteEsEmpleado: false })).toBe('miembro-invalido');
    expect(simularAgregarMiembro({ yo: 'jefe', miembro: null, llamanteEsEmpleado: false })).toBe('miembro-invalido');
  });

  it('salir_de_tienda desactiva solo la propia membresía y es idempotente', () => {
    const miembros = [
      { tiendaId: 'jefe', miembroId: 'emp', activo: true },
      { tiendaId: 'jefe', miembroId: 'otro', activo: true },
    ];
    const trasSalir = simularSalirDeTienda(miembros, 'emp');
    expect(trasSalir).toEqual({ tiendaId: 'jefe', miembroId: 'emp', activo: false });
    // La del otro no se toca.
    expect(miembros[1]).toEqual({ tiendaId: 'jefe', miembroId: 'otro', activo: true });
    // Salir dos veces: la segunda ya no encuentra membresía activa.
    const segunda = simularSalirDeTienda([{ ...trasSalir }], 'emp');
    expect(segunda).toBeNull();
    // El dueño no tiene membresía: no hace nada.
    expect(simularSalirDeTienda(miembros, 'jefe')).toBeNull();
  });
});

describe('0006: simulación de las guardas (P1 + P4)', () => {
  it('el empleado sube sus 6 tablas legítimas', () => {
    const r = simularDetalle(
      [
        fila('ventas', 'v1', {
          fecha: '2026-12-01',
          total: 50,
          ganancia: 10,
          items: [item('Café', 50, 1, 40, 10)],
        }),
        fila('lotes', 'l1', {
          productoId: 'p1',
          cantidadInicial: 10,
          cantidadVendida: 1,
          costo: 40,
          fecha: '2026-11-01',
        }),
        fila('fiados', 'f1', {
          ventaId: 'v1',
          cliente: 'Luis',
          fechaVenta: '2026-11-15',
          total: 50,
          abonado: 0,
          saldoPendiente: 50,
          estado: 'pendiente',
          abonos: [],
        }),
        fila('empleados', 'e1', { nombre: 'Luis', pinHash: '', activo: true }),
        fila('dispositivos', 'd1', { nombre: 'Teléfono', rol: 'empleado', ultimaVezVisto: '2026-12-01T10:00:00Z' }),
        fila('avisos', 'a1', { texto: 'Hola', destinatarioEmpleadoId: 'e1', leido: false, fecha: '2026-12-01' }),
      ],
      'empleado'
    );
    expect(r).toEqual({ aceptadas: 6, rechazadas: [] });
  });

  it('el empleado no sube tablas del jefe: se rechazan por fila con motivo, sin abortar', () => {
    const r = simularDetalle(
      [
        fila('productos', 'p1', { nombre: 'Café', precio: 100 }),
        fila('ventas', 'v1', {
          fecha: '2026-12-01',
          total: 50,
          ganancia: 10,
          items: [item('Café', 50, 1, 40, 10)],
        }),
        fila('compras', 'c1', { fecha: '2026-11-20', productoId: 'p1', cantidad: 5, costo: 20, total: 100 }),
        fila('cierres', 'ci1', {
          fechaCierre: '2026-12-01',
          periodoInicio: '2026-11-01',
          periodoFin: '2026-11-30',
          ventas: 100,
          cogs: 60,
          gananciaBruta: 40,
          gastos: 10,
          mermas: 5,
          ganancia: 25,
        }),
        fila('miembros', 'm1', { empleadoId: 'e1', rol: 'empleado', activo: true, fechaAlta: '2026-12-01' }),
      ],
      'empleado'
    );
    expect(r.aceptadas).toBe(1);
    expect(r.rechazadas).toEqual([
      { tabla: 'productos', id: 'p1', motivo: 'tabla no permitida para el rol empleado' },
      { tabla: 'compras', id: 'c1', motivo: 'tabla no permitida para el rol empleado' },
      { tabla: 'cierres', id: 'ci1', motivo: 'tabla no permitida para el rol empleado' },
      { tabla: 'miembros', id: 'm1', motivo: 'tabla no permitida para el rol empleado' },
    ]);
  });

  it('el empleado tampoco sube la lápida de una tabla del jefe', () => {
    const r = simularDetalle([fila('productos', 'p1', {}, { borrado: true })], 'empleado');
    expect(r).toEqual({
      aceptadas: 0,
      rechazadas: [{ tabla: 'productos', id: 'p1', motivo: 'tabla no permitida para el rol empleado' }],
    });
  });

  it('el rechazo por contenido (0005) sigue con su motivo, también para el empleado', () => {
    const r = simularDetalle(
      [
        fila('ventas', 'v1', {
          fecha: '2026-12-01',
          total: 250,
          ganancia: 60,
          items: [item('Café', 100, 2, 70, 60)],
        }),
        fila('ventas', 'v2', {
          fecha: '2026-12-01',
          total: 50,
          ganancia: 10,
          items: [item('Café', 50, 1, 40, 10)],
        }),
      ],
      'empleado'
    );
    expect(r.aceptadas).toBe(1);
    expect(r.rechazadas).toEqual([{ tabla: 'ventas', id: 'v1', motivo: 'total incoherente con los ítems' }]);
  });

  it('el jefe sube las 21 sin filtro por rol', () => {
    const r = simularDetalle(
      [
        fila('productos', 'p1', { nombre: 'Café', precio: 100 }),
        fila('compras', 'c1', { fecha: '2026-11-20', productoId: 'p1', cantidad: 5, costo: 20, total: 100 }),
        fila('cierres', 'ci1', {
          fechaCierre: '2026-12-01',
          periodoInicio: '2026-11-01',
          periodoFin: '2026-11-30',
          ventas: 100,
          cogs: 60,
          gananciaBruta: 40,
          gastos: 10,
          mermas: 5,
          ganancia: 25,
        }),
        fila('miembros', 'm1', { empleadoId: 'e1', rol: 'empleado', activo: true, fechaAlta: '2026-12-01' }),
        fila('turnos', 't1', {
          fechaApertura: '2026-12-01T08:00:00Z',
          estado: 'abierto',
          efectivoInicial: 100,
          ventas: 200,
          numVentas: 4,
          efectivoEsperado: 300,
          efectivoContado: null,
        }),
      ],
      'jefe'
    );
    expect(r).toEqual({ aceptadas: 5, rechazadas: [] });
  });

  it('la forma sigue abortando el lote (fila-invalida), como en la 0003/0005', () => {
    expect(() => simularDetalle([{ tabla: 'productos', id: 'x' }], 'jefe')).toThrow('fila-invalida');
  });
});
