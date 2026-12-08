/**
 * Claves del respaldo automático (oleada P2-C, ítem 1.11).
 *
 * El autosave y el `backupAuto` se guardan CIFRADOS (AES-256-GCM, el mismo
 * sobre v2 del export cifrado de `src/services/backup.ts`). De dónde sale
 * la clave, en orden:
 *
 * 1. PIN DE LA SESIÓN (si el usuario lo ha introducido en esta sesión):
 *    la app NO tiene pantalla de bloqueo al arrancar — el PIN solo se pide
 *    para operaciones sensibles (`ui.pedirPin`) o al crearlo/cambiarlo en
 *    Ajustes. Cuando el usuario lo escribe, se deriva la clave con
 *    PBKDF2-SHA256 600k (OWASP 2023+, igual que el export cifrado y que el
 *    hash del PIN) con una sal propia de 16 bytes guardada en Preferences
 *    (`autosave_salt_pin`, distinta de la sal del hash del PIN: separación
 *    de dominios — la misma sal para verificar y para cifrar sería mala
 *    práctica). La clave derivada vive SOLO en memoria del módulo: jamás
 *    se persiste, y se pierde al cerrar/recargar la app. Los sobres
 *    cifrados con ella llevan `kdf.tipo: 'pin'`.
 *
 * 2. CLAVE DEL DISPOSITIVO (siempre disponible, también sin PIN): una
 *    clave AES-256-GCM aleatoria generada una vez y guardada en Preferences
 *    (`autosave_clave_dispositivo`, base64 de 32 bytes). En Android,
 *    Preferences vive en el almacenamiento PRIVADO de la app (no en la
 *    carpeta compartida `Documents/` donde caen los respaldos), así que
 *    quien copie solo la carpeta de respaldos no puede leerlos. Los sobres
 *    llevan `kdf.tipo: 'dispositivo'`.
 *
 * Por qué no se deriva la clave del HASH del PIN guardado (`cfg.pin`):
 * el hash es PBKDF2 de un solo sentido — no se puede «deshashear» — y
 * usar el hash mismo como clave AES no cifraría nada: cualquiera con la
 * base de datos (donde vive el hash) tendría también la clave. Y por qué
 * no se pide el PIN en cada autosave: el autosave se dispara cada 10
 * operaciones y al salir de la app; pedir el PIN ahí bloquearía vender.
 *
 * Límites honestos (ver docs/SEGURIDAD.md): la clave del dispositivo está
 * en Preferences en claro — protege la carpeta compartida, no un teléfono
 * rooteado ni un volcado completo del almacenamiento privado. Migrarla al
 * Keystore de Android queda pendiente (ver MEJORAS-PENDIENTES.md 1.11).
 * Un sobre `pin` de un PIN ANTERIOR (el usuario cambió el PIN) solo se
 * abre con ese PIN anterior: al restaurar se pide y un fallo NO borra el
 * archivo. Un sobre `dispositivo` solo se abre en el teléfono/navegador
 * donde se creó: para cambiar de teléfono hay que usar el export plano o
 * el export cifrado con contraseña.
 */
import { derivarClave, aBase64, desdeBase64 } from './backup';
import { Storage } from './storage';

/** Iteraciones PBKDF2-SHA256 para la clave derivada del PIN (OWASP 2023+). */
export const ITERACIONES_CLAVE_AUTOSAVE = 600000;

/** Iteraciones mínimas/máximas aceptadas en un sobre `pin` (igual que al importar). */
export const MIN_ITERACIONES_SOBRE = 100000;
export const MAX_ITERACIONES_SOBRE = 2_000_000;

/** Clave del dispositivo en Preferences (la que cifra los sobres de autosave). */
export const CLAVE_DISPOSITIVO_KEY = 'autosave_clave_dispositivo';
const SALT_PIN_KEY = 'autosave_salt_pin';

/** De dónde salió la clave que cifró un sobre. */
export type OrigenClaveAutosave = 'pin' | 'dispositivo';

/**
 * Sobre cifrado v2 del respaldo automático. Misma forma que el export
 * cifrado (`useBackupStore.exportarCifrado`), más `kdf.tipo` para saber
 * qué clave lo abre sin tener que probar a ciegas.
 */
export interface SobreCifradoAutosave {
  version: 2;
  cifrado: true;
  kdf: { algo: string; iter?: number; tipo: OrigenClaveAutosave };
  salt?: string;
  iv: string;
  data: string;
}

/** Fallo al abrir un sobre cifrado, con código para que la UI decida. */
export class ErrorClaveRespaldo extends Error {
  codigo: 'PIN_REQUERIDO' | 'CLAVE_INCORRECTA';
  constructor(codigo: ErrorClaveRespaldo['codigo'], mensaje: string) {
    super(mensaje);
    this.name = 'ErrorClaveRespaldo';
    this.codigo = codigo;
  }
}

