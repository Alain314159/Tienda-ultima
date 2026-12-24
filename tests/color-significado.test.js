/**
 * Color con significado y sin resplandor (orden de Alain 2026-12-23):
 * vio maquetas de rediseño y las rechazó; la app se queda como está,
 * pero sin brillo de color alrededor de los botones y con colores
 * coherentes: verde = positivo/cobrar, rojo = destructivo, ámbar =
 * aviso, azul = primario/información. El fallo visible: la
 * confirmación de «Borrar todo» salía en verde con resplandor verde.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (...p) => readFileSync(join(ROOT, ...p), 'utf8');

describe('sin resplandor de color en botones', () => {
  it('las sombras --sh-* de color son neutras (claro y oscuro)', () => {
    const css = leer('src', 'styles', 'base.css');
    const sombras = [...css.matchAll(/--sh-(pri|ok|bad|warn|purple):\s*([^;]+);/g)];
    expect(sombras.length).toBe(10);
    for (const [, , valor] of sombras) {
      expect(valor).toMatch(/rgba\((15, 23, 42|0, 0, 0),/);
    }
  });

  it('ningún CSS de estilos pone sombra difuminada de color (salvo foco/animación/guía)', () => {
    // Permitido: anillo de foco de campos (0 0 0 Npx), destello
    // transitorio al agregar al carrito y foco del tutorial.
    const permitidas = [
      /0 0 0 [0-9]+px rgba\(47, 111, 237/, // foco
      /0 0 0 3px rgba\(34, 197, 94/, // cartFlash
      /0 0 0 4px rgba\(251, 191, 36/, // pulso cuadre
      /0 0 0 2px rgba\(251, 191, 36/,
      /0 0 32px rgba\(47, 111, 237/, // spotlight tutorial
      /0 0 40px 6px rgba\(21, 128, 61/, // spotlight tutorial
      /0 0 0 1px rgba\(47, 111, 237/, // borde tarjeta tutorial
      /0 0 0 3px #15803d/, // anillo tutorial
    ];
    const dir = join(ROOT, 'src', 'styles');
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.css'))) {
      const css = readFileSync(join(dir, f), 'utf8');
      for (const m of css.matchAll(/box-shadow:([^;]+);/gs)) {
        const valor = m[1].replace(/\s+/g, ' ');
        const colores = [...valor.matchAll(/rgba?\((\d+), (\d+), (\d+)/g)].filter(
          ([, r, g, b]) => !(r === g && g === b) && !(r === '15' && g === '23' && b === '42')
        );
        if (colores.length && !permitidas.some((re) => re.test(valor))) {
          throw new Error(`${f}: sombra de color no permitida: ${valor.trim()}`);
        }
      }
    }
  });
});

describe('confirmaciones con tono semántico', () => {
  it('ModalConfirm no pinta verde por defecto: tono pri (azul)', () => {
    const modal = leer('src', 'components', 'ModalConfirm.vue');
    expect(modal).toContain("tono: { type: String, default: 'pri' }");
    expect(modal).not.toContain('class="btn ok"');
  });

  it('borrar todo y anular/eliminar confirman en rojo (bad)', () => {
    const backup = leer('src', 'stores', 'useBackupStore.ts');
    const bloques = backup.split("titulo: 'Borrar todo de este teléfono',").slice(1);
    // Alcance (varias tiendas) + consecuencias con copias y sin copias.
    expect(bloques.length).toBe(3);
    for (const b of bloques) expect(b.slice(0, 60)).toContain("tono: 'bad'");
    expect(leer('src', 'components', 'GastoForm.vue')).toContain("titulo: 'Eliminar gasto',\n      tono: 'bad'");
    expect(leer('src', 'components', 'BloqueConflictos.vue')).toContain("titulo: 'Anular venta y devolver',");
    expect(leer('src', 'components', 'BloqueConflictos.vue')).toContain("tono: 'bad'");
  });

  it('los avisos ⚠ confirman en ámbar (warn), no en verde', () => {
    const cobro = leer('src', 'composables', 'useCobro.ts');
    expect(cobro.match(/tono: 'warn'/g)?.length).toBe(3);
  });
});

describe('barra inferior con fuente grande', () => {
  it('la etiqueta tiene tope por ancho para no cortarse a 2x', () => {
    const css = leer('src', 'styles', 'listas-nav.css');
    expect(css).toContain('font-size: min(0.75rem, 3.45vw, 13.5px)');
    expect(css).toContain('left: min(0.6rem, 10px)');
  });
});
