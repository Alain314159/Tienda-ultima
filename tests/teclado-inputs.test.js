/**
 * Tests de los atributos de teclado en los inputs (2026-12-01):
 * - Los campos de texto permiten sugerencias y autocorrector del teclado
 *   de Android: sin `autocomplete="off"` y con `autocorrect="on"`.
 * - Los campos numéricos abren el teclado numérico: todo input
 *   `type="number"` lleva `inputmode`, y los montos en `type="text"`
 *   llevan `inputmode="decimal"`.
 *
 * Esto es una auditoría estática del DOM: el comportamiento real del
 * teclado solo se puede comprobar en el teléfono Android.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

function listarVue(dir) {
  const out = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...listarVue(p));
    else if (p.endsWith('.vue')) out.push(p);
  }
  return out;
}

function tagsInput(contenido) {
  return contenido.match(/<input[\s\S]*?>/g) || [];
}

/** Campos de texto que deben permitir sugerencias y autocorrector. */
const CAMPOS_TEXTO = [
  ['src/views/VentasView.vue', 'busq-venta'],
  ['src/views/VentasView.vue', 'busq-hist-ventas'],
  ['src/views/ComprasView.vue', 'busq-compra'],
  ['src/views/ComprasView.vue', 'busq-hist-compras'],
  ['src/views/InventarioView.vue', 'prod-nombre'],
  ['src/views/InventarioView.vue', 'prod-unidad'],
  ['src/views/InventarioView.vue', 'busq-prod'],
  ['src/components/GastoForm.vue', 'gasto-concepto'],
  ['src/components/GastoForm.vue', 'gasto-nota'],
  // Sin socios (ADR-0016): movimiento del dueño, meter/sacar.
  ['src/views/CajaView.vue', 'sacar-concepto'],
  ['src/views/CajaView.vue', 'meter-nota'],
  ['src/views/CajaView.vue', 'arqueo-nota'],
  ['src/components/PanelTurno.vue', 'turno-vendedor'],
  ['src/components/PanelTurno.vue', 'turno-nota'],
  ['src/views/EquipoView.vue', 'eq-nombre'],
];

describe('teclado: campos de texto con sugerencias y autocorrector', () => {
  it('ningún campo de texto lleva autocomplete="off"', () => {
    const archivos = listarVue(join(RAIZ, 'src'));
    const ofensores = [];
    for (const f of archivos) {
      const contenido = readFileSync(f, 'utf8');
      for (const t of tagsInput(contenido)) {
        // Los únicos autocomplete="off" permitidos son los de montos
        // numéricos (inputmode decimal), no de texto: el dinero recibido
        // del cobro y el monto del abono de un fiado.
        if (/autocomplete="off"/.test(t) && !/id="cobro-recibido"/.test(t) && !/id="abono-monto"/.test(t)) {
          ofensores.push(f.split('/').slice(-2).join('/') + ': ' + t.replace(/\s+/g, ' ').slice(0, 100));
        }
      }
    }
    expect(ofensores).toEqual([]);
  });

  it('los campos de texto llevan autocorrect="on" explícito', () => {
    for (const [rel, id] of CAMPOS_TEXTO) {
      const contenido = readFileSync(join(RAIZ, rel), 'utf8');
      const tag = tagsInput(contenido).find((t) => t.includes(`id="${id}"`));
      expect(tag, `${rel}#${id} debe existir`).toBeDefined();
      expect(tag).toContain('autocorrect="on"');
    }
  });

  it('el prompt genérico no bloquea sugerencias en modo texto', () => {
    // Frente 1: el teclado lo decide el modo explícito, nunca el título
    // ni type=password (inferir numérico bloquearía la contraseña de
    // cifrado). En modo texto/nombre el autocorrector va encendido.
    const contenido = readFileSync(join(RAIZ, 'src/components/ModalPrompt.vue'), 'utf8');
    expect(contenido).not.toContain('PIN de seguridad');
    expect(contenido).toContain(`modo === 'texto' || modo === 'nombre' ? 'on' : 'off'`);
    expect(contenido).toContain('current-password');
  });
});

describe('teclado: campos numéricos con inputmode', () => {
  it('todo input type="number" lleva inputmode', () => {
    const archivos = listarVue(join(RAIZ, 'src'));
    const sinInputmode = [];
    for (const f of archivos) {
      const contenido = readFileSync(f, 'utf8');
      for (const t of tagsInput(contenido)) {
        if (/type="number"/.test(t) && !/inputmode=/.test(t)) {
          sinInputmode.push(f.split('/').slice(-2).join('/') + ': ' + t.replace(/\s+/g, ' ').slice(0, 100));
        }
      }
    }
    expect(sinInputmode).toEqual([]);
  });

  it('los montos en type="text" llevan inputmode="decimal"', () => {
    const montos = [
      ['src/views/VentasView.vue', 'cobro-recibido'],
      ['src/components/PanelTurno.vue', 'turno-inicial'],
      ['src/components/PanelTurno.vue', 'turno-contado'],
      ['src/views/CajaView.vue', 'arqueo-fisico'],
    ];
    for (const [rel, id] of montos) {
      const contenido = readFileSync(join(RAIZ, rel), 'utf8');
      const tag = tagsInput(contenido).find((t) => t.includes(`id="${id}"`));
      expect(tag, `${rel}#${id} debe existir`).toBeDefined();
      expect(tag).toContain('inputmode="decimal"');
    }
  });

  it('el PIN lleva inputmode numérico', () => {
    const contenido = readFileSync(join(RAIZ, 'src/components/ModalPrompt.vue'), 'utf8');
    expect(contenido).toContain(`:inputmode="modo === 'pin' ? 'numeric' : undefined"`);
    const ajustes = readFileSync(join(RAIZ, 'src/components/AjustesModal.vue'), 'utf8');
    expect(ajustes).toContain('inputmode="numeric"');
  });
});
