/**
 * Frente 29 (crítica): la pausa de sync tras restaurar un respaldo no
 * se puede saltar. Antes la guarda vivía solo en la sync de fondo:
 * abrir el panel (vuelta al montar / volver a primer plano / botón
 * manual / login) llamaba a sincronizarAhora sin comprobar la pausa y
 * la nube espejo se mezclaba o se borraba con lo restaurado.
 *
 * La guarda vive ahora dentro de sincronizarAhora, la única puerta:
 * con la pausa activa ninguna vuelta de ningún origen toca la nube,
 * el estado dice «en-pausa» y reanudar es la única salida.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { useNubeStore } from '../src/stores/useNubeStore';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn() }));
import { toastMsg } from '../src/utils/toast';

function clienteFalsoNube() {
  return {
    empujar: vi.fn(async () => 1),
    tirar: vi.fn(async () => []),
  };
}

beforeEach(async () => {
  setActivePinia(createPinia());
  await Promise.all([db.config.clear(), db.productos.clear(), db.cambios.clear(), db.syncMeta.clear()]);
  toastMsg.mockClear();
});

afterEach(() => {
  useNubeStore().detenerSyncFondo();
});

describe('guarda de pausa tras restaurar (frente 29)', () => {
  it('con la pausa activa, ninguna vuelta (panel, manual, fondo) toca la nube', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await db.productos.put({ id: 'p1', nombre: 'Restaurado' });
    await nube.pausarSyncFondo();
    const cliente = clienteFalsoNube();

    // Lo que hace abrir el panel: vuelta de fondo al montar, vuelta al
    // volver a primer plano y el botón «Sincronizar ahora».
    expect(await nube.sincronizarAhora({ origen: 'fondo', cliente })).toBe(false);
    expect(await nube.sincronizarAhora({ origen: 'manual', cliente })).toBe(false);

    expect(cliente.empujar).not.toHaveBeenCalled();
    expect(cliente.tirar).not.toHaveBeenCalled();
    // La pausa no es un error de conexión: no pinta error ni toast.
    expect(nube.ultimoError).toBeFalsy();
    expect(toastMsg).not.toHaveBeenCalled();
    expect(nube.estado).toBe('en-pausa');
  });

  it('la pausa persistida se respeta tras recargar el estado (apagón)', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await nube.pausarSyncFondo();

    // Store nuevo, como tras reiniciar la app: la pausa viene de Dexie.
    setActivePinia(createPinia());
    const nube2 = useNubeStore();
    nube2.setSesion('dueño@example.com');
    await nube2.cargarUltimaSync();
    expect(nube2.syncPausada).toBe(true);
    expect(nube2.estado).toBe('en-pausa');

    const cliente = clienteFalsoNube();
    expect(await nube2.sincronizarAhora({ origen: 'manual', cliente })).toBe(false);
    expect(cliente.empujar).not.toHaveBeenCalled();
    expect(cliente.tirar).not.toHaveBeenCalled();
  });

  it('reanudar es la única salida: tras reanudar la vuelta sí corre', async () => {
    const nube = useNubeStore();
    nube.setSesion('dueño@example.com');
    await db.productos.put({ id: 'p1', nombre: 'Restaurado' });
    await nube.pausarSyncFondo();
    const cliente = clienteFalsoNube();
    expect(await nube.sincronizarAhora({ origen: 'manual', cliente })).toBe(false);
    expect(cliente.empujar).not.toHaveBeenCalled();

    await nube.reanudarSyncFondo();
    expect(nube.syncPausada).toBe(false);
    expect(await nube.sincronizarAhora({ origen: 'manual', cliente })).toBe(true);
    expect(cliente.empujar).toHaveBeenCalled();
  });
});
