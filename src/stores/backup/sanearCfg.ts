/**
 * Saneado de la `cfg` (importada y guardada).
 *
 * La lista de campos vive en `src/configCampos.ts` y el parseo campo a
 * campo en el núcleo de frontera `src/schemas/frontera.ts`
 * (`parsearCfg`, zod/mini): aquí solo quedan los nombres históricos
 * que consumen el store y los tests.
 *
 * - Importada: nunca PIN ni campos no importables; lo desconocido se
 *   ignora con aviso; lo inválido se ignora con aviso y nunca rompe la
 *   importación de los datos.
 * - Guardada (arranque): lo conocido inválido cae al defecto y lo
 *   desconocido seguro se preserva (cfg escrita por una versión más
 *   nueva tras bajar de OTA/APK no se mutila). Antes el arranque hacía
 *   `Object.assign` sin sanear y una cfg corrupta contaminaba la app.
 */
import type { Config } from '../../types';
import { parsearCfg } from '../../schemas/frontera';

export function sanearCfgImportada(cfg: unknown): { cfg: Partial<Config>; avisos: string[] } {
  return parsearCfg(cfg, 'importada');
}

export function sanearCfgGuardada(cfg: unknown): { cfg: Partial<Config>; avisos: string[] } {
  return parsearCfg(cfg, 'guardada');
}
