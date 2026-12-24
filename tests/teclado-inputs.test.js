/**
 * Teclado paquete C (2026-12-23): auditoría exhaustiva de inputs.
 *
 * Cada `<input>`/`<textarea>` de `src/**` debe caer en UNA categoría
 * con sus atributos de teclado; si aparece uno sin clasificar (tipo
 * nuevo, texto sin autocorrect, contraseña con inputmode inferido…),
 * este test falla y hay que clasificarlo a propósito, no por defecto.
 *
 * Categorías:
 * - texto/busqueda: autocorrect="on", autocapitalize sentences|words,
 *   sin autocomplete="off" (Gboard debe sugerir).
 * - monto/cantidad: inputmode decimal|numeric, autocomplete="off".
 * - pin: type=password + inputmode="numeric" EXPLÍCITO (nunca
 *   inferido de type=password: la contraseña libre de respaldo
 *   quedaría bloqueada a dígitos).
 * - contrasena-libre / contrasena-visible: sin inputmode jamás,
 *   autocapitalize/autocorrect off, spellcheck false.
 * - usuario/correo/telefono/enlace/codigo: sin sugerencias ni
 *   autocorrector, con su autocomplete/inputmode propio.
 * - sin-teclado: checkbox/radio/file/date/time.
 * - solo-lectura / codigo-pegado: textarea sin sugerencias.
 * - prompt-dinamico: ModalPrompt, el modo explícito manda.
 *
 * Auditoría estática: el teclado real (Gboard) solo se prueba en
 * teléfono/emulador (workflow gboard-prueba.yml).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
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

function tags(contenido) {
  return contenido.match(/<(?:input|textarea)\b[\s\S]*?\/?>/g) || [];
}

/** Atributos de un tag: { nombre: valor } (incluye :dinámicos). */
function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/(?:^|\s)(:?[a-zA-Z-]+)="([^"]*)"/g)) out[m[1]] = m[2];
  for (const m of tag.matchAll(/(?:^|\s)(readonly|autofocus)(?=[\s/>])/g)) out[m[1]] = '';
  return out;
}

