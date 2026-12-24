/**
 * Fallos de emparejamiento WiFi por código/sala, entre sesiones (W-P9).
 *
 * Antes el contador `fallosAuth` vivía dentro de `sincronizarPorCanal`
 * (enlace.ts): cada sesión WebRTC nueva lo reseteaba, así que en los
 * 5 minutos que vive la sala cabían muchos intentos con sesiones nuevas
 * (cada uno cuesta un handshake WebRTC, no es gratis, pero no había freno
 * entre sesiones). Ahora el creador cuenta los fallos por código en
 * localStorage: sobreviven al cierre de la sesión y de la app.
 *
 * - Al llegar a MAX_FALLOS_SALA la sala muere: la UI ya genera un código
 *   nuevo cuando el enlace corta con `codigo-emparejamiento-bloqueado`;
 *   aquí ese tope se mantiene para que el creador no siga ofreciendo la
 *   misma sala.
 * - Tras varios fallos la vida de la sala se acorta (`vidaSalaMs`): una
 *   sala atacada dura 2 minutos en vez de 5.
 * - El código se guarda hasheado (djb2, no es seguridad: el código tiene
 *   6 dígitos y el hash solo evita dejarlo en claro en localStorage) y
 *   las entradas caducan a la hora: un código viejo no contamina uno nuevo.
 * - Todo es best-effort: si localStorage no está disponible, el conteo
 *   vive en memoria para la sesión.
 */
import { claveLocal } from '../services/registroTiendas';

// Fallos de sala de ESTA tienda (histórica en la principal).
const CLAVE = claveLocal('tp_fallos_auth_v1');
/** Caducidad de una entrada: pasado esto, el código ya murió de todos modos. */
const CADUCIDAD_MS = 60 * 60 * 1000;
/** Fallos acumulados con los que la sala muere (mismo tope por sesión de enlace.ts). */
export const MAX_FALLOS_SALA = 3;
/** Vida de la sala sin fallos (5 min, como esperarUnionPorSenal). */
export const VIDA_SALA_BASE_MS = 300_000;
/** Vida de la sala tras varios fallos (2 min). */
export const VIDA_SALA_TRAS_FALLOS_MS = 120_000;
/** A partir de este nº de fallos la sala vive menos. */
export const FALLOS_PARA_ACORTAR_SALA = 2;

interface RegistroFallos {
  [hash: string]: { n: number; ultimo: number };
}

const memoria: RegistroFallos = {};

function hashCodigo(codigo: string): string {
  let h = 5381;
  for (let i = 0; i < codigo.length; i++) h = ((h << 5) + h + codigo.charCodeAt(i)) >>> 0;
  return h.toString(16);
}

function leer(): RegistroFallos {
  try {
    const raw = localStorage.getItem(CLAVE);
    if (!raw) return { ...memoria };
    const parsed = JSON.parse(raw) as RegistroFallos;
    if (!parsed || typeof parsed !== 'object') return { ...memoria };
    return parsed;
  } catch {
    return { ...memoria };
  }
}

function guardar(reg: RegistroFallos): void {
  try {
    localStorage.setItem(CLAVE, JSON.stringify(reg));
  } catch {
    // Sin almacenamiento: queda en memoria para la sesión.
  }
  for (const k of Object.keys(memoria)) delete memoria[k];
  Object.assign(memoria, reg);
}

/** Entradas sin caducar (un código regenerado no hereda fallos viejos). */
function vigente(reg: RegistroFallos, ahora = Date.now()): RegistroFallos {
  const out: RegistroFallos = {};
  for (const [k, v] of Object.entries(reg)) {
    if (v && typeof v.n === 'number' && typeof v.ultimo === 'number' && ahora - v.ultimo < CADUCIDAD_MS) {
      out[k] = v;
    }
  }
  return out;
}

/** Fallos acumulados (y vigentes) para este código de emparejamiento. */
export function fallosAuth(codigo: string): number {
  if (!codigo) return 0;
  return vigente(leer())[hashCodigo(codigo)]?.n ?? 0;
}

/** Fija el nº de fallos de un código (lo usa el creador con el total que lleva el enlace). */
export function fijarFallosAuth(codigo: string, n: number): void {
  if (!codigo) return;
  const reg = vigente(leer());
  const h = hashCodigo(codigo);
  if (n <= 0) delete reg[h];
  else reg[h] = { n, ultimo: Date.now() };
  guardar(reg);
}

/** Suma un fallo y devuelve el total. */
export function registrarFalloAuth(codigo: string): number {
  const n = fallosAuth(codigo) + 1;
  fijarFallosAuth(codigo, n);
  return n;
}

/** Limpia los fallos de un código (emparejamiento correcto o código nuevo). */
export function limpiarFallosAuth(codigo: string): void {
  fijarFallosAuth(codigo, 0);
}

/** ¿La sala ya murió por fallos? El creador debe generar otro código. */
export function salaMuertaPorFallos(codigo: string): boolean {
  return fallosAuth(codigo) >= MAX_FALLOS_SALA;
}

/** Vida de la sala en ms según los fallos acumulados del código. */
export function vidaSalaMs(codigo: string): number {
  return fallosAuth(codigo) >= FALLOS_PARA_ACORTAR_SALA ? VIDA_SALA_TRAS_FALLOS_MS : VIDA_SALA_BASE_MS;
}
