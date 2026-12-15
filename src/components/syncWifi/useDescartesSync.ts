/**
 * Descartes de sync WiFi (C-M3, lote r16).
 *
 * Parte del viejo `SyncWifi.vue`: la carga paginada de los descartes
 * que se pueden restaurar tras una sincronización (W-P1). El padre
 * conserva la máquina de fases y el enlace WebRTC; este composable
 * solo posee los datos de descartes y su paginación.
 */
import { ref } from 'vue';
import { listarDescartesPagina } from '../../sync/descartes';
import type { Descarte } from '../../sync/tipos';

export function useDescartesSync() {
  const descartes = ref<Descarte[]>([]);
  /** Paginación de descartes (W-P1): cursor del último ítem cargado. */
  const hayMasDescartes = ref(false);
  const invalidosDescartes = ref(0);
  const rechazadosServidorDescartes = ref(0);
  const fusionadosDescartes = ref(0);
  let ultimoIdDescartes: number | null = null;

  /** Lee los descartes que se pueden restaurar, paginados (W-P1). */
  async function cargarDescartes(): Promise<void> {
    // Las filas remotas inválidas van a `descartes` con motivo
    // 'remoto-invalido', pero no se ofrecen para restaurar: son datos
    // que nunca debieron aplicarse. El filtro vive en listarDescartesPagina.
    ultimoIdDescartes = null;
    const pagina = await listarDescartesPagina();
    descartes.value = pagina.items;
    hayMasDescartes.value = pagina.hayMas;
    invalidosDescartes.value = pagina.invalidos;
    rechazadosServidorDescartes.value = pagina.rechazadosServidor;
    fusionadosDescartes.value = pagina.fusionados;
    ultimoIdDescartes = pagina.ultimoId;
  }

  /** Carga la siguiente página de descartes (botón «Mostrar más»). */
  async function cargarMasDescartes(): Promise<void> {
    if (!hayMasDescartes.value) return;
    const pagina = await listarDescartesPagina({ ultimoId: ultimoIdDescartes });
    descartes.value = [...descartes.value, ...pagina.items];
    hayMasDescartes.value = pagina.hayMas;
    invalidosDescartes.value = pagina.invalidos;
    rechazadosServidorDescartes.value = pagina.rechazadosServidor;
    fusionadosDescartes.value = pagina.fusionados;
    ultimoIdDescartes = pagina.ultimoId;
  }

  return {
    descartes,
    hayMasDescartes,
    invalidosDescartes,
    rechazadosServidorDescartes,
    fusionadosDescartes,
    cargarDescartes,
    cargarMasDescartes,
  };
}