// --- Estado solo en memoria (nunca persistido) ---
let _claveSesionPin: CryptoKey | null = null;
let _derivacionPin: Promise<CryptoKey> | null = null;
let _claveDispositivo: CryptoKey | null = null;
let _promesaClaveDispositivo: Promise<CryptoKey> | null = null;

/** ¿Hay una clave de sesión derivada del PIN en esta sesión? */
export function hayClaveSesionPin(): boolean {
  return _claveSesionPin !== null;
}

/**
 * Establece la clave de sesión derivada del PIN (llamar cuando el usuario
 * acaba de escribirlo: `pedirPin` con éxito o crear/cambiar el PIN en
 * Ajustes). No bloquea al llamador: la derivación PBKDF2 600k tarda
 * ~1 s; si un autosave se dispara antes de que termine, usa la clave del
 * dispositivo y el siguiente ya usa la del PIN.
 */
export async function establecerClaveSesionPin(pin: string): Promise<void> {
  if (!pin) return;
  const p = (async () => {
    const salt = await obtenerSaltPin();
    return derivarClave(pin, salt, ITERACIONES_CLAVE_AUTOSAVE);
  })();
  _derivacionPin = p;
  try {
    const key = await p;
    // Solo vale si no llegó otro PIN después: si no, la derivación vieja
    // pisaría la clave del PIN nuevo.
    if (_derivacionPin === p) _claveSesionPin = key;
  } catch (e) {
    if (_derivacionPin === p) _derivacionPin = null;
    throw e;
  }
}

/** Olvida la clave de sesión (al desactivar el PIN; al recargar se pierde sola). */
export function olvidarClaveSesionPin(): void {
  _claveSesionPin = null;
  _derivacionPin = null;
}

/**
 * Olvida la clave del dispositivo (al revocar a un empleado, junto con
 * la carpeta de respaldos): borra `autosave_clave_dispositivo` de
 * Preferences y limpia la copia en memoria. Sin la clave, ningún sobre
 * de respaldo que quedara fuera del teléfono se puede abrir con ella;
 * el próximo autosave genera una clave nueva si hace falta. La sal del
 * PIN (`autosave_salt_pin`) NO se toca: pertenece al PIN del teléfono,
 * que se conserva al revocar.
 */
export async function olvidarClaveDispositivo(): Promise<void> {
  _claveDispositivo = null;
  _promesaClaveDispositivo = null;
  await Storage.remove(CLAVE_DISPOSITIVO_KEY);
}

/**
 * Solo para tests: limpia las claves en memoria (NO toca Preferences).
 * Sin esto, la clave del dispositivo cacheada de un test se colaría en el
 * siguiente y el test de «clave perdida» no podría fallar.
 */
export function reiniciarClavesRespaldoParaTests(): void {
  _claveSesionPin = null;
  _derivacionPin = null;
  _claveDispositivo = null;
  _promesaClaveDispositivo = null;
}

/** Sal propia del autosave para derivar del PIN (16 bytes, una por teléfono). */
async function obtenerSaltPin(): Promise<Uint8Array<ArrayBuffer>> {
  const guardada = await Storage.get(SALT_PIN_KEY);
  if (guardada) {
    try {
      const salt = desdeBase64(guardada);
      if (salt.length === 16) return salt;
    } catch {
      // Sal corrupta: se regenera abajo.
    }
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  await Storage.set(SALT_PIN_KEY, aBase64(salt));
  return salt;
}

/**
 * Clave AES-256-GCM del dispositivo: se genera una vez y se guarda en
 * Preferences (almacenamiento privado de la app). Si la guardada está
 * corrupta o no tiene 32 bytes, se regenera (los sobres viejos de ese
 * dispositivo dejarían de abrirse: ver el mensaje de CLAVE_INCORRECTA).
 */
async function obtenerClaveDispositivo(): Promise<CryptoKey> {
  if (_claveDispositivo) return _claveDispositivo;
  if (!_promesaClaveDispositivo) {
    _promesaClaveDispositivo = (async () => {
      const guardada = await Storage.get(CLAVE_DISPOSITIVO_KEY);
      if (guardada) {
        try {
          const raw = desdeBase64(guardada);
          if (raw.length === 32) {
            const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
            _claveDispositivo = key;
            return key;
          }
        } catch {
          // Clave corrupta: se regenera abajo.
        }
      }
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
      const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
      await Storage.set(CLAVE_DISPOSITIVO_KEY, aBase64(raw));
      _claveDispositivo = key;
      return key;
    })();
  }
  return _promesaClaveDispositivo;
}

async function cifrarConClave(key: CryptoKey, json: string): Promise<{ iv: string; data: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(json));
  return { iv: aBase64(iv), data: aBase64(new Uint8Array(cipher)) };
}

/**
 * Cifra el JSON de un respaldo en un sobre v2. Con clave de sesión del PIN
 * usa esa (PBKDF2 600k); si no, la clave del dispositivo. Nunca devuelve
 * el JSON en claro y nunca escribe en claro si el cifrado falla (lanza).
 */
