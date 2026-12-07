/**
 * Integración PKCE con supabase-js real + servidor Auth simulado (msw).
 *
 * No se mockea `exchangeCodeForSession`: se crea un cliente real de
 * Supabase JS con `flowType: 'pkce'` (las mismas opciones que usa la app
 * en `src/sync/nube.ts`) contra un Auth simulado con msw, y se comprueba
 * el flujo completo: `signInWithOAuth` genera el `code_challenge`,
 * `exchangeCodeForSession(codigo)` envía el `code_verifier` y guarda la
 * sesión. Así se prueba que la librería hace PKCE de verdad en este
 * entorno, no solo que nuestro código llama a un mock.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createClient } from '@supabase/supabase-js';

const URL_FAKE = 'http://localhost:4999';
const CLAVE_FAKE = 'sb_publishable_falso-para-tests';
const USUARIO = {
  id: 'usuario-1',
  email: 'alain@ejemplo.cu',
  app_metadata: {},
  user_metadata: {},
  aud: 'authenticated',
  created_at: '2026-12-06T00:00:00.000Z',
};

/** Cuerpo del último intercambio PKCE recibido (para afirmar que llevó verifier). */
let ultimoIntercambio = null;

const servidor = setupServer(
  http.post(`${URL_FAKE}/auth/v1/token`, async ({ request }) => {
    const url = new URL(request.url);
    const cuerpo = await request.json();
    ultimoIntercambio = { grant_type: url.searchParams.get('grant_type'), ...cuerpo };
    if (url.searchParams.get('grant_type') !== 'pkce') {
      return HttpResponse.json(
        { error: 'invalid_grant', error_description: 'se esperaba grant_type=pkce' },
        { status: 400 }
      );
    }
    if (typeof cuerpo.code_verifier !== 'string' || cuerpo.code_verifier.length < 10) {
      return HttpResponse.json({ error: 'invalid_grant', error_description: 'falta code_verifier' }, { status: 400 });
    }
    return HttpResponse.json({
      access_token: 'ACC-PKCE',
      token_type: 'bearer',
      expires_in: 3600,
      refresh_token: 'REF-PKCE',
      user: USUARIO,
    });
  }),
  http.get(`${URL_FAKE}/auth/v1/user`, () => HttpResponse.json({ user: USUARIO }))
);

beforeAll(() => servidor.listen({ onUnhandledRequest: 'error' }));
afterAll(() => servidor.close());
afterEach(() => servidor.resetHandlers());

beforeEach(() => {
  localStorage.clear();
  ultimoIntercambio = null;
});

describe('PKCE con supabase-js real (SEG-E1)', () => {
  it('signInWithOAuth genera code_challenge y exchangeCodeForSession guarda la sesión', async () => {
    const cliente = createClient(URL_FAKE, CLAVE_FAKE, {
      auth: {
        detectSessionInUrl: false,
        storageKey: 'tp-nube-sesion-test',
        persistSession: true,
        autoRefreshToken: true,
        flowType: 'pkce',
      },
    });

    const { data: datosAuth, error: errorAuth } = await cliente.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: 'tiendapro://auth', skipBrowserRedirect: true },
    });
    expect(errorAuth).toBe(null);
    // PKCE: la URL de autorización lleva el challenge (S256), no tokens.
    expect(datosAuth.url).toContain('code_challenge=');
    expect(datosAuth.url).toContain('code_challenge_method=s256');
    expect(datosAuth.url).not.toContain('access_token');

    const { data, error } = await cliente.auth.exchangeCodeForSession('codigo-de-google');
    expect(error).toBe(null);
    expect(data.session?.access_token).toBe('ACC-PKCE');
    expect(data.session?.user?.email).toBe('alain@ejemplo.cu');

    // El intercambio envió el code_verifier (PKCE de verdad, no implícito).
    expect(ultimoIntercambio?.grant_type).toBe('pkce');
    expect(ultimoIntercambio?.auth_code).toBe('codigo-de-google');
    expect(typeof ultimoIntercambio?.code_verifier).toBe('string');

    // La sesión quedó persistida con la clave de la app.
    const guardada = JSON.parse(localStorage.getItem('tp-nube-sesion-test'));
    expect(guardada?.access_token).toBe('ACC-PKCE');
  });
});
