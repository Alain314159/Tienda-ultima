/**
 * Oleada 1 (P1 datos/sync/seguridad), 2026-12-15:
 * 1. Filas rechazadas por el servidor: no cuentan como enviadas,
 *    descarte 'rechazado-servidor', aviso y cuarentena con reintento
 *    acotado (sin bucle infinito).
 * 2. Clientes sincronizan (nube) con fusión por nombre normalizado:
 *    segundo teléfono con teléfono/límite/notas y fiados enlazados.
 * 3. Ventas en conflicto: ruta propia registrada sin reactivar cuentas.
 * 4. Sala WiFi: id largo aleatorio separado del código de 6 dígitos;
 *    anuncio cifrado en el canal de encuentro, acotado.
 * 5. preImportBackup cifrado como el autosave; copias viejas en claro
 *    se siguen leyendo.
 * 6. Tablas de equipo dormidas no viajan con la llave apagada.
 * 7. Manifiesto OTA: origen y tamaño acotados. PIN legacy migra a
 *    hash al cargar aunque esté desactivado. Assert CI sin token.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';

import { TiendaProDB, db } from '../src/db';
import { instalarSeguimiento } from '../src/sync/seguimiento';
import { sincronizarNube, CLAVE_CUARENTENA, MAX_INTENTOS_CUARENTENA } from '../src/sync/nube';
import { aplicarRemotas, obtenerEstadoCompleto, CLAVE_EQUIPO_RESUBIDA } from '../src/sync/motor';
import { TABLAS_SINCRONIZABLES, viajaAhora, tablasQueViajanAhora } from '../src/sync/tipos';
import {
  generarIdSala,
  esIdSala,
  nombreCanalSala,
  nombreCanalEncuentro,
  cifrarAnuncioSala,
  descifrarAnuncioSala,
} from '../src/sync/salaWifi';
import { anunciarSala, buscarIdSala, MAX_ANUNCIOS_SALA } from '../src/sync/webrtc';
import { validarManifiesto, ORIGEN_OTA, TAMANO_MAX_BUNDLE_OTA } from '../src/sync/ota';
import { cifrarRespaldo, esSobreCifrado, descifrarSobre } from '../src/services/claveRespaldo';
import { resolverDatosBackupAuto } from '../src/stores/backup/backupAuto';
import { verificarPin, esPinHasheado } from '../src/services/pin';
import { useConfigStore } from '../src/stores/useConfigStore';
import router from '../src/router/index';
import SheetMas from '../src/components/SheetMas.vue';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

/** Nube en memoria con detalle de rechazos configurable. */
function nubeFalsa() {
  const filas = new Map();
  let version = 0;
  const estado = { rechazar: new Set(), empujes: [] };
  return {
    estado,
    cliente: {
      async empujar(lote) {
        estado.empujes.push(lote.map((f) => `${f.tabla}:${f.id}`));
        const rechazadas = [];
        let aceptadas = 0;
        for (const f of lote) {
          if (estado.rechazar.has(`${f.tabla}:${f.id}`)) {
            rechazadas.push({ tabla: f.tabla, id: f.id, motivo: 'total incoherente con los ítems' });
            continue;
          }
          const actual = filas.get(f.tabla + '|' + f.id);
          const gana = !actual || f.ts > actual.ts || (f.ts === actual.ts && f.dispositivo > actual.dispositivo);
          if (gana) {
            filas.set(f.tabla + '|' + f.id, { ...f, version: ++version });
            aceptadas++;
          }
        }
        return { aceptadas, rechazadas };
      },
      async tirar(desde) {
        return [...filas.values()].filter((f) => f.version > desde).sort((a, b) => a.version - b.version);
      },
    },
  };
}

const A = new TiendaProDB('Oleada1A');
const B = new TiendaProDB('Oleada1B');
const ctxA = { db: A, seg: instalarSeguimiento(A, { dispositivo: 'dev_aaa' }) };
const ctxB = { db: B, seg: instalarSeguimiento(B, { dispositivo: 'dev_bbb' }) };

async function limpiar(ctx) {
  for (const t of TABLAS_SINCRONIZABLES) await ctx.db.table(t).clear();
  await ctx.db.cambios.clear();
  await ctx.db.descartes.clear();
  await ctx.db.syncMeta.clear();
}

