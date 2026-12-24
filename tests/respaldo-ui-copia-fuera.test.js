/**
 * Tests de comportamiento de la zona RESPALDO-UI (Z4-02/03/07/09/10):
 * copia fuera vs copia en este teléfono, export que comparte y se
 * registra, contraseña pedida dos veces, sobre verificado antes de
 * entregar, «Comprobar un respaldo» sin restaurar, PIN en exportar en
 * plano e importar, etiquetas de la lista y badge de pendientes.
 *
 * El compartir web se simula con navigator.share/canShare; en nativo el
 * mismo contrato lo cumple Share de Capacitor (no probado aquí: exige
 * teléfono real).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));

import { db } from '../src/db';
import { derivarClave, aBase64 } from '../src/services/backup';
import {
  nombreArchivoExport,
  verificarSobreExport,
  resumirRespaldo,
  etiquetaCopiaEnTelefono,
} from '../src/stores/backup/copiaFuera';
// Una sola vía (integración): el estado de copia fuera y el conteo del
// badge son del motor; la UI solo los consume.
import { estadoCopiaFueraDe } from '../src/services/copiaFuera';
import { leerEstadoPendientesRevision } from '../src/sync/estadoRevision';
import { useBackupStore } from '../src/stores/useBackupStore';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useUIStore } from '../src/stores/useUIStore';
import { toastMsg } from '../src/utils/toast';
import { mount, flushPromises } from '@vue/test-utils';
import SyncIndicador from '../src/components/SyncIndicador.vue';

const haceDias = (d) => new Date(Date.now() - d * 86400000).toISOString();

function respaldoValido() {
  return {
    version: 17,
    fecha: '2026-12-20T10:00:00.000Z',
    cfg: { nombre: 'Tienda de prueba' },
    productos: [{ id: 'p1', nombre: 'Café', precio: 100, stockMinimo: 1 }],
    lotes: [],
    ventas: [
      {
        id: 'v1',
        fecha: '2026-12-20',
        items: [{ nombre: 'Café', precio: 50, cantidad: 1, costo: 50, ganancia: 0 }],
        total: 50,
        ganancia: 0,
      },
    ],
    compras: [],
    ajustes: [],
    arqueos: [],
    movCaja: [],
    cierres: [],
    capital: [],
    retiros: [],
    socios: [],
    distribuciones: [],
    gastos: [],
    asientos: [],
    pasivos: [],
    auditorias: [],
    fiados: [
      {
        id: 'f1',
        ventaId: 'v1',
        cliente: 'Ana',
        clienteId: 'c1',
        total: 50,
        abonado: 0,
        saldoPendiente: 50,
        fechaVenta: '2026-12-20',
        estado: 'pendiente',
        abonos: [],
      },
    ],
    clientes: [{ id: 'c1', nombre: 'Ana', creadoEn: 1700000000000 }],
  };
}

/** Sobre cifrado real con pocas iteraciones (el de producción usa 600k). */
async function sobreCifrado(datos, pass, iter = 1000) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derivarClave(pass, salt, iter);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(JSON.stringify(datos))
  );
  return {
    version: 2,
    cifrado: true,
    kdf: { algo: 'PBKDF2-SHA256', iter },
    salt: aBase64(salt),
    iv: aBase64(iv),
    data: aBase64(new Uint8Array(cipher)),
  };
}

let shareOriginal;
let canShareOriginal;
let crearURLOriginal;
let clickOriginal;
let blobsDescargados;

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.mocked(toastMsg).mockClear();
  await Promise.all([db.config.clear(), db.descartes.clear(), db.syncMeta.clear(), db.productos.clear()]);
  shareOriginal = navigator.share;
  canShareOriginal = navigator.canShare;
  crearURLOriginal = URL.createObjectURL;
  clickOriginal = HTMLAnchorElement.prototype.click;
  blobsDescargados = [];
  URL.createObjectURL = (b) => {
    blobsDescargados.push(b);
    return 'blob:falso';
  };
  HTMLAnchorElement.prototype.click = () => {};
});

afterEach(() => {
  if (shareOriginal === undefined) delete navigator.share;
  else navigator.share = shareOriginal;
  if (canShareOriginal === undefined) delete navigator.canShare;
  else navigator.canShare = canShareOriginal;
  URL.createObjectURL = crearURLOriginal;
  HTMLAnchorElement.prototype.click = clickOriginal;
  vi.restoreAllMocks();
});

