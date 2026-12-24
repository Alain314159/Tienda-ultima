/**
 * Deuda gratis (SIMPLIFICAR 11 parcial, 12, 13 y AÑADIR 9 acentos):
 * lista única de tablas y de campos cfg, poda de checks duplicados del
 * respaldo, PIN donde faltaba y acentos en coincidencias sin stock.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';

import { db } from '../src/db';
import {
  TABLAS_DATOS,
  TABLAS_SINCRONIZABLES,
  TABLAS_RESPALDABLES,
  TABLAS_EQUIPO,
  ETIQUETAS_TABLAS,
} from '../src/tablasDatos';
import { CAMPOS_CFG, crearCfgPorDefecto } from '../src/configCampos';
import { TABLAS_DATOS_RESPALDO, respaldoSinDatos } from '../src/stores/backup/backupAuto';
import { tablasAusentes } from '../src/stores/importacion';
import { datosDeStores } from '../src/stores/exportar';
import { sanearCfgImportada } from '../src/stores/backup/sanearCfg';
import { validarEsquema } from '../src/stores/backup/validarEsquema';
import { validarFilaRemota } from '../src/sync/validacionRemota';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useBackupStore } from '../src/stores/useBackupStore';
import { useUIStore } from '../src/stores/useUIStore';
import { useProductosStore } from '../src/stores/useProductosStore';
import { useLotesStore } from '../src/stores/useLotesStore';
import { useVentasStore } from '../src/stores/useVentasStore';
import { verificarPin } from '../src/services/pin';
import AppIcon from '../src/components/AppIcon.vue';
import AjustesModal from '../src/components/AjustesModal.vue';
import CajaView from '../src/views/CajaView.vue';
import VentasView from '../src/views/VentasView.vue';

vi.mock('reka-ui', () => {
  const passthrough = (nombre) => ({ name: nombre, props: ['open'], template: '<div><slot /></div>' });
  const raiz = (nombre) => ({ name: nombre, props: ['open'], template: '<div v-if="open"><slot /></div>' });
  return {
    DialogRoot: raiz('DialogRoot'),
    DialogPortal: passthrough('DialogPortal'),
    DialogOverlay: passthrough('DialogOverlay'),
    DialogContent: passthrough('DialogContent'),
    DialogTitle: passthrough('DialogTitle'),
    DialogDescription: passthrough('DialogDescription'),
  };
});

const PIN = '2580';

async function esperar(cond, ms = 10000) {
  const fin = Date.now() + ms;
  while (!(await cond()) && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  return cond();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  await Promise.all(db.tables.map((t) => t.clear()));
  await flushPromises();
});

describe('lista única de tablas', () => {
  it('sync, respaldo, ausentes y etiquetas derivan de la misma lista', () => {
    expect(TABLAS_SINCRONIZABLES).toEqual(TABLAS_DATOS.filter((t) => t.sincronizable).map((t) => t.nombre));
    expect(TABLAS_RESPALDABLES).toEqual(TABLAS_DATOS.filter((t) => t.respaldable).map((t) => t.nombre));
    expect([...TABLAS_DATOS_RESPALDO]).toEqual([...TABLAS_RESPALDABLES]);
    // `pasivos` ausente no se borra al importar (copia vieja: se
    // conservan proveedores y gastos vinculados), así que no cuenta
    // como ausente en el aviso previo.
    expect(tablasAusentes({})).toEqual(TABLAS_RESPALDABLES.filter((t) => t !== 'pasivos'));
    expect([...TABLAS_EQUIPO].sort()).toEqual(['avisos', 'dispositivos', 'empleados', 'miembros']);
    for (const t of TABLAS_DATOS) expect(ETIQUETAS_TABLAS[t.nombre]).toBe(t.etiqueta);
    // Sin duplicados y en el orden histórico de recorrido del motor
    expect(new Set(TABLAS_DATOS.map((t) => t.nombre)).size).toBe(TABLAS_DATOS.length);
    expect(TABLAS_SINCRONIZABLES[0]).toBe('productos');
  });

  it('cada tabla sincronizable tiene especificación de validación remota', () => {
    for (const tabla of TABLAS_SINCRONIZABLES) {
      const motivo = validarFilaRemota({
        tabla,
        id: 'x1',
        ts: 0,
        dispositivo: 'test',
        borrado: false,
        datos: { id: 'x1' },
      });
      expect(motivo, tabla).not.toBe('tabla sin especificación de validación');
      expect(motivo, tabla).not.toBe('tabla no sincronizable');
    }
  });

  it('exportar trae exactamente las tablas respaldables (+ cfg/asientos e identidad de tienda)', async () => {
    const data = await datosDeStores();
    // Multi-tienda: la identidad de la tienda viaja en el respaldo
    // (tiendaMatrizId solo si es sucursal; aquí la activa es principal).
    expect(Object.keys(data).sort()).toEqual(
      ['version', 'fecha', 'cfg', 'asientos', 'tiendaId', 'tiendaNombre', 'tiendaRol', ...TABLAS_RESPALDABLES].sort()
    );
    expect(data.tiendaId).toBe('principal');
    expect(data.asientos).toEqual([]);
    expect(respaldoSinDatos(data)).toBe(true);
  });
});

describe('lista única de campos cfg', () => {
  it('los defectos salen de la tabla y cubren los campos con defecto', () => {
    const cfg = crearCfgPorDefecto();
    for (const campo of CAMPOS_CFG) {
      if ('defecto' in campo) expect(cfg, campo.clave).toHaveProperty(campo.clave);
      else expect(cfg, campo.clave).not.toHaveProperty(campo.clave);
    }
    expect(cfg.reciboActivo).toBe(false);
    expect(cfg).not.toHaveProperty('escanerCodigoActivo'); // escáner retirado (ADR-0017)
  });

  it('todo campo importable pasa el saneado con un valor válido (sin «desconocido»)', () => {
    const ejemplo = {
      texto: 'x',
      numero: 1,
      booleano: true,
      fecha: '2026-01-01T00:00:00.000Z',
      hora: '18:30',
      arregloTexto: ['a'],
      enum: null, // se rellena con el primer valor de la definición
    };
    for (const campo of CAMPOS_CFG) {
      if (campo.importable === false) continue;
      const valor = campo.tipo === 'enum' ? campo.valores[0] : ejemplo[campo.tipo];
      const { cfg, avisos } = sanearCfgImportada({ [campo.clave]: valor });
      expect(avisos, campo.clave).toEqual([]);
      expect(cfg[campo.clave], campo.clave).toEqual(valor);
    }
  });

  it('ida y vuelta: reciboActivo sobrevive exportar → importar y escanerCodigoActivo viejo se ignora', async () => {
    const config = useConfigStore();
    await config.cargarCfg();
    config.cfg.reciboActivo = true;
    config.cfg.escanerCodigoActivo = true;
    config.cfg.nombreTienda = 'Mi Tienda';
    await config.guardarCfg();

    const exportado = await datosDeStores();
    expect(exportado.cfg.reciboActivo).toBe(true);
    expect(exportado.cfg).not.toHaveProperty('pin');
    expect(exportado.cfg).not.toHaveProperty('pinActivo');

    // Teléfono destino: ajustes apagados, importa el respaldo
    config.cfg.reciboActivo = false;
    config.cfg.escanerCodigoActivo = false;
    await useBackupStore().importarData(exportado);

    expect(config.cfg.reciboActivo).toBe(true);
    // El campo retirado no resucita al importar (se ignora en silencio).
    expect(config.cfg.escanerCodigoActivo).not.toBe(true);
    const guardado = await db.config.get('cfg');
    expect(guardado.value.reciboActivo).toBe(true);
    expect(guardado.value.escanerCodigoActivo).not.toBe(true);
  });
});

function respaldoSano() {
  const ahora = new Date().toISOString();
  return {
    version: 17,
    fecha: ahora,
    cfg: { nombre: 'Tienda' },
    productos: [{ id: 'p1', nombre: 'Leche', precio: 5 }],
    lotes: [{ id: 'l1', productoId: 'p1', cantidadInicial: 10, cantidadVendida: 0, costo: 2, fecha: ahora }],
    ventas: [
      {
        id: 'v1',
        fecha: ahora,
        items: [{ productoId: 'p1', nombre: 'Leche', cantidad: 1, precio: 5, costo: 2, ganancia: 3 }],
        total: 5,
        ganancia: 3,
      },
    ],
    compras: [{ id: 'c1', fecha: ahora, productoId: 'p1', cantidad: 10, costo: 2, total: 20 }],
    ajustes: [],
    arqueos: [],
    movCaja: [],
    cierres: [],
    capital: [{ id: 'k1', fecha: ahora, monto: 500 }],
    retiros: [],
    socios: [{ id: 's1', nombre: 'Ana', porcentaje: 100, aporte: 500 }],
    distribuciones: [],
    gastos: [{ id: 'g1', fecha: ahora, categoria: 'servicios', concepto: 'Luz', monto: 85 }],
    pasivos: [],
    auditorias: [],
    turnos: [],
    fiados: [],
    clientes: [],
    empleados: [],
    dispositivos: [],
    miembros: [],
    avisos: [],
    asientos: [],
  };
}

describe('validación de respaldo podada: lo inválido sigue rechazado', () => {
  it('el respaldo sano pasa', () => {
    const v = validarEsquema(respaldoSano());
    expect(v.errores).toEqual([]);
    expect(v.ok).toBe(true);
  });

  const casos = [
    ['compra con monto negativo', (d) => (d.compras[0].costo = -2)],
    ['compra con total incoherente', (d) => (d.compras[0].total = 999)],
    ['gasto con monto negativo', (d) => (d.gastos[0].monto = -85)],
    ['gasto con fecha extrema', (d) => (d.gastos[0].fecha = '9999-01-01T00:00:00.000Z')],
    ['socio con porcentaje > 100', (d) => (d.socios[0].porcentaje = 150)],
    ['socio sin nombre (ausente)', (d) => delete d.socios[0].nombre],
    ['capital con monto negativo', (d) => (d.capital[0].monto = -1)],
    ['producto con precio negativo', (d) => (d.productos[0].precio = -5)],
    ['producto sin nombre (ausente)', (d) => delete d.productos[0].nombre],
    ['lote con fecha vacía', (d) => (d.lotes[0].fecha = '')],
    ['venta sin fecha', (d) => delete d.ventas[0].fecha],
    ['venta con metodoPago inválido', (d) => (d.ventas[0].metodoPago = 'cheque')],
    [
      'fiado con saldo incoherente',
      (d) =>
        (d.fiados = [
          {
            id: 'f1',
            cliente: 'Ana',
            total: 100,
            abonado: 10,
            saldoPendiente: 50,
            abonos: [{ monto: 10, fecha: d.fecha }],
          },
        ]),
    ],
    [
      'fiado sin cliente',
      (d) => (d.fiados = [{ id: 'f1', cliente: '', total: 100, abonado: 0, saldoPendiente: 100, abonos: [] }]),
    ],
    ['cliente sin nombre', (d) => (d.clientes = [{ id: 'cl1', nombre: '' }])],
    [
      'distribución incoherente',
      (d) =>
        (d.distribuciones = [{ id: 'di1', fecha: d.fecha, monto: 10, montoTotal: 100, porcentaje: 50, socioId: 's1' }]),
    ],
  ];

  for (const [nombre, mutar] of casos) {
    it(nombre + ' se rechaza', () => {
      const d = respaldoSano();
      mutar(d);
      const v = validarEsquema(d);
      expect(v.ok).toBe(false);
      expect(v.errores.length).toBeGreaterThan(0);
    });
  }
});

describe('PIN donde faltaba', () => {
  function activarPin() {
    const config = useConfigStore();
    config.cfg.pinActivo = true;
    config.cfg.pin = PIN; // plano legacy: verificarPin lo compara directo
    config.cfg.periodoInicio = '2026-09-01T00:00:00.000Z';
    return config;
  }

  it('cerrar período con PIN activo lo pide antes de confirmar; cancelar no cierra', async () => {
    activarPin();
    const w = mount(CajaView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    const ui = useUIStore();
    const boton = () => w.findAll('button').filter((b) => b.text().includes('Cerrar período y empezar nuevo'))[0];
    // Oleada 1 caja: mientras carga, el botón dice «Cargando tus números…».
    await esperar(() => !!boton());

    await boton().trigger('click');
    await flushPromises();
    expect(ui.prompt.activo).toBe(true);
    expect(ui.confirm.activo).toBe(false);
    ui.cancelPrompt();
    await flushPromises();
    expect(await db.cierres.count()).toBe(0);

    await boton().trigger('click');
    await flushPromises();
    ui.prompt.value = PIN;
    ui.okPrompt();
    // Oleada 2 cierre: el diálogo espera la foto fresca de la BD.
    expect(await esperar(() => ui.confirm.activo)).toBe(true);
    expect(ui.confirm.titulo).toContain('Cerrar período');
    ui.okConfirm();
    expect(await esperar(async () => (await db.cierres.count()) === 1)).toBe(true);
    w.unmount();
  });

  async function montarAjustes() {
    useUIStore().ajustesAbierto = true;
    const w = mount(AjustesModal, {
      props: { otraPestana: false },
      global: { components: { Icon: AppIcon }, stubs: { teleport: true } },
    });
    void w.find('[data-menu="datos"]').trigger('click');
    await flushPromises();
    return w;
  }

  it('cambiar el PIN pide el actual; cancelar no lo cambia', async () => {
    const config = activarPin();
    const w = await montarAjustes();
    const ui = useUIStore();
    // Oleada 1 ajustes (#44): PIN nuevo + repetición + botón Guardar;
    // nada se guarda al perder el foco.
    const teclearNuevo = async () => {
      await w.find('#aj-pin-nuevo').setValue('5678');
      await w.find('#aj-pin-repite').setValue('5678');
      await w.find('[data-accion="guardar-pin"]').trigger('click');
      await flushPromises();
    };
    await teclearNuevo();

    expect(ui.prompt.activo).toBe(true);
    expect(config.cfg.pin).toBe(PIN);
    ui.cancelPrompt();
    await flushPromises();
    expect(config.cfg.pin).toBe(PIN);

    await teclearNuevo();
    ui.prompt.value = PIN;
    ui.okPrompt();
    expect(await esperar(() => config.cfg.pin !== PIN)).toBe(true);
    expect(await verificarPin('5678', config.cfg.pin)).toBe(true);
    w.unmount();
  }, 60000);

  it('desactivar el PIN pide el actual; cancelar lo deja activo', async () => {
    const config = activarPin();
    const w = await montarAjustes();
    const ui = useUIStore();
    const interruptor = () =>
      w.findAll('input[type=checkbox]').find((c) => c.element.closest('.set-row')?.textContent?.includes('PIN'));

    await interruptor().setValue(false);
    expect(await esperar(() => ui.prompt.activo)).toBe(true);
    expect(config.cfg.pinActivo).toBe(true);
    expect(interruptor().element.checked).toBe(true);
    ui.cancelPrompt();
    await flushPromises();
    expect(config.cfg.pinActivo).toBe(true);

    await interruptor().setValue(false);
    expect(await esperar(() => ui.prompt.activo)).toBe(true);
    ui.prompt.value = PIN;
    ui.okPrompt();
    await flushPromises();
    expect(config.cfg.pinActivo).toBe(false);
    expect(config.cfg.pin).toBe(PIN); // el hash/PIN se conserva para reactivar
    w.unmount();
  });
});

describe('acentos en coincidencias sin stock', () => {
  it('«cafe» encuentra Café agotado: dice «Sin stock», no «Sin coincidencias»', async () => {
    await db.productos.put({ id: 'p1', nombre: 'Café', precio: 100, archivado: false, stockMinimo: 5 });
    await useProductosStore().cargarProductos();
    await useLotesStore().cargarLotes();
    await useVentasStore().cargarVentas();

    const w = mount(VentasView, { global: { components: { Icon: AppIcon }, stubs: { teleport: true } } });
    await flushPromises();
    const input = w.find('input[placeholder="Buscar producto por nombre o código..."]');
    await input.trigger('focus');
    await input.setValue('cafe');
    await flushPromises();

    expect(await esperar(() => w.text().includes('Sin stock'))).toBe(true);
    expect(w.text()).not.toContain('Sin coincidencias');
    w.unmount();
  });
});
