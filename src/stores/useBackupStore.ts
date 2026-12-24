/**
 * Store de Backup (Pinia) — FACHADA.
 * Responsable único de exportar/importar/restaurar datos: JSON plano,
 * JSON cifrado (AES-256-GCM), respaldo automático local y red de
 * seguridad pre-import.
 *
 * Oleada P2-D: la lógica vive en `src/stores/backup/` por responsabilidad
 * (validación KDF, saneado de cfg, validación de esquema, entrega de
 * archivos, importación y backup automático). Este archivo solo orquesta
 * el estado del store y la interacción con la UI; la API pública que usan
 * las vistas y los tests NO cambia.
 */
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { fmtFH } from '../utils/formato';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { mensajeErrorClaro, mostrarError } from '../utils/errorClaro';
import { olvidarQueHuboDatos } from '../utils/avisoPerdidaDatos';
import { useConfigStore } from './useConfigStore';
import { useUIStore } from './useUIStore';
import { avisoFilasLocalesNoRespaldables, datosDeStores, datosDeTodasLasTiendas } from './exportar';
import { derivarClave, aBase64, desdeBase64, leerArchivoRespaldo } from '../services/backup';
import { BackupFolder } from '../services/backupFolder';
import {
  borrarTodoDelTelefono,
  contarCopiasBorrado,
  limpiarTodasLasTablas,
  type AlcanceBorrado,
} from '../services/borradoTotal';
import { haySesionNubeGuardada } from '../sync/nube';
import { fmtUltimaSync } from '../utils/formato';
import { Log } from '../services/logger';
import { purgarIntenciones } from '../services/diarioIntencion';
import { cifrarRespaldo, descifrarSobre, type SobreCifradoAutosave } from '../services/claveRespaldo';
import type { Respaldo } from '../types';
import {
  validarIteracionesKdf,
  puedeIntentarClave,
  registrarClaveFallida,
  reiniciarIntentosClave,
  intentosClaveRestantes,
  MAX_INTENTOS_CLAVE_RESPALDO,
  MIN_ITERACIONES_RESPALDO,
  MAX_ITERACIONES_RESPALDO,
} from './backup/validacionKdf';
import { entregarArchivoRespaldo, descargar, type ResultadoEntregaRespaldo } from './backup/entregarArchivo';
import {
  nombreArchivoExport,
  verificarSobreExportDatos,
  resumirRespaldo,
  resumirRespaldoTodas,
  type ResumenRespaldo,
} from './backup/copiaFuera';
import {
  esRespaldoDeOtraTienda,
  identidadRespaldo,
  textoAvisoOtraTienda,
  validarRespaldoTodas,
} from './backup/identidadTienda';
import { restaurarTodasLasTiendas } from './backup/multiTienda';
import { claveLocal, leerRegistro, tiendaCargada } from '../services/registroTiendas';
import { validarEsquema } from './backup/validarEsquema';
import { importarData } from './backup/importar';
import { backupAuto, iniciarBackupInterval, detenerBackupInterval, resolverDatosBackupAuto } from './backup/backupAuto';
import {
  confirmarExportCompartidoPendiente,
  descartarExportCompartidoPendiente,
  leerEstadoCopiaFuera,
  registrarExportCompartido as registrarExportCompartidoPersistido,
  registrarExportCompartidoPendiente,
  type EstadoCopiaFuera,
} from '../services/copiaFuera';

// Re-export para que los tests y el resto del código sigan importando
// estos símbolos desde el store (la lógica vive en ./backup/).
export {
  validarIteracionesKdf,
  puedeIntentarClave,
  registrarClaveFallida,
  reiniciarIntentosClave,
  intentosClaveRestantes,
  MAX_INTENTOS_CLAVE_RESPALDO,
  MIN_ITERACIONES_RESPALDO,
  MAX_ITERACIONES_RESPALDO,
};
export { sanearCfgImportada } from './backup/sanearCfg';
export { validarEsquema } from './backup/validarEsquema';
export type { EstadoCopiaFuera } from '../services/copiaFuera';

// Tienda de esta carga: sus claves locales se resuelven contra ella,
// igual que su base (ver claveLocal en services/registroTiendas).
const ID_TIENDA_BACKUP = tiendaCargada().id;

/**
 * Borra TODAS las tablas Dexie del esquema vigente (auditoría #4) y las
 * claves locales de carrito/venta en curso. Sin registrar cambios: no
 * deben nacer lápidas de un borrado total local.
 */
export async function borrarTodosLosDatos(): Promise<void> {
  try {
    // Claves de la tienda abierta (históricas en la principal): las de
    // las demás tiendas quedan con sus bases, que aquí no se tocan.
    for (const k of ['carritoPro', 'esperaPro', 'esperaProAvisoCierre', 'ventaEnCursoPro', 'autosave_pendiente'])
      localStorage.removeItem(claveLocal(k, ID_TIENDA_BACKUP));
    // Diario de intención (tanda 4): otra tienda, otro diario.
    purgarIntenciones();
    olvidarQueHuboDatos();
  } catch {
    /* sin localStorage */
  }
  await limpiarTodasLasTablas();
}

