/**
 * Ayudas de la UI de respaldo (zona RESPALDO-UI, Z4-03/Z4-09): nombre de
 * archivo con hora, verificación del sobre antes de entregarlo, resumen
 * para «Comprobar un respaldo» y etiqueta honesta de las copias locales.
 *
 * La «copia fuera» y el badge de pendientes NO viven aquí: una sola vía,
 * la del motor — `src/services/copiaFuera.ts` (estado y gancho
 * `registrarExportCompartido`, vía `useBackupStore.estadoCopiaFuera`) y
 * `useNubeStore.pendientesRevision.totalParaBadge`. Esta zona solo los
 * consume; no duplica el conteo ni la marca.
 */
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
export type TipoSobreCopia = 'pin' | 'dispositivo' | 'cifrada' | 'sin-cifrar' | 'desconocida';

/**
 * Con qué se abre una copia de este teléfono. Solo `pin` y `sin-cifrar`
 * son portables (abren en otro teléfono); `dispositivo` muere con la
 * instalación y compartirla fuera no crea una copia que salve.
 */
export function tipoSobreCopia(sobre: unknown): TipoSobreCopia {
  const tipo = (sobre as { kdf?: { tipo?: string } } | null)?.kdf?.tipo;
  if (tipo === 'pin') return 'pin';
  if (tipo === 'dispositivo') return 'dispositivo';
  if ((sobre as { cifrado?: boolean } | null)?.cifrado === true) return 'cifrada';
  if (sobre) return 'sin-cifrar';
  return 'desconocida';
}

export function etiquetaCopiaEnTelefono(sobre: unknown): string {
  const tipo = tipoSobreCopia(sobre);
  if (tipo === 'pin') return 'Copia en este teléfono · se abre con tu PIN';
  if (tipo === 'dispositivo') return 'Copia en este teléfono · solo se abre en este teléfono';
  if (tipo === 'cifrada') return 'Copia en este teléfono · cifrada';
  if (tipo === 'sin-cifrar') return 'Copia en este teléfono · sin cifrar (respaldo viejo)';
  return 'Copia en este teléfono';
}
