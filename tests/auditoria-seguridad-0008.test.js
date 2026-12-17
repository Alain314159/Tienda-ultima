/**
 * Regresión auditoría 2026-12-17, zona seguridad (#27, #28, #29, #30).
 * SQL: análisis estático de la migración 0008 (como migracion-0006).
 * OTA: manifiesto firmado de verdad con llave de prueba y replay.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync, sign as firmarCripto } from 'node:crypto';
import { validarManifiesto, verificarManifiesto, ORIGEN_OTA } from '../src/sync/ota';
import { generarManifiesto } from '../scripts/generar-manifiesto-ota.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SQL = readFileSync(join(RAIZ, 'supabase/migrations/0008_seguridad_auditoria.sql'), 'utf8');

describe('#27 consentimiento de membresía', () => {
  it('agregar_miembro exige consentimiento vigente y lo consume', () => {
    expect(SQL).toContain('create table if not exists public.consentimientos_membresia');
    expect(SQL).toContain('create or replace function public.consentir_membresia(tienda uuid)');
    expect(SQL).toContain("raise exception 'requiere-consentimiento'");
    expect(SQL).toContain('c.expira_en > now()');
    expect(SQL).toContain('delete from public.consentimientos_membresia');
    // Sin políticas directas: solo funciones definer.
    expect(SQL).toContain('revoke all on table public.consentimientos_membresia from public, anon, authenticated');
  });

  it('el cliente consiente con la sesión de la cuenta antes de agregar', () => {
    const sesion = readFileSync(join(RAIZ, 'src/services/sesionEmpleado.ts'), 'utf8');
    const iConsentir = sesion.indexOf("alta.rpc('consentir_membresia'");
    const iAgregar = sesion.indexOf("principal.rpc('agregar_miembro'");
    expect(iConsentir).toBeGreaterThan(-1);
    expect(iAgregar).toBeGreaterThan(iConsentir);
  });

  it('la sync es fail-closed si la cuenta es de otra tienda sin empleado', () => {
    const nube = readFileSync(join(RAIZ, 'src/stores/useNubeStore.ts'), 'utf8');
    expect(nube).toContain('await comprobarMiembroOtraTienda()');
    expect(nube).toContain('sincronización está bloqueada');
  });
});

describe('#29 tamaño por fila y #30 hashes de empleados', () => {
  it('sync_empujar_detalle rechaza filas de más de 256 KiB por fila', () => {
    expect(SQL).toContain('octet_length(f::text) > 262144');
    expect(SQL).toContain("'fila-demasiado-grande'");
  });

  it('sync_tirar vacía hashes ajenos y la política en vivo excluye empleados', () => {
    expect(SQL).toContain("r.datos - 'pinHash' - 'claveHash'");
    expect(SQL).toContain("jsonb_build_object('pinHash', '', 'claveHash', null)");
    const politica = SQL.slice(SQL.indexOf('create policy sync_registros_select_tienda'));
    expect(politica).not.toContain("'empleados'");
  });

  it('el empleado solo sube su fila sin tocar hashes ni activo', () => {
    expect(SQL).toContain("'empleados: solo la propia fila sin tocar hashes'");
    expect(SQL).toContain("f->'datos'->>'pinHash'");
    expect(SQL).toContain("f->'datos'->>'claveHash'");
  });
});

describe('#28 manifiesto OTA firmado', () => {
  const par = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicaPem = par.publicKey.export({ type: 'spki', format: 'pem' });
  const privadaPem = par.privateKey.export({ type: 'pkcs8', format: 'pem' });

  function manifiestoFirmado() {
    const dir = mkdtempSync(join(tmpdir(), 'ota-0008-'));
    try {
      const zip = join(dir, 'bundle-7.3.0.zip');
      writeFileSync(zip, Buffer.from('zip-de-prueba'));
      return generarManifiesto({
        version: '7.3.0',
        versionCode: 70300,
        minNativeVersion: '7.0.0',
        minNativeVersionCode: 70000,
        dexieSchemaVersion: 17,
        urlBase: ORIGEN_OTA,
        zipRuta: zip,
        firmaBase64: firmarCripto('sha256', Buffer.from('zip-de-prueba'), par.privateKey).toString('base64'),
        clavePrivadaPem: privadaPem,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('genera manifiesto con manifestSignature que verifica', async () => {
    const m = manifiestoFirmado();
    expect(m.manifestSignature).toBeTruthy();
    expect(validarManifiesto(m)).toEqual(m);
    expect(await verificarManifiesto(m, publicaPem)).toBe(true);
  });

  it('replay: bundle viejo con versión falsa no verifica', async () => {
    const m = manifiestoFirmado();
    // Atacante con el host: mismo zip/firmas, versión inflada.
    const replay = { ...m, version: '99.0.0', bundleId: '99.0.0', url: `${ORIGEN_OTA}/bundle-99.0.0.zip` };
    expect(validarManifiesto(replay)).not.toBeNull();
    expect(await verificarManifiesto(replay, publicaPem)).toBe(false);
  });

  it('sin manifestSignature o con bundleId distinto de version, inválido', () => {
    const m = manifiestoFirmado();
    const sinFirma = { ...m };
    delete sinFirma.manifestSignature;
    expect(validarManifiesto(sinFirma)).toBeNull();
    expect(validarManifiesto({ ...m, bundleId: '../../etc' })).toBeNull();
    expect(validarManifiesto({ ...m, url: `${ORIGEN_OTA}/otro.zip` })).toBeNull();
  });

  it('generar sin clave privada falla cerrado', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ota-0008-'));
    try {
      const zip = join(dir, 'bundle-7.3.0.zip');
      writeFileSync(zip, Buffer.from('x'));
      expect(() =>
        generarManifiesto({
          version: '7.3.0',
          versionCode: 70300,
          dexieSchemaVersion: 17,
          urlBase: ORIGEN_OTA,
          zipRuta: zip,
          firmaBase64: 'firma',
        })
      ).toThrow('clave privada');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
