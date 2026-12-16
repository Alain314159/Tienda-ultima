/**
 * Store de Avisos (Lote A10, diseño §7.3): avisos de una vía del jefe
 * al empleado, con acuse de lectura.
 *
 * El jefe envía el aviso desde Equipo; la fila viaja por la red como
 * cualquier fila (`avisos` es sincronizable, D7) y el teléfono del
 * empleado la muestra como tarjeta en Ventas hasta que la marca como
 * leída. La lectura viaja de vuelta y el jefe la ve como «visto».
 *
 * Solo el jefe escribe aquí (la vista Equipo solo existe para el jefe);
 * el empleado solo marca lectura desde su tarjeta en Ventas.
 */
import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { Aviso } from '../types/empleado';
import { db } from '../db';
import { P } from '../utils/persistencia';
import {
  avisosDe as avisosDeRegla,
  avisosSinLeerDe as avisosSinLeerDeRegla,
  crearAviso,
  marcarAvisoLeido,
  validarTextoAviso,
} from '../services/avisos';
import { crearRegistroCargas } from './cargaPerezosa';

export const useAvisosStore = defineStore('avisos', () => {
  const avisos = ref<Aviso[]>([]);
  const cargas = crearRegistroCargas({ avisos: cargarAvisos });

  async function cargarAvisos(): Promise<void> {
    try {
      avisos.value = await db.avisos.toArray();
      cargas.avisos.marcarCargado();
    } catch (err) {
      console.error('Error cargando avisos:', err);
      throw err;
    }
  }

  /** Avisos de un empleado, del más reciente al más viejo. */
  function avisosDe(empleadoId: string): Aviso[] {
    return avisosDeRegla(avisos.value, empleadoId);
  }

  /** Avisos sin leer de un empleado (la tarjeta de Ventas). */
  function avisosSinLeerDe(empleadoId: string): Aviso[] {
    return avisosSinLeerDeRegla(avisos.value, empleadoId);
  }

  /** ¿Este empleado tiene algún aviso sin leer? */
  function tieneSinLeer(empleadoId: string): boolean {
    return avisosSinLeerDe(empleadoId).length > 0;
  }

  /**
   * Envía un aviso del jefe a un empleado (solo jefe). La fila queda
   * registrada en `cambios` por el seguimiento y viaja por la red.
   */
  async function enviarAviso(empleadoId: string, texto: string): Promise<Aviso> {
    const valido = validarTextoAviso(texto);
    if (!valido.ok) throw new Error(valido.error);
    const aviso = crearAviso(empleadoId, texto);
    await P(db.avisos, aviso);
    await cargarAvisos();
    return aviso;
  }

  /**
   * Marca un aviso como leído (acuse del empleado). La lectura viaja
   * de vuelta por `cambios` y el jefe la ve como «visto».
   */
  async function marcarLeido(avisoId: string): Promise<Aviso | null> {
    const aviso = avisos.value.find((a) => a.id === avisoId);
    if (!aviso) return null;
    const leido = marcarAvisoLeido(aviso);
    await P(db.avisos, leido);
    await cargarAvisos();
    return leido;
  }

  return {
    avisos,
    cargaAvisos: cargas.avisos,
    cargarAvisos,
    avisosDe,
    avisosSinLeerDe,
    tieneSinLeer,
    enviarAviso,
    marcarLeido,
    cargas,
  };
});
