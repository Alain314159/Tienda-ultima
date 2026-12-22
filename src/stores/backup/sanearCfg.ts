/**
 * Saneado de la `cfg` al importar un respaldo.
 *
 * Extraído de `useBackupStore.ts` (oleada P2-D): lógica pura, sin Pinia ni
 * UI. El store sigue re-exportando `sanearCfgImportada` para que los tests
 * no cambien de import.
 */
import type { Config } from '../../types';

// --- Saneado de cfg al importar ---
// La importación NUNCA toca `pin` ni `pinActivo`: un archivo manipulado no
// puede fijar un PIN conocido ni desactivar el PIN. El resto de campos se
// valida uno a uno (tipo y rango); lo inválido se ignora con aviso y nunca
// rompe la importación de los datos.
const CFG_TEXTO: Record<string, number> = {
  nombre: 120,
  nombreTienda: 120,
  contactoDireccion: 500,
  contactoTelefonos: 200,
  contactoGrupoWa: 500,
};
const CFG_NUMERO_MIN0: Record<string, number | null> = {
  capitalInicial: null,
  umbralDiasCierre: 3650,
  umbralMermasSemana: 365,
  umbralFaltantesMes: 365,
  umbralSobrantesMes: 365,
  umbralBackupDias: 3650,
  umbralSinMovimientoDias: 3650,
  stockMinDefault: 100000,
  ultimoBackupAuto: null,
};
const CFG_BOOLEANO = [
  'busquedaGlobalActiva',
  'calcBilletesActiva',
  'turnosActivos',
  'notifActivo',
  'tutorialVisto',
  'mostrarSplash',
  'safeMode',
];
// `modoEmpleado` NO está aquí a propósito: es estado del dispositivo, no
// un ajuste que viaje en un respaldo. Si un respaldo lo trajera en true y
// el teléfono que importa no tiene PIN, cualquiera podría salir del modo
// sin ser el dueño. Al importar se ignora y el modo local no cambia.
const CFG_FECHA_ISO = [
  'periodoInicio',
  'ultimoExport',
  'ultimaNotifStock',
  'ultimaNotifArqueo',
  'ultimaNotifCriticas',
  'ultimaNotifCierre',
  'ultimaNotifRespaldo',
  'ultimaNotifBackupFail',
];
const CFG_ARREGLO_TEXTO = ['anomaliasDescartadas', 'productosAvisados'];
const CFG_ENUM: Record<string, string[]> = {
  tema: ['light', 'dark'],
  graficoVista: ['dia', 'semana', 'mes'],
  graficoProdPeriodo: ['dia', 'semana', 'mes'],
  graficoProdTipo: ['vendidos', 'margen'],
};

/**
 * Sanea la `cfg` de un respaldo: devuelve solo los campos válidos (sin
 * `pin` ni `pinActivo`, que nunca se importan) y los avisos de lo ignorado.
 */
export function sanearCfgImportada(cfg: unknown): { cfg: Partial<Config>; avisos: string[] } {
  const limpia: Partial<Config> = {};
  const avisos: string[] = [];
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
    return { cfg: limpia, avisos };
  }
  const entrada = cfg as Record<string, unknown>;
  // El PIN no se importa jamás, ni siquiera para avisar: no hay nada que
  // decidir, el PIN local se conserva siempre.
  if ('pin' in entrada || 'pinActivo' in entrada) {
    avisos.push('El PIN del respaldo se ignoró (se conserva el PIN de este teléfono)');
  }
  const fechaValida = (v: unknown): v is string => typeof v === 'string' && !isNaN(new Date(v).getTime());
  for (const [clave, valor] of Object.entries(entrada)) {
    if (clave === 'pin' || clave === 'pinActivo') continue;
    // Campo retirado (escáner de código de barras, fuera el 2026-12-22):
    // un respaldo viejo puede traerlo; se ignora en silencio, sin aviso
    // ni rotura. La lista única de campos cfg la arregla otra zona.
    if (clave === 'escanerCodigoActivo') continue;
    if (clave in CFG_TEXTO) {
      if (typeof valor === 'string' && valor.length <= CFG_TEXTO[clave]) {
        (limpia as Record<string, unknown>)[clave] = valor;
      } else avisos.push(`Ajuste "${clave}" ignorado (texto no válido)`);
    } else if (clave === 'fontScale') {
      if (typeof valor === 'number' && isFinite(valor) && valor >= 1 && valor <= 2) {
        limpia.fontScale = valor;
      } else avisos.push('Ajuste "fontScale" ignorado (debe ser entre 1 y 2)');
    } else if (clave === 'umbralDescuentoPct') {
      if (typeof valor === 'number' && isFinite(valor) && valor >= 0 && valor <= 100) {
        limpia.umbralDescuentoPct = valor;
      } else avisos.push('Ajuste "umbralDescuentoPct" ignorado (debe ser entre 0 y 100)');
    } else if (clave in CFG_NUMERO_MIN0) {
      const tope = CFG_NUMERO_MIN0[clave];
      if (typeof valor === 'number' && isFinite(valor) && valor >= 0 && (tope === null || valor <= tope)) {
        (limpia as Record<string, unknown>)[clave] = valor;
      } else avisos.push(`Ajuste "${clave}" ignorado (número no válido)`);
    } else if (CFG_BOOLEANO.includes(clave)) {
      if (typeof valor === 'boolean') {
        (limpia as Record<string, unknown>)[clave] = valor;
      } else avisos.push(`Ajuste "${clave}" ignorado (debe ser sí/no)`);
    } else if (CFG_FECHA_ISO.includes(clave)) {
      if (fechaValida(valor)) {
        (limpia as Record<string, unknown>)[clave] = valor;
      } else avisos.push(`Ajuste "${clave}" ignorado (fecha no válida)`);
    } else if (clave === 'horaArqueo') {
      if (typeof valor === 'string' && (valor === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(valor))) {
        limpia.horaArqueo = valor;
      } else avisos.push('Ajuste "horaArqueo" ignorado (debe ser HH:MM)');
    } else if (CFG_ARREGLO_TEXTO.includes(clave)) {
      if (Array.isArray(valor) && valor.every((x) => typeof x === 'string')) {
        (limpia as Record<string, unknown>)[clave] = valor;
      } else avisos.push(`Ajuste "${clave}" ignorado (debe ser una lista de textos)`);
    } else if (clave in CFG_ENUM) {
      if (typeof valor === 'string' && CFG_ENUM[clave].includes(valor)) {
        (limpia as Record<string, unknown>)[clave] = valor;
      } else avisos.push(`Ajuste "${clave}" ignorado (valor no válido)`);
    } else {
      avisos.push(`Ajuste "${clave}" ignorado (desconocido)`);
    }
  }
  return { cfg: limpia, avisos };
}
