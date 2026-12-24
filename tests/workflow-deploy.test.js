/**
 * Workflow de deploy (lote C5, hallazgo H5): el APK estable se publica
 * como GitHub Release en los tags v*. Antes el doc prometía Releases
 * pero el workflow solo subía artifacts.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function workflow() {
  const texto = readFileSync(join(ROOT, '.github', 'workflows', 'deploy.yml'), 'utf8');
  return { texto, doc: parse(texto) };
}

describe('workflow de deploy (C5)', () => {
  it('el YAML es válido y tiene los jobs esperados', () => {
    const { doc } = workflow();
    expect(doc).toBeTruthy();
    expect(Object.keys(doc.jobs)).toContain('quality');
    expect(Object.keys(doc.jobs)).toContain('apk');
    expect(Object.keys(doc.jobs)).toContain('release');
  });

  it('el push de un tag v* dispara el workflow', () => {
    const { doc } = workflow();
    const tags = doc.on.push.tags;
    expect(tags).toContain('v*');
    // Los pushes a main siguen disparándolo.
    expect(doc.on.push.branches).toContain('main');
  });

  it('el job release solo corre en tags v*', () => {
    const { doc } = workflow();
    const release = doc.jobs.release;
    expect(release.if).toBe("startsWith(github.ref, 'refs/tags/v')");
  });

  it('el job release depende del APK y solo él escribe contenido', () => {
    const { doc } = workflow();
    const release = doc.jobs.release;
    expect(release.needs).toContain('apk');
    expect(release.permissions.contents).toBe('write');
    // El permiso global sigue siendo de solo lectura.
    expect(doc.permissions.contents).toBe('read');
  });

  it('el job release descarga el APK firmado y crea la Release', () => {
    const { texto } = workflow();
    // Fijada por SHA completo (pin de seguridad de la auditoría CI),
    // con el comentario de la versión que ese SHA representa.
    expect(texto).toMatch(/actions\/download-artifact@[0-9a-f]{40} # v\d+/);
    expect(texto).toContain('tiendapro-release-${{ github.sha }}');
    expect(texto).toContain('gh release create');
    expect(texto).toContain('TiendaPro-release.apk');
  });

  it('los demás jobs no crean Releases', () => {
    const { texto } = workflow();
    const ocurrencias = (texto.match(/gh release create/g) || []).length;
    expect(ocurrencias).toBe(1);
  });
});
