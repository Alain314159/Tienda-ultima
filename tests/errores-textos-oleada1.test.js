/**
 * Oleada 1, pieza 12 (textos sin jerga + contrato de error, frentes
 * 41/42) y extra #6 (aviso falso de datos perdidos).
 *
 * Contrato: qué pasó / si se guardó / qué tocar. Sin declarar estado
 * NO se afirma «no se guardó» (invitaría a repetir y duplicar).
 * Guardarraíl: ninguna salida cruda `e.message` a toast/aviso en
 * superficie y ninguna jerga de código en textos con espacios.
 * Arqueo/período/merma NO están en la lista prohibida (frente 41,
 * hallazgo 247 incierto: falta preguntarle a Alain).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('../src/utils/toast', () => ({ toastMsg: vi.fn(), anunciarErrorCritico: vi.fn() }));

import { mensajeErrorClaro, textoError, mostrarError } from '../src/utils/errorClaro';
import {
  registrarQueHayDatos,
  debeAvisarPerdidaDatos,
  descartarAvisoPerdidaDatos,
  olvidarQueHuboDatos,
  CLAVE_MARCADOR_DATOS,
} from '../src/utils/avisoPerdidaDatos';
import { toastMsg } from '../src/utils/toast';
import { TOAST } from '../src/constants';

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

describe('contrato de error: qué pasó / si se guardó / qué tocar', () => {
  it('sin estado declarado no afirma si se guardó', () => {
    const texto = textoError(new Error('La compra ya está anulada.'), {
      contexto: 'No se pudo anular la compra',
    });
    expect(texto).toBe('No se pudo anular la compra: la compra ya está anulada.');
    expect(texto).not.toContain('No se guardó');
    expect(texto).not.toContain('quedó guardado');
  });

  it('error técnico con contexto: sale el contexto, no el técnico', () => {
    const texto = textoError(new TypeError("Cannot read properties of undefined (reading 'x')"), {
      contexto: 'No se pudo generar el código',
    });
    expect(texto).toBe('No se pudo generar el código.');
  });

  it('estado no-se-guardo solo cuando el llamador lo declara, una vez', () => {
    const texto = textoError(new Error('Archivo invalido'), { estado: 'no-se-guardo' });
    expect(texto).toContain('no es un respaldo válido');
    expect(texto.match(/No se guardó nada\./g)).toHaveLength(1);
    // Si el texto ya dice el estado, no se repite.
    const ya = textoError(new Error('No se pudo importar la copia. Tus datos quedaron como estaban.'), {
      estado: 'no-se-guardo',
    });
    expect(ya).not.toContain('No se guardó nada.');
  });

  it('estado revisa y quedo-guardado usan la frase fija', () => {
    expect(textoError(new Error('Algo falló'), { estado: 'revisa' })).toContain(
      'Revisa si ya se guardó antes de volver a intentarlo.'
    );
    expect(textoError(new Error('Algo falló'), { estado: 'quedo-guardado' })).toContain(
      'quedó guardado en este teléfono'
    );
  });

  it('mostrarError pasa por el toast de error y lleva la acción (qué tocar)', () => {
    const fn = vi.fn();
    const texto = mostrarError(new Error('Failed to fetch'), {
      contexto: 'No se pudo sincronizar',
      accion: { etiqueta: 'Reintentar', fn },
    });
    expect(texto).toContain('no hay conexión');
    expect(toastMsg).toHaveBeenCalledWith(texto, TOAST.BAD, 'Reintentar', fn);
  });

  it('traduce lo técnico de la nube sin culpar a la conexión', () => {
    expect(mensajeErrorClaro(new Error('JWT expired'))).toContain('sesión de la nube caducó');
    expect(mensajeErrorClaro(new Error('new row violates row-level security policy'))).toContain(
      'permisos de la cuenta'
    );
    expect(mensajeErrorClaro(new Error('duplicate key value violates unique constraint'))).toContain('ya existe');
    expect(mensajeErrorClaro(new Error('PGRST116: JSON object requested'))).toBe(
      'No se pudo completar la operación. Inténtalo de nuevo.'
    );
    expect(mensajeErrorClaro(new Error('canceling statement due to statement timeout'))).toContain('tardó demasiado');
  });

  it('la causa propia clara se conserva tal cual (sin filtro por vocabulario)', () => {
    expect(mensajeErrorClaro(new Error('No se puede anular: esta compra ya tiene ventas registradas.'))).toBe(
      'No se puede anular: esta compra ya tiene ventas registradas.'
    );
    expect(mensajeErrorClaro(new TypeError('x is not a function'), 'No se pudo guardar')).toBe('No se pudo guardar');
  });
});

describe('#6 aviso de datos perdidos: solo con evidencia, Descartar persiste', () => {
  it('perfil nuevo (sin marcador) no avisa, aunque el nombre sea el de defecto', () => {
    expect(debeAvisarPerdidaDatos()).toBe(false);
  });

  it('tras tener datos queda evidencia; si luego no hay, avisa', () => {
    registrarQueHayDatos();
    expect(debeAvisarPerdidaDatos()).toBe(true);
  });

  it('Descartar persiste entre recargas (mismo localStorage)', () => {
    registrarQueHayDatos();
    descartarAvisoPerdidaDatos();
    expect(debeAvisarPerdidaDatos()).toBe(false);
    expect(JSON.parse(localStorage.getItem(CLAVE_MARCADOR_DATOS)).descartado).toBe(true);
  });

  it('si la tienda vuelve a tener datos, el descarte se limpia', () => {
    registrarQueHayDatos();
    descartarAvisoPerdidaDatos();
    registrarQueHayDatos();
    expect(debeAvisarPerdidaDatos()).toBe(true);
  });

  it('borrado intencional olvida la evidencia: no avisa', () => {
    registrarQueHayDatos();
    olvidarQueHuboDatos();
    expect(debeAvisarPerdidaDatos()).toBe(false);
  });

  it('marcador corrupto no afirma una pérdida', () => {
    localStorage.setItem(CLAVE_MARCADOR_DATOS, 'basura{');
    expect(debeAvisarPerdidaDatos()).toBe(false);
  });
});

// --- Guardarraíl estructural (frente 41/42) ---
function archivosSrc(dir = 'src') {
  const salida = [];
  for (const nombre of readdirSync(dir)) {
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) salida.push(...archivosSrc(ruta));
    else if (/\.(ts|vue)$/.test(nombre)) salida.push(ruta);
  }
  return salida;
}

describe('guardarraíl de superficie', () => {
  it('ninguna salida cruda e.message/String(e) a toast o aviso en pantalla', () => {
    const fugas = [];
    const destino = /(toastMsg|msg\.value|aviso\.value|empAviso\.value|ghError\.value|error\w*\.value)\s*[=(]/;
    for (const ruta of archivosSrc()) {
      readFileSync(ruta, 'utf8')
        .split('\n')
        .forEach((linea, i) => {
          if (destino.test(linea) && /(\.message|String\(e|String\(err)/.test(linea)) {
            fugas.push(`${ruta}:${i + 1}: ${linea.trim()}`);
          }
        });
    }
    expect(fugas).toEqual([]);
  });

  it('sin jerga de código en textos de superficie (cadenas con espacios y plantilla)', () => {
    // Lista corta de fugas de código (frente 41). Arqueo/período/merma
    // fuera a propósito hasta resolver el 247 con Alain.
    const jerga =
      /\b(backup|rollback|cuarentena|COGS|AES-256|PBKDF2|Best-effort)\b|\(M8\)|saldoPendiente de|fila(s)? (de|al|rechazada)/;
    const fugas = [];
    for (const ruta of archivosSrc()) {
      const contenido = readFileSync(ruta, 'utf8');
      let enLog = false;
      contenido.split('\n').forEach((linea, i) => {
        const limpia = linea.trim();
        if (/^(\/\/|\*|import |export .* from)/.test(limpia)) return;
        // console/Log multilínea: no es superficie.
        if (enLog) {
          if (linea.includes(');')) enLog = false;
          return;
        }
        if (/(console\.|Log\.)/.test(linea)) {
          if (!linea.includes(');')) enLog = true;
          return;
        }
        // Cadenas con espacios: texto que puede ver el usuario.
        for (const m of linea.matchAll(/'([^']* [^']*)'|"([^"]* [^"]*)"|`([^`]* [^`]*)`/g)) {
          const texto = m[1] ?? m[2] ?? m[3] ?? '';
          if (texto.includes('Documents/backups/')) continue; // carpeta real, con glosa
          if (/^[\w$.]+(\s*(\|\||&&|===|!==|>=|<=|>|<)\s*[\w$.]+)+$/.test(texto.trim())) continue; // expresión de plantilla
          if (jerga.test(texto)) fugas.push(`${ruta}:${i + 1}: ${texto}`);
        }
        // Texto de plantilla entre > y <
        for (const m of linea.matchAll(/>([^<]*[A-Za-zÁÉÍÓÚáéíóú][^<]*)</g)) {
          if (jerga.test(m[1])) fugas.push(`${ruta}:${i + 1}: ${m[1].trim()}`);
        }
      });
    }
    expect(fugas).toEqual([]);
  });
});