describe('nombre de archivo con hora (Z4-03)', () => {
  it('lleva fecha y hora: dos exports el mismo día no se pisan', () => {
    const a = nombreArchivoExport('respaldo-cifrado', new Date(2026, 11, 22, 9, 5, 3));
    const b = nombreArchivoExport('respaldo-cifrado', new Date(2026, 11, 22, 15, 30, 45));
    expect(a).toBe('respaldo-cifrado-2026-12-22-090503.json');
    expect(b).toBe('respaldo-cifrado-2026-12-22-153045.json');
    expect(a).not.toBe(b);
  });
});

describe('copia fuera: qué cuenta y qué no (Z4-02)', () => {
  it('sin sync ni export compartido no hay copia fuera', () => {
    const e = estadoCopiaFueraDe(null, null, { umbralDias: 7 });
    expect(e.ultimaCopiaFuera).toBeNull();
    expect(e.via).toBeNull();
    expect(e.recordatorioVencido).toBe(true);
  });

  it('la más reciente manda y dice la vía', () => {
    expect(estadoCopiaFueraDe(haceDias(2), haceDias(5)).via).toBe('sync');
    expect(estadoCopiaFueraDe(haceDias(9), haceDias(1)).via).toBe('export-compartido');
  });

  it('sync de hace 8 días con umbral 7: toca recordar', () => {
    const e = estadoCopiaFueraDe(haceDias(8), null, { umbralDias: 7 });
    expect(e.recordatorioVencido).toBe(true);
    expect(e.diasSinCopiaFuera).toBe(8);
  });
});

describe('sobre verificado en memoria antes de entregar (Z4-03)', () => {
  it('un sobre bueno descifra, valida y devuelve los datos', async () => {
    const sobre = await sobreCifrado(respaldoValido(), 'secreto123');
    const datos = await verificarSobreExport(sobre, 'secreto123');
    expect(datos.productos).toHaveLength(1);
    expect(resumirRespaldo(datos).total).toBe(4);
  });

  it('contraseña distinta o sobre corrupto: lanza y no se entrega nada', async () => {
    const sobre = await sobreCifrado(respaldoValido(), 'secreto123');
    await expect(verificarSobreExport(sobre, 'otra-clave')).rejects.toThrow(/no se pudo verificar/);
    const corrupto = { ...sobre, data: aBase64(new Uint8Array([1, 2, 3, 4])) };
    await expect(verificarSobreExport(corrupto, 'secreto123')).rejects.toThrow(/no se pudo verificar/);
  });
});

describe('etiquetas de la lista de copias (Z4-09)', () => {
  it('distingue PIN portable de clave de este teléfono y de respaldo viejo', () => {
    expect(etiquetaCopiaEnTelefono({ cifrado: true, kdf: { tipo: 'pin' } })).toMatch(/se abre con tu PIN/);
    expect(etiquetaCopiaEnTelefono({ cifrado: true, kdf: { tipo: 'dispositivo' } })).toMatch(
      /solo se abre en este teléfono/
    );
    expect(etiquetaCopiaEnTelefono({ productos: [] })).toMatch(/sin cifrar/);
    expect(etiquetaCopiaEnTelefono(null)).toBe('Copia en este teléfono');
  });
});

describe('pendientes de revisión para el badge (Z4-10)', () => {
  it('cuenta cuarentena y descartes sin contar dos veces el rastro', async () => {
    await db.syncMeta.put({
      clave: 'nube_cuarentena',
      value: { 'ventas\u0000v1': { tabla: 'ventas', id: 'v1', intentos: 3 } },
    });
    await db.descartes.bulkAdd([
      { tabla: 'ventas', registroId: 'v1', ts: 1, origen: 'local', motivo: 'rechazado-servidor', datos: {} },
      { tabla: 'productos', registroId: 'p1', ts: 2, origen: 'local', motivo: 'conflicto', datos: {} },
      { tabla: 'fiados', registroId: 'f1', ts: 3, origen: 'remoto', motivo: 'remoto-invalido', datos: {} },
    ]);
    const r = await leerEstadoPendientesRevision();
    expect(r.cuarentena).toBe(1);
    // conflicto (restaurable) + remoto-invalido; el rastro
    // rechazado-servidor no suma aparte (sin doble conteo).
    expect(r.totalParaBadge).toBe(3);
  });

  it('sin cuarentena ni descartes: cero, sin badge', async () => {
    expect((await leerEstadoPendientesRevision()).totalParaBadge).toBe(0);
  });
});

