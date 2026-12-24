import { App as CapApp } from '@capacitor/app';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { esNativo } from './platform';

const CARPETA = 'logs';
const MAX_DIAS = 7;
// z16 frente 38: 30 s en vez de 5 (menos escrituras pequeñas y
// despertares); al ocultar la app y al salir se vacía igual que antes,
// así que un cierre en fondo no pierde el buffer.
const FLUSH_CADA_MS = 30000;
const FLUSH_CADA_LINEAS = 30;
const MAX_BUFFER = 500;

let _buffer: string[] = [];
let _timerFlush: ReturnType<typeof setTimeout> | null = null;
let _activo = false;
let _silencioso = false; // evita loops infinitos
let _initDone = false;
let _originalConsole: {
  log: typeof console.log;
  warn: typeof console.warn;
  error: typeof console.error;
  info: typeof console.info;
} | null = null;

// ============================================================
// Serializacion segura (evita circular, funciones, etc.)
// ============================================================

/**
 * Claves de datos del negocio que NUNCA se persisten en los logs (1.11):
 * totales, ganancias, montos, precios, costos y nombres de productos.
 * Un log es para depurar errores, no para guardar la contabilidad: un
 * archivo de log perdido no debe revelar cuánto se vendió ni a qué precio.
 * Se compara por prefijo/sufijo para cazar también `totalVentas`,
 * `montoTotal` o `nombreProducto`.
 */
const CLAVES_SENSIBLES = [
  'total',
  'ganancia',
  'monto',
  'precio',
  'costo',
  'importe',
  'saldo',
  'producto',
  'items',
  'venta',
  'compra',
  'cliente',
];

function esClaveSensible(clave: string): boolean {
  const k = clave.toLowerCase();
  return CLAVES_SENSIBLES.some((s) => k === s || k.startsWith(s) || k.endsWith(s));
}

// ============================================================
// Redacción de texto libre (P1-D, 1.11)
// ============================================================
// Las claves se redactan por nombre, pero los mensajes de error llegan
// como texto libre (`mensaje`/`message`) y varios interpolan datos del
// negocio: los errores de validación del cobro ponen el nombre del
// producto entre comillas (`La cantidad de "Café" no es válida...`) y los
// de caja ponen el monto (`Máximo $1,250.00`, `Máximo 1250.5`). Antes de
// persistir se redactan los segmentos entrecomillados y los importes con
// formato de dinero; el resto del mensaje (qué falló, qué excepción) se
// conserva para depurar. Límite conocido: un entero sin decimales ni `$`
// (`Máximo 1250`) no se distingue de un conteo o un código, así que no se
// redacta; ningún sitio de log actual escribe un monto así en texto libre.
const TEXTO_ENTRECOMILLADO = /"[^"\n]{1,120}"/g;
const IMPORTE = /\$ ?\d[\d,]*(?:\.\d+)?|\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|\b\d+\.\d+\b/g;

/**
 * Quita nombres entrecomillados e importes de un mensaje de error antes
 * de que llegue al log persistido. No toca el resto del texto.
 */
export function sanitizarTextoLibre(texto: string): string {
  return texto.replace(TEXTO_ENTRECOMILLADO, '"[redactado]"').replace(IMPORTE, '[redactado]');
}

/** ¿Es una clave de mensaje de error en texto libre (`mensaje`, `message`)? */
function esClaveMensaje(clave: string): boolean {
  const k = clave.toLowerCase();
  return k === 'mensaje' || k === 'message';
}