export const useBackupStore = defineStore('backup', () => {
  const configStore = useConfigStore();
  const ui = useUIStore();

  // ===== ESTADO =====
  const ultimoBackup = ref<{ fecha: string; value: unknown } | null>(null);
  /**
   * Fecha del respaldo más reciente de la carpeta (autosave / «Backup
   * ahora»), si lo hay. Hallazgo 3 de la prueba en dos pestañas
   * 2026-12-09: Ajustes decía «Último respaldo: 09/12/26 13:14» (el
   * snapshot `backupAuto`) mientras «Ver respaldos» decía que no había
   * ninguno (la carpeta web estaba vacía). Hay DOS fuentes de respaldo
   * y ninguna pantalla puede mirar solo a una: `ultimoRespaldo` es el
   * más reciente de ambas, y es lo que muestran TODAS las pantallas.
   */
  const ultimoBackupCarpeta = ref<{ fecha: string } | null>(null);
  const ultimoRespaldo = computed<{ fecha: string } | null>(() => {
    const a = ultimoBackup.value?.fecha ?? null;
    const b = ultimoBackupCarpeta.value?.fecha ?? null;
    if (a && b) return { fecha: a > b ? a : b };
    if (a) return { fecha: a };
    if (b) return { fecha: b };
    return null;
  });

  /** Resultado de «Comprobar un respaldo» (sin restaurar, Z4-03). */
  const comprobacion = ref<
    | (ResumenRespaldo & {
        nombreArchivo: string;
        cifrado: boolean;
        /** Solo en un archivo de todas las tiendas: una línea por tienda. */
        tiendas?: { tiendaId: string; tiendaNombre: string; fechaArchivo: string | null; total: number }[];
      })
    | null
  >(null);
  const comprobando = ref(false);
  /**
   * Refresca `ultimoBackupCarpeta` desde la carpeta y, si el respaldo
   * de la carpeta es más reciente que el snapshot `backupAuto`, apunta
   * `ultimoBackup` a él (con su sobre, para que «Restaurar backup
   * local» restaure el más reciente de verdad). Llamar al abrir
   * Ajustes y al abrir el panel: la lista de la carpeta solo se lee
   * bajo demanda. Si la carpeta no se puede leer, no se rompe nada: se
   * conserva el snapshot como último respaldo conocido.
   */
  /**
   * Estado de la «copia fuera del teléfono» (sync completa reciente o
   * export compartido confirmado fuera): lo que salva si se pierde el
   * teléfono. Es DISTINTO de `ultimoRespaldo`, que es la copia en
   * este teléfono (snapshot local o carpeta). Contrato para la zona
   * UI: mostrar los dos conceptos por separado, refrescar este con
   * `actualizarEstadoCopiaFuera()` al abrir Ajustes y mostrar el
   * pendiente (`exportCompartidoPendiente`) hasta que el usuario
   * confirme o descarte. Null hasta la primera lectura.
   */
  const estadoCopiaFuera = ref<EstadoCopiaFuera | null>(null);

  /** Relee el estado de copia fuera (umbral de cfg.umbralBackupDias). */
  async function actualizarEstadoCopiaFuera(): Promise<EstadoCopiaFuera> {
    const estado = await leerEstadoCopiaFuera({ umbralDias: configStore.cfg.umbralBackupDias || 7 });
    estadoCopiaFuera.value = estado;
    return estado;
  }

  /**
   * Gancho para la zona UI de exportar/compartir: registrar que el
   * export quedó guardado fuera del teléfono. Solo con la
   * confirmación explícita del usuario: que la hoja de compartir se
   * completara no prueba la salida, y guardar en Documents/ o
   * descargar en el mismo teléfono sigue siendo copia en este
   * teléfono y no apaga el recordatorio.
   */
  async function registrarExportCompartido(): Promise<EstadoCopiaFuera> {
    await registrarExportCompartidoPersistido();
    return actualizarEstadoCopiaFuera();
  }

  /** El usuario confirma que el compartido pendiente quedó guardado fuera. */
  async function confirmarCopiaFueraPendiente(): Promise<EstadoCopiaFuera> {
    await confirmarExportCompartidoPendiente();
    const estado = await actualizarEstadoCopiaFuera();
    toastMsg('Copia fuera registrada: el respaldo quedó guardado fuera del teléfono');
    return estado;
  }

  /** El usuario dice que el compartido no quedó fuera: se descarta el pendiente. */
  async function descartarCopiaFueraPendiente(): Promise<EstadoCopiaFuera> {
    await descartarExportCompartidoPendiente();
    return actualizarEstadoCopiaFuera();
  }

  async function actualizarUltimoRespaldo() {
    try {
      await actualizarEstadoCopiaFuera();
    } catch {
      /* sin marca legible: se conserva el último estado conocido */
    }
    try {
      const info = await BackupFolder.info();
      ultimoBackupCarpeta.value = info.fechaUltimo ? { fecha: info.fechaUltimo } : null;
      if (info.ultimo && info.fechaUltimo && (!ultimoBackup.value || info.fechaUltimo > ultimoBackup.value.fecha)) {
        const crudo = await BackupFolder.leerCrudo(info.ultimo);
        if (crudo) ultimoBackup.value = { fecha: info.fechaUltimo, value: crudo };
      }
    } catch (e) {
      Log.warn('BackupStore: no se pudo refrescar el último respaldo de la carpeta', e);
    }
  }
  interface PreviewImportacion {
    archivo: Respaldo;
    campos: { key: string; label: string }[];
    actuales: Record<string, number>;
    nuevos: Record<string, number>;
    fechaArchivo: string | null;
    tiendaArchivo: string;
  }
  const importPreview = ref<PreviewImportacion | null>(null);
  const preImportDisponible = ref(false);
  const preImportFecha = ref<string | null>(null);
  const importFile = ref<File | null>(null);
  // Estados de carga de exportar/importar (2.9): los botones de Ajustes
  // muestran «Exportando…» / «Importando…» y se deshabilitan mientras dura
  // la operación. Viven en el store (no en el componente) porque la
  // importación cruza el diálogo de confirmación: el componente no puede
  // saber cuándo termina el trabajo real.
  const exportando = ref(false);
  const importando = ref(false);
  // Datos del respaldo YA parseados (y descifrados si aplicaba) durante la
  // previsualización. ejecutarImport usa ESTE objeto en vez de re-leer el
  // archivo: re-leer rompía los respaldos cifrados (el sobre no tiene
  // productos/ventas y saltaba "Archivo invalido" aunque la contraseña
  // fuera correcta) y duplicaba la lógica de gzip/cifrado.
  let _datosImport: Respaldo | null = null;
  // Archivo de todas las tiendas ya validado en la previsualización, y
  // confirmación explícita de importar en la activa una copia de otra
  // tienda (solo vale para la importación que la pidió).
  let _datosImportTodas: Respaldo[] | null = null;
  let _confirmarOtraTienda = false;

  // ===== EXPORTAR =====
  /**
   * Registra un export entregado y avisa con honestidad dónde quedó:
   * guardado en el teléfono no es copia fuera, y compartir tampoco
   * lo prueba (la hoja pudo ir a una app del mismo teléfono): el
   * compartido queda «pendiente de guardar fuera» y solo la
   * confirmación explícita del usuario registra la copia fuera y
   * apaga el recordatorio. Una sola vía: la marca vive en
   * db.config, no en cfg. Si hay filas locales en tablas retiradas
   * del respaldo (auditorias), se avisa de que no viajan.
   */
  async function registrarExport(
    resultado: ResultadoEntregaRespaldo,
    cifrado: boolean,
    fechaArchivoISO?: string | null
  ) {
    const ahora = new Date().toISOString();
    configStore.cfg.ultimoExport = ahora;
    configStore.guardarCfg();
    const que = cifrado ? 'Respaldo cifrado' : 'Respaldo';
    if (resultado.compartido) {
      // Recompartir una copia guardada: el pendiente lleva la fecha
      // DEL ARCHIVO, no la de hoy, para que al confirmar la edad de la
      // copia fuera sea la real y una copia vieja no parezca nueva.
      await registrarExportCompartidoPendiente(fechaArchivoISO || ahora);
      await actualizarEstadoCopiaFuera();
      toastMsg(
        que + ' compartido, pendiente de guardar fuera: confirma que quedó guardado fuera del teléfono',
        TOAST.WARN
      );
      ui.confirmar({
        titulo: '¿Quedó guardado fuera del teléfono?',
        tono: 'ok',
        msg:
          'Compartiste el respaldo, pero la app no puede saber si el archivo llegó a guardarse fuera ' +
          '(WhatsApp, correo o Drive a ti mismo). Si quedó guardado fuera, confirma y se registra como ' +
          'copia fuera. Si no, cierra este aviso: el recordatorio seguirá activo y podrás confirmarlo ' +
          'después desde Ajustes → Datos.',
        onOk: () => {
          void confirmarCopiaFueraPendiente();
        },
      });
    } else if (resultado.cancelado) {
      toastMsg(
        que +
          ' guardado' +
          (resultado.destino ? ' en ' + resultado.destino : '') +
          ', pero no se compartió: sigue solo en este teléfono',
        TOAST.WARN
      );
    } else {
      toastMsg(
        que +
          (resultado.destino ? ' guardado en ' + resultado.destino : ' descargado') +
          '. Para tener copia fuera, compártelo o sincroniza con la nube',
        TOAST.WARN
      );
    }
    try {
      const avisoRetiradas = await avisoFilasLocalesNoRespaldables();
      if (avisoRetiradas) toastMsg(avisoRetiradas, TOAST.WARN);
    } catch (e) {
      Log.warn('BackupStore: no se pudo comprobar las filas locales no respaldables', e);
    }
  }

  /**
   * Registra una copia ya guardada en este teléfono que se volvió a
   * compartir desde el panel (sin re-exportar ni re-teclear
   * contraseña): mismo pendiente de confirmación que un export nuevo,
   * con la fecha del archivo. Solo para copias portables (PIN o sin
   * cifrar): una de clave de dispositivo no abre fuera y no debe
   * contar como copia fuera aunque se comparta.
   */
  async function registrarCopiaRecompartida(
    resultado: ResultadoEntregaRespaldo,
    cifrado: boolean,
    fechaArchivoISO: string | null
  ): Promise<void> {
    await registrarExport(resultado, cifrado, fechaArchivoISO);
  }

  /**
   * Exporta un respaldo JSON plano: guarda y abre la hoja de compartir.
   * En plano lo puede leer cualquiera con el archivo, así que si hay PIN
   * activo se pide antes (Z4-07); sin PIN, `pedirPin` ejecuta directo.
   * La promesa se resuelve al terminar el export; si el PIN se cancela
   * no se exporta nada.
   */
  function exportar(): Promise<void> {
    return new Promise((resolve) => {
      ui.pedirPin(() => {
        void exportarPlano().finally(resolve);
      });
    });
  }

  async function exportarPlano() {
    if (exportando.value) return;
    exportando.value = true;
    try {
      const d = await datosDeStores();
      const resultado = await entregarArchivoRespaldo(
        JSON.stringify(d, null, 2),
        nombreArchivoExport('respaldo-tienda')
      );
      await registrarExport(resultado, false);
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudo sacar la copia fuera del teléfono' });
    } finally {
      exportando.value = false;
    }
  }

  /**
   * Respaldo de todas las tiendas en un solo archivo (array con una
   * copia identificada por tienda): para cambiar de teléfono sin perder
   * ninguna. Mismo PIN que el export de una tienda. Al importarlo, cada
   * copia vuelve a la base de su tienda.
   */
  function exportarTodas(): Promise<void> {
    return new Promise((resolve) => {
      ui.pedirPin(() => {
        void exportarTodasPlano().finally(resolve);
      });
    });
  }

  async function exportarTodasPlano() {
    if (exportando.value) return;
    exportando.value = true;
    try {
      const datos = await datosDeTodasLasTiendas();
      const resultado = await entregarArchivoRespaldo(
        JSON.stringify(datos, null, 2),
        nombreArchivoExport('respaldo-todas-las-tiendas')
      );
      await registrarExport(resultado, false);
      toastMsg(
        'Copia de ' +
          datos.length +
          (datos.length === 1 ? ' tienda' : ' tiendas') +
          ' en un solo archivo: al importarla, cada tienda vuelve a su sitio.'
      );
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudo sacar la copia de todas las tiendas fuera del teléfono' });
    } finally {
      exportando.value = false;
    }
  }

  /**
   * Export cifrado: si hay PIN activo se pide ANTES de la contraseña,
   * mismo patrón que el export plano (antes el cifrado saltaba el PIN
   * y cualquiera con el teléfono desbloqueado sacaba el respaldo con
   * una contraseña suya). Sin PIN, `pedirPin` ejecuta directo.
   */
  function exportarCifrado(): Promise<void> {
    return new Promise((resolve) => {
      ui.pedirPin(() => {
        void exportarCifradoConPin().finally(resolve);
      });
    });
  }

  /** Igual que `exportarCifrado`, pero con todas las tiendas en el archivo. */
  function exportarTodasCifrado(): Promise<void> {
    return new Promise((resolve) => {
      ui.pedirPin(() => {
        void exportarTodasCifradoConPin().finally(resolve);
      });
    });
  }

  /**
   * Pide la contraseña de cifrado dos veces (Z4-03): un carácter cambiado
   * al teclear dejaba un respaldo que nunca abriría, descubierto el día
   * del desastre. Devuelve null si se cancela o no coincide (ya avisado).
   */
  async function pedirContrasenaExport(todas: boolean): Promise<string | null> {
    const pass = await ui.preguntar({
      titulo: 'Contraseña de cifrado',
      msg: todas
        ? 'Se guardará la copia de todas las tiendas protegida con contraseña y se abrirá la hoja de compartir para sacarla del teléfono. Guarda la contraseña: si la pierdes, no se puede recuperar.'
        : 'Se guardará la copia protegida con contraseña y se abrirá la hoja de compartir para sacarla del teléfono. Guarda la contraseña: si la pierdes, no se puede recuperar.',
      placeholder: 'Contraseña (min 6 caracteres)',
      type: 'password',
      modo: 'clave',
    });
    if (!pass || pass.length < 6) {
      toastMsg('Contraseña muy corta (min 6)', TOAST.BAD);
      return null;
    }
    const pass2 = await ui.preguntar({
      titulo: 'Repite la contraseña',
      msg: 'Escríbela otra vez igual para confirmar que quedó bien tecleada.',
      placeholder: 'Repite la contraseña',
      type: 'password',
      modo: 'clave',
    });
    if (pass2 === null || pass2 === undefined || pass2 === '') {
      toastMsg('Cancelado', TOAST.WARN);
      return null;
    }
    if (pass2 !== pass) {
      toastMsg('Las contraseñas no coinciden. No se exportó nada: inténtalo otra vez.', TOAST.BAD);
      return null;
    }
    return pass;
  }

  /** Cifra, verifica en memoria y entrega un respaldo (una tienda o todas). */
  async function cifrarYEntregar(datos: Respaldo | Respaldo[], pass: string, prefijo: string) {
    const enc = new TextEncoder();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    // 600k iteraciones (OWASP 2023+ para PBKDF2-SHA256); el sobre declara
    // las suyas para que importadores futuros puedan bajar el coste.
    const ITER = 600000;
    const key = await derivarClave(pass, salt, ITER);
    const json = enc.encode(JSON.stringify(datos));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, json);
    const out = {
      version: 2,
      cifrado: true as const,
      kdf: { algo: 'PBKDF2-SHA256', iter: ITER },
      salt: aBase64(salt),
      iv: aBase64(iv),
      // Base64 por trozos: el spread ...bytes desbordaba la pila con >64KB
      data: aBase64(new Uint8Array(cipher)),
    };
    // Sobre verificado en memoria ANTES de entregar (Z4-03): se
    // descifra con la contraseña tecleada y se valida el esquema; si
    // no abre o no valida, no se guarda ni se comparte nada.
    const verificado = await verificarSobreExportDatos(out, pass);
    const totalDe = (d: Respaldo | Respaldo[]) =>
      Array.isArray(d) ? resumirRespaldoTodas(d).total : resumirRespaldo(d).total;
    if (totalDe(verificado) !== totalDe(datos)) {
      throw new Error('El respaldo generado no pasó la verificación de conteos. No se entregó nada.');
    }
    const resultado = await entregarArchivoRespaldo(JSON.stringify(out), nombreArchivoExport(prefijo));
    await registrarExport(resultado, true);
  }

  async function exportarCifradoConPin() {
    if (exportando.value) return;
    const pass = await pedirContrasenaExport(false);
    if (!pass) return;
    exportando.value = true;
    try {
      await cifrarYEntregar(await datosDeStores(), pass, 'respaldo-cifrado');
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudo sacar la copia protegida fuera del teléfono' });
    } finally {
      exportando.value = false;
    }
  }

  async function exportarTodasCifradoConPin() {
    if (exportando.value) return;
    const pass = await pedirContrasenaExport(true);
    if (!pass) return;
    exportando.value = true;
    try {
      const datos = await datosDeTodasLasTiendas();
      await cifrarYEntregar(datos, pass, 'respaldo-todas-las-tiendas-cifrado');
      toastMsg(
        'Copia cifrada de ' +
          datos.length +
          (datos.length === 1 ? ' tienda' : ' tiendas') +
          ' en un solo archivo: al importarla, cada tienda vuelve a su sitio.'
      );
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudo sacar la copia protegida de todas las tiendas fuera del teléfono' });
    } finally {
      exportando.value = false;
    }
  }

  // ===== IMPORTAR =====
  function abrirSelectorArchivo(id: string) {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (el) {
      el.click();
    } else {
      // Sin input no hay selector que abrir: avisar en el log en vez de
      // fallar en silencio (el usuario vería «nada pasa» al pulsar el
      // botón sin más pista).
      Log.warn('BackupStore: sin input #' + id + ' en el DOM');
    }
  }

  /**
   * Importar reemplaza TODOS los datos: si hay PIN activo se pide antes
   * de abrir el selector (Z4-07); sin PIN, `pedirPin` ejecuta directo.
   */
  function triggerImport() {
    ui.pedirPin(() => abrirSelectorArchivo('impFile'));
  }

  /**
   * «Comprobar un respaldo» no toca datos, así que no pide PIN: solo
   * abre el selector y valida el archivo elegido (Z4-03).
   */
  function triggerComprobar() {
    abrirSelectorArchivo('compFile');
  }

  /**
   * Lee un archivo de respaldo y lo descifra si hace falta, pidiendo la
   * contraseña con el límite de intentos de siempre. Lo comparten
   * importar y «Comprobar un respaldo»: comprobar valida exactamente
   * igual que importar, pero sin tocar datos. Devuelve null si ya se
   * avisó del problema (cancelado, contraseña mala, sobre ilegible).
   */
  async function leerYDescifrarRespaldo(
    file: File
  ): Promise<{ datos: Record<string, unknown> | unknown[]; cifrado: boolean } | null> {
    // Acepta JSON plano, .json.gz y los .json que son gzip por dentro
    // (export de versiones pre-migración) — detección por magic bytes.
    // El contenido puede ser una tienda o el array de todas las tiendas.
    let d = (await leerArchivoRespaldo(file)) as Record<string, unknown> | unknown[];
    const cifrado = !Array.isArray(d) && d.cifrado === true;
    // Si esta cifrado, pedir contrasena (con límite de intentos).
    // Sobre de clave de dispositivo (autosave de este teléfono): se
    // descifra solo, sin pedir nada; en otro teléfono no se abre.
    if (!Array.isArray(d) && d.cifrado === true) {
      const tipoSobre = (d.kdf as { tipo?: string } | undefined)?.tipo;
      if (tipoSobre === 'dispositivo') {
        try {
          d = JSON.parse(await descifrarSobre(d as unknown as SobreCifradoAutosave));
        } catch (errInterno) {
          mostrarError(errInterno, { contexto: 'No se pudo abrir la copia' });
          return null;
        }
      } else {
        // Las iteraciones las declara el archivo: sin mínimo, `iter: 1`
        // haría trivial la fuerza bruta (1.9). v1 usaba 100k y no lo
        // declaraba; v2+ lo declara.
        const iter = (d.kdf as { iter?: number } | undefined)?.iter ?? 100000;
        const iterOk = validarIteracionesKdf(iter);
        if (!iterOk.ok) {
          toastMsg(iterOk.error, TOAST.BAD);
          return null;
        }
        const puede = puedeIntentarClave();
        if (!puede.ok) {
          toastMsg(
            'Demasiados intentos con la contraseña. Espera ' +
              Math.ceil(puede.esperaMs / 1000) +
              ' s antes de probar otra vez.',
            TOAST.BAD
          );
          return null;
        }
        let descifrado: Record<string, unknown> | unknown[] | null = null;
        // Hasta 5 intentos por archivo: cada fallo avisa cuántos quedan y
        // al 5.º se bloquea con espera creciente (1, 2, 4… min, tope
        // 15 min). El contador persiste en localStorage y sobrevive a
        // recargar la app y a elegir el archivo de nuevo (SEG-P3).
        // Cancelar no cuenta como intento.
        for (;;) {
          const pass = await ui.preguntar({
            titulo: 'Respaldo cifrado',
            // Un autosave cifrado con el PIN se abre con el PIN (no con
            // una contraseña de export): decirlo evita que el usuario
            // pruebe contraseñas que nunca existieron.
            msg:
              tipoSobre === 'pin'
                ? 'Este respaldo se cifró con el PIN. Ingrésalo.'
                : 'Este respaldo esta protegido. Ingresa la contrasena.',
            placeholder: tipoSobre === 'pin' ? 'PIN' : 'Contraseña',
            type: 'password',
            modo: tipoSobre === 'pin' ? 'pin' : 'clave',
          });
          if (!pass) {
            toastMsg('Cancelado', TOAST.WARN);
            return null;
          }
          try {
            const salt = desdeBase64(String(d.salt));
            const iv = desdeBase64(String(d.iv));
            const cipher = desdeBase64(String(d.data));
            const key = await derivarClave(pass, salt, iter);
            const json = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
            descifrado = JSON.parse(new TextDecoder().decode(json));
            reiniciarIntentosClave();
            break;
          } catch {
            registrarClaveFallida();
            const restantes = intentosClaveRestantes();
            if (restantes <= 0) {
              // La espera crece con cada fallo tras el 5.º (SEG-P3):
              // se dice la real, no «1 minuto» fijo.
              const esperaMs = puedeIntentarClave().esperaMs;
              const espera =
                esperaMs >= 60_000 ? `${Math.ceil(esperaMs / 60_000)} min` : `${Math.ceil(esperaMs / 1000)} s`;
              toastMsg(
                `Contraseña incorrecta. Demasiados intentos: espera ${espera} antes de probar otra vez.`,
                TOAST.BAD
              );
              return null;
            }
            toastMsg(`Contraseña incorrecta (quedan ${restantes} intentos)`, TOAST.BAD);
          }
        }
        if (!descifrado) {
          toastMsg('No se pudo descifrar el respaldo', TOAST.BAD);
          return null;
        }
        d = descifrado;
      }
    }
    return { datos: d, cifrado };
  }

  function onImportFile(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    importFile.value = file;
    (e.target as HTMLInputElement).value = '';
    // Estado de carga (2.9): cubre leer, descifrar y validar el archivo.
    // Al mostrarse el diálogo de confirmación se apaga: ahí decide el
    // usuario y la app no está trabajando. La escritura real vuelve a
    // encenderlo dentro de importarData.
    importando.value = true;
    void (async () => {
      try {
        const leido = await leerYDescifrarRespaldo(file);
        if (!leido) return;
        const d = leido.datos;
        // Archivo de todas las tiendas: cada copia vuelve a la base de
        // su tienda; no se funde nada en la tienda abierta.
        if (Array.isArray(d)) {
          confirmarImportTodas(d);
          return;
        }
        if (!d.productos && !d.ventas) throw new Error('Archivo invalido');
        // Validación profunda ANTES de la preview: un archivo editado a mano
        // con negativos/strings/fechas hostiles ni siquiera se ofrece a
        // importar (antes el modal salía y el rechazo llegaba al confirmar)
        const respaldo = d as unknown as Respaldo;
        const val = validarEsquema(respaldo);
        if (!val.ok)
          return toastMsg(
            'Ese archivo no sirve como copia: está dañado o fue editado. Prueba con otra copia. Tus datos actuales no se tocaron.',
            TOAST.BAD
          );
        if (val.avisos && val.avisos.length) console.warn('Import con avisos:', val.avisos);
        _datosImport = respaldo;
        _datosImportTodas = null;
        _confirmarOtraTienda = false;

        const { usarStores, crearPreview, tablasAusentes, copiaSinPasivos } = await import('./importacion.js');
        importPreview.value = crearPreview(respaldo, usarStores());

        let adv = '';
        const preview = importPreview.value;
        if (!preview) return;
        const campos = preview.campos;
        // actuales solo trae 6 tablas y campos incluye más (asientos,
        // pasivos, fiados): sin el ?? 0 el total salía NaN y el aviso
        // de archivo vacío/mermado nunca saltaba.
        const totalActual = campos.reduce((s, c) => s + (preview.actuales[c.key] ?? 0), 0);
        const totalNuevo = campos.reduce((s, c) => s + (preview.nuevos[c.key] ?? 0), 0);
        if (totalActual > 0 && totalNuevo === 0) {
          adv = '⚠ El archivo NO TIENE datos. Importar VACIARA la app.';
        } else if (totalActual > 0 && totalNuevo < totalActual * 0.3) {
          adv = '⚠ El archivo tiene MUCHOS MENOS datos que los actuales. Podrias perder informacion.';
        } else if (totalActual > 0) {
          adv = 'Se reemplazaran TODOS los datos actuales con los del archivo.';
        }
        // #53 red-team: un archivo RECORTADO a mano (p.ej. solo productos) sin
        // esta clave no mostraba aviso alguno — el import borraba ventas/
        // compras/gastos con un "se reemplazarán todos los datos" genérico.
        // Un [] explícito sí es una decisión; una clave ausente, un recorte.
        const ausentes = tablasAusentes(d as unknown as Record<string, unknown>);
        if (ausentes.length > 0) {
          adv =
            '⚠ El archivo NO trae: ' +
            ausentes.join(', ') +
            '.\nEsas tablas quedarán VACÍAS al importar.' +
            (adv ? '\n\n' + adv : '');
        }
        // Copia de una versión anterior a «Proveedores y gastos
        // fijos»: no trae pasivos y NO se borran los de este teléfono
        // (se conservan al importar). Se avisa con el conteo real
        // antes de confirmar, no en silencio.
        if (copiaSinPasivos(d)) {
          const locales = await db.pasivos.count().catch(() => 0);
          adv =
            '⚠ Esta copia es de una versión anterior y no trae «Proveedores y gastos fijos». ' +
            (locales > 0
              ? 'Se conservarán las ' + locales + ' cuentas por pagar y gastos fijos de este teléfono: no se borrarán.'
              : 'En este teléfono no hay cuentas por pagar ni gastos fijos que conservar.') +
            (adv ? '\n\n' + adv : '');
        }
        // Ajustes del respaldo que se ignorarán (p. ej. el PIN, que nunca se
        // importa, o campos con valores no válidos): se avisa antes de confirmar.
        if (val.avisos && val.avisos.length) {
          adv += (adv ? '\n\n' : '') + 'Ajustes ignorados:\n· ' + val.avisos.join('\n· ');
        }
        // P1-B: restaurar reemplaza TODO y lo restaurado gana todos los
        // conflictos, también en la nube y en el otro teléfono. Se avisa
        // antes de confirmar y la sync queda en pausa tras restaurar.
        adv +=
          (adv ? '\n\n' : '') +
          'Después de restaurar, la sincronización con la nube queda en pausa hasta que la reanudes desde «Nube y cuenta»: lo restaurado gana todos los conflictos y lo que este respaldo no trae se borraría también en la nube y en el otro teléfono.';
        // Multi-tienda: una copia de otra tienda se avisa lo primero y
        // el botón dice exactamente qué va a pasar. Confirmar aquí es
        // la confirmación explícita que exige importarData.
        const otraTienda = esRespaldoDeOtraTienda(respaldo);
        if (otraTienda) {
          adv = '⚠ ' + textoAvisoOtraTienda(respaldo) + '\n\n' + adv;
        }

        ui.confirmar({
          titulo: otraTienda ? 'Importar la copia de otra tienda' : 'Importar datos',
          tono: 'bad',
          msg: adv,
          ...(otraTienda ? { textoOk: 'Importar en «' + tiendaCargada().nombre + '» de todas formas' } : {}),
          onOk: () => {
            _confirmarOtraTienda = otraTienda;
            return ejecutarImport();
          },
        });
      } catch (err) {
        toastMsg(mensajeErrorClaro(err), TOAST.BAD);
      } finally {
        importando.value = false;
      }
    })();
  }

  /**
   * «Comprobar un respaldo» (Z4-03): elige un archivo, lo descifra con
   * su contraseña si la tiene, valida el esquema y dice qué contiene y
   * de cuándo es, SIN tocar ningún dato ni preparar una importación.
   * Es la forma de saber que la copia fuera abre antes del día en que
   * haga falta. Si valida, se registra la fecha de la comprobación.
   */
  function onComprobarFile(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (!file || comprobando.value) return;
    comprobando.value = true;
    comprobacion.value = null;
    void (async () => {
      try {
        const leido = await leerYDescifrarRespaldo(file);
        if (!leido) return;
        const d = leido.datos;
        if (Array.isArray(d)) {
          const validacion = validarRespaldoTodas(d);
          if (!validacion.ok) {
            return toastMsg(
              'Ese archivo no sirve como copia de todas las tiendas: está dañado o fue editado. Prueba con otra copia. Tus datos actuales no se tocaron.',
              TOAST.BAD
            );
          }
          const resumen = resumirRespaldoTodas(validacion.respaldos);
          const fechas = resumen.tiendas.map((t) => t.fechaArchivo).filter(Boolean) as string[];
          comprobacion.value = {
            fechaArchivo: fechas.sort().at(-1) ?? null,
            tiendaArchivo: resumen.tiendas.map((t) => t.tiendaNombre).join(', '),
            tiendaId: '',
            conteos: resumen.tiendas.map((t) => ({
              clave: t.tiendaId,
              etiqueta: t.tiendaNombre,
              cantidad: t.total,
            })),
            total: resumen.total,
            nombreArchivo: file.name,
            cifrado: leido.cifrado,
            tiendas: resumen.tiendas,
          };
          configStore.cfg.ultimaComprobacionRespaldo = new Date().toISOString();
          configStore.guardarCfg();
          toastMsg(
            'Respaldo válido: contiene ' +
              resumen.tiendas.length +
              (resumen.tiendas.length === 1 ? ' tienda' : ' tiendas') +
              ' (' +
              resumen.tiendas.map((t) => t.tiendaNombre).join(', ') +
              '). No se restauró nada.'
          );
          return;
        }
        if (!d.productos && !d.ventas) throw new Error('Archivo invalido: no parece un respaldo de Tienda Pro');
        const val = validarEsquema(d as unknown as Respaldo);
        if (!val.ok) {
          return toastMsg(
            'Ese archivo no sirve como copia: está dañado o fue editado. Prueba con otra copia. Tus datos actuales no se tocaron.',
            TOAST.BAD
          );
        }
        comprobacion.value = {
          ...resumirRespaldo(d as unknown as Respaldo),
          nombreArchivo: file.name,
          cifrado: leido.cifrado,
        };
        configStore.cfg.ultimaComprobacionRespaldo = new Date().toISOString();
        configStore.guardarCfg();
        toastMsg('Respaldo válido: abre y contiene datos. No se restauró nada.');
      } catch (err) {
        toastMsg(mensajeErrorClaro(err), TOAST.BAD);
      } finally {
        comprobando.value = false;
      }
    })();
  }

  async function ejecutarImport() {
    // Usa el objeto YA parseado (y descifrado) de la previsualización:
    // re-leer el archivo aquí rompía los respaldos cifrados (el sobre no
    // pasa el check de productos/ventas) y duplicaba la lógica de gzip.
    const d = _datosImport;
    if (!d) return toastMsg('No hay datos para importar', TOAST.WARN);
    try {
      await guardarRedSeguridadPreImport();
      await importarData(d, importando, { confirmarOtraTienda: _confirmarOtraTienda });
      _datosImport = null;
      _confirmarOtraTienda = false;
      importPreview.value = null;
      ui.ajustesAbierto = false;
      toastMsg(
        'Datos importados. La sincronización quedó en pausa: revísalos y reanúdala desde «Nube y cuenta».',
        TOAST.OK,
        'Deshacer',
        () => {
          // Directo a Datos y seguridad, donde está el botón de
          // deshacer la importación (antes abría el menú de Ajustes y
          // no había botón en ninguna sección).
          ui.ajustesSeccion = 'datos';
          ui.ajustesAbierto = true;
          void cargarPreImportInfo();
        }
      );
    } catch (e) {
      toastMsg(mensajeErrorClaro(e), TOAST.BAD);
    }
  }

  /**
   * Guarda el estado actual de la tienda activa como red de seguridad
   * antes de reemplazarlo. Oleada 1, punto 5: CIFRADO como el autosave
   * (sobre v2 AES-256-GCM; clave de sesión del PIN con PBKDF2 600k si la
   * hay, si no la del dispositivo). Antes quedaba en claro en IndexedDB.
   * Si el cifrado falla NO se guarda en claro: se avisa en el log y la
   * importación sigue (la red de seguridad es eso, una red; bloquear la
   * importación por ella sería peor).
   */
  async function guardarRedSeguridadPreImport() {
    try {
      const estadoActual = await datosDeStores();
      const sobre = await cifrarRespaldo(JSON.stringify(estadoActual));
      await P(db.config, { key: 'preImportBackup', value: sobre, fecha: new Date().toISOString() });
      preImportDisponible.value = true;
      preImportFecha.value = new Date().toISOString();
      console.log('✅ Pre-import backup guardado');
    } catch (e) {
      console.error('pre-import backup', e);
    }
  }

  /**
   * Archivo de todas las tiendas elegido para importar: se valida
   * entero y se confirma con la lista exacta de tiendas que se van a
   * reemplazar (y las que se crearían en este teléfono). Nada se toca
   * hasta confirmar.
   */
  function confirmarImportTodas(datos: unknown[]) {
    const validacion = validarRespaldoTodas(datos);
    if (!validacion.ok) {
      return toastMsg(
        'Ese archivo no sirve como copia de todas las tiendas: está dañado o fue editado. Tus datos actuales no se tocaron.',
        TOAST.BAD
      );
    }
    _datosImportTodas = validacion.respaldos;
    _datosImport = null;
    importPreview.value = null;
    const registro = leerRegistro();
    const activa = tiendaCargada();
    const lineas = validacion.respaldos.map((d) => {
      const identidad = identidadRespaldo(d);
      const existe = registro.tiendas.some((t) => t.id === identidad.tiendaId);
      const total = resumirRespaldo(d).total;
      const detalle = total + (total === 1 ? ' registro' : ' registros');
      if (!existe) return '· «' + identidad.tiendaNombre + '» (' + detalle + '): se creará en este teléfono.';
      if (identidad.tiendaId === activa.id)
        return (
          '· «' +
          identidad.tiendaNombre +
          '» (' +
          detalle +
          '): es la tienda abierta; se reemplazará y la app se recargará.'
        );
      return '· «' + identidad.tiendaNombre + '» (' + detalle + '): se reemplazará en su propia tienda.';
    });
    const incluyeActiva = validacion.respaldos.some((d) => identidadRespaldo(d).tiendaId === activa.id);
    const msg =
      'Este archivo contiene la copia de ' +
      validacion.respaldos.length +
      (validacion.respaldos.length === 1 ? ' tienda' : ' tiendas') +
      '. Cada copia volverá a la base de su tienda; no se mezcla ninguna con otra:\n\n' +
      lineas.join('\n') +
      '\n\n' +
      (incluyeActiva
        ? 'Antes de reemplazar la tienda abierta se guardará una copia de seguridad de sus datos actuales en este teléfono.'
        : 'La tienda abierta («' + activa.nombre + '») no viene en el archivo: no se tocará.') +
      ' Después de restaurar, la sincronización con la nube queda en pausa en cada tienda restaurada hasta que la reanudes desde «Nube y cuenta».';
    ui.confirmar({
      titulo: 'Restaurar todas las tiendas',
      tono: 'bad',
      msg,
      textoOk:
        'Restaurar ' + validacion.respaldos.length + (validacion.respaldos.length === 1 ? ' tienda' : ' tiendas'),
      onOk: () => ejecutarImportTodas(),
    });
  }

  async function ejecutarImportTodas() {
    const datos = _datosImportTodas;
    if (!datos) return toastMsg('No hay datos para importar', TOAST.WARN);
    try {
      const activa = tiendaCargada();
      if (datos.some((d) => identidadRespaldo(d).tiendaId === activa.id)) {
        await guardarRedSeguridadPreImport();
      }
      const restauradas = await restaurarTodasLasTiendas(datos, importando);
      _datosImportTodas = null;
      ui.ajustesAbierto = false;
      const creadas = restauradas.filter((r) => r.creada).length;
      toastMsg(
        'Restauradas ' +
          restauradas.length +
          (restauradas.length === 1 ? ' tienda' : ' tiendas') +
          (creadas ? ' (' + creadas + (creadas === 1 ? ' creada' : ' creadas') + ' en este teléfono)' : '') +
          ', cada una en su sitio. La sincronización quedó en pausa en cada tienda restaurada: revísalas y reanúdala desde «Nube y cuenta».',
        TOAST.OK
      );
    } catch (e) {
      toastMsg(mensajeErrorClaro(e), TOAST.BAD);
    }
  }

  async function onRestoreBackup(data: Respaldo | Respaldo[]) {
    // Una copia de la carpeta puede ser de otra tienda (la carpeta
    // nativa es compartida): restaurarla en la tienda abierta exige
    // ver el aviso y confirmarlo expresamente, nunca en silencio.
    if (Array.isArray(data)) {
      confirmarImportTodas(data);
      return;
    }
    if (data && typeof data === 'object' && esRespaldoDeOtraTienda(data)) {
      ui.confirmar({
        titulo: 'Restaurar la copia de otra tienda',
        tono: 'bad',
        msg: textoAvisoOtraTienda(data),
        textoOk: 'Restaurar en «' + tiendaCargada().nombre + '» de todas formas',
        onOk: () => restaurarDirecto(data, true),
      });
      return;
    }
    await restaurarDirecto(data, false);
  }

  async function restaurarDirecto(data: Respaldo, confirmarOtraTienda: boolean) {
    try {
      await importarData(data, importando, { confirmarOtraTienda });
      toastMsg('Copia restaurada. La sincronización quedó en pausa hasta que la reanudes desde «Nube y cuenta».');
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudo restaurar la copia' });
    }
  }

  /**
   * Segunda confirmación cuando la copia de este teléfono resulta ser
   * de otra tienda (o vieja sin identificar, tratada como principal,
   * con otra tienda abierta): el primer diálogo no podía saberlo
   * porque la copia aún estaba cifrada.
   */
  function confirmarOtraTiendaSiAplica(datos: Respaldo, restaurar: () => Promise<void>): void {
    if (!esRespaldoDeOtraTienda(datos)) {
      void restaurar();
      return;
    }
    ui.confirmar({
      titulo: 'Esta copia es de otra tienda',
      tono: 'bad',
      msg: textoAvisoOtraTienda(datos),
      textoOk: 'Restaurar en «' + tiendaCargada().nombre + '» de todas formas',
      onOk: () => restaurar(),
    });
  }

  function restaurarBackupAuto() {
    if (!ultimoBackup.value) return;
    // Restaurar reemplaza todos los datos: PIN si está activo (Z4-07).
    ui.pedirPin(() => confirmarRestaurarBackupAuto());
  }

  function confirmarRestaurarBackupAuto() {
    if (!ultimoBackup.value) return;
    ui.confirmar({
      titulo: 'Restaurar la copia de este teléfono',
      tono: 'bad',
      msg:
        '¿Reemplazar los datos con la copia automática de este teléfono del ' +
        fmtFH(ultimoBackup.value?.fecha || '') +
        '? Lo restaurado gana todos los conflictos y lo que la copia no trae se borraría también en la nube y en el otro teléfono (si la copia es anterior a «Proveedores y gastos fijos», esas cuentas se conservan). Después de restaurar, la sincronización queda en pausa hasta que la reanudes desde «Nube y cuenta».',
      onOk: async () => {
        if (!ultimoBackup.value) return;
        const datos = await resolverDatosBackupAuto(ultimoBackup.value.value);
        if (!datos) return;
        confirmarOtraTiendaSiAplica(datos, async () => {
          await importarData(datos, importando, { confirmarOtraTienda: true });
          ui.ajustesAbierto = false;
          toastMsg('Copia restaurada. La sincronización quedó en pausa hasta que la reanudes desde «Nube y cuenta».');
        });
      },
    });
  }

  // ===== PRE-IMPORT SAFETY NET =====
  async function cargarPreImportInfo() {
    try {
      const rec = await db.config.get('preImportBackup');
      if (rec && rec.value) {
        preImportDisponible.value = true;
        preImportFecha.value = rec.fecha || null;
      } else {
        preImportDisponible.value = false;
        preImportFecha.value = null;
      }
    } catch (e) {
      console.error('cargarPreImportInfo', e);
    }
  }

  async function restaurarPreImport() {
    try {
      const rec = await db.config.get('preImportBackup');
      if (!rec || !rec.value) return toastMsg('No hay respaldo previo', TOAST.WARN);
      // Deshacer la importación también reemplaza todos los datos: PIN
      // si está activo (Z4-07), antes de la confirmación.
      ui.pedirPin(() => confirmarRestaurarPreImport(rec));
    } catch (e) {
      toastMsg(mensajeErrorClaro(e), TOAST.BAD);
    }
  }

  function confirmarRestaurarPreImport(rec: { value: unknown; fecha?: string }) {
    ui.confirmar({
      titulo: 'Deshacer importación',
      tono: 'bad',
      msg:
        '¿Restaurar los datos de antes de la última importación (' +
        fmtFH(rec.fecha || '') +
        ')? Lo restaurado gana todos los conflictos y lo que ese respaldo no trae se borraría también en la nube y en el otro teléfono (si el respaldo es anterior a «Proveedores y gastos fijos», esas cuentas se conservan). Después de restaurar, la sincronización queda en pausa hasta que la reanudes desde «Nube y cuenta».',
      onOk: async () => {
        // Oleada 1, punto 5: el valor puede ser el sobre cifrado
        // nuevo o una copia vieja en claro; resolverDatosBackupAuto
        // abre ambos (y pide el PIN si el sobre es de PIN y no hay
        // clave de sesión). Si no se puede abrir, no se toca nada.
        const datos = await resolverDatosBackupAuto(rec.value);
        if (!datos) return;
        // La copia previa es de esta misma base, pero una vieja sin
        // identificar se trata como de la principal: si la tienda
        // abierta es otra, se avisa igual que con cualquier copia.
        if (esRespaldoDeOtraTienda(datos)) {
          confirmarOtraTiendaSiAplica(datos, async () => {
            await deshacerImportConDatos(datos);
          });
          return;
        }
        await deshacerImportConDatos(datos);
      },
    });
  }

  async function deshacerImportConDatos(datos: Respaldo) {
    await importarData(datos, importando, { confirmarOtraTienda: true });
    // P2-4 (revisión oleada APK+dinero): la copia previa se
    // CONSUME al deshacer. Si quedara guardada, el botón seguiría
    // ofreciendo «deshacer la última importación» días después y
    // un toque restauraría ese estado viejo pisando lo vendido
    // desde entonces. Solo se borra tras importar con éxito: si
    // la importación falla, la red de seguridad sigue ahí.
    try {
      await db.config.delete('preImportBackup');
    } catch (e) {
      console.error('preImportBackup: no se pudo consumir la copia tras deshacer', e);
    }
    preImportDisponible.value = false;
    preImportFecha.value = null;
    ui.ajustesAbierto = false;
    toastMsg('Datos restaurados');
  }

  // ===== ZONA PELIGROSA =====
  /**
   * «Borrar todo de este teléfono» (pieza 13, frente 26; alcance
   * multi-tienda P1-3). PIN primero si está activo (como hoy: no
   * escribir BORRAR para fallar después). Con varias tiendas, primero
   * se elige el alcance —solo la tienda abierta o todas— y después un
   * diálogo de consecuencias según el estado real de ese alcance
   * (sesión de nube, copias automáticas del alcance) y confirmación
   * final escribiendo BORRAR. El texto dice qué queda: las demás
   * tiendas y sus copias no se tocan con alcance de una, la tienda en
   * la nube no se borra, las copias se conservan salvo elección
   * expresa y los archivos que ya sacaste del teléfono no se tocan.
   */
  function borrarTodo() {
    ui.pedirPin(() => {
      void prepararBorradoTodo();
    });
  }

  async function prepararBorradoTodo(): Promise<void> {
    const registro = leerRegistro();
    const cargada = tiendaCargada();
    if (registro.tiendas.length > 1) {
      ui.confirmar({
        titulo: 'Borrar todo de este teléfono',
        tono: 'bad',
        msg:
          'En este teléfono hay ' +
          registro.tiendas.length +
          ' tiendas y estás en «' +
          cargada.nombre +
          '». Elige qué borrar: solo esta tienda, sin tocar las demás ni sus copias, o todas las tiendas de este teléfono.',
        textoOk: 'Solo «' + cargada.nombre + '»',
        textoExtra: 'Todas las tiendas',
        onOk: () => void prepararBorradoConAlcance('tienda'),
        onExtra: () => void prepararBorradoConAlcance('todas'),
      });
      return;
    }
    await prepararBorradoConAlcance('tienda');
  }

  async function prepararBorradoConAlcance(alcance: AlcanceBorrado): Promise<void> {
    const registro = leerRegistro();
    const cargada = tiendaCargada();
    const hayVarias = registro.tiendas.length > 1;
    // Sesión guardada en cualquier tienda del alcance (la cargada o,
    // con alcance todas, también las demás: sus claves caen igual).
    const haySesion =
      haySesionNubeGuardada() ||
      (alcance === 'todas' &&
        registro.tiendas.some((t) => {
          try {
            return localStorage.getItem(claveLocal('tp-nube-sesion', t.id)) !== null;
          } catch {
            return false;
          }
        }));
    let copias: { cantidad: number; ultima: string } = { cantidad: 0, ultima: '' };
    try {
      const conteo = await contarCopiasBorrado(alcance, cargada.id);
      copias = {
        cantidad: conteo.cantidad,
        ultima: conteo.ultimaFecha ? fmtUltimaSync(new Date(conteo.ultimaFecha)) : '',
      };
    } catch (e) {
      Log.warn('borrarTodo: no se pudo contar las copias del alcance', e);
    }
    const lineas = [
      alcance === 'todas'
        ? 'Se borran productos, ventas, compras, gastos, fiados y ajustes de TODAS las tiendas de este teléfono (' +
          registro.tiendas.map((t) => '«' + t.nombre + '»').join(', ') +
          '). No se puede deshacer.'
        : hayVarias
          ? 'Se borran productos, ventas, compras, gastos, fiados y ajustes de «' +
            cargada.nombre +
            '» en este teléfono. Las demás tiendas y sus copias no se tocan. No se puede deshacer.'
          : 'Se borran productos, ventas, compras, gastos, fiados y ajustes de este teléfono. No se puede deshacer.',
    ];
    if (haySesion) {
      lineas.push(
        'Se cierra tu sesión de la nube en este teléfono. Tu tienda en la nube NO se borra: si vuelves a entrar con tu cuenta, volverá a bajar.'
      );
    }
    if (copias.cantidad > 0) {
      lineas.push(
        `Hay ${copias.cantidad} ${copias.cantidad === 1 ? 'copia automática guardada' : 'copias automáticas guardadas'} en este teléfono${alcance === 'tienda' && hayVarias ? ' de esta tienda' : ''}${copias.ultima ? `, la última de ${copias.ultima}` : ''}. Elige qué hacer con ${copias.cantidad === 1 ? 'ella' : 'ellas'}:`
      );
    }
    lineas.push('Los archivos que ya sacaste del teléfono (respaldos compartidos) no se tocan.');
    const pedirBorrarFinal = (borrarRespaldos: boolean) => {
      ui.preguntar({
        titulo: 'Confirmación final',
        msg: borrarRespaldos
          ? 'Sin las copias ni la nube no quedará forma de recuperar ' +
            (alcance === 'todas' ? 'las tiendas' : 'la tienda') +
            ' de este teléfono. Escribe BORRAR (en mayúsculas) para confirmar:'
          : 'Escribe BORRAR (en mayúsculas) para confirmar:',
        placeholder: 'BORRAR',
        modo: 'confirmar',
      }).then(async (v) => {
        if (v !== 'BORRAR') return toastMsg('Cancelado', TOAST.WARN);
        try {
          await ejecutarBorradoTodo(borrarRespaldos, alcance);
          toastMsg(
            alcance === 'todas'
              ? borrarRespaldos
                ? 'Todas las tiendas borradas de este teléfono, copias incluidas'
                : 'Todas las tiendas borradas de este teléfono. Las copias guardadas se conservan.'
              : hayVarias
                ? borrarRespaldos
                  ? '«' +
                    cargada.nombre +
                    '» borrada de este teléfono, copias incluidas. Las demás tiendas no se tocaron.'
                  : '«' +
                    cargada.nombre +
                    '» borrada de este teléfono. Las copias guardadas y las demás tiendas se conservan.'
                : borrarRespaldos
                  ? 'Todo borrado de este teléfono, copias incluidas'
                  : 'Todo borrado de este teléfono. Las copias guardadas se conservan.'
          );
          setTimeout(() => location.reload(), 1200);
        } catch (e) {
          toastMsg(mensajeErrorClaro(e), TOAST.BAD);
        }
      });
    };
    if (copias.cantidad > 0) {
      ui.confirmar({
        titulo: 'Borrar todo de este teléfono',
        tono: 'bad',
        msg: lineas.join('\n\n'),
        textoOk: 'Conservar las copias y borrar',
        textoExtra: 'Borrar también esas copias',
        onOk: () => pedirBorrarFinal(false),
        onExtra: () => pedirBorrarFinal(true),
      });
    } else {
      ui.confirmar({
        titulo: 'Borrar todo de este teléfono',
        tono: 'bad',
        msg: lineas.join('\n\n'),
        textoOk:
          alcance === 'todas' ? 'Borrar todas las tiendas' : hayVarias ? 'Borrar solo esta tienda' : 'Borrar todo',
        onOk: () => pedirBorrarFinal(false),
      });
    }
  }

  /**
   * Parar todo lo que podría repoblar (sync de fondo, tiempo real, red
   * local, intervalo de respaldo), esperar a que una vuelta en curso
   * termine (tope 5 s: la bandera hasta el reinicio cubre el resto) y
   * borrar de verdad con la función única, con el alcance elegido y la
   * tienda cargada en la bandera.
   */
  async function ejecutarBorradoTodo(borrarRespaldos: boolean, alcance: AlcanceBorrado): Promise<void> {
    detenerBackupInterval();
    let nube: Awaited<ReturnType<typeof import('./useNubeStore').useNubeStore>> | null = null;
    try {
      const { useNubeStore } = await import('./useNubeStore');
      nube = useNubeStore();
      nube.detenerSyncFondo();
      nube.detenerTiempoReal();
      const fin = Date.now() + 5000;
      while (nube.sincronizando && Date.now() < fin) {
        await new Promise((r) => setTimeout(r, 100));
      }
    } catch (e) {
      // Si la nube no cargó, el borrado local sigue siendo obligatorio:
      // la bandera y la purga de sesión impiden que repueble.
      Log.warn('borrarTodo: no se pudo parar la sync antes de borrar', e);
    }
    await borrarTodoDelTelefono({
      borrarRespaldos,
      alcance,
      tiendaId: tiendaCargada().id,
      mantenerBanderaHastaReinicio: true,
    });
    if (nube) {
      nube.setSesion(null);
      nube.ultimaSync = null;
      nube.ultimaSyncParcial = null;
      nube.ultimoResumen = '';
    }
    try {
      const { useRedTiendaStore } = await import('./useRedTiendaStore');
      useRedTiendaStore().detener();
    } catch {
      /* sin red local cargada */
    }
  }

  return {
    ultimoBackup,
    ultimoRespaldo,
    comprobacion,
    comprobando,
    actualizarUltimoRespaldo,
    estadoCopiaFuera,
    actualizarEstadoCopiaFuera,
    registrarExportCompartido,
    registrarCopiaRecompartida,
    confirmarCopiaFueraPendiente,
    descartarCopiaFueraPendiente,
    importPreview,
    preImportDisponible,
    preImportFecha,
    importFile,
    exportando,
    importando,
    exportar,
    exportarCifrado,
    exportarTodas,
    exportarTodasCifrado,
    triggerImport,
    triggerComprobar,
    onImportFile,
    onComprobarFile,
    ejecutarImport,
    importarData: (d: Respaldo, opciones?: { confirmarOtraTienda?: boolean }) => importarData(d, importando, opciones),
    validarEsquema,
    resolverDatosBackupAuto,
    onRestoreBackup,
    restaurarBackupAuto,
    restaurarPreImport,
    backupAuto,
    iniciarBackupInterval,
    detenerBackupInterval,
    cargarPreImportInfo,
    borrarTodo,
    descargar,
  };
});
