/**
 * Arranque de la app (C-M3, lote r16).
 *
 * Parte del viejo `App.vue` (1026 líneas): todo lo que ocurre al
 * arrancar — detección multi-pestaña, modo seguro, carga de inicio,
 * reconciliador, detección de pérdida de datos, carrito persistido,
 * backup automático, migración B13, sync de fondo y aviso de espacio.
 * `App.vue` conserva el shell (template, tema, gestos, PWA update,
 * modo empleado); este composable solo orquesta el arranque y expone
 * `inicializar` + el reintento de carga para el banner de error.
 */
import { ref, type Ref } from 'vue';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { db, seguimiento } from '../db';
import { reconciliarCambiosHuerfanos } from '../sync/reconciliador';
import { reconciliarIntenciones } from '../services/diarioIntencion';
import { repararEspejosCaja } from '../services/repararEspejosCaja';
import { cargarInicioStores } from '../stores/recarga';
import { agregadosArranque } from '../stores/agregadosArranque';
import { esErrorCuota } from '../services/backupFolder';
import { terminarBorradoPendiente } from '../services/borradoTotal';
import { emitirArranqueUtil } from '../services/arranqueUtil';
import { Log } from '../services/logger';
import { P, clean } from '../utils/persistencia';
import { genId } from '../utils/id';
import { n } from '../utils/numero';
import { toastMsg } from '../utils/toast';
import { debeAvisarPerdidaDatos, descartarAvisoPerdidaDatos, registrarQueHayDatos } from '../utils/avisoPerdidaDatos';
import { TOAST } from '../constants';
import { reconciliar } from '../stores/ventas/espera';
import { CLAVE_CARRITO } from '../stores/ventas/carrito';
import { fmtCant } from '../utils/formato';
import type { useConfigStore } from '../stores/useConfigStore';
import { sanearCfgGuardada } from '../stores/backup/sanearCfg';
import type { useProductosStore } from '../stores/useProductosStore';
import type { useVentasStore } from '../stores/useVentasStore';
import type { useComprasStore } from '../stores/useComprasStore';
import type { useCajaStore } from '../stores/useCajaStore';
import type { useGastosStore } from '../stores/useGastosStore';
import type { useFiadosStore } from '../stores/useFiadosStore';
import type { useBackupStore } from '../stores/useBackupStore';
import type { useNotificacionesStore } from '../stores/useNotificacionesStore';
import type { useNubeStore } from '../stores/useNubeStore';
import type { useRedTiendaStore } from '../stores/useRedTiendaStore';

/** Todo lo que el arranque necesita del shell (stores + estado). */
export interface ArranqueAppDeps {
  configStore: ReturnType<typeof useConfigStore>;
  productosStore: ReturnType<typeof useProductosStore>;
  ventasStore: ReturnType<typeof useVentasStore>;
  comprasStore: ReturnType<typeof useComprasStore>;
  cajaStore: ReturnType<typeof useCajaStore>;
  gastosStore: ReturnType<typeof useGastosStore>;
  fiadosStore: ReturnType<typeof useFiadosStore>;
  backup: ReturnType<typeof useBackupStore>;
  notificaciones: ReturnType<typeof useNotificacionesStore>;
  nube: ReturnType<typeof useNubeStore>;
  /** Red local persistente (Lote A7): el arranque abre el canal si hay equipo. */
  red: ReturnType<typeof useRedTiendaStore>;
  avisarSiPocoEspacio: () => Promise<boolean>;
  /**
   * Navegación de arranque (oleada 1): se llama una vez restaurado el
   * carrito (también tras un reintento de carga con éxito) con si quedó
   * carrito a medias. App.vue decide la sección inicial; si la carga de
   * inicio falla no se llama (sin carrito conocido no se redirige).
   */
  alRestaurarCarrito?: (hayCarrito: boolean) => void;
  cargando: Ref<boolean>;
  splashVisible: Ref<boolean>;
  otraPestana: Ref<boolean>;
  alertaPerdidaDatos: Ref<boolean>;
  safeMode: Ref<boolean>;
}

