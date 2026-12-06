/**
 * Store de Configuración Global
 * Centraliza toda la configuración de la aplicación
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Config } from '../types';
import { P } from '../utils/id';
import { db } from '../db';
import { esPinHasheado, hashPin } from '../services/pin';
import { inicioDiaLocal } from '../utils/fecha';
import { crearCargaPerezosa } from './cargaPerezosa';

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
    // Cuadre por turno y modo empleado: apagados por defecto; el modo
    // empleado se enciende con su interruptor en Ajustes (mismo patrón
    // que la calculadora de billetes). Los turnos están APARCADOS
    // (decisión de Alain, 2026-12-06): sin interruptor en Ajustes y
    // cargarCfg fuerza turnosActivos a false, así que no se pueden
    // activar desde la app. El código de turnos se queda para después.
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
    // Contacto de la lista de precios (editable en Ajustes > Personalización)
    contactoDireccion: 'Calle 27 #41, entre Manuel Angulo y Adel Calderón. Rpto 26 de Julio.',
    contactoTelefonos: '58154333 · 56763562 · 51438680 · 50102979 · 24429628',
    contactoGrupoWa: 'https://chat.whatsapp.com/I9U92wF5PmV7XGsvqbsfQm',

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
  const cargaCfg = crearCargaPerezosa(cargarCfg);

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
        // Turnos APARCADOS (decisión de Alain, 2026-12-06): aunque un
        // respaldo o una config vieja traiga turnosActivos en true, la
        // app arranca con los turnos apagados y sin forma de encenderlos
        // desde la interfaz (no hay interruptor en Ajustes). El código
        // de turnos sigue ahí para después; para reactivarlos hay que
        // quitar este forzado y devolver el interruptor.
        if (cfg.value.turnosActivos) {
          cfg.value.turnosActivos = false;
          void guardarCfg();
        }
        // Migración one-shot: PIN en claro -> hash (no bloquea el arranque)
        if (cfg.value.pin && cfg.value.pinActivo && !esPinHasheado(cfg.value.pin)) {
          void guardarCfg();
        }
      }
      cargaCfg.marcarCargado();
    } catch (e) {
      console.error('Error cargando configuración:', e);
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
    cargado: cargaCfg.cargado,
    asegurarCfg: cargaCfg.asegurar,
  };
});

export default useConfigStore;