describe('exportar comparte y registra la copia fuera (Z4-02)', () => {
  it('compartir completado: queda pendiente y solo al confirmar se registra la copia fuera', async () => {
    navigator.canShare = () => true;
    navigator.share = vi.fn().mockResolvedValue(undefined);
    const backup = useBackupStore();
    await backup.exportar();
    expect(navigator.share).toHaveBeenCalledTimes(1);
    const archivo = navigator.share.mock.calls[0][0].files[0];
    expect(archivo.name).toMatch(/^respaldo-tienda-\d{4}-\d{2}-\d{2}-\d{6}\.json$/);
    // Compartir no prueba la salida: pendiente sí, copia fuera todavía no.
    expect(await db.config.get('ultimoExportCompartido')).toBeUndefined();
    expect((await db.config.get('exportCompartidoPendiente'))?.value).toBeTruthy();
    expect(backup.estadoCopiaFuera.ultimaCopiaFuera).toBeNull();
    // El usuario confirma que quedó guardado fuera: ahora sí se registra.
    // La marca vive en db.config (motor), no en cfg.
    await backup.confirmarCopiaFueraPendiente();
    expect((await db.config.get('ultimoExportCompartido'))?.value).toBeTruthy();
    expect(useConfigStore().cfg.ultimoExportCompartido).toBeUndefined();
    expect(backup.estadoCopiaFuera.via).toBe('export-compartido');
  });

  it('compartir cancelado: guarda pero NO registra copia fuera', async () => {
    navigator.canShare = () => true;
    const cancel = new Error('cancelado');
    cancel.name = 'AbortError';
    navigator.share = vi.fn().mockRejectedValue(cancel);
    const backup = useBackupStore();
    await backup.exportar();
    expect(blobsDescargados).toHaveLength(1); // la descarga/guardado sí ocurrió
    expect(useConfigStore().cfg.ultimoExport).toBeTruthy();
    expect(await db.config.get('ultimoExportCompartido')).toBeUndefined();
  });

  it('sin Web Share de archivos: descarga y no registra copia fuera', async () => {
    delete navigator.share;
    delete navigator.canShare;
    const backup = useBackupStore();
    await backup.exportar();
    expect(blobsDescargados).toHaveLength(1);
    expect(await db.config.get('ultimoExportCompartido')).toBeUndefined();
  });
});

describe('exportar cifrado: contraseña dos veces (Z4-03)', () => {
  it('si la repetición no coincide, no se entrega ningún archivo', async () => {
    const ui = useUIStore();
    vi.spyOn(ui, 'preguntar').mockResolvedValueOnce('secreto123').mockResolvedValueOnce('secreto124');
    const backup = useBackupStore();
    await backup.exportarCifrado();
    expect(blobsDescargados).toHaveLength(0);
    expect(useConfigStore().cfg.ultimoExport).toBeUndefined();
    expect(vi.mocked(toastMsg).mock.calls.flat().join(' ')).toMatch(/no coinciden/);
  });

  it('con la contraseña repetida igual, el sobre entregado abre con ella', { timeout: 120000 }, async () => {
    delete navigator.share;
    delete navigator.canShare;
    const ui = useUIStore();
    vi.spyOn(ui, 'preguntar').mockResolvedValue('secreto123');
    const backup = useBackupStore();
    await backup.exportarCifrado();
    expect(blobsDescargados).toHaveLength(1);
    const sobre = JSON.parse(await blobsDescargados[0].text());
    expect(sobre.cifrado).toBe(true);
    expect(sobre.kdf.iter).toBe(600000); // PBKDF2 intacto
    const datos = await verificarSobreExport(sobre, 'secreto123');
    expect(datos.cfg).toBeTruthy();
  });
});