function serializar(valor: unknown, depth = 0): string {
  if (depth > 3) return '[max depth]';
  if (valor === null) return 'null';
  if (valor === undefined) return 'undefined';
  const t = typeof valor;
  if (t === 'string') return valor as string;
  if (t === 'number' || t === 'boolean') return String(valor);
  if (t === 'function') return '[Function ' + ((valor as { name?: string }).name || 'anon') + ']';
  if (valor instanceof Error) {
    // El stack también se sanea: su primera línea repite `Error: <mensaje>`
    // con el mensaje crudo, y por ahí se colaba el nombre entrecomillado.
    return (
      valor.name +
      ': ' +
      sanitizarTextoLibre(valor.message) +
      (valor.stack ? '\n' + sanitizarTextoLibre(valor.stack.split('\n').slice(0, 5).join('\n')) : '')
    );
  }
  if (Array.isArray(valor)) {
    if (valor.length > 20)
      return (
        '[Array(' +
        valor.length +
        ')] ' +
        valor
          .slice(0, 20)
          .map((v) => serializar(v, depth + 1))
          .join(', ') +
        '...'
      );
    return '[' + valor.map((v) => serializar(v, depth + 1)).join(', ') + ']';
  }
  if (t === 'object') {
    const keys = Object.keys(valor).slice(0, 15);
    const partes = keys.map((k) => {
      try {
        // Datos del negocio: se redacta el valor, no la clave (así el log
        // sigue mostrando qué campo había, sin su contenido).
        if (esClaveSensible(k)) return k + ': [redactado]';
        // Mensaje de error en texto libre: se sanea (nombres entre comillas
        // e importes) pero se conserva el resto para depurar.
        if (esClaveMensaje(k) && typeof (valor as Record<string, unknown>)[k] === 'string')
          return k + ': ' + sanitizarTextoLibre((valor as Record<string, unknown>)[k] as string);
        return k + ': ' + serializar((valor as Record<string, unknown>)[k], depth + 1);
      } catch {
        return k + ': [error]';
      }
    });
    if (Object.keys(valor).length > 15) partes.push('...');
    return '{' + partes.join(', ') + '}';
  }
  return String(valor);
}

function formatearArgs(args: unknown[]) {
  return Array.from(args)
    .map((a) => serializar(a))
    .join(' ');
}

function timestamp() {
  const d = new Date();
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + '.' + p(d.getMilliseconds(), 3);
}

function fechaISO() {
  return new Date().toISOString().slice(0, 10);
}

// ============================================================
// Escritura
// ============================================================
async function escribirLineas(lineas: string[]) {
  if (!lineas.length) return;
  const texto = lineas.join('\n') + '\n';

  if (!esNativo()) {
    // Web: guardar en localStorage (limitado pero util para debug)
    try {
      const key = 'log_' + fechaISO();
      const prev = localStorage.getItem(key) || '';
      const nuevo = (prev + texto).slice(-500000); // max ~500KB por dia
      localStorage.setItem(key, nuevo);
    } catch {
      /* silencioso */
    }
    return;
  }

  // Nativo: añadir al final sin releer nada (C4: appendFile es O(1);
  // antes era read-modify-write: el coste crecía con el log del día).
  try {
    const fecha = fechaISO();
    const path = `${CARPETA}/app-${fecha}.log`;
    try {
      await Filesystem.appendFile({
        path,
        data: texto,
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
      });
    } catch {
      // No existe el archivo (o la carpeta): crear con writeFile.
      await Filesystem.writeFile({
        path,
        data: texto,
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
        recursive: true,
      });
    }
  } catch {
    // Ultimo recurso: silencioso
  }
}

async function flush() {
  if (_silencioso || !_buffer.length) return;
  _silencioso = true;
  try {
    const lineas = _buffer.slice();
    _buffer = [];
    await escribirLineas(lineas);
  } catch {
    // no hacer nada
  } finally {
    _silencioso = false;
  }
}

function agendarFlush() {
  if (_timerFlush) return;
  _timerFlush = setTimeout(() => {
    _timerFlush = null;
    flush();
  }, FLUSH_CADA_MS);
}

function agregar(nivel: string, mensaje: string) {
  if (!_activo) return;
  if (_buffer.length >= MAX_BUFFER) _buffer.shift(); // descartar el mas viejo
  _buffer.push('[' + timestamp() + '] [' + nivel + '] ' + mensaje);
  if (_buffer.length >= FLUSH_CADA_LINEAS) {
    flush();
  } else {
    agendarFlush();
  }
}