/**
 * Programa trabajo de arranque para un momento idle, tras el primer
 * pintado (SIMPLIFICAR 16, 2026-12-22): `requestIdleCallback` con
 * timeout de 5 s para que no se pierda en un teléfono ocupado, y
 * `setTimeout` de respaldo donde no exista (Safari viejo). No bloquea
 * ni el splash ni el primer pintado; el callback puede ser async y
 * sus errores los trata quien lo programa.
 */
export function programarTrasPrimerPintado(cb: () => void | Promise<void>): void {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(
      () => {
        void cb();
      },
      { timeout: 5000 }
    );
  } else {
    setTimeout(() => {
      void cb();
    }, 200);
  }
}

export function useArranqueApp(deps: ArranqueAppDeps) {
  const {
    configStore,
    productosStore,
    ventasStore,
    comprasStore,
    cajaStore,
    gastosStore,
    fiadosStore,
    backup,
    notificaciones,
    nube,
    red,
    avisarSiPocoEspacio,
    alRestaurarCarrito,
    cargando,
    splashVisible,
    otraPestana,
    alertaPerdidaDatos,
    safeMode,
  } = deps;
  // Igual que en App.vue: `cfg` es la referencia viva a configStore.cfg.
  const cfg = configStore.cfg;

  let _tabId: string | null = null;
  /** Borrado total pendiente que no se pudo terminar: no arrancar sync. */
  let borradoSinTerminar = false;
  let _bc: BroadcastChannel | null = null;

  // ===== B13: MIGRAR GASTOS VIEJOS DE movCaja A LA TABLA gastos =====
  async function migrarGastosViejos() {
    try {
      const movsGasto = cajaStore.movCaja.filter(
        (mv) =>
          mv.tipo === 'egreso' &&
          mv.concepto &&
          /gasto/i.test(mv.concepto) &&
          !mv.concepto.startsWith('Pago deuda:') &&
          !mv.concepto.startsWith('Gasto:')
      );
      const gastosConMov = new Set(gastosStore.gastos.filter((g) => g.movId).map((g) => g.movId));
      const aMigrar = movsGasto.filter((mv) => !gastosConMov.has(mv.id));
      if (aMigrar.length > 0) {
        const nuevosGastos = aMigrar.map((mv) => {
          const cat = /luz/i.test(mv.concepto)
            ? 'Luz'
            : /agua/i.test(mv.concepto)
              ? 'Agua'
              : /alquiler|renta/i.test(mv.concepto)
                ? 'Alquiler'
                : /internet|wifi/i.test(mv.concepto)
                  ? 'Internet'
                  : /transport/i.test(mv.concepto)
                    ? 'Transporte'
                    : /publicid|anuncio/i.test(mv.concepto)
                      ? 'Publicidad'
                      : /mantenim|reparac/i.test(mv.concepto)
                        ? 'Mantenimiento'
                        : /limpiez/i.test(mv.concepto)
                          ? 'Limpieza'
                          : 'Otros';
          return {
            id: genId('g'),
            fecha: mv.fecha,
            categoria: cat,
            concepto: mv.concepto,
            monto: n(mv.monto),
            nota: mv.nota || '',
            metodoPago: 'efectivo',
            saleDeCaja: true,
            movId: mv.id,
            migrado: true,
          };
        });
        // Las entradas en `cambios` nacen en la misma transacción que las
        // filas (P1-1): estos gastos nuevos también tienen que viajar.
        await db.transaction('rw', db.gastos, db.cambios, () => db.gastos.bulkPut(nuevosGastos.map((x) => clean(x))));
        gastosStore.gastos = await db.gastos.toArray();
        toastMsg('Migrados ' + aMigrar.length + ' gasto(s) antiguos');
      }
    } catch (e) {
      console.error('migrar gastos', e);
    }
  }

  // ===== DETECCIÓN DE PÉRDIDA DE DATOS (H-E1, #6) =====
  /** Solo se evalúa con la carga de inicio completa: con la carga
   * fallida, las tablas vacías no dicen nada (podría ser solo un fallo
   * de lectura) y el banner que toca es el de error de carga.
   *
   * #6: el nombre ya NO es evidencia de que hubo datos (el defecto es
   * «Tienda Pro», así que un perfil nuevo avisaba igual). El aviso solo
   * sale si el marcador de `avisoPerdidaDatos` dice que antes hubo
   * datos y el usuario no lo descartó ya. Si ahora hay datos, se deja
   * la evidencia para el futuro y se limpia un descarte viejo.
   *
   * Carrera entre pestañas (prueba 2026-12-09, punto 1): una segunda
   * pestaña abierta ANTES de crear los datos carga los stores vacíos y
   * el aviso saltaba aunque los datos ya existieran en la otra pestaña.
   * Los stores en memoria son una foto vieja: antes de avisar se
   * relee la base DIRECTO (contadores Dexie, no los stores) y solo si
   * sigue vacía sale el aviso. Si la relectura falla, no se avisa: una
   * BD que no se puede leer no es una BD vacía (ese caso lo cubre el
   * banner de error de carga). */
  function detectarPerdidaDatos() {
    try {
      const conteos = agregadosArranque.value?.conteos;
      const totalDatos =
        productosStore.productos.length +
        (ventasStore.cargado ? ventasStore.ventas.length : (conteos?.ventas ?? ventasStore.ventas.length)) +
        (comprasStore.cargado ? comprasStore.compras.length : (conteos?.compras ?? comprasStore.compras.length));
      if (totalDatos > 0) {
        registrarQueHayDatos();
        alertaPerdidaDatos.value = false;
        return;
      }
      if (debeAvisarPerdidaDatos()) {
        console.warn('⚠ POSIBLE PERDIDA DE DATOS: hubo datos y la base está vacía');
        setTimeout(() => {
          void verificarPerdidaDatosAntesDeAvisar();
        }, 1200);
      }
    } catch (e) {
      console.warn('deteccion perdida', e);
    }
  }

  /** Relectura fresca de la BD antes de mostrar el aviso de pérdida:
   * solo avisa si la base SIGUE vacía. Los datos que otra pestaña creó
   * después de cargar esta (o que esta cargó mal) cancelan el aviso y
   * dejan la evidencia de que hay datos. */
  async function verificarPerdidaDatosAntesDeAvisar(): Promise<void> {
    try {
      const [productos, ventas, compras] = await Promise.all([
        db.productos.count(),
        db.ventas.count(),
        db.compras.count(),
      ]);
      if (productos + ventas + compras > 0) {
        registrarQueHayDatos();
        alertaPerdidaDatos.value = false;
        return;
      }
      if (!debeAvisarPerdidaDatos()) return;
      alertaPerdidaDatos.value = true;
    } catch (e) {
      // Sin lectura no hay veredicto: no afirmar una pérdida que no se
      // pudo comprobar (ver detectarPerdidaDatos).
      Log.warn('App: no se pudo verificar la pérdida de datos antes de avisar', e);
    }
  }

  /** «Descartar» del aviso: se apaga ahora y persiste entre recargas. */
  function descartarPerdidaDatos() {
    descartarAvisoPerdidaDatos();
    alertaPerdidaDatos.value = false;
  }

  // ===== RESTAURAR CARRITO =====
  /** Restaura el carrito persistido si los productos cargaron. Con la
   * carga de inicio fallida (H-E2) los productos en memoria están vacíos
   * y la validación borraría el carrito guardado: por eso solo se llama
   * con la carga completa. */
  function restaurarCarrito() {
    // Frente 45: las esperas sobreviven la recarga en su clave; el
    // contador se refresca aquí por si otra pestaña las cambió.
    ventasStore.refrescarEsperas();
    try {
      const savedCarrito = localStorage.getItem(CLAVE_CARRITO);
      if (savedCarrito) {
        const parsed = JSON.parse(savedCarrito);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const conId = parsed.filter((it) => it && it.productoId);
          // Reconciliación compartida con recuperar una espera
          // (frente 45, seq 270): la venta rápida pasa siempre (antes
          // se perdía tras cada apagón); lo que ya no está en el
          // catálogo cae diciendo su causa real; cantidad mayor que
          // el stock NO se recorta en silencio ni pasa entera hasta
          // explotar al cobrar: queda señalada y se decide en la
          // hoja de Ventas antes del cobro.
          const lineas = reconciliar(conId, productosStore.productos, (id) => productosStore.stock(id));
          const validos = lineas.filter((l) => l.estado !== 'sin-catalogo').map((l) => l.item);
          const sinCatalogo = lineas.filter((l) => l.estado === 'sin-catalogo');
          const faltaStock = lineas.filter((l) => l.estado === 'falta-stock');
          const causas: string[] = [];
          for (const l of sinCatalogo) causas.push('«' + l.item.nombre + '» ya no está en el catálogo');
          for (const l of faltaStock) {
            causas.push(
              'de «' + l.item.nombre + '» quedan ' + fmtCant(l.hay ?? 0) + ' y el carrito lleva ' + fmtCant(l.cant)
            );
          }
          if (validos.length > 0) {
            ventasStore.carrito = validos;
            // Oleada 1, ventas 5: tras un apagón, avisar si alguna
            // línea quedó con precio cambiado (el chip también lo
            // marca en la línea): no venderle el mayorista a otro.
            const conPrecioCambiado = validos.filter(
              (it) =>
                it &&
                it.precioNormal != null &&
                Number(it.precioNormal) > 0 &&
                Number(it.precio) !== Number(it.precioNormal)
            ).length;
            toastMsg(
              'Carrito restaurado (' +
                validos.length +
                ' ítem(s)' +
                (conPrecioCambiado > 0 ? ', ' + conPrecioCambiado + ' con precio cambiado' : '') +
                ')' +
                (causas.length > 0 ? '; ' + causas.join('; ') + '. Revísalo en Ventas antes de cobrar.' : ''),
              causas.length > 0 ? TOAST.WARN : TOAST.OK
            );
          } else {
            localStorage.removeItem(CLAVE_CARRITO);
            if (causas.length > 0) {
              toastMsg('Carrito no restaurado: ' + causas.join('; '), TOAST.WARN);
            }
          }
        }
      }
    } catch (e) {
      console.error('restaurar carrito', e);
    }
  }

  /** Avisa a App.vue de que el carrito ya se restauró (navegación de
   * arranque, oleada 1). Un fallo del callback no tumba el arranque. */
  function avisarCarritoRestaurado() {
    try {
      alRestaurarCarrito?.(ventasStore.carrito.length > 0);
    } catch (e) {
      Log.warn('App: la navegación de arranque falló', e);
    }
  }

  // ===== REINTENTO DE CARGA DE INICIO (H-E2) =====
  const reintentandoCarga = ref(false);
  /** Reintenta la carga de inicio tras un fallo (botón del banner). Las
   * tablas que sí cargaron no se re-leen (su `cargado` sigue en true) y
   * solo las fallidas vuelven a intentarlo. Si la carga ya está completa,
   * corre lo que el primer arranque saltó por el fallo (detección de
   * pérdida de datos, carrito) y el banner desaparece solo. */
  async function reintentarCargaInicio() {
    if (reintentandoCarga.value) return;
    reintentandoCarga.value = true;
    try {
      const fallos = await cargarInicioStores();
      if (fallos.length === 0) {
        detectarPerdidaDatos();
        restaurarCarrito();
        avisarCarritoRestaurado();
        toastMsg('Datos cargados', TOAST.OK);
      }
    } finally {
      reintentandoCarga.value = false;
    }
  }

  // ===== INICIALIZACIÓN =====
  async function inicializar() {
    const t0 = performance.now();
    // Indicador de sincronización desde el estado guardado, sin
    // esperar a la red ni al final del arranque: última sincronización
    // y pausa son lecturas locales (Dexie). No se espera: corre en
    // paralelo con la carga y el indicador se pone al día en cuanto
    // resuelve (milisegundos), no tras la primera vuelta de fondo.
    void nube.cargarUltimaSync().catch((e) => Log.warn('App: cargarUltimaSync temprano falló', e));
    // Reloj de sync sembrado antes de cualquier escritura de arranque
    // (borrado pendiente, reconciliador, reparación de espejos): la
    // siembra asíncrona desde `cambios` cubre la primera vez tras
    // actualizar o un localStorage borrado, y sin esperarla una marca
    // nueva podía nacer por debajo de la propia anterior y perder
    // contra ella al sincronizar. Nunca rechaza; si fallara, se sigue
    // con la siembra síncrona de localStorage.
    try {
      await seguimiento.sembrado;
    } catch (e) {
      Log.warn('App: siembra del reloj de sync falló', e);
    }
    // Pieza 14 (frente 33, A2): huella de salud de este arranque para
    // confirmar el bundle OTA solo si la app sirve. Se emite al poner
    // cargando=false, también si algo falló de forma definida.
    let fallosCargaArranque: string[] = [];
    let arranqueConError = false;
    // Pieza 13: un borrado total a medias (apagón) se termina ANTES de
    // cargar datos, respaldar o sincronizar; si no, la sesión que
    // quedara repoblaría la tienda que se estaba borrando. Si no se
    // puede terminar, la sync no arranca en esta sesión.
    try {
      if (await terminarBorradoPendiente()) {
        Log.info('App: borrado total pendiente terminado al arrancar');
      }
    } catch (e) {
      borradoSinTerminar = true;
      fallosCargaArranque.push('borrado-pendiente');
      Log.error('App: no se pudo terminar el borrado pendiente', e);
      toastMsg('Quedó un borrado sin terminar. Cierra y abre la app para completarlo.', TOAST.BAD);
    }
    // Deteccion multi-pestana
    try {
      _tabId = genId('tab');
      if (typeof BroadcastChannel !== 'undefined') {
        _bc = new BroadcastChannel('tienda-pro');
        _bc.onmessage = (e) => {
          if (e.data && e.data.tipo === 'hello' && e.data.tabId !== _tabId) {
            otraPestana.value = true;
            _bc?.postMessage({ tipo: 'existe', tabId: _tabId });
          }
        };
        _bc.postMessage({ tipo: 'hello', tabId: _tabId as string });
      }
    } catch (e) {
      Log.warn('App: no se pudo detectar otra pestaña', e);
    }

    try {
      // SAFE MODE: contar intentos fallidos
      let intentos = 0;
      try {
        const sm = await db.config.get('safeModeCounter');
        intentos = sm && sm.value ? Number(sm.value) : 0;
      } catch (e) {
        Log.warn('App: no se pudo leer el contador de modo seguro', e);
      }
      if (intentos >= 3) {
        safeMode.value = true;
        console.warn('SAFE MODE activado (3+ intentos fallidos)');
      }
      try {
        await P(db.config, { key: 'safeModeCounter', value: intentos + 1 });
      } catch (e) {
        Log.warn('App: no se pudo guardar el contador de modo seguro', e);
      }

      const c = await db.config.get('cfg');
      // Object.assign IN-PLACE (no spread): no crear un objeto nuevo que deje
      // huérfanas las referencias ya capturadas de configStore.cfg.
      // El guard evita contaminar cfg si el valor quedó corrupto en la BD.
      const cv = c?.value;
      if (cv && typeof cv === 'object' && !Array.isArray(cv)) Object.assign(configStore.cfg, sanearCfgGuardada(cv).cfg);
      else if (!c) await configStore.guardarCfg();
      try {
        document.documentElement.setAttribute('data-theme', configStore.temaEfectivo);
      } catch {
        // Best-effort (P2-B, 4.6): el tema ya quedó en la config; el
        // atributo es cosmético y se reaplica al arrancar.
      }
      try {
        document.documentElement.style.setProperty('--font-scale', String(Number(cfg.fontScale) || 1));
      } catch {
        // Best-effort (P2-B, 4.6): la escala de fuente es cosmética.
      }

      // Arranque perezoso (4.8): solo el conjunto que el Dashboard necesita
      // para sus totales. `arqueos` y `distribuciones` NO se cargan aquí:
      // Reportes y Socios las aseguran al entrar a la vista.
      // H-E2 (lote r3): cargarInicioStores NO lanza: devuelve las tablas
      // que fallaron y las deja en `errorCargaInicio` (banner persistente
      // con Reintentar en el template). Con la carga fallida no se puede
      // distinguir «BD vacía» de «carga fallida»: la detección de pérdida
      // de datos y la restauración del carrito se saltan hasta que la
      // carga tenga éxito.
      const fallosCarga = await cargarInicioStores();
      fallosCargaArranque = [...fallosCargaArranque, ...fallosCarga];

      // LOTE UX-1 (E16): la búsqueda global indexa fiados, pero `fiados`
      // es perezosa (solo FiadosView la cargaba): sin esto el índice
      // estaría vacío hasta visitar Fiados. Una lectura Dexie al arrancar.
      try {
        await fiadosStore.asegurarFiados();
      } catch (e) {
        Log.warn('App: no se pudieron cargar los fiados para la búsqueda', e);
      }

      // Reconciliador (P1-1): filas guardadas sin entrada en `cambios` (de
      // antes del registro atómico, o de un fallo del rescate aparte) que el
      // push incremental no volvería a subir nunca. Idempotente y en su
      // propia transacción por tabla; si falla, el arranque sigue: lo único
      // que se pierde es recuperar esas filas hasta el próximo arranque.
      try {
        const rec = await reconciliarCambiosHuerfanos(db, seguimiento);
        if (rec.recuperadas > 0) Log.warn('App: reconciliador recuperó filas huérfanas', rec.porTabla);
      } catch (e) {
        Log.warn('App: reconciliador de cambios falló', e);
      }

      // Diario de intención (tanda 4): un apagón a mitad de venta,
      // abono, compra, gasto, arqueo o retiro deja la intención
      // persistida. Aquí se resuelve ANTES de restaurar el carrito
      // (una venta que sí quedó guardada retira su carrito para no
      // cobrarla otra vez) y antes de que arranque la sync. Lo que
      // quedó guardado solo necesitaba limpieza; lo que no quedó se
      // descarta sin registrar a ciegas y se avisa en una frase.
      try {
        const diario = await reconciliarIntenciones();
        if (diario.completadas.length > 0) {
          const lista = diario.completadas.map((i) => i.resumen).join(', ');
          Log.info('App: diario de intención completó la limpieza de ' + lista);
          toastMsg('Quedó guardado antes del cierre: ' + lista + '. No se duplicó.');
        }
        if (diario.descartadas.length > 0) {
          const lista = diario.descartadas.map((i) => i.resumen).join(', ');
          Log.warn('App: diario de intención descartó sin registrar ' + lista);
          toastMsg(
            'Quedó sin terminar: ' + lista + '. No se registró; vuelve a hacerlo si aún lo quieres.',
            TOAST.WARN
          );
        }
      } catch (e) {
        Log.warn('App: reconciliación del diario de intención falló', e);
      }

      // Espejos movCaja (hallazgo leyes #7): un abono/gasto sin espejo,
      // sin enlazar o con otro monto (datos viejos o merge LWW) hacía
      // diferir la caja de pantalla de la del libro. Se reparan los
      // espejos desde la fuente, con ids deterministas y en una sola
      // transacción, antes de que arranque la sync; con los espejos
      // sanos no se escribe nada. Si falla, el arranque sigue y se
      // reintenta al próximo.
      try {
        const reparados = await repararEspejosCaja();
        if (reparados > 0) {
          Log.warn('App: espejos de caja reparados', reparados);
          await Promise.allSettled([cajaStore.cargarMovCaja(), gastosStore.cargarGastos(), fiadosStore.cargarFiados()]);
          toastMsg('Se reparó el registro de caja de ' + reparados + ' movimiento(s) para que cuadre con el libro.');
        }
      } catch (e) {
        Log.warn('App: reparación de espejos de caja falló', e);
      }

      // Sin materializar el historial para los avisos de Inicio
      // (2026-12-22): stock, fiados vencidos y último cierre salen de
      // datos ya cargados o del agregado de arranque. Antes aquí se
      // aseguraban ventas/compras/gastos/ajustes/movCaja/cierres
      // enteros en idle en cada arranque solo para las recomendaciones.

      // DETECCION DE PERDIDA DE DATOS (H-E1): solo con la carga completa
      // (ver detectarPerdidaDatos).
      if (fallosCarga.length === 0) detectarPerdidaDatos();

      // Restaurar carrito persistido (por si cerro la app a media venta):
      // solo con la carga completa (ver restaurarCarrito). Después se
      // avisa para la navegación de arranque: con carrito a medias se
      // abre en Ventas, el mismo día donde estabas y en día nuevo en
      // Inicio (la decisión y sus excepciones viven en App.vue).
      if (fallosCarga.length === 0) {
        restaurarCarrito();
        avisarCarritoRestaurado();
      }

      // Backup auto local al arrancar (si pasaron >2h), en idle tras el
      // primer pintado (SIMPLIFICAR 16): antes se esperaba aquí, con el
      // splash aún puesto, serializando y cifrando toda la tienda en
      // el camino crítico del arranque. Ahora se programa y el
      // arranque sigue; el snapshot se hace igual (timeout de 5 s en
      // programarTrasPrimerPintado) y el intervalo de fondo no cambia.
      // Un fallo ya no tumba el arranque con «Error al cargar datos»:
      // se registra, y el de cuota conserva su aviso específico.
      programarTrasPrimerPintado(async () => {
        try {
          const b = await db.config.get('backupAuto');
          if (b) backup.ultimoBackup = b as { fecha: string; value: unknown };
          const ahora = Date.now();
          if (!cfg.ultimoBackupAuto || ahora - cfg.ultimoBackupAuto > 7200000) {
            await backup.backupAuto();
            cfg.ultimoBackupAuto = ahora;
            await configStore.guardarCfg();
            const b2 = await db.config.get('backupAuto');
            if (b2) backup.ultimoBackup = b2 as { fecha: string; value: unknown };
          }
          // El «Último respaldo» que muestran Ajustes y el panel es el más
          // reciente entre el snapshot y la carpeta: refrescar la carpeta al
          // arrancar para que no contradiga al snapshot (hallazgo 3, prueba
          // en dos pestañas 2026-12-09).
          await backup.actualizarUltimoRespaldo();
        } catch (e) {
          if (esErrorCuota(e)) {
            Log.error('App: backup de arranque sin espacio en el teléfono', e);
            toastMsg(
              'Queda poco espacio en el teléfono: exporta un respaldo y libera espacio antes de seguir.',
              TOAST.BAD
            );
          } else {
            Log.warn('App: backup de arranque en idle falló (se reintenta en el intervalo de fondo)', e);
          }
        }
      });

      // B13: migrar gastos viejos
      await migrarGastosViejos();
    } catch (e) {
      arranqueConError = true;
      if (fallosCargaArranque.length === 0) fallosCargaArranque.push('arranque');
      // Sin espacio no se puede ni abrir la BD: el mensaje genérico no ayuda.
      if (esErrorCuota(e)) {
        Log.error('App: inicialización sin espacio en el teléfono', e);
        toastMsg('Queda poco espacio en el teléfono: exporta un respaldo y libera espacio antes de seguir.', TOAST.BAD);
      } else {
        console.error(e);
        toastMsg('Error al cargar datos', TOAST.BAD);
      }
    } finally {
      // Si todo fue bien, resetear contador
      try {
        await P(db.config, { key: 'safeModeCounter', value: 0 });
      } catch (e) {
        Log.warn('App: no se pudo resetear el contador de modo seguro', e);
      }
      cargando.value = false;
      splashVisible.value = false;
      emitirArranqueUtil({
        ok: !arranqueConError && fallosCargaArranque.length === 0,
        fallosCarga: [...fallosCargaArranque],
        ms: performance.now() - t0,
      });
      console.log('Inicializacion: ' + (performance.now() - t0).toFixed(1) + 'ms');

      // Cargar info pre-import
      await backup.cargarPreImportInfo();

      // Timers de fondo (con un borrado sin terminar no se respalda ni
      // se sincroniza nada: primero hay que completar el borrado)
      if (!borradoSinTerminar) backup.iniciarBackupInterval();
      notificaciones.iniciarChequeos();

      // Sesión de nube (REN-P2, lote r9): al arrancar NO se restaura la
      // sesión ni se importa el cliente de Supabase (226 KB): eso lo hace
      // la primera vuelta de fondo (con sesión guardada ~3 s después,
      // sin ella ~30 s; ver syncFondo), que restaura la sesión si hace
      // falta antes de sincronizar. Mientras tanto el indicador dice
      // «Comprobando sesión…», nunca «Sin sesión» falso. Si el refresh falla por falta
      // de red, la sesión queda pendiente y la sync de fondo la reintenta;
      // solo se avisa si Supabase dice que la sesión es inválida (eso lo
      // hace el propio store). Si el usuario abre «Nube y cuenta» antes de
      // esa primera vuelta, CuentaNube lee la sesión directamente al
      // montarse, así que nunca ve «Sin sesión» con una sesión guardada.
      // `cargarUltimaSync` sí es local (Dexie) y sigue al arrancar: el
      // indicador de última sync lo necesita desde el primer pintado.
      try {
        await nube.cargarUltimaSync();
        if (!borradoSinTerminar) nube.iniciarSyncFondo();
        // A9b: tiempo real (Realtime sobre sync_registros): se habilita
        // aquí; la suscripción arranca sola cuando haya sesión (la
        // primera vuelta de fondo la restaura ~30 s después, o el usuario
        // entra antes desde «Nube y cuenta»). La sync de fondo queda de
        // respaldo: sin tiempo real la app sigue al día, solo más tarde.
        if (!borradoSinTerminar) nube.iniciarTiempoReal();
      } catch (e) {
        Log.error('App: no se pudo arrancar la sync de fondo', e);
      }

      // Red local persistente (Lote A7): con empleados emparejados, el canal
      // WebRTC se abre solo al arrancar si se ve la red de la tienda. Sin
      // empleados (modo solo) no hace nada: ni canal ni indicador de equipo.
      // ADR-0015: con las cuentas desactivadas ni se intenta (el canal
      // jefe/empleado queda dormido; compartir por WiFi a mano sigue).
      if (CUENTAS_EMPLEADOS_ACTIVO && !borradoSinTerminar) {
        try {
          await red.iniciar();
        } catch (e) {
          Log.error('App: no se pudo arrancar la red local persistente', e);
        }
      }

      // Aviso de poco espacio antes de que las escrituras empiecen a fallar.
      try {
        await avisarSiPocoEspacio();
      } catch (e) {
        Log.warn('App: no se pudo comprobar el espacio disponible', e);
      }
    }
  }

  /** Cierra el canal multi-pestaña (lo llama App.vue al desmontar). */
  function cerrarCanal(): void {
    if (_bc) {
      try {
        _bc.close();
      } catch {
        // Best-effort (P2-B, 4.6): si ya está cerrado, no hay nada que hacer.
      }
    }
  }

  return { inicializar, reintentarCargaInicio, reintentandoCarga, cerrarCanal, descartarPerdidaDatos };
}