beforeEach(async () => {
  await Promise.all([limpiar(ctxA), limpiar(ctxB)]);
});
afterAll(async () => {
  await Promise.all([A.delete(), B.delete()]);
});

describe('punto 1: filas rechazadas por el servidor', () => {
  it('no cuentan como enviadas, dejan descarte y aviso, y la cuarentena reintenta acotado', async () => {
    const nube = nubeFalsa();
    nube.estado.rechazar.add('productos:p-malo');
    await A.productos.put({ id: 'p-malo', nombre: 'Malo', precio: 10 });
    await A.productos.put({ id: 'p-bueno', nombre: 'Bueno', precio: 5 });

    const r1 = await sincronizarNube(ctxA, nube.cliente);
    expect(r1.enviado).toBe(1); // solo el bueno: el rechazado NO cuenta
    expect(r1.rechazados).toBe(1);
    expect(r1.enCuarentena).toBe(1);
    expect(r1.avisos.join(' ')).toContain('no subió a la nube');
    const descartes = await A.descartes.toArray();
    expect(descartes.some((d) => d.motivo === 'rechazado-servidor' && d.registroId === 'p-malo')).toBe(true);
    const cuarentena = (await A.syncMeta.get(CLAVE_CUARENTENA))?.value;
    expect(Object.values(cuarentena)[0].intentos).toBe(1);

    // Reintentos acotados: cada vuelta reenvía la fila en cuarentena…
    const r2 = await sincronizarNube(ctxA, nube.cliente);
    expect(r2.rechazados).toBe(1);
    expect(Object.values((await A.syncMeta.get(CLAVE_CUARENTENA)).value)[0].intentos).toBe(2);
    const r3 = await sincronizarNube(ctxA, nube.cliente);
    expect(r3.avisos.join(' ')).toContain('no ha subido a la nube después de 3 intentos');
    expect(Object.values((await A.syncMeta.get(CLAVE_CUARENTENA)).value)[0].intentos).toBe(MAX_INTENTOS_CUARENTENA);

    // …y agotados los intentos deja de reintentar: sin bucle infinito.
    const empujesAntes = nube.estado.empujes.length;
    const r4 = await sincronizarNube(ctxA, nube.cliente);
    expect(r4.rechazados).toBe(0);
    expect(r4.enCuarentena).toBe(1); // sigue visible en cuarentena
    expect(nube.estado.empujes.length).toBe(empujesAntes);

    // Si la fila se corrige y el servidor la acepta, sale de cuarentena.
    nube.estado.rechazar.delete('productos:p-malo');
    await pausa(2);
    await A.productos.update('p-malo', { precio: 11 });
    const r5 = await sincronizarNube(ctxA, nube.cliente);
    expect(r5.rechazados).toBe(0);
    expect(r5.enCuarentena).toBe(0);
    expect(await A.syncMeta.get(CLAVE_CUARENTENA)).toBeUndefined();
    // Y el otro teléfono por fin lo recibe.
    await sincronizarNube(ctxB, nube.cliente);
    expect((await B.productos.get('p-malo')).precio).toBe(11);
  });
});

