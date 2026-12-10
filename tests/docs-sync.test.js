/**
 * Tests de sincronía docs ↔ código (ítem I5 de la checklist).
 *
 * La documentación no puede mentir sin que un test lo cace:
 * - Las rutas que cita DESARROLLO.md existen en el router y sus vistas.
 * - La versión y el número de tablas de MODELO-DATOS.md coinciden con
 *   `src/db.ts` (ESQUEMAS_POR_VERSION), y cada tabla del código aparece
 *   en el documento.
 * - La versión de `package.json` coincide con la última entrada de
 *   `CHANGELOG.md`, y existe la sección `[Unreleased]`.
 * - Los scripts que cita COMO-EMPEZAR.md existen en `package.json`.
 *
 * Si cambia el código (ruta, tabla, versión, script) sin tocar la doc,
 * este test falla. Es la red de seguridad de la regla «mismo cambio»
 * (ver CONTRIBUTING.md).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { ESQUEMAS_POR_VERSION } from '../src/db';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (rel) => readFileSync(join(RAIZ, rel), 'utf8');

describe('docs ↔ código', () => {
  it('las rutas citadas en ARQUITECTURA.md existen en el router y sus vistas', () => {
    const arquitectura = leer('docs/ARQUITECTURA.md');
    const router = leer('src/router/index.ts');
    const rutas = [
      '/dashboard',
      '/ventas',
      '/compras',
      '/inventario',
      '/caja',
      '/turnos-empleados',
      '/resumenes',
      '/fiados',
      '/ventas/abonos',
      '/clientes',
      '/clientes/:id',
      '/equipo',
      '/tienda-ahora',
      '/ventas-conflicto',
    ];
    for (const ruta of rutas) {
      expect(arquitectura, `ARQUITECTURA.md no cita ${ruta}`).toContain(`\`${ruta}\``);
      expect(router, `el router no define ${ruta}`).toContain(`path: '${ruta}'`);
    }
    const vistas = {
      '/dashboard': 'DashboardView.vue',
      '/ventas': 'VentasView.vue',
      '/compras': 'ComprasView.vue',
      '/inventario': 'InventarioView.vue',
      '/caja': 'CajaView.vue',
      '/turnos-empleados': 'TurnosEmpleadosView.vue',
      '/resumenes': 'ResumenesView.vue',
      '/fiados': 'FiadosView.vue',
      '/ventas/abonos': 'FiadosView.vue',
      '/clientes': 'ClientesView.vue',
      '/clientes/:id': 'ClientesView.vue',
      '/equipo': 'EquipoView.vue',
      '/tienda-ahora': 'TiendaAhoraView.vue',
      // 2026-12-10: «Ventas en conflicto» se unió a «La tienda ahora
      // mismo»: /ventas-conflicto es una redirección (sigue en `rutas`
      // arriba), sin vista propia.
    };
    for (const [ruta, vista] of Object.entries(vistas)) {
      expect(existsSync(join(RAIZ, 'src/views', vista)), `falta la vista de ${ruta}`).toBe(true);
    }
  });

  it('MODELO-DATOS.md coincide con src/db.ts (versión y tablas)', () => {
    const modelo = leer('docs/MODELO-DATOS.md');
    const versiones = Object.keys(ESQUEMAS_POR_VERSION).map(Number);
    const vigente = Math.max(...versiones);
    // `tgQueue: null` en v11/v12 es el marcador de borrado de Dexie, no una
    // tabla: solo cuentan las entradas con esquema no nulo.
    const tablas = Object.entries(ESQUEMAS_POR_VERSION[vigente])
      .filter(([, esquema]) => esquema !== null)
      .map(([nombre]) => nombre);
    const mVersion = modelo.match(/Versión vigente:\*?\*?\s*\*?\*?(\d+)/);
    expect(mVersion, 'MODELO-DATOS.md no declara la versión vigente').not.toBeNull();
    expect(Number(mVersion[1])).toBe(vigente);
    const mTablas = modelo.match(/Tablas:\*?\*?\s*\*?\*?(\d+)/);
    expect(mTablas, 'MODELO-DATOS.md no declara el número de tablas').not.toBeNull();
    expect(Number(mTablas[1])).toBe(tablas.length);
    for (const tabla of tablas) {
      expect(modelo, `MODELO-DATOS.md no lista la tabla \`${tabla}\``).toContain(`\`${tabla}\``);
    }
  });

  it('package.json coincide con la última entrada de CHANGELOG.md', () => {
    const pkg = JSON.parse(leer('package.json'));
    const changelog = leer('CHANGELOG.md');
    expect(changelog).toContain('## [Unreleased]');
    const m = changelog.match(/^## \[(\d+\.\d+\.\d+)\] - (\d{4}-\d{2}-\d{2})/m);
    expect(m, 'CHANGELOG.md no tiene entrada de versión con fecha ISO').not.toBeNull();
    expect(m[1]).toBe(pkg.version);
  });

  it('los scripts citados en COMO-EMPEZAR.md existen en package.json', () => {
    const comoEmpezar = leer('docs/COMO-EMPEZAR.md');
    const pkg = JSON.parse(leer('package.json'));
    for (const script of ['dev', 'build', 'preview', 'test', 'typecheck', 'lint']) {
      // `npm test` es la forma corta de `npm run test`.
      const citado = script === 'test' ? 'npm test' : `npm run ${script}`;
      expect(comoEmpezar, `COMO-EMPEZAR.md no cita ${citado}`).toContain(citado);
      expect(pkg.scripts[script], `package.json no tiene el script ${script}`).toBeDefined();
    }
  });
});
