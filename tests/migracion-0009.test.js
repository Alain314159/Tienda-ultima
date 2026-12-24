/**
 * Migración 0009 (frente 44): la validación del servidor acepta los
 * cierres nuevos (sobrantes fuera de la ganancia, aporteAjustes,
 * diferencias de cobro) sin dejar de aceptar los de la época
 * anterior, y tipa los campos del conteo en ajustes.
 *
 * Análisis estático del SQL + equivalencia de la fórmula de cierres
 * contra `validarFilaRemota` (el cliente): el SQL no se ejecuta en
 * Postgres aquí; la aplicación real va por Management API antes de
 * publicar la OTA, como dice la cabecera de la migración.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { validarFilaRemota } from '../src/sync/validacionRemota';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SQL = readFileSync(join(RAIZ, 'supabase/migrations/0009_conteo_sobrantes.sql'), 'utf8');
const SQL_0005 = readFileSync(join(RAIZ, 'supabase/migrations/0005_validacion_servidor.sql'), 'utf8');

describe('migración 0009 (conteo y sobrantes)', () => {
  it('reescribe solo validar_fila_contenido, idempotente, sin abrir accesos', () => {
    expect(SQL).toContain('create or replace function public.validar_fila_contenido(f jsonb, ts_existente bigint)');
    expect(SQL).not.toMatch(/create table|alter table|grant |create policy/i);
    // La función conserva el resto de coherencias de la 0005.
    for (const motivo of [
      'ganancia incoherente con los ítems',
      'total incoherente con cantidad y costo',
      'saldo pendiente incoherente con total y abonado',
      'periodoFin anterior a periodoInicio',
    ]) {
      expect(SQL).toContain(motivo);
      expect(SQL_0005).toContain(motivo);
    }
  });

  it('la fórmula de cierres distingue época y resta diferencias de cobro', () => {
    expect(SQL).toContain("datos -> 'sobrantesEnGanancia' = 'false'::jsonb");
    expect(SQL).toContain("aporte_ajustes := public.sync_numero(datos -> 'aporteAjustes')");
    expect(SQL).toContain("diferencias_cobro := coalesce(public.sync_numero(datos -> 'diferenciasCobro'), 0)");
    expect(SQL).toContain('coalesce(aporte_ajustes, -mermas + sobrantes)');
    expect(SQL).toContain('+ ajustes_arqueo - diferencias_cobro');
  });

  it('la especificación tipa los campos del conteo', () => {
    expect(SQL).toContain('"finitos": ["cantidad", "esperado", "contado", "aporteGanancia"]');
    expect(SQL).toContain('"finitos": ["ganancia", "aporteAjustes"]');
  });

  it('el cliente acepta el cierre nuevo y el viejo; rechaza el incoherente', () => {
    const base = {
      id: 'c1',
      periodo: 'x',
      fecha: new Date().toISOString(),
      periodoInicio: new Date(Date.now() - 20 * 86400000).toISOString(),
      periodoFin: new Date().toISOString(),
      ventas: 100,
      cogs: 60,
      gananciaBruta: 40,
      gastos: 5,
      mermas: 3,
      sobrantes: 4,
      ajustesArqueo: 1,
      diferenciasCobro: 2,
    };
    const fila = (datos) => ({ tabla: 'cierres', id: datos.id, ts: Date.now(), dispositivo: 'dev_x', datos });
    // Nuevo: 40 − 5 + aporte(−3) + 1 − 2 = 31, sobrantes fuera.
    expect(
      validarFilaRemota(fila({ ...base, ganancia: 31, sobrantesEnGanancia: false, aporteAjustes: -3 }))
    ).toBeNull();
    // Viejo: 40 − 5 − 3 + 4 + 1 − 2 = 35.
    expect(validarFilaRemota(fila({ ...base, ganancia: 35 }))).toBeNull();
    // Nuevo con la ganancia de la fórmula vieja: incoherente.
    expect(
      validarFilaRemota(fila({ ...base, ganancia: 35, sobrantesEnGanancia: false, aporteAjustes: -3 }))
    ).not.toBeNull();
  });
});