describe('punto 2: clientes sincronizan con fusión por nombre', () => {
  it('el segundo teléfono recibe cliente con teléfono, límite y notas, y el fiado enlazado', async () => {
    const nube = nubeFalsa();
    await A.clientes.put({
      id: 'c-1',
      nombre: 'María Pérez',
      telefono: '58154333',
      notas: 'Paga los viernes',
      limiteCredito: 5000,
      creadoEn: Date.now(),
    });
    await A.fiados.put({
      id: 'f-1',
      ventaId: 'v-1',
      estado: 'pendiente',
      cliente: 'María Pérez',
      clienteId: 'c-1',
      total: 1000,
      abonado: 0,
      saldoPendiente: 1000,
      fechaVenta: new Date().toISOString(),
      abonos: [],
    });
    await sincronizarNube(ctxA, nube.cliente);
    await sincronizarNube(ctxB, nube.cliente);
    const cliente = await B.clientes.get('c-1');
    expect(cliente.telefono).toBe('58154333');
    expect(cliente.limiteCredito).toBe(5000);
    expect(cliente.notas).toBe('Paga los viernes');
    expect((await B.fiados.get('f-1')).clienteId).toBe('c-1');
  });

  it('dos «María» creadas sin conexión se fusionan en una y los fiados se re-enlazan', async () => {
    const nube = nubeFalsa();
    await A.clientes.put({ id: 'c-aaa', nombre: 'María', telefono: '111', creadoEn: 1700000000000 });
    await A.fiados.put({
      id: 'f-a',
      ventaId: 'v-a',
      estado: 'pendiente',
      cliente: 'María',
      clienteId: 'c-aaa',
      total: 100,
      abonado: 0,
      saldoPendiente: 100,
      fechaVenta: new Date().toISOString(),
      abonos: [],
    });
    await pausa(5);
    await B.clientes.put({
      id: 'c-bbb',
      nombre: 'MARÍA',
      notas: 'Del otro teléfono',
      limiteCredito: 2000,
      creadoEn: 1700000001000,
    });
    await B.fiados.put({
      id: 'f-b',
      ventaId: 'v-b',
      estado: 'pendiente',
      cliente: 'María',
      clienteId: 'c-bbb',
      total: 200,
      abonado: 0,
      saldoPendiente: 200,
      fechaVenta: new Date().toISOString(),
      abonos: [],
    });

    await sincronizarNube(ctxA, nube.cliente);
    await sincronizarNube(ctxB, nube.cliente);
    await sincronizarNube(ctxA, nube.cliente);
    await sincronizarNube(ctxB, nube.cliente);

    for (const ctx of [ctxA, ctxB]) {
      const clientes = await ctx.db.clientes.toArray();
      expect(clientes).toHaveLength(1);
      expect(clientes[0].id).toBe('c-aaa'); // sobrevive el id menor
      expect(clientes[0].nombre).toBe('María');
      expect(clientes[0].telefono).toBe('111'); // hueco rellenado
      expect(clientes[0].notas).toBe('Del otro teléfono'); // campo del más nuevo
      expect(clientes[0].limiteCredito).toBe(2000);
      const fiados = await ctx.db.fiados.toArray();
      expect(fiados).toHaveLength(2);
      expect(fiados.every((f) => f.clienteId === 'c-aaa')).toBe(true);
    }
    const descartesA = await A.descartes.toArray();
    const descartesB = await B.descartes.toArray();
    expect([...descartesA, ...descartesB].some((d) => d.motivo === 'fusionado-cliente')).toBe(true);
  });
});

describe('punto 6: tablas de equipo dormidas no viajan', () => {
  it('viajaAhora y el estado completo excluyen equipo con la llave apagada', async () => {
    expect(viajaAhora('empleados')).toBe(false);
    expect(viajaAhora('empleados', true)).toBe(true);
    expect(viajaAhora('clientes')).toBe(true);
    expect(tablasQueViajanAhora()).not.toContain('empleados');
    expect(tablasQueViajanAhora(true)).toContain('empleados');

    await A.empleados.put({
      id: 'e-1',
      nombre: 'Empleado',
      pinHash: '',
      claveHash: 'pbkdf2$600000$sal$hash',
      activo: true,
    });
    await A.productos.put({ id: 'p-1', nombre: 'Arroz', precio: 10 });
    const estado = await obtenerEstadoCompleto(ctxA);
    expect(estado.some((f) => f.tabla === 'empleados')).toBe(false);
    expect(JSON.stringify(estado)).not.toContain('claveHash');
    expect(estado.some((f) => f.tabla === 'productos')).toBe(true);
    // Queda el marcador para re-subir al reactivar las cuentas.
    expect((await A.syncMeta.get(CLAVE_EQUIPO_RESUBIDA))?.value).toBe(1);
  });

  it('una fila de equipo que llegue de otro teléfono no se aplica', async () => {
    const r = await aplicarRemotas(
      ctxB,
      [
        {
          tabla: 'empleados',
          id: 'e-9',
          datos: { id: 'e-9', nombre: 'X', claveHash: 'h' },
          borrado: false,
          ts: Date.now(),
          dispositivo: 'dev_aaa',
        },
      ],
      'wifi'
    );
    expect(r.aplicados).toBe(0);
    expect(await B.empleados.count()).toBe(0);
  });
});

