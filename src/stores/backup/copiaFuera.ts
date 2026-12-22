/**
 * Copia fuera del teléfono vs copia en este teléfono (zona RESPALDO-UI,
 * hallazgos Z4-02/Z4-03/Z4-09/Z4-10 del análisis 2026-12-20).
 *
 * Dos conceptos, y solo dos, en toda la UI y en los avisos:
 *
 * - «Copia en este teléfono»: el respaldo automático (snapshot
 *   `backupAuto` en IndexedDB y carpeta `Documents/backups/`). Protege
 *   de un error de datos, NO de perder, romper o que roben el teléfono.
 *   Nunca se anuncia como «respaldo» a secas ni apaga el recordatorio.
 * - «Copia fuera»: lo único que salva si el teléfono desaparece. Hoy
 *   cuenta exactamente una de estas dos cosas:
 *     1. una sincronización correcta reciente con la nube
 *        (`db.config` clave `ultimaSyncNube`, la escribe el motor), o
 *     2. un export cuyo compartir se completó sin cancelar
 *        (`cfg.ultimoExportCompartido`, lo escribe esta zona).
 *   Un export que solo quedó guardado en `Documents/` o descargado en
 *   el mismo teléfono NO es copia fuera: sigue en el teléfono.
 *
 * CONTRATO CON LA ZONA MOTOR (autosave/sync): esta zona no toca el
 * motor. Lee dos marcas que ya existen (`ultimaSyncNube` en db.config y
 * la cuarentena en `syncMeta` clave `nube_cuarentena`) y escribe una
 * marca propia en cfg (`ultimoExportCompartido`,
 * `ultimaComprobacionRespaldo`). Si el motor expone algún día un gancho
 * de «copia fuera» o metadatos por archivo de la carpeta (tipo de clave
 * sin leer el sobre entero), esta zona lo consume y borra la lectura
 * directa; mientras tanto la lectura es solo de lectura y no duplica
 * lógica de autosave ni de sync.
 */
import { db } from '../../db';
import { derivarClave, desdeBase64 } from '../../services/backup';
import type { Respaldo } from '../../types';
import { validarEsquema } from './validarEsquema';

/**
 * Nombre de archivo de un export, con fecha Y hora local (con segundos:
 * exportar dos veces seguidas no pisa la copia anterior, que era el
 * fallo de llevar solo el día). Ej.: `respaldo-cifrado-2026-12-22-153045.json`.
 */
export function nombreArchivoExport(prefijo: string, fecha: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const dia = `${fecha.getFullYear()}-${p(fecha.getMonth() + 1)}-${p(fecha.getDate())}`;
  const hora = `${p(fecha.getHours())}${p(fecha.getMinutes())}${p(fecha.getSeconds())}`;
  return `${prefijo}-${dia}-${hora}.json`;
}

export interface CopiaFuera {
  /** Fecha ISO de la copia fuera más reciente, o null si nunca hubo. */
  fecha: string | null;
  /** Por qué vía fue: sync con la nube o export compartido. */
  via: 'nube' | 'export-compartido' | null;
}

function msValido(f: string | null | undefined): number {
  if (!f) return NaN;
  const t = new Date(f).getTime();
  return isNaN(t) ? NaN : t;
}

/**
 * La copia fuera más reciente entre la última sync correcta y el último
 * export compartido. La copia automática local y el export solo
 * guardado en el teléfono NO entran aquí a propósito.
 */
export function ultimaCopiaFuera(entrada: {
  ultimaSyncNube?: string | null;
  ultimoExportCompartido?: string | null;
}): CopiaFuera {
  const sync = msValido(entrada.ultimaSyncNube);
  const exp = msValido(entrada.ultimoExportCompartido);
  if (isNaN(sync) && isNaN(exp)) return { fecha: null, via: null };
  if (!isNaN(exp) && (isNaN(sync) || exp >= sync)) {
    return { fecha: entrada.ultimoExportCompartido as string, via: 'export-compartido' };
  }
  return { fecha: entrada.ultimaSyncNube as string, via: 'nube' };
}

/**
 * ¿Toca recordar que no hay copia fuera reciente? Solo la apaga una
 * copia fuera (sync reciente o export compartido) dentro del umbral.
 * La copia en este teléfono, por reciente que sea, no la apaga: ese era
 * el fallo Z4-02 (el aviso no saltaba nunca porque el respaldo
 * automático local corre cada 2 h).
 */
export function debeRecordarCopiaFuera(entrada: {
  ahora: Date;
  umbralDias: number;
  ultimaSyncNube?: string | null;
  ultimoExportCompartido?: string | null;
}): { recordar: boolean; diasSinCopiaFuera: number } {
  const { fecha } = ultimaCopiaFuera(entrada);
  const t = msValido(fecha);
  const dias = isNaN(t) ? Infinity : Math.floor((entrada.ahora.getTime() - t) / 86400000);
  return { recordar: dias > entrada.umbralDias, diasSinCopiaFuera: dias };
}

/** Sobre de export cifrado con contraseña (formato v2 de `exportarCifrado`). */
export interface SobreExportCifrado {
  version: number;
  cifrado: true;
  kdf: { algo: string; iter: number; tipo?: string };
  salt: string;
  iv: string;
  data: string;
}

