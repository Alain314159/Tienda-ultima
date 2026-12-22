/**
 * Saneado de la `cfg` al importar un respaldo.
 *
 * Extraído de `useBackupStore.ts` (oleada P2-D): lógica pura, sin Pinia ni
 * UI. El store sigue re-exportando `sanearCfgImportada` para que los tests
 * no cambien de import.
 *
 * La lista de campos, su tipo y qué puede importarse vive en
 * `src/configCampos.ts` (lista única): aquí solo se aplica.
 */
import type { Config } from '../../types';
import { CAMPO_CFG_POR_CLAVE, type DefinicionCampoCfg } from '../../configCampos';

/** ¿El valor cumple el tipo y rango de su definición? */
function valorValido(campo: DefinicionCampoCfg, valor: unknown): boolean {
  switch (campo.tipo) {
    case 'texto':
      return typeof valor === 'string' && (campo.maxTexto === undefined || valor.length <= campo.maxTexto);
    case 'numero':
      return (
        typeof valor === 'number' &&
        isFinite(valor) &&
        (campo.minNumero === undefined || valor >= campo.minNumero) &&
        (campo.maxNumero === undefined || valor <= campo.maxNumero)
      );
    case 'booleano':
      return typeof valor === 'boolean';
    case 'fecha':
      return typeof valor === 'string' && !isNaN(new Date(valor).getTime());
    case 'hora':
      return typeof valor === 'string' && (valor === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(valor));
    case 'arregloTexto':
      return Array.isArray(valor) && valor.every((x) => typeof x === 'string');
    case 'enum':
      return typeof valor === 'string' && (campo.valores?.includes(valor) ?? false);
  }
}

/** Aviso de campo ignorado, según su tipo (textos históricos). */
function avisoInvalido(campo: DefinicionCampoCfg): string {
  if (campo.mensajeInvalido) return campo.mensajeInvalido;
  const detalle =
    campo.tipo === 'texto'
      ? 'texto no válido'
      : campo.tipo === 'numero'
        ? 'número no válido'
        : campo.tipo === 'booleano'
          ? 'debe ser sí/no'
          : campo.tipo === 'fecha'
            ? 'fecha no válida'
            : campo.tipo === 'hora'
              ? 'debe ser HH:MM'
              : campo.tipo === 'arregloTexto'
                ? 'debe ser una lista de textos'
                : 'valor no válido';
  return `Ajuste "${campo.clave}" ignorado (${detalle})`;
}

/**
 * Sanea la `cfg` de un respaldo: devuelve solo los campos válidos (sin
 * `pin` ni `pinActivo`, que nunca se importan) y los avisos de lo ignorado.
 * La importación NUNCA toca el PIN: un archivo manipulado no puede fijar
 * un PIN conocido ni desactivar el PIN. Lo inválido se ignora con aviso y
 * nunca rompe la importación de los datos.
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
  for (const [clave, valor] of Object.entries(entrada)) {
    if (clave === 'pin' || clave === 'pinActivo') continue;
    // Campo retirado (escáner de código de barras, fuera el 2026-12-22,
    // ADR-0017): un respaldo viejo puede traerlo; se ignora en silencio,
    // sin aviso ni rotura.
    if (clave === 'escanerCodigoActivo') continue;
    const campo = CAMPO_CFG_POR_CLAVE.get(clave);
    // Desconocido o no importable (p. ej. `modoEmpleado`, estado del
    // dispositivo): se ignora con aviso, como antes.
    if (!campo || campo.importable === false) {
      avisos.push(`Ajuste "${clave}" ignorado (desconocido)`);
    } else if (valorValido(campo, valor)) {
      (limpia as Record<string, unknown>)[clave] = valor;
    } else {
      avisos.push(avisoInvalido(campo));
    }
  }
  return { cfg: limpia, avisos };
}
