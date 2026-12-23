/**
 * Tono de la superficie diaria (corrección de Alain, 2026-12-23):
 * registro serio y profesional, entendible, sin frases infantiles.
 * Terminología vigente: «Capitalizar ganancias», «Retirar ganancias»,
 * «Retirar inversión», «Añadir inversión», «Ganancia disponible»,
 * «Inversión» y «Efectivo en caja». Solo textos: la conducta del
 * dinero no cambia (la cubren capital-oleada2 y sacos-*).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { mensajeMaximoSacar } from '../src/services/puedesSacar';
import { fraseDejarGanancia } from '../src/views/caja/useMovimientoDuenoCaja';

const SUPERFICIE = [
  'src/views/CajaView.vue',
  'src/views/DashboardView.vue',
  'src/views/ComprasView.vue',
  'src/views/caja/useMovimientoDuenoCaja.ts',
  'src/views/caja/useHistorialCaja.ts',
  'src/components/TarjetaPatrimonio.vue',
  'src/components/GastoForm.vue',
  'src/services/puedesSacar.ts',
  'src/stores/useCapitalStore.ts',
];

// Frases retiradas: no vuelven a la superficie diaria. Las notas de
// filas viejas se normalizan al mostrar (useHistorialCaja) y por eso
// ese archivo conserva los patrones de reconocimiento, no el texto.
const RETIRADAS = [
  'Puedes sacar ahora',
  'Solo puedes sacar',
  'Dejar ganancia en la tienda',
  'Dejó ganancia en la tienda',
  'Ganancia sin retirar',
  'Inversión puesta',
  'Meter dinero',
  'Sacar dinero',
  'Dinero metido',
  'Sacó dinero',
  'se queda trabajando',
  'por sacar',
  'sin sacar',
  'en el cajón',
  'Caja ahora',
  'Tu tienda hoy',
  'Lo pagué de mi bolsillo',
  'Saqué dinero para mí',
];

describe('tono serio y profesional en la superficie diaria', () => {
  it('ninguna frase retirada aparece en los textos de la superficie', () => {
    for (const ruta of SUPERFICIE) {
      const texto = readFileSync(ruta, 'utf8');
      for (const frase of RETIRADAS) {
        // useHistorialCaja reconoce notas viejas para mostrarlas con la
        // terminología vigente; el patrón no es texto de superficie.
        if (ruta.endsWith('useHistorialCaja.ts') && frase === 'Dinero metido') continue;
        expect(texto, ruta + ' contiene «' + frase + '»').not.toContain(frase);
      }
    }
  });

  it('la terminología vigente está en Caja e Inicio', () => {
    const caja = readFileSync('src/views/CajaView.vue', 'utf8');
    for (const termino of [
      'Efectivo en caja',
      'Ganancia disponible',
      'Retirar ganancias',
      'Retirar inversión',
      'Añadir inversión',
      'Capitalizar ganancias',
    ]) {
      expect(caja).toContain(termino);
    }
    const inicio = readFileSync('src/views/DashboardView.vue', 'utf8');
    expect(inicio).toContain('Inversión:');
    expect(inicio).toContain('Ganancia disponible:');
    expect(inicio).toContain('Efectivo en caja');
  });

  it('las frases de consecuencia son sobrias y precisas', () => {
    const capitalizar = fraseDejarGanancia({
      monto: 200,
      gananciaDisponible: 500,
      inversion: 1000,
      saldoCaja: 300,
    });
    expect(capitalizar).toContain('La ganancia disponible quedará en $300.00');
    expect(capitalizar).toContain('la inversión aumentará a $1,200.00');
    expect(capitalizar).toContain('El efectivo en caja no cambia: seguirá en $300.00');

    const exceso = fraseDejarGanancia({ monto: 600, gananciaDisponible: 500, inversion: 0, saldoCaja: 0 });
    expect(exceso).toContain('El monto máximo a capitalizar es $500.00');

    expect(mensajeMaximoSacar(1500, 0)).toContain('El retiro máximo es $0.00');
    expect(mensajeMaximoSacar(1500, 0)).toContain('mercancía o cuentas por cobrar');
    expect(mensajeMaximoSacar(400, 650)).toContain('saldo disponible para retirar (ganancia disponible e inversión)');
  });
});
