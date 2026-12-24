/**
 * Tipos y constantes del transporte de nube (oleada 4: partidos de
 * nube.ts para que la cuarentena y el cliente no dependan del módulo
 * entero). nube.ts re-exporta todo: los imports no cambian.
 */
import type { FilaRemota } from './tipos';

export const CLAVE_ENVIADO = 'nube_enviado_hasta';
export const CLAVE_TIRADO = 'nube_tirado_desde';
/** Punto de reanudación de la primera subida (estado completo paginado, P2-B): `{ hasta, cursor }`. */
export const CLAVE_ESTADO_COMPLETO = 'nube_estado_completo';
/**
 * Cuenta (correo) a la que pertenecen los cursores de nube guardados.
 * Sin esta marca, entrar con otra cuenta tras cerrar sesión, caducar la
 * sesión o reiniciar la app heredaba los cursores de la cuenta anterior:
 * la bajada retomaba donde quedó la otra tienda y la subida creía
 * enviado lo que nunca subió a esta cuenta. Al sincronizar se comprueba
 * la marca y, si no es de esta cuenta, los cursores se resetean antes
 * de la vuelta (re-subir/re-bajar es idempotente).
 */
export const CLAVE_CUENTA_CURSORS = 'nube_cuenta_cursores';
export const LOTE_NUBE = 500;

export interface FilaNube extends FilaRemota {
  version: number;
}

/** Una fila que el servidor rechazó al subir (migración 0006). */
export interface FilaRechazada {
  tabla: string;
  id: string;
  motivo: string;
}

/** Resultado de subir un lote: aceptadas + rechazadas con motivo. */
export interface ResultadoEmpujar {
  aceptadas: number;
  rechazadas: FilaRechazada[];
}

/**
 * Lo mínimo que se le pide a la nube; las pruebas usan una versión en
 * memoria. `empujar` devuelve el detalle (aceptadas/rechazadas, oleada
 * 1 punto 1); un número suelto se acepta por compatibilidad con
 * clientes viejos y significa «aceptadas, sin detalle de rechazos».
 */
export interface ClienteNube {
  empujar(filas: FilaRemota[]): Promise<ResultadoEmpujar | number>;
  tirar(desde: number, limite: number): Promise<FilaNube[]>;
}

/**
 * Tope de cada petición a la nube (H-E5): 30 s. `fetch` no tiene timeout
 * por defecto y `.rpc()` es POST, así que una petición colgada (conexión
 * abierta sin bytes, lo normal con datos móviles intermitentes en Cuba)
 * dejaba la sync muerta para siempre: `sincronizando` en true, `enCurso`
 * sin resolverse y cada sync posterior uniéndose a la misma promesa
 * colgada. El error de timeout se clasifica como transitorio
 * (`esErrorTransitorio`) y entra en el backoff existente; al agotar los
 * intentos, `sincronizarNube` libera `enCurso` (`.finally`) y
 * `useNubeStore` pone `estado='error'` con el toast de reintento (3.2).
 */
export const TIMEOUT_NUBE_MS = 30_000;

/**
 * Corre `promesa` con tope: si no resuelve en `ms`, rechaza con un error
 * `TimeoutError` (mensaje con «timeout», que `esErrorTransitorio`
 * reconoce). La promesa original sigue su curso por debajo, pero el que
 * la espera ya no queda colgado.
 */
export function conTimeout<T>(promesa: PromiseLike<T>, ms: number, etiqueta: string): Promise<T> {
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  const tope = new Promise<never>((_, rechazar) => {
    temporizador = setTimeout(() => {
      const e = new Error(etiqueta + ': timeout a los ' + ms + ' ms');
      e.name = 'TimeoutError';
      rechazar(e);
    }, ms);
  });
  return Promise.race([promesa, tope]).finally(() => {
    if (temporizador !== undefined) clearTimeout(temporizador);
  });
}

export interface ResultadoNube {
  enviado: number;
  /** Filas que el servidor rechazó en esta vuelta (no cuentan como enviadas). */
  rechazados: number;
  /**
   * Filas subidas que perdieron el LWW contra una versión más nueva ya
   * guardada en la nube (o idéntica a la guardada): el servidor no las
   * cuenta como aceptadas ni como rechazadas. Sin tratarlas, el cursor
   * de subida avanzaba, el de bajada ya había pasado la versión ganadora
   * y este teléfono divergía para siempre creyendo estar al día. La
   * vuelta las detecta (`filas - rechazadas - aceptadas`) y re-baja
   * desde cero para aplicar la ganadora en la misma vuelta.
   */
  perdidas: number;
  /** Filas bajadas descartadas por contenido inválido (no aplicadas: divergencia visible). */
  invalidos: number;
  /** Filas en cuarentena tras esta vuelta (rechazadas sin subir aún). */
  enCuarentena: number;
  aplicados: number;
  ignorados: number;
  descartes: number;
  /** Avisos de aplicarRemotas (W-E2, W-E3): el store los muestra. */
  avisos: string[];
  tablas: string[];
  /** Filas tocadas al bajar (tabla + id): recarga selectiva y libro por refs. */
  refs: { tabla: string; id: string }[];
}

export interface SesionNube {
  correo: string | null;
}
