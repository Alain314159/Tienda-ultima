/**
 * Integración multi-tienda (2026-12-24): las claves locales por
 * tienda (`CLAVES_LOCALES_POR_TIENDA` + prefijos) están cableadas en
 * TODOS sus sitios de uso con `claveLocal()`.
 *
 * Las constantes se resuelven al cargar el módulo, igual que la base
 * Dexie al arrancar (cambiar de tienda recarga): por eso estos tests
 * siembran el registro con la activa que quieren y reimportan los
 * módulos con `vi.resetModules()`, que es lo que hace la recarga.
 * La principal conserva cada clave histórica tal cual.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const CLAVE_REGISTRO = 'tiendaPro:registroTiendas';
const SUCURSAL = 'sucursal-1';

function sembrarRegistro(activaId) {
  localStorage.setItem(
    CLAVE_REGISTRO,
    JSON.stringify({
      version: 1,
      activaId,
      tiendas: [
        {
          id: 'principal',
          nombre: 'Principal',
          dbNombre: 'TiendaProDB',
          rol: 'independiente',
          creadaEn: '2026-12-24T00:00:00.000Z',
        },
        {
          id: SUCURSAL,
          nombre: 'Sucursal',
          dbNombre: 'TiendaProDB-' + SUCURSAL,
          rol: 'independiente',
          creadaEn: '2026-12-24T00:00:00.000Z',
        },
      ],
    })
  );
}

/** Reimporta los módulos de claves como tras una recarga en esa tienda. */
async function cargarModulos(activaId) {
  sembrarRegistro(activaId);
  vi.resetModules();
  const [carrito, espera, diario, nube, canal, sesion, pin, kdf, autosave, fallos, revocacion] = await Promise.all([
    import('../src/stores/ventas/carrito'),
    import('../src/stores/ventas/espera'),
    import('../src/services/diarioIntencion'),
    import('../src/sync/nube'),
    import('../src/sync/canalPersistente'),
    import('../src/services/sesionEmpleado'),
    import('../src/services/pin'),
    import('../src/stores/backup/validacionKdf'),
    import('../src/services/autosave'),
    import('../src/sync/fallosAuth'),
    import('../src/services/revocacion'),
  ]);
  return { carrito, espera, diario, nube, canal, sesion, pin, kdf, autosave, fallos, revocacion };
}

beforeEach(() => {
  localStorage.clear();
});