/**
 * Verifica en memoria un sobre recién generado ANTES de entregarlo:
 * lo descifra con la contraseña tecleada, parsea el JSON y valida el
 * esquema completo. Si algo falla, lanza y el export no se entrega ni
 * se registra como válido: nunca se entrega un respaldo que no abre
 * (Z4-03). Devuelve los datos descifrados para que quien llama pueda
 * comparar conteos con lo que se quiso exportar.
 */
export async function verificarSobreExport(sobre: SobreExportCifrado, contrasena: string): Promise<Respaldo> {
  const salt = desdeBase64(sobre.salt);
  const iv = desdeBase64(sobre.iv);
  const cipher = desdeBase64(sobre.data);
  const key = await derivarClave(contrasena, salt, sobre.kdf.iter);
  let json: ArrayBuffer;
  try {
    json = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  } catch {
    throw new Error('El respaldo generado no se pudo verificar (no descifra con la contraseña). No se entregó nada.');
  }
  const datos = JSON.parse(new TextDecoder().decode(json)) as Respaldo;
  const val = validarEsquema(datos);
  if (!val.ok) {
    throw new Error(
      'El respaldo generado no pasó la verificación: ' + val.errores.join('; ') + '. No se entregó nada.'
    );
  }
  return datos;
}

/** Conteos legibles de un respaldo, para «Comprobar un respaldo» y la vista previa. */
export interface ResumenRespaldo {
  fechaArchivo: string | null;
  tiendaArchivo: string;
  conteos: { clave: string; etiqueta: string; cantidad: number }[];
  total: number;
}

const TABLAS_RESUMEN: { clave: string; etiqueta: string }[] = [
  { clave: 'productos', etiqueta: 'Productos' },
  { clave: 'lotes', etiqueta: 'Lotes' },
  { clave: 'ventas', etiqueta: 'Ventas' },
  { clave: 'compras', etiqueta: 'Compras' },
  { clave: 'gastos', etiqueta: 'Gastos' },
  { clave: 'fiados', etiqueta: 'Fiados' },
  { clave: 'clientes', etiqueta: 'Clientes' },
  { clave: 'arqueos', etiqueta: 'Arqueos' },
  { clave: 'cierres', etiqueta: 'Cierres' },
  { clave: 'socios', etiqueta: 'Socios' },
];

/** Resume qué trae un respaldo sin tocar ningún dato de la app. */
export function resumirRespaldo(d: Respaldo): ResumenRespaldo {
  const registro = d as unknown as Record<string, unknown>;
  const conteos = TABLAS_RESUMEN.map(({ clave, etiqueta }) => ({
    clave,
    etiqueta,
    cantidad: Array.isArray(registro[clave]) ? (registro[clave] as unknown[]).length : 0,
  }));
  return {
    fechaArchivo: d.fecha || null,
    tiendaArchivo: (d.cfg && d.cfg.nombre) || '(sin nombre)',
    conteos,
    total: conteos.reduce((s, c) => s + c.cantidad, 0),
  };
}

/**
 * Etiqueta honesta de una copia automática de la carpeta (Z4-09): todas
 * son «copia en este teléfono»; lo que cambia es con qué se abren. Un
 * sobre de clave de dispositivo muere con la instalación; uno de PIN se
 * abre con ese PIN en cualquier teléfono. Sin sobre legible (respaldo
 * viejo en claro o no leído todavía) se dice lo que se sabe, no más.
 */
export function etiquetaCopiaEnTelefono(sobre: unknown): string {
  const tipo = (sobre as { kdf?: { tipo?: string } } | null)?.kdf?.tipo;
  if (tipo === 'pin') return 'Copia en este teléfono · se abre con tu PIN';
  if (tipo === 'dispositivo') return 'Copia en este teléfono · solo se abre en este teléfono';
  if ((sobre as { cifrado?: boolean } | null)?.cifrado === true) return 'Copia en este teléfono · cifrada';
  if (sobre) return 'Copia en este teléfono · sin cifrar (respaldo viejo)';
  return 'Copia en este teléfono';
}

/**
 * Filas que necesitan revisión y hoy solo se ven abriendo el panel de
 * sync (Z4-10): filas en cuarentena (rechazadas por el servidor, sin
 * subir) y descartes sin revisar (versiones que perdieron un conflicto
 * y esperan decisión; desaparecen al restaurarlas o al purgarse).
 *
 * Lectura mínima del estado existente, sin tocar el motor: la
 * cuarentena vive en `syncMeta` clave `nube_cuarentena` (objeto
 * tabla+id → entrada) y los descartes en la tabla `descartes`. Los
 * descartes de motivo `rechazado-servidor` son el rastro de las mismas
 * filas en cuarentena: no se cuentan dos veces.
 */
export interface PendientesRevision {
  enCuarentena: number;
  descartesSinRevisar: number;
  total: number;
}

export async function contarPendientesRevision(): Promise<PendientesRevision> {
  let enCuarentena = 0;
  try {
    const rec = await db.syncMeta.get('nube_cuarentena');
    const v = rec?.value;
    if (v && typeof v === 'object' && !Array.isArray(v)) enCuarentena = Object.keys(v).length;
  } catch {
    /* sin syncMeta legible: el badge no debe tumbar la cabecera */
  }
  let descartesSinRevisar = 0;
  try {
    descartesSinRevisar = await db.descartes.filter((d) => d.motivo !== 'rechazado-servidor').count();
  } catch {
    /* igual: best-effort */
  }
  return { enCuarentena, descartesSinRevisar, total: enCuarentena + descartesSinRevisar };
}