export async function cifrarRespaldo(json: string): Promise<SobreCifradoAutosave> {
  // Si hay una derivación del PIN en curso, esperarla: el autosave que se
  // dispara justo después de escribir el PIN ya debe salir con esa clave.
  if (_derivacionPin) {
    try {
      await _derivacionPin;
    } catch {
      // Derivación fallida: se sigue con la clave del dispositivo.
    }
  }
  if (_claveSesionPin) {
    const { iv, data } = await cifrarConClave(_claveSesionPin, json);
    const salt = await obtenerSaltPin();
    return {
      version: 2,
      cifrado: true,
      kdf: { algo: 'PBKDF2-SHA256', iter: ITERACIONES_CLAVE_AUTOSAVE, tipo: 'pin' },
      salt: aBase64(salt),
      iv,
      data,
    };
  }
  const key = await obtenerClaveDispositivo();
  const { iv, data } = await cifrarConClave(key, json);
  return {
    version: 2,
    cifrado: true,
    kdf: { algo: 'clave-dispositivo', tipo: 'dispositivo' },
    iv,
    data,
  };
}

/** ¿Es un sobre cifrado v2 (y no un respaldo viejo en claro)? */
export function esSobreCifrado(obj: unknown): obj is SobreCifradoAutosave {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const o = obj as Record<string, unknown>;
  return o.cifrado === true && typeof o.data === 'string' && typeof o.iv === 'string';
}

/**
 * Descifra un sobre y devuelve el JSON en claro. `pin` es el PIN con el
 * que se cifró (necesario si no hay clave de sesión en memoria, p. ej.
 * tras recargar la app o si el sobre es de un PIN anterior).
 * - Sobre `dispositivo`: usa la clave del dispositivo, sin pedir nada.
 * - Sobre `pin` sin clave de sesión ni `pin`: lanza PIN_REQUERIDO.
 * - Clave/PIN incorrectos o sobre alterado: lanza CLAVE_INCORRECTA. El
 *   sobre/archivo NUNCA se borra ni se modifica por un fallo de descifrado.
 */
export async function descifrarSobre(sobre: SobreCifradoAutosave, pin?: string): Promise<string> {
  const tipo = sobre.kdf?.tipo;
  if (tipo === 'dispositivo') {
    const key = await obtenerClaveDispositivo();
    try {
      const buf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: desdeBase64(sobre.iv) },
        key,
        desdeBase64(sobre.data)
      );
      return new TextDecoder().decode(buf);
    } catch {
      throw new ErrorClaveRespaldo(
        'CLAVE_INCORRECTA',
        'Este respaldo se cifró en otro teléfono o navegador: la clave de este dispositivo no lo abre. Para cambiar de teléfono usa un export plano o un export cifrado con contraseña. El archivo sigue intacto.'
      );
    }
  }
  // Sobre `pin` (o sobre sin tipo, por compatibilidad: los sobres v2 del
  // export cifrado no llevan `tipo` y siempre fueron PBKDF2).
  let key: CryptoKey | null = null;
  if (pin) {
    // Sin `iter` declarado se asume 100k, como el flujo de importación
    // (los sobres v1 no lo declaraban); un valor declarado fuera de rango
    // se rechaza igual que al importar.
    const iter = sobre.kdf?.iter ?? 100000;
    if (typeof iter !== 'number' || iter < MIN_ITERACIONES_SOBRE || iter > MAX_ITERACIONES_SOBRE) {
      throw new ErrorClaveRespaldo(
        'CLAVE_INCORRECTA',
        'Respaldo con parámetros de cifrado débiles o inválidos: no se abre.'
      );
    }
    if (!sobre.salt) {
      throw new ErrorClaveRespaldo('CLAVE_INCORRECTA', 'Respaldo cifrado sin sal: no se puede abrir.');
    }
    try {
      key = await derivarClave(pin, desdeBase64(sobre.salt), iter);
    } catch {
      throw new ErrorClaveRespaldo('CLAVE_INCORRECTA', 'Respaldo cifrado con datos corruptos: no se puede abrir.');
    }
  } else {
    if (_derivacionPin) {
      try {
        await _derivacionPin;
      } catch {
        // Sin clave de sesión: se pide el PIN abajo.
      }
    }
    key = _claveSesionPin;
    if (!key) {
      throw new ErrorClaveRespaldo('PIN_REQUERIDO', 'Este respaldo se cifró con el PIN: ingrésalo para restaurarlo.');
    }
  }
  try {
    const buf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: desdeBase64(sobre.iv) },
      key,
      desdeBase64(sobre.data)
    );
    return new TextDecoder().decode(buf);
  } catch {
    throw new ErrorClaveRespaldo(
      'CLAVE_INCORRECTA',
      'El PIN no abre este respaldo (puede ser de un PIN anterior). El archivo sigue intacto: prueba con el PIN que tenía cuando se creó.'
    );
  }
}
