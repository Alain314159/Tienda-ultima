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
import { crearCfgPorDefecto } from '../configCampos';
import { sanearCfgGuardada } from './backup/sanearCfg';
import { crearRegistroCargas } from './cargaPerezosa';
import { sembrarNombrePrincipalDesdeCfg, tiendaCargada } from '../services/registroTiendas';
import {
  escucharTemaSistema,
  resolverTema,
  sistemaOscuroActual,
  type PreferenciaTema,
  type TemaEfectivo,
} from '../utils/tema';

export const useConfigStore = defineStore('config', () => {
  // ===== ESTADO =====
  // Los campos y sus valores por defecto viven en la lista única
  // (`src/configCampos.ts`), la misma que usa el saneado al importar un
  // respaldo: un ajuste nuevo se añade allí una sola vez.
  const cfg = ref<Config>(crearCfgPorDefecto());

  const cargas = crearRegistroCargas({ cfg: cargarCfg });

  // ===== GETTERS =====
  /** Preferencia guardada: «light», «dark» o «auto» (sigue al sistema). */
  const tema = computed(() => cfg.value.tema);
  // Tema del sistema, vivo: si el teléfono pasa a oscuro (a mano o por
  // horario) y la preferencia es «auto», la app cambia sola. La escucha
  // vive lo que vive el store (toda la sesión); sin matchMedia queda en
  // claro, como antes de existir «auto».
  const sistemaOscuro = ref(sistemaOscuroActual());
  escucharTemaSistema((oscuro) => {
    sistemaOscuro.value = oscuro;
  });
  /** Tema que se pinta de verdad: es el que va en `data-theme`. */
  const temaEfectivo = computed<TemaEfectivo>(() => resolverTema(cfg.value.tema, sistemaOscuro.value));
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
   * Botón del encabezado: fija el tema contrario al que se está
   * viendo. Con «auto» en oscuro pasa a Claro fijo (y al revés): el
   * toque siempre cambia lo que se ve. Volver a «Automático» se hace
   * en Ajustes → Pantalla.
   */
  function toggleTema() {
    cfg.value.tema = temaEfectivo.value === 'dark' ? 'light' : 'dark';
    guardarCfg();
  }

  /** Fija la preferencia de tema (Ajustes → Pantalla). */
  function cambiarTema(preferencia: PreferenciaTema) {
    cfg.value.tema = preferencia;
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
    // Puertas: ni siquiera la actualización interna asigna sin sanear;
    // un valor corrupto de un llamante no contamina la cfg viva.
    Object.assign(cfg.value, sanearCfgGuardada(nuevosValores).cfg);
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
        // Puertas (tanda 1): la cfg guardada se parsea campo a campo
        // como la importada. Antes era `Object.assign` tal cual: un
        // `fontScale: {}`, un `pinActivo: 'false'` truthy o un
        // `periodoInicio: 'basura'` entraban vivos. Lo desconocido
        // seguro se preserva (versión futura); lo inválido, al defecto.
        Object.assign(cfg.value, sanearCfgGuardada(v).cfg);
        // #44: pinActivo persistido sin PIN (interruptor encendido antes
        // de teclear, versiones anteriores) es un candado sin llave: se
        // apaga al cargar y la próxima escritura lo deja así en disco.
        if (cfg.value.pinActivo && !cfg.value.pin) cfg.value.pinActivo = false;
        // Migración one-shot: PIN legacy en claro -> hash PBKDF2 (no
        // bloquea el arranque). Oleada 1, punto 7: también si el PIN
        // está desactivado — en claro no debe quedar en IndexedDB en
        // ningún caso (antes solo migraba con pinActivo y un PIN
        // desactivado seguía legible en la BD para siempre).
        if (cfg.value.pin && !esPinHasheado(cfg.value.pin)) {
          void guardarCfg();
        }
      }
      // Multi-tienda: el registro nació síncrono sin poder leer la cfg
      // y la principal quedó con el nombre por defecto aunque la
      // tienda se llame de otra forma desde siempre. Al cargar la cfg
      // de la principal se siembra su nombre real en el registro
      // (export, saludo WiFi y lista de tiendas dicen el mismo).
      if (tiendaCargada().id === 'principal') sembrarNombrePrincipalDesdeCfg(cfg.value.nombre);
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
    temaEfectivo,
    sistemaOscuro,
    nombreTienda,
    pinActivo,
    capitalInicial,
    busquedaGlobalActiva,
    periodoInicio,
    guardarCfg,
    asegurarPinHasheado,
    guardarCfgEnTx,
    toggleTema,
    cambiarTema,
    cambiarEscalaFont,
    actualizarCfg,
    cargarCfg,
    cargado: cargas.cfg.cargado,
    asegurarCfg: cargas.cfg.asegurar,
    cargas,
  };
});

export default useConfigStore;