describe('claves locales con la sucursal activa', () => {
  it('cada constante lleva el sufijo de la tienda y ninguna toca la histórica', async () => {
    const m = await cargarModulos(SUCURSAL);
    expect(m.carrito.CLAVE_CARRITO).toBe('carritoPro:' + SUCURSAL);
    expect(m.espera.CLAVE_ESPERA).toBe('esperaPro:' + SUCURSAL);
    expect(m.espera.CLAVE_ESPERA_AVISO_CIERRE).toBe('esperaProAvisoCierre:' + SUCURSAL);
    expect(m.diario.CLAVE_VENTA_EN_CURSO).toBe('ventaEnCursoPro:' + SUCURSAL);
    expect(m.diario.claveIntencion('gasto')).toBe('intencionPro:gasto:' + SUCURSAL);
    expect(m.diario.claveIntencion('abono', 'f1')).toBe('intencionPro:abono:f1:' + SUCURSAL);
    expect(m.diario.claveIntencion('venta')).toBe('ventaEnCursoPro:' + SUCURSAL);
    expect(m.nube.CLAVE_SESION_NUBE).toBe('tp-nube-sesion:' + SUCURSAL);
    expect(m.nube.CLAVE_SESION_ALTA_EMPLEADO).toBe('tp-nube-alta-empleado:' + SUCURSAL);
    expect(m.canal.CLAVE_EMPAREJAMIENTOS).toBe('tp-canal-persistente:' + SUCURSAL);
    expect(m.sesion.CLAVE_SESION_EMPLEADO).toBe('tp-sesion-empleado:' + SUCURSAL);
    expect(m.revocacion.CLAVE_CORTES_PENDIENTES).toBe('tp-equipo-cortes-pendientes:' + SUCURSAL);
    expect(m.revocacion.CLAVE_REGISTRO_REVOCACION).toBe('tp-revocacion-registro:' + SUCURSAL);

    // Bloqueos y marcas: escriben solo en la clave con sufijo.
    m.pin.registrarFalloPin();
    expect(localStorage.getItem('tp_pin_bloqueo:' + SUCURSAL)).not.toBeNull();
    expect(localStorage.getItem('tp_pin_bloqueo')).toBeNull();
    m.kdf.registrarClaveFallida();
    expect(localStorage.getItem('tp_clave_respaldo_bloqueo:' + SUCURSAL)).not.toBeNull();
    expect(localStorage.getItem('tp_clave_respaldo_bloqueo')).toBeNull();
    m.autosave.marcarPendienteAlSalir();
    expect(m.autosave.hayPendienteAlSalir()).toBe(true);
    expect(localStorage.getItem('autosave_pendiente:' + SUCURSAL)).not.toBeNull();
    expect(localStorage.getItem('autosave_pendiente')).toBeNull();
    m.fallos.registrarFalloAuth('123456');
    expect(localStorage.getItem('tp_fallos_auth_v1:' + SUCURSAL)).not.toBeNull();
    expect(localStorage.getItem('tp_fallos_auth_v1')).toBeNull();

    // La sesión de nube guardada es la de esta tienda, no la histórica.
    localStorage.setItem('tp-nube-sesion', '{"user":{"email":"principal@example.com"}}');
    expect(m.nube.haySesionNubeGuardada()).toBe(false);
    localStorage.setItem('tp-nube-sesion:' + SUCURSAL, '{"user":{"email":"sucursal@example.com"}}');
    expect(m.nube.haySesionNubeGuardada()).toBe(true);
    expect(m.nube.correoSesionGuardada()).toBe('sucursal@example.com');
  });

  it('el diario lista y purga solo las intenciones de la tienda abierta', async () => {
    const m = await cargarModulos(SUCURSAL);
    const intencion = (id) => JSON.stringify({ tipo: 'gasto', id, huella: 'h-' + id, ts: 1, resumen: 'x' });
    localStorage.setItem('intencionPro:gasto', intencion('principal'));
    localStorage.setItem('intencionPro:gasto:' + SUCURSAL, intencion('sucursal'));
    localStorage.setItem('ventaEnCursoPro', JSON.stringify({ tipo: 'venta', id: 'v-principal', huella: 'h', ts: 1 }));
    localStorage.setItem(
      'ventaEnCursoPro:' + SUCURSAL,
      JSON.stringify({ tipo: 'venta', id: 'v-sucursal', huella: 'h', ts: 1 })
    );

    expect(
      m.diario
        .listarIntenciones()
        .map((x) => x.intencion.id)
        .sort()
    ).toEqual(['sucursal', 'v-sucursal']);
    m.diario.purgarIntenciones();
    expect(localStorage.getItem('intencionPro:gasto:' + SUCURSAL)).toBeNull();
    expect(localStorage.getItem('ventaEnCursoPro:' + SUCURSAL)).toBeNull();
    // Las de la principal quedan para cuando se abra la principal.
    expect(localStorage.getItem('intencionPro:gasto')).not.toBeNull();
    expect(localStorage.getItem('ventaEnCursoPro')).not.toBeNull();
  });
});

