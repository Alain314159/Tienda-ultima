/**
 * Tests del state/nonce del regreso de Google (1.6) y del flujo PKCE (SEG-E1).
 *
 * Sin flujo iniciado no se acepta ningún regreso; el state es de un solo uso
 * y caduca a los 10 minutos; si la URL trae un state distinto al guardado,
 * se rechaza. El regreso trae `?code=` (PKCE) o tokens en URL (fallback
 * explícito para el flujo implícito); en ambos casos se exige el state.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';

import {
  iniciarFlujoAuth,
  estadoAuthPendiente,
  limpiarEstadoAuth,
  leerTokens,
  leerCodigoAuth,
  verificarRegresoGoogle,
} from '../src/sync/nube';

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

describe('state/nonce del flujo de Google', () => {
  it('sin flujo iniciado no hay nada pendiente', () => {
    expect(estadoAuthPendiente()).toBe(null);
  });

  it('iniciarFlujoAuth genera un state aleatorio y lo guarda', () => {
    const s1 = iniciarFlujoAuth();
    const s2 = iniciarFlujoAuth();
    expect(s1).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(s1).not.toBe(s2);
    expect(estadoAuthPendiente()?.state).toBe(s2);
  });

  it('limpiarEstadoAuth borra el flujo (un solo uso)', () => {
    iniciarFlujoAuth();
    expect(estadoAuthPendiente()).not.toBe(null);
    limpiarEstadoAuth();
    expect(estadoAuthPendiente()).toBe(null);
  });

  it('el state caduca a los 10 minutos', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-27T12:00:00'));
    iniciarFlujoAuth();
    expect(estadoAuthPendiente()).not.toBe(null);
    vi.setSystemTime(new Date('2026-11-27T12:09:59'));
    expect(estadoAuthPendiente()).not.toBe(null);
    vi.setSystemTime(new Date('2026-11-27T12:10:01'));
    expect(estadoAuthPendiente()).toBe(null);
    vi.useRealTimers();
  });
});

describe('verificarRegresoGoogle (fail-closed, P1-B)', () => {
  const urlCon = (state) =>
    'tiendapro://auth#access_token=AAA&refresh_token=BBB' + (state === undefined ? '' : '&state=' + state);

  it('sin flujo iniciado rechaza aunque la URL traiga tokens', () => {
    expect(verificarRegresoGoogle(urlCon('cualquiera'))).toEqual({ ok: false, motivo: 'sin-flujo' });
  });

  it('con flujo iniciado pero sin state en la URL rechaza (fail-closed)', () => {
    iniciarFlujoAuth();
    expect(verificarRegresoGoogle(urlCon(undefined))).toEqual({ ok: false, motivo: 'state-ausente' });
    // El state se consume al rechazar: un reintento ya no tiene flujo.
    expect(estadoAuthPendiente()).toBe(null);
  });

  it('con state distinto rechaza y consume el flujo', () => {
    iniciarFlujoAuth();
    expect(verificarRegresoGoogle(urlCon('otro-state'))).toEqual({ ok: false, motivo: 'state-distinto' });
    expect(estadoAuthPendiente()).toBe(null);
  });

  it('con el state guardado acepta los tokens y consume el flujo (un solo uso)', () => {
    const state = iniciarFlujoAuth();
    const r = verificarRegresoGoogle(urlCon(state));
    expect(r.ok).toBe(true);
    expect(r.modo).toBe('tokens');
    expect(r.tokens).toEqual({ access_token: 'AAA', refresh_token: 'BBB' });
    expect(estadoAuthPendiente()).toBe(null);
    // Segundo uso del mismo regreso: ya no hay flujo.
    expect(verificarRegresoGoogle(urlCon(state))).toEqual({ ok: false, motivo: 'sin-flujo' });
  });

  it('sin tokens no consume el flujo (apertura espuria)', () => {
    iniciarFlujoAuth();
    expect(verificarRegresoGoogle('tiendapro://auth')).toEqual({ ok: false, motivo: 'sin-tokens' });
    expect(estadoAuthPendiente()).not.toBe(null);
  });
});

describe('leerTokens', () => {
  it('lee access_token, refresh_token y state del fragmento', () => {
    const t = leerTokens('tiendapro://auth#access_token=AAA&refresh_token=BBB&state=xyz');
    expect(t).toEqual({ access_token: 'AAA', refresh_token: 'BBB', state: 'xyz' });
  });

  it('lee los tokens de la query si no hay fragmento', () => {
    const t = leerTokens('tiendapro://auth?access_token=AAA&refresh_token=BBB');
    expect(t?.access_token).toBe('AAA');
    expect(t?.refresh_token).toBe('BBB');
  });

  it('sin los dos tokens devuelve null', () => {
    expect(leerTokens('tiendapro://auth#access_token=AAA')).toBe(null);
    expect(leerTokens('tiendapro://auth')).toBe(null);
  });
});

describe('verificarRegresoGoogle con código PKCE (SEG-E1)', () => {
  const urlCodigo = (state) => 'tiendapro://auth?code=CODIGO123' + (state === undefined ? '' : '&state=' + state);

  it('sin flujo iniciado rechaza aunque la URL traiga código', () => {
    expect(verificarRegresoGoogle(urlCodigo('cualquiera'))).toEqual({ ok: false, motivo: 'sin-flujo' });
  });

  it('con flujo iniciado pero sin state en la URL rechaza (fail-closed)', () => {
    iniciarFlujoAuth();
    expect(verificarRegresoGoogle(urlCodigo(undefined))).toEqual({ ok: false, motivo: 'state-ausente' });
    expect(estadoAuthPendiente()).toBe(null);
  });

  it('con state distinto rechaza y consume el flujo', () => {
    iniciarFlujoAuth();
    expect(verificarRegresoGoogle(urlCodigo('otro-state'))).toEqual({ ok: false, motivo: 'state-distinto' });
    expect(estadoAuthPendiente()).toBe(null);
  });

  it('con el state guardado acepta el código y consume el flujo (un solo uso)', () => {
    const state = iniciarFlujoAuth();
    const r = verificarRegresoGoogle(urlCodigo(state));
    expect(r.ok).toBe(true);
    expect(r.modo).toBe('pkce');
    expect(r.code).toBe('CODIGO123');
    expect(estadoAuthPendiente()).toBe(null);
    expect(verificarRegresoGoogle(urlCodigo(state))).toEqual({ ok: false, motivo: 'sin-flujo' });
  });

  it('el código tiene prioridad si la URL trae código y tokens', () => {
    const state = iniciarFlujoAuth();
    const r = verificarRegresoGoogle(
      `tiendapro://auth?code=CODIGO123&state=${state}#access_token=AAA&refresh_token=BBB`
    );
    expect(r.ok).toBe(true);
    expect(r.modo).toBe('pkce');
    expect(r.code).toBe('CODIGO123');
  });
});

describe('leerCodigoAuth', () => {
  it('lee code y state de la query', () => {
    expect(leerCodigoAuth('tiendapro://auth?code=XYZ&state=abc')).toEqual({ code: 'XYZ', state: 'abc' });
  });

  it('lee el state del fragmento si no está en la query', () => {
    expect(leerCodigoAuth('tiendapro://auth?code=XYZ#state=abc')).toEqual({ code: 'XYZ', state: 'abc' });
  });

  it('sin code devuelve null', () => {
    expect(leerCodigoAuth('tiendapro://auth?state=abc')).toBe(null);
    expect(leerCodigoAuth('tiendapro://auth')).toBe(null);
  });
});
