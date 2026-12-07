/**
 * Conectividad real para la interfaz (lote C1, hallazgo H1).
 * Rama web: el servicio usa `useOnline` de VueUse.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { nextTick } from 'vue';
import {
  online,
  tipoConexion,
  iniciarConectividad,
  detenerConectividad,
  cuandoOnline,
} from '../src/services/conectividad';

function dispararEvento(tipo) {
  window.dispatchEvent(new Event(tipo));
}

describe('conectividad (web)', () => {
  beforeEach(async () => {
    detenerConectividad();
    await iniciarConectividad();
    // Estado limpio: en línea (happy-dom: navigator.onLine true).
    dispararEvento('online');
    await nextTick();
  });

  it('arranca en línea en web', () => {
    expect(online.value).toBe(true);
  });

  it('tipoConexion es unknown en web (el navegador no expone el tipo)', () => {
    expect(tipoConexion.value).toBe('unknown');
  });

  it('offline pone online en false y tipoConexion en none', async () => {
    dispararEvento('offline');
    await nextTick();
    expect(online.value).toBe(false);
    expect(tipoConexion.value).toBe('none');
  });

  it('online tras offline vuelve a true', async () => {
    dispararEvento('offline');
    await nextTick();
    expect(online.value).toBe(false);
    dispararEvento('online');
    await nextTick();
    expect(online.value).toBe(true);
    expect(tipoConexion.value).toBe('unknown');
  });

  it('cuandoOnline resuelve de inmediato si ya hay conexión', async () => {
    await expect(cuandoOnline(100)).resolves.toBeUndefined();
  });

  it('cuandoOnline espera y resuelve cuando vuelve la conexión', async () => {
    dispararEvento('offline');
    await nextTick();
    const promesa = cuandoOnline(2000);
    await nextTick();
    dispararEvento('online');
    await expect(promesa).resolves.toBeUndefined();
    expect(online.value).toBe(true);
  });

  it('cuandoOnline rechaza si expira el tope', async () => {
    dispararEvento('offline');
    await nextTick();
    await expect(cuandoOnline(50)).rejects.toThrow('conectividad-timeout');
  });
});