// ============================================================
// API publica
// ============================================================
export const Log = {
  async init() {
    if (_initDone) return;
    _initDone = true;
    _activo = true;

    // 1. Capturar console
    _originalConsole = {
      log: console.log,
      warn: console.warn,
      error: console.error,
      info: console.info,
    };
    console.log = (...args) => {
      _originalConsole?.log.apply(console, args);
      agregar('LOG', formatearArgs(args));
    };
    console.info = (...args) => {
      _originalConsole?.info.apply(console, args);
      agregar('INFO', formatearArgs(args));
    };
    console.warn = (...args) => {
      _originalConsole?.warn.apply(console, args);
      agregar('WARN', formatearArgs(args));
    };
    console.error = (...args) => {
      _originalConsole?.error.apply(console, args);
      agregar('ERROR', formatearArgs(args));
    };

    // 2. Capturar errores globales
    window.addEventListener('error', (e) => {
      agregar(
        'FATAL',
        (e.message || 'error') + ' @ ' + (e.filename || '?') + ':' + (e.lineno || '?') + ':' + (e.colno || '?')
      );
    });

    // 3. Capturar promesas rechazadas
    window.addEventListener('unhandledrejection', (e) => {
      const r = e.reason;
      agregar('REJECT', r && r.message ? r.message : serializar(r));
    });

    // 4. Flush al salir
    if (esNativo()) {
      // P2-A: import estático (antes dinámico aquí y en nube.ts, pero
      // main.ts y autosave.ts ya lo importan estático: el módulo estaba
      // en el grafo inicial de todos modos y el dynamic import no
      // separaba nada — warning INEFFECTIVE_DYNAMIC_IMPORT).
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) flush();
      });
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
    });
    window.addEventListener('beforeunload', () => flush());

    // 5. Encabezado
    agregar(
      'INIT',
      'Logger iniciado · plataforma=' + (esNativo() ? 'nativo' : 'web') + ' · ' + new Date().toISOString()
    );

    // 6. Rotacion silenciosa
    setTimeout(() => this.rotar().catch(() => {}), 3000);
  },

  // Evento del negocio (ej: venta guardada, error en transaccion)
  evento(tipo: string, data?: unknown) {
    agregar('EVENT', tipo + (data ? ' · ' + serializar(data) : ''));
  },

  // Log manual
  info(msg: string, data?: unknown) {
    agregar('INFO', msg + (data ? ' · ' + serializar(data) : ''));
  },
  warn(msg: string, data?: unknown) {
    agregar('WARN', msg + (data ? ' · ' + serializar(data) : ''));
  },
  error(msg: string, data?: unknown) {
    agregar('ERROR', msg + (data ? ' · ' + serializar(data) : ''));
  },

  // Forzar escritura inmediata
  async flush() {
    await flush();
  },

  // Listar archivos de log disponibles
  async listar() {
    if (!esNativo()) {
      const archivos: { name: string; size: number }[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('log_'))
          archivos.push({ name: k.replace('log_', '') + '.log', size: (localStorage.getItem(k) || '').length });
      }
      return archivos.sort((a, b) => b.name.localeCompare(a.name));
    }
    try {
      const r = await Filesystem.readdir({ path: CARPETA, directory: Directory.Documents });
      return (r.files || []).filter((f) => f.name.endsWith('.log')).sort((a, b) => b.name.localeCompare(a.name));
    } catch {
      return [];
    }
  },

  // Leer el contenido de un archivo de log
  async leer(nombre: string) {
    if (!esNativo()) {
      return localStorage.getItem('log_' + nombre.replace('.log', '')) || '';
    }
    try {
      const r = await Filesystem.readFile({
        path: `${CARPETA}/${nombre}`,
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
      });
      return typeof r.data === 'string' ? r.data : '';
    } catch {
      return '';
    }
  },

  // Borrar logs viejos
  async rotar(dias = MAX_DIAS) {
    if (!esNativo()) {
      const limite = new Date(Date.now() - dias * 86400000).toISOString().slice(0, 10);
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith('log_') && k.replace('log_', '') < limite) localStorage.removeItem(k);
      }
      return;
    }
    try {
      const r = await Filesystem.readdir({ path: CARPETA, directory: Directory.Documents });
      const limite = new Date(Date.now() - dias * 86400000).toISOString().slice(0, 10);
      for (const f of r.files || []) {
        const fechaLog = f.name.match(/app-(\d{4}-\d{2}-\d{2})\.log/)?.[1];
        if (fechaLog && fechaLog < limite) {
          try {
            await Filesystem.deleteFile({ path: `${CARPETA}/${f.name}`, directory: Directory.Documents });
          } catch {
            // Best-effort (P2-B, 4.6): es la purga del propio logger; un
            // archivo viejo que no se borra se reintenta en la próxima
            // rotación. Loguearlo aquí reentraría al logger.
          }
        }
      }
    } catch {
      // Best-effort (P2-B, 4.6): la rotación de logs viejos no puede romper
      // el arranque ni reentrar al logger.
    }
  },

  // Para probar desde la UI
  async estado() {
    const archivos = await this.listar();
    return {
      activo: _activo,
      buffer: _buffer.length,
      archivos,
      plataforma: esNativo() ? 'nativo' : 'web',
    };
  },

  // Desactivar (por si molesta)
  desactivar() {
    _activo = false;
  },
  activar() {
    _activo = true;
  },
};

export default Log;