describe('punto 4: sala WiFi separada del código', () => {
  it('el id de sala es largo y aleatorio y ningún canal lleva el código', async () => {
    const id1 = generarIdSala();
    const id2 = generarIdSala();
    expect(esIdSala(id1)).toBe(true);
    expect(id1).not.toBe(id2);
    expect(nombreCanalSala(id1)).toBe(`tp-wifi-sala-${id1}`);
    const encuentro = await nombreCanalEncuentro('123456');
    expect(encuentro).not.toContain('123456');
    expect(encuentro).toBe(await nombreCanalEncuentro('123456'));
    expect(encuentro).not.toBe(await nombreCanalEncuentro('654321'));
  });

  it('el anuncio cifrado solo abre con el código correcto', async () => {
    const idSala = generarIdSala();
    const anuncio = await cifrarAnuncioSala(idSala, '123456');
    expect(JSON.stringify(anuncio)).not.toContain(idSala);
    expect(await descifrarAnuncioSala(anuncio, '123456')).toBe(idSala);
    expect(await descifrarAnuncioSala(anuncio, '000000')).toBeNull();
    expect(await descifrarAnuncioSala({ v: 1, salt: 'x', iv: 'y', datos: 'z' }, '123456')).toBeNull();
  });

  it('anunciar/buscar por el encuentro, con anuncio acotado', async () => {
    // Sala de memoria: dos lados que se entregan mensajes.
    const receptores = [[], []];
    const lado = (yo) => ({
      enviar: (evento, datos) => setTimeout(() => receptores[1 - yo].forEach((f) => f(evento, datos)), 0),
      alRecibir: (fn) => receptores[yo].push(fn),
      cerrar: vi.fn(),
    });
    const idSala = generarIdSala();
    const dejar = await anunciarSala(lado(0), '123456', idSala, { maxAnuncios: 2 });
    expect(await buscarIdSala(lado(1), '123456', { esperaMs: 5000, reintentoMs: 50 })).toBe(idSala);
    dejar();
    expect(MAX_ANUNCIOS_SALA).toBeGreaterThan(0);
  });
});

describe('punto 3: ventas en conflicto con pantalla propia', () => {
  it('la ruta /ventas-conflicto está registrada como vista, sin reactivar cuentas', () => {
    const ruta = router.getRoutes().find((r) => r.path === '/ventas-conflicto');
    expect(ruta).toBeDefined();
    expect(ruta.name).toBe('ventas-conflicto');
    expect(ruta.redirect).toBeUndefined();
    // Y las rutas de cuentas siguen sin registrarse (ADR-0015).
    expect(router.getRoutes().find((r) => r.path === '/equipo')).toBeUndefined();
    expect(router.getRoutes().find((r) => r.path === '/tienda-ahora')).toBeUndefined();
  });

  it('el menú «Más» ofrece «Ventas en conflicto» cuando hay alguna', async () => {
    const w = mount(SheetMas, {
      props: { abierto: true, sec: 'dashboard', conflictos: 2 },
      global: { stubs: { icon: true } },
      attachTo: document.body,
    });
    await pausa(10);
    expect(document.body.textContent).toContain('Ventas en conflicto');
    w.unmount();
  });
});

describe('punto 5: preImportBackup cifrado', () => {
  it('el sobre no lleva el texto en claro y se abre; la copia vieja en claro se sigue leyendo', async () => {
    setActivePinia(createPinia());
    const datos = { version: 17, productos: [{ id: 'p1', nombre: 'Secreto', precio: 10 }], ventas: [] };
    const sobre = await cifrarRespaldo(JSON.stringify(datos));
    expect(esSobreCifrado(sobre)).toBe(true);
    expect(JSON.stringify(sobre)).not.toContain('Secreto');
    expect(JSON.parse(await descifrarSobre(sobre))).toEqual(datos);
    // Compatibilidad: valor viejo en claro (pre-oleada 1).
    expect(await resolverDatosBackupAuto(datos)).toEqual(datos);
    // Y el sobre nuevo se resuelve por la misma vía que usa restaurarPreImport.
    expect(await resolverDatosBackupAuto(sobre)).toEqual(datos);
  });
});