const SIN_SUGERENCIAS = { autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' };

/**
 * Clasifica un tag y devuelve [categoría, errores[]]. Categoría null
 * = sin clasificar: el test lo reporta como fallo.
 */
function clasificar(tag, archivo) {
  const a = attrs(tag);
  const esTextarea = tag.startsWith('<textarea');
  const errores = [];
  const exige = (cond, msg) => {
    if (!cond) errores.push(msg);
  };
  const exigeSinSugerencias = () => {
    for (const [k, v] of Object.entries(SIN_SUGERENCIAS)) exige(a[k] === v, `debe llevar ${k}="${v}"`);
  };
  const exigeTextoLibre = () => {
    exige(a.autocorrect === 'on', 'debe llevar autocorrect="on"');
    exige(['sentences', 'words'].includes(a.autocapitalize), 'autocapitalize debe ser sentences|words');
    exige(a.autocomplete !== 'off', 'no debe llevar autocomplete="off" (apaga sugerencias)');
    exige(!a.inputmode, 'texto libre no lleva inputmode');
  };

  if (esTextarea) {
    if ('readonly' in a) {
      exigeSinSugerencias();
      return ['solo-lectura', errores];
    }
    if (a['v-model'] === 'pegado') {
      exigeSinSugerencias();
      return ['codigo-pegado', errores];
    }
    exigeTextoLibre();
    return ['texto', errores];
  }

  // ModalPrompt: tipo e inputmode dinámicos, manda el modo explícito.
  if (a.id === 'modal-prompt-input') return ['prompt-dinamico', errores];
  if (a[':type'] || a[':inputmode']) {
    // Único otro dinámico permitido: cantidad por peso o unidades.
    if ((a[':inputmode'] || '').includes("'decimal'") && (a[':inputmode'] || '').includes("'numeric'")) {
      exige(a.autocomplete === 'off', 'cantidad dinámica debe llevar autocomplete="off"');
      return ['cantidad', errores];
    }
    return [null, ['input dinámico sin clasificar: clasifícalo en teclado-inputs.test.js']];
  }

  const type = a.type;
  if (!type) return [null, ['input sin type explícito: clasifícalo en teclado-inputs.test.js']];

  if (['checkbox', 'radio', 'file', 'date', 'time'].includes(type)) {
    exige(!a.inputmode, 'sin-teclado no lleva inputmode');
    return ['sin-teclado', errores];
  }
  if (type === 'search') {
    exigeTextoLibre();
    return ['busqueda', errores];
  }
  if (type === 'number') {
    exige(['decimal', 'numeric'].includes(a.inputmode), 'number debe llevar inputmode decimal|numeric');
    exige(a.autocomplete === 'off', 'number debe llevar autocomplete="off"');
    return ['cantidad', errores];
  }
  if (type === 'password') {
    if (a.inputmode === 'numeric') {
      exige(
        ['new-password', 'one-time-code'].includes(a.autocomplete),
        'PIN debe llevar autocomplete new-password|one-time-code'
      );
      exigeSinSugerencias();
      return ['pin', errores];
    }
    // Contraseña libre (respaldo, nube): JAMÁS numérica inferida.
    exige(!a.inputmode, 'contraseña libre no debe llevar inputmode');
    exige(
      ['current-password', 'new-password'].includes(a.autocomplete),
      'contraseña libre debe llevar autocomplete current|new-password'
    );
    exigeSinSugerencias();
    return ['contrasena-libre', errores];
  }
  if (type === 'email') {
    exige(a.autocomplete === 'email', 'correo debe llevar autocomplete="email"');
    exige(!a.inputmode, 'correo no lleva inputmode');
    exigeSinSugerencias();
    return ['correo', errores];
  }
  if (type === 'tel') {
    exige(a.autocomplete === 'tel', 'teléfono debe llevar autocomplete="tel"');
    return ['telefono', errores];
  }
  if (type === 'url') {
    exige(a.inputmode === 'url', 'enlace debe llevar inputmode="url"');
    exigeSinSugerencias();
    return ['enlace', errores];
  }
  if (type === 'text') {
    if (a.inputmode === 'decimal' || a.inputmode === 'numeric') {
      exige(
        a.autocomplete === 'off' || a.autocomplete === 'one-time-code',
        'monto/código numérico debe llevar autocomplete off|one-time-code'
      );
      return [a.inputmode === 'decimal' ? 'monto' : 'codigo-numerico', errores];
    }
    if (a.autocomplete === 'username') {
      exige(!a.inputmode, 'usuario no lleva inputmode');
      exigeSinSugerencias();
      return ['usuario', errores];
    }
    if (a.autocomplete === 'current-password' || a.autocomplete === 'new-password') {
      exige(!a.inputmode, 'contraseña visible no debe llevar inputmode');
      exigeSinSugerencias();
      return ['contrasena-visible', errores];
    }
    if (a.autocorrect === 'off' && a.spellcheck === 'false') {
      exige(a.autocomplete === 'off', 'código debe llevar autocomplete="off"');
      exige(a.autocapitalize === 'off', 'código debe llevar autocapitalize="off"');
      return ['codigo', errores];
    }
    if (a.autocorrect !== 'on') return [null, ['texto sin autocorrect="on": ¿texto libre o código? clasifícalo']];
    exigeTextoLibre();
    return ['texto', errores];
  }
  return [null, [`type="${type}" sin clasificar en ${archivo}`]];
}

describe('teclado paquete C: todo input clasificado por categoría', () => {
  it('ningún input/textarea queda sin clasificar ni incumple su categoría', () => {
    const archivos = listarVue(join(RAIZ, 'src'));
    const fallos = [];
    const conteo = {};
    let total = 0;
    for (const f of archivos) {
      const rel = relative(RAIZ, f);
      const contenido = readFileSync(f, 'utf8');
      for (const t of tags(contenido)) {
        total++;
        const [categoria, errores] = clasificar(t, rel);
        if (categoria) conteo[categoria] = (conteo[categoria] || 0) + 1;
        const donde = `${rel}: ${t.replace(/\s+/g, ' ').slice(0, 110)}`;
        if (!categoria) fallos.push(`${donde} -> SIN CLASIFICAR (${errores.join('; ')})`);
        for (const e of categoria ? errores : []) fallos.push(`${donde} -> [${categoria}] ${e}`);
      }
    }
    expect(total).toBeGreaterThan(100);
    expect(conteo.texto).toBeGreaterThan(20);
    expect(conteo['contrasena-libre']).toBeGreaterThan(0);
    expect(conteo.pin).toBeGreaterThan(0);
    expect(fallos).toEqual([]);
  });

  it('la contraseña libre de respaldo nunca es numérica inferida de type=password', () => {
    const contenido = readFileSync(join(RAIZ, 'src/components/ModalPrompt.vue'), 'utf8');
    expect(contenido).toContain(`:inputmode="modo === 'pin' ? 'numeric' : undefined"`);
    expect(contenido).toContain(`modo === 'texto' || modo === 'nombre' ? 'on' : 'off'`);
    expect(contenido).toContain(`modo === 'texto' || modo === 'nombre' ? undefined : 'false'`);
    expect(contenido).toContain('current-password');
    expect(contenido).not.toContain('PIN de seguridad');
    for (const f of listarVue(join(RAIZ, 'src'))) {
      for (const t of tags(readFileSync(f, 'utf8'))) {
        const a = attrs(t);
        if (a.type === 'password' && a.inputmode === 'numeric') {
          expect(a.autocomplete, `${relative(RAIZ, f)} PIN sin autocomplete`).toBeDefined();
        }
      }
    }
  });
});
