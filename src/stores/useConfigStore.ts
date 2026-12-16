/**
 * Store de Configuración Global
 * Centraliza toda la configuración de la aplicación
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Config } from '../types';
import { P } from '../utils/persistencia';
import { db } from '../db';
import { esPinHasheado, hashPin } from '../services/pin';
import { inicioDiaLocal } from '../utils/fecha';
import { crearRegistroCargas } from './cargaPerezosa';

export const useConfigStore = defineStore('config', () => {
  // ===== ESTADO =====
  const cfg = ref<Config>({
    // Personalización
    nombre: 'Tienda Pro',
    tema: 'light',
    fontScale: 1,

    // Seguridad
    pin: '',
    pinActivo: false,

    // Finanzas
    capitalInicial: 0,
    // El primer período arranca a MEDIANOCCHE local del día de alta:
    // los registros guardan fecha local-mediodía y un arranque con hora
    // exacta los dejaba fuera de los totales del período
    periodoInicio: inicioDiaLocal(new Date()).toISOString(),

    // Comportamiento
    busquedaGlobalActiva: true,
    calcBilletesActiva: false,
    // Recibo digital por venta (falta 4 del análisis de mercado):
    // APAGADO por defecto (decisión de Alain). Con el interruptor
    // apagado la venta termina como antes y no se ofrece ningún recibo.
    reciboActivo: false,
    // Escáner de código de barras en Ventas: apagado por defecto (falta
    // #3 del análisis de mercado); se enciende con su interruptor en
    // Ajustes → Ventas e inventario, mismo patrón que la calculadora de
    // billetes. Con el interruptor apagado el botón no aparece y la
    // librería ZXing no se carga.
    escanerCodigoActivo: false,
    // Cuadre por turno y modo empleado: apagados por defecto; se encienden
    // con su interruptor en Ajustes (mismo patrón que la calculadora de
    // billetes). Con el interruptor apagado la función no aparece.
    turnosActivos: false,
    modoEmpleado: false,

    // Notificaciones
    notifActivo: false,
    horaArqueo: '',

    // Umbrales
    umbralDiasCierre: 30,
    umbralMermasSemana: 3,
    umbralFaltantesMes: 2,
    umbralSobrantesMes: 2,
    umbralBackupDias: 7,
    umbralSinMovimientoDias: 60,
    umbralDescuentoPct: 20,
    stockMinDefault: 5,

    // Estado
    anomaliasDescartadas: [],
    productosAvisados: [],

    // Tienda
    nombreTienda: '',
    // Contacto de la lista de precios (editable en Ajustes > Personalización).
    // VACÍO por defecto, a propósito: la demo pública NO puede traer
    // precargados los datos reales de contacto de nadie, y el código no
    // distingue demo web de app real, así que un usuario nuevo empieza
    // con su tienda vacía y rellena sus propios datos en Ajustes.
    // (Antes traía aquí dirección y teléfonos reales y un grupo de
    // WhatsApp real: hallazgo de privacidad de la prueba 2026-12-09.)
    contactoDireccion: '',
    contactoTelefonos: '',
    contactoGrupoWa: '',

    // UI
    tutorialVisto: false,
    mostrarSplash: true,

    // Gráficos
    graficoVista: 'mes',
    graficoProdPeriodo: 'mes',
    graficoProdTipo: 'vendidos',

    // Modo seguro
    safeMode: false,
  });

  const cargas = crearRegistroCargas({ cfg: cargarCfg });

  // ===== GETTERS =====
  const tema = computed(() => cfg.value.tema);
  const nombreTienda = computed(() => cfg.value.nombre);
  const pinActivo = computed(() => cfg.value.pinActivo);
  const capitalInicial = computed(() => cfg.value.capitalInicial);
  const busquedaGlobalActiva = computed(() => cfg.value.busquedaGlobalActiva !== false);
  const periodoInicio = computed(() => cfg.value.periodoInicio);

  // ===== ACCIONES =====

  /**
   * Hashea el PIN en claro si lo hay (PBKDF2, asíncrono). Se hace ANTES
   * de abrir cualquier transacción que escriba la config: dentro de la
   * transacción solo queda el put, que no puede esperar nada fuera de
   * su alcance sin arriesgar su cierre (ver guardarCfgEnTx).
   */
  async function asegurarPinHasheado() {
    if (cfg.value.pin && !esPinHasheado(cfg.value.pin)) {
      cfg.value.pin = await hashPin(cfg.value.pin);
    }
  }

  /**
   * Escribe la configuración dada (por defecto la actual) en IndexedDB
   * DENTRO de una transacción Dexie ya abierta por quien llama (p. ej.
   * la del cierre de período: cierre + config en una sola transacción).
   * Lanza si falla: el llamador decide y la transacción revierte. No
   * traga el error como guardarCfg(): un fallo tragado aquí dejaría el
   * cierre guardado con el período sin avanzar (doble conteo).
   * `config` no viaja (no está en ES_SYNC), así que P() hace el put
   * directo dentro de la transacción en curso.
   */
  async function guardarCfgEnTx(valor: Config = cfg.value) {
    await P(db.config, { key: 'cfg', value: valor });
  }

  /**
   * Guarda la configuración en IndexedDB.
   * El PIN (si existe y no está hasheado) se guarda como hash PBKDF2:
   * nunca persiste en claro.
   */
  async function guardarCfg() {
    try {
      // Solo se espera al hash cuando hay un PIN en claro que hashear:
      // con el PIN ya hasheado (o vacío) el put sale en el mismo
      // microtask que la llamada, como antes. Esperar siempre un
      // asegurarPinHasheado() aunque no haya nada que hashear retrasa
      // el put un microtask y rompe a quien lee la config justo después
      // de un cambio fire-and-forget (p. ej. toggleTema en Ajustes).
      if (cfg.value.pin && !esPinHasheado(cfg.value.pin)) {
        await asegurarPinHasheado();
      }
      await guardarCfgEnTx();
    } catch (e) {
      console.error('Error guardando configuración:', e);
    }
  }

  /**
   * Cambia el tema (claro/oscuro)
   */
  function toggleTema() {
    cfg.value.tema = cfg.value.tema === 'dark' ? 'light' : 'dark';
    guardarCfg();
  }

  /**
   * Cambia la escala de fuente
   */
  function cambiarEscalaFont(delta: number) {
    const nuevaEscala = Math.max(1, Math.min(2, cfg.value.fontScale + delta));
    if (nuevaEscala !== cfg.value.fontScale) {
      cfg.value.fontScale = nuevaEscala;
      guardarCfg();
    }
  }

  /**
   * Actualiza la configuración
   */
  function actualizarCfg(nuevosValores: Partial<Config>) {
    Object.assign(cfg.value, nuevosValores);
    guardarCfg();
  }

  // Carga perezosa (4.8): la vista asegura la tabla al entrar; el arranque
  // solo la carga si forma parte del conjunto de inicio (ver recarga.ts).

  /**
   * Carga la configuración desde IndexedDB. Migra en segundo plano
   * los PIN legacy en claro a hash PBKDF2.
   */
  async function cargarCfg() {
    try {
      const configGuardada = await db.config.get('cfg');
      // Object.assign IN-PLACE: reemplazar cfg.value con un objeto nuevo
      // dejaría huérfanas las referencias ya capturadas (storeToRefs,
      // watch, App.vue) y los cambios posteriores no se persistirían.
      // El guard de tipo evita que un valor corrupto (string/array de una
      // escritura antigua o truncada) contamine cfg con claves basura.
      const v = configGuardada?.value;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        Object.assign(cfg.value, v);
        // Migración one-shot: PIN legacy en claro -> hash PBKDF2 (no
        // bloquea el arranque). Oleada 1, punto 7: también si el PIN
        // está desactivado — en claro no debe quedar en IndexedDB en
        // ningún caso (antes solo migraba con pinActivo y un PIN
        // desactivado seguía legible en la BD para siempre).
        if (cfg.value.pin && !esPinHasheado(cfg.value.pin)) {
          void guardarCfg();
        }
      }
      cargas.cfg.marcarCargado();
    } catch (e) {
      console.error('Error cargando configuración:', e);
      throw e;
    }
  }

  // ===== EXPORTS =====
  return {
    cfg,
    tema,
    nombreTienda,
    pinActivo,
    capitalInicial,
    busquedaGlobalActiva,
    periodoInicio,
    guardarCfg,
    asegurarPinHasheado,
    guardarCfgEnTx,
    toggleTema,
    cambiarEscalaFont,
    actualizarCfg,
    cargarCfg,
    cargado: cargas.cfg.cargado,
    asegurarCfg: cargas.cfg.asegurar,
    cargas,
  };
});

export default useConfigStore;
