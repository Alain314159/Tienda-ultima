/**
 * Estado persistente de «pendientes de revisión» de sync: filas en
 * cuarentena y descartes sin revisar.
 *
 * El mecanismo (cuarentena acotada + descartes restaurables) ya existía,
 * pero solo se veía abriendo el panel de sync: una persona que vende y no
 * abre «Nube y sincronización» podía llevar semanas con una fila sin
 * subir creyendo que la nube lo tiene todo. Este módulo expone el conteo
 * para que la UI pinte un badge persistente (Ajustes / cabecera) mientras
 * haya algo sin revisar; pintar el badge es de la zona UI.
 *
 * Contrato para la zona UI:
 *  - `useNubeStore.pendientesRevision` trae este estado (se refresca al
 *    arrancar con `cargarUltimaSync` y tras cada vuelta de sync) y
 *    `useNubeStore.actualizarPendientesRevision()` lo relee bajo demanda
 *    (p. ej. al abrir Ajustes o tras restaurar un descarte).
 *  - Mostrar el badge solo si `totalParaBadge > 0`, con ese número.
 *  - Al tocarlo, llevar al panel donde ya se revisan (descartes en
 *    «Nube y sincronización» / WiFi): aquí no se crea pantalla nueva.
 *
 * Qué cuenta en `totalParaBadge` (sin doble conteo):
 *  - Filas en cuarentena (rechazadas por el servidor, aún sin subir).
 *  - Descartes restaurables (versiones que perdieron un conflicto).
 *  - Descartes `remoto-invalido` y `fusionado-cliente` (avisos que hay
 *    que ver aunque no se restauren).
 * Los descartes `rechazado-servidor` NO suman aparte: son el rastro de la
 * misma fila que ya cuenta en cuarentena; si la fila se corrige y sube,
 * sale de cuarentena y el rastro deja de pedir revisión.
 */
import { db } from '../db';
import { leerCuarentena } from './cuarentenaNube';

export interface EstadoPendientesRevision {
  /** Filas rechazadas por el servidor que siguen sin subir. */
  cuarentena: number;
  /** Descartes restaurables sin revisar (versiones que perdieron). */
  descartesRestaurables: number;
  /** Descartes por fila remota inválida (no restaurables). */
  descartesInvalidos: number;
  /** Descartes por cliente duplicado fusionado (no restaurables). */
  descartesFusionados: number;
  /** Descartes rastro de rechazo del servidor (no suman al badge: ver cabecera). */
  descartesRechazadosServidor: number;
  /** Número para el badge persistente; 0 = nada que revisar, sin badge. */
  totalParaBadge: number;
}

export const SIN_PENDIENTES_REVISION: EstadoPendientesRevision = {
  cuarentena: 0,
  descartesRestaurables: 0,
  descartesInvalidos: 0,
  descartesFusionados: 0,
  descartesRechazadosServidor: 0,
  totalParaBadge: 0,
};

const MOTIVOS_NO_RESTAURABLES = new Set(['remoto-invalido', 'rechazado-servidor', 'fusionado-cliente']);

/** Lee el conteo actual de cuarentena y descartes desde Dexie. */
export async function leerEstadoPendientesRevision(): Promise<EstadoPendientesRevision> {
  const [cuarentena, invalidos, rechazados, fusionados, restaurables] = await Promise.all([
    leerCuarentena(db.syncMeta).then((c) => Object.keys(c).length),
    db.descartes.filter((d) => d.motivo === 'remoto-invalido').count(),
    db.descartes.filter((d) => d.motivo === 'rechazado-servidor').count(),
    db.descartes.filter((d) => d.motivo === 'fusionado-cliente').count(),
    db.descartes.filter((d) => !MOTIVOS_NO_RESTAURABLES.has(d.motivo)).count(),
  ]);
  return {
    cuarentena,
    descartesRestaurables: restaurables,
    descartesInvalidos: invalidos,
    descartesFusionados: fusionados,
    descartesRechazadosServidor: rechazados,
    totalParaBadge: cuarentena + restaurables + invalidos + fusionados,
  };
}