describe('claves locales con la principal activa', () => {
  it('todas las claves son las históricas, sin sufijo', async () => {
    const m = await cargarModulos('principal');
    expect(m.carrito.CLAVE_CARRITO).toBe('carritoPro');
    expect(m.espera.CLAVE_ESPERA).toBe('esperaPro');
    expect(m.espera.CLAVE_ESPERA_AVISO_CIERRE).toBe('esperaProAvisoCierre');
    expect(m.diario.CLAVE_VENTA_EN_CURSO).toBe('ventaEnCursoPro');
    expect(m.diario.claveIntencion('gasto')).toBe('intencionPro:gasto');
    expect(m.diario.claveIntencion('abono', 'f1')).toBe('intencionPro:abono:f1');
    expect(m.nube.CLAVE_SESION_NUBE).toBe('tp-nube-sesion');
    expect(m.nube.CLAVE_SESION_ALTA_EMPLEADO).toBe('tp-nube-alta-empleado');
    expect(m.canal.CLAVE_EMPAREJAMIENTOS).toBe('tp-canal-persistente');
    expect(m.sesion.CLAVE_SESION_EMPLEADO).toBe('tp-sesion-empleado');
    m.pin.registrarFalloPin();
    expect(localStorage.getItem('tp_pin_bloqueo')).not.toBeNull();
  });

  it('el diario de la principal no lista ni purga intenciones de otra tienda', async () => {
    const m = await cargarModulos('principal');
    const intencion = (id) => JSON.stringify({ tipo: 'gasto', id, huella: 'h-' + id, ts: 1, resumen: 'x' });
    localStorage.setItem('intencionPro:gasto', intencion('principal'));
    localStorage.setItem('intencionPro:gasto:' + SUCURSAL, intencion('sucursal'));
    localStorage.setItem(
      'ventaEnCursoPro:' + SUCURSAL,
      JSON.stringify({ tipo: 'venta', id: 'v-sucursal', huella: 'h', ts: 1 })
    );

    expect(m.diario.listarIntenciones().map((x) => x.intencion.id)).toEqual(['principal']);
    m.diario.purgarIntenciones();
    expect(localStorage.getItem('intencionPro:gasto')).toBeNull();
    expect(localStorage.getItem('intencionPro:gasto:' + SUCURSAL)).not.toBeNull();
    expect(localStorage.getItem('ventaEnCursoPro:' + SUCURSAL)).not.toBeNull();
  });
});

describe('auditoría de sitios de uso (que ningún literal quede sin cablear)', () => {
  const CLAVES = [
    'carritoPro',
    'esperaPro',
    'esperaProAvisoCierre',
    'ventaEnCursoPro',
    'autosave_pendiente',
    'autosave_ultimoHash',
    'autosave_ultimaFecha',
    'tp_pin_bloqueo',
    'tp_clave_respaldo_bloqueo',
    'tp-nube-sesion',
    'tp-nube-alta-empleado',
    'tp_nube_estado_auth',
    'tp_fallos_auth_v1',
    'tp-sesion-empleado',
    'tp-canal-persistente',
    'tp-equipo-invitaciones',
    'tp-equipo-cortes-pendientes',
    'tp-revocacion-registro',
  ];
  // Listas que se mapean por claveLocal al purgar (borrado total y
  // borrarTodosLosDatos) y el propio registro: ahí el literal es el
  // nombre base, no la clave que se toca.
  const LISTAS = ['src/services/registroTiendas.ts', 'src/services/borradoTotal.ts', 'src/stores/useBackupStore.ts'];

  function archivos(dir) {
    return readdirSync(dir).flatMap((nombre) => {
      const ruta = join(dir, nombre);
      if (statSync(ruta).isDirectory()) return archivos(ruta);
      return /\.(ts|vue)$/.test(nombre) ? [ruta] : [];
    });
  }

  it('fuera de las listas, cada literal de clave por tienda va dentro de claveLocal()', () => {
    const sueltos = [];
    for (const ruta of archivos('src')) {
      if (LISTAS.includes(ruta)) continue;
      const texto = readFileSync(ruta, 'utf8');
      for (const clave of CLAVES) {
        for (const m of texto.matchAll(new RegExp(`'${clave}'`, 'g'))) {
          const antes = texto.slice(Math.max(0, m.index - 12), m.index);
          if (!antes.endsWith('claveLocal(')) sueltos.push(`${ruta}: '${clave}' sin claveLocal`);
        }
      }
      // Ningún acceso directo con literal de clave por tienda.
      for (const clave of CLAVES) {
        if (new RegExp(`localStorage\\.(getItem|setItem|removeItem)\\('${clave}'`).test(texto)) {
          sueltos.push(`${ruta}: localStorage con literal '${clave}'`);
        }
      }
    }
    expect(sueltos).toEqual([]);
  });
});
