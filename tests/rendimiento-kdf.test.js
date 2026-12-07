/**
 * Prueba de rendimiento del límite de intentos de la contraseña del
 * respaldo cifrado (SEG-P3).
 *
 * El contador y el bloqueo viven en localStorage y se leen en CADA
 * intento y en CADA arranque (puedeIntentarClave se llama al importar).
 * Esta prueba mide que ese trabajo sea despreciable: leer/escribir un
 * JSON pequeño en localStorage no debe pesar ni en el arranque ni al
 * importar un respaldo. Si algún día la persistencia se complica (por
 * ejemplo, cifrar el contador), esta prueba lo caza.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';

import {
  puedeIntentarClave,
  registrarClaveFallida,
  reiniciarIntentosClave,
  intentosClaveRestantes,
} from '../src/stores/backup/validacionKdf';

beforeEach(() => {
  reiniciarIntentosClave();
});

describe('rendimiento del límite de intentos (SEG-P3)', () => {
  it('1000 lecturas + 100 escrituras del bloqueo tardan menos de 1 s', () => {
    const inicio = performance.now();
    for (let i = 0; i < 1000; i++) {
      puedeIntentarClave();
      intentosClaveRestantes();
    }
    for (let i = 0; i < 100; i++) {
      registrarClaveFallida();
      reiniciarIntentosClave();
    }
    const duracionMs = performance.now() - inicio;
    // Se registra la medida para ver la tendencia entre pasadas.
    console.log(`[rendimiento-kdf] 1000 lecturas + 100 escrituras: ${duracionMs.toFixed(1)} ms`);
    expect(duracionMs).toBeLessThan(1000);
  });

  it('un arranque con el bloqueo ya guardado no hace trabajo pesado', () => {
    for (let i = 0; i < 5; i++) registrarClaveFallida();
    const inicio = performance.now();
    for (let i = 0; i < 100; i++) {
      expect(puedeIntentarClave().ok).toBe(false);
    }
    const duracionMs = performance.now() - inicio;
    console.log(`[rendimiento-kdf] 100 lecturas con bloqueo activo: ${duracionMs.toFixed(1)} ms`);
    expect(duracionMs).toBeLessThan(500);
    reiniciarIntentosClave();
  });
});