describe('PIN donde faltaba (Z4-07)', () => {
  it('exportar en plano con PIN activo pide PIN y no exporta si no se da', async () => {
    const config = useConfigStore();
    config.cfg.pinActivo = true;
    config.cfg.pin = '1234';
    const ui = useUIStore();
    const pedirPin = vi.spyOn(ui, 'pedirPin').mockImplementation(() => {});
    const backup = useBackupStore();
    void backup.exportar();
    expect(pedirPin).toHaveBeenCalledTimes(1);
    expect(blobsDescargados).toHaveLength(0);
  });

  it('importar con PIN activo pide PIN antes de abrir el selector', () => {
    const config = useConfigStore();
    config.cfg.pinActivo = true;
    config.cfg.pin = '1234';
    const ui = useUIStore();
    const pedirPin = vi.spyOn(ui, 'pedirPin').mockImplementation(() => {});
    useBackupStore().triggerImport();
    expect(pedirPin).toHaveBeenCalledTimes(1);
  });

  it('comprobar no pide PIN: no toca datos', () => {
    const config = useConfigStore();
    config.cfg.pinActivo = true;
    const ui = useUIStore();
    const pedirPin = vi.spyOn(ui, 'pedirPin');
    useBackupStore().triggerComprobar();
    expect(pedirPin).not.toHaveBeenCalled();
  });
});

describe('comprobar un respaldo sin restaurar (Z4-03)', () => {
  function evento(file) {
    return { target: { files: [file], value: 'x' } };
  }

  it('archivo plano válido: informa contenido y fecha, sin tocar datos', async () => {
    await db.productos.put({ id: 'actual', nombre: 'Actual', precio: 1, stockMinimo: 0 });
    const backup = useBackupStore();
    const file = new File([JSON.stringify(respaldoValido())], 'respaldo-tienda.json');
    backup.onComprobarFile(evento(file));
    await vi.waitFor(() => expect(backup.comprobacion).not.toBeNull());
    expect(backup.comprobacion.tiendaArchivo).toBe('Tienda de prueba');
    expect(backup.comprobacion.fechaArchivo).toBe('2026-12-20T10:00:00.000Z');
    expect(backup.comprobacion.conteos.find((c) => c.clave === 'productos').cantidad).toBe(1);
    expect(backup.comprobacion.cifrado).toBe(false);
    expect(useConfigStore().cfg.ultimaComprobacionRespaldo).toBeTruthy();
    // Nada se restauró: el producto actual sigue y no entró el del archivo.
    expect(await db.productos.count()).toBe(1);
    expect((await db.productos.get('actual')).nombre).toBe('Actual');
    expect(backup.importPreview).toBeNull();
  });

  it('archivo cifrado: pide la contraseña, valida y no restaura', { timeout: 120000 }, async () => {
    const sobre = await sobreCifrado(respaldoValido(), 'secreto123', 100000);
    const ui = useUIStore();
    vi.spyOn(ui, 'preguntar').mockResolvedValue('secreto123');
    const backup = useBackupStore();
    backup.onComprobarFile(evento(new File([JSON.stringify(sobre)], 'respaldo-cifrado.json')));
    await vi.waitFor(() => expect(backup.comprobacion).not.toBeNull(), { timeout: 30000 });
    expect(backup.comprobacion.cifrado).toBe(true);
    expect(await db.productos.count()).toBe(0);
  });

  it('archivo que no es un respaldo: avisa y no registra comprobación', async () => {
    const backup = useBackupStore();
    backup.onComprobarFile(evento(new File([JSON.stringify({ hola: 1 })], 'otro.json')));
    await vi.waitFor(() => expect(backup.comprobando).toBe(false));
    expect(backup.comprobacion).toBeNull();
    expect(useConfigStore().cfg.ultimaComprobacionRespaldo).toBeUndefined();
  });
});

describe('badge persistente en la cabecera (Z4-10)', () => {
  it('con descartes sin revisar el indicador muestra el badge y lo anuncia', async () => {
    await db.descartes.bulkAdd([
      { tabla: 'productos', registroId: 'p1', ts: 1, origen: 'local', motivo: 'conflicto', datos: {} },
      { tabla: 'fiados', registroId: 'f1', ts: 2, origen: 'local', motivo: 'conflicto', datos: {} },
    ]);
    const w = mount(SyncIndicador, { props: { online: true } });
    await vi.waitFor(() => expect(w.find('[data-pendientes-revision]').exists()).toBe(true));
    const badge = w.find('[data-pendientes-revision]');
    expect(badge.exists()).toBe(true);
    expect(badge.text()).toBe('2');
    expect(w.attributes('aria-label')).toMatch(/2 filas pendientes de revisión/);
    w.unmount();
  });

  it('sin pendientes no hay badge', async () => {
    const w = mount(SyncIndicador, { props: { online: true } });
    await flushPromises();
    expect(w.find('[data-pendientes-revision]').exists()).toBe(false);
    w.unmount();
  });
});