describe('punto 7: OTA, PIN legacy y assert de CI', () => {
  const manifiesto = {
    version: '7.0.3',
    bundleId: '7.0.3',
    url: `${ORIGEN_OTA}/bundle-7.0.3.zip`,
    sha256: 'a'.repeat(64),
    signature: 'firma',
    size: 1024 * 1024,
    minNativeVersion: '7.0.0',
    minNativeVersionCode: 70000,
    dexieSchemaVersion: 17,
    publishedAt: '2026-12-15T00:00:00.000Z',
    manifestSignature: 'firma-manifiesto',
  };

  it('validarManifiesto exige origen OTA y tope de tamaño', () => {
    expect(validarManifiesto(manifiesto)).not.toBeNull();
    expect(validarManifiesto({ ...manifiesto, url: 'https://ejemplo.com/bundle.zip' })).toBeNull();
    expect(validarManifiesto({ ...manifiesto, url: 'http://tienda-pro-ota.pages.dev/bundle.zip' })).toBeNull();
    expect(validarManifiesto({ ...manifiesto, size: TAMANO_MAX_BUNDLE_OTA + 1 })).toBeNull();
    expect(validarManifiesto({ ...manifiesto, size: TAMANO_MAX_BUNDLE_OTA })).not.toBeNull();
  });

  it('el PIN legacy verifica y migra a hash al cargar, aunque esté desactivado', async () => {
    expect(await verificarPin('1234', '1234')).toBe(true);
    expect(await verificarPin('9999', '1234')).toBe(false);
    setActivePinia(createPinia());
    await db.config.put({ key: 'cfg', value: { pin: '1234', pinActivo: false, nombre: 'Tienda' } });
    const config = useConfigStore();
    await config.cargarCfg();
    // La migración corre en segundo plano (PBKDF2 600k).
    await vi.waitFor(
      async () => {
        const rec = await db.config.get('cfg');
        expect(esPinHasheado(rec.value.pin)).toBe(true);
      },
      { timeout: 15000, interval: 100 }
    );
    expect(await verificarPin('1234', (await db.config.get('cfg')).value.pin)).toBe(true);
  });

  it('el assert de CI falla si un token de GitHub entra en el bundle', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tp-bundle-'));
    writeFileSync(join(dir, 'app.js'), 'console.log("sin token")');
    execFileSync('node', [join(RAIZ, 'scripts/verificar-sin-token-github.mjs'), dir]);
    writeFileSync(join(dir, 'app.js'), `const t = "ghp_${'A'.repeat(36)}";`);
    expect(() => execFileSync('node', [join(RAIZ, 'scripts/verificar-sin-token-github.mjs'), dir])).toThrow();
  });
});

describe('migración 0007 (clientes en el servidor)', () => {
  const SQL = readFileSync(join(RAIZ, 'supabase/migrations/0007_clientes_sincronizan.sql'), 'utf8');

  it('CHECK de 22 tablas, validación de clientes y listas por rol con clientes', () => {
    const listas = [...SQL.matchAll(/array\[([\s\S]*?)\]/g)].map((m) =>
      [...m[1].matchAll(/'([^']+)'/g)].map((s) => s[1])
    );
    const check = listas.find((l) => l.length === 22);
    // + auditorias histórica: el CHECK del servidor la conserva aunque
    // el cliente no la sincronice. Pasivos volvió a sincronizar en la
    // oleada calma 2026-12-24 y ya estaba en el CHECK: sin migración.
    expect([...check].sort()).toEqual([...TABLAS_SINCRONIZABLES, 'auditorias'].sort());
    expect(SQL).toContain('validar_cliente_contenido');
    expect(SQL).toContain("'cliente sin nombre'");
    // Subida del empleado: 7 tablas con clientes; bajada/tiempo real: 9.
    expect(listas.some((l) => l.length === 7 && l.includes('clientes'))).toBe(true);
    expect(listas.filter((l) => l.length === 9 && l.includes('clientes')).length).toBeGreaterThanOrEqual(2);
    // Sin acceso nuevo: la validación no se concede a authenticated.
    expect(SQL).toContain(
      'revoke all on function public.validar_cliente_contenido(jsonb, bigint) from public, anon, authenticated'
    );
  });
});
