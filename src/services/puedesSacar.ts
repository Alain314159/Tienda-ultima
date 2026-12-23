/**
 * «Puedes sacar ahora» (oleada 1, pruebas web #3/#28): lo que el dueño
 * puede sacar HOY nunca supera el efectivo real del cajón.
 *
 * `disponibleDueno` (ganancia + capital que quedan) es patrimonio: parte
 * puede estar en mercancía o en fiados por cobrar, y eso no se puede
 * sacar hasta que entre a caja. Antes Inicio mostraba ese patrimonio
 * como «Puedes sacar» ($1,500 con la caja a $0) y al sacar el error
 * decía «Máximo 1170» con $450 en caja: la cifra mentía. Aquí vive la
 * única cuenta que usan Inicio, Caja y el error al sacar, para que las
 * tres digan lo mismo.
 */
import { n, m } from '../utils/numero';
import { fmt } from '../utils/formato';

/** Lo que se puede sacar ahora: el menor entre lo tuyo y el efectivo. */
export function puedesSacarAhora(disponibleDueno: number, efectivoEnCaja: number): number {
  return m(Math.max(0, Math.min(n(disponibleDueno), n(efectivoEnCaja))));
}

/**
 * Lo tuyo que NO está en efectivo en el cajón (está en mercancía o por
 * cobrar): se nombra aparte, nunca como dinero para sacar.
 */
export function noEstaEnEfectivo(disponibleDueno: number, efectivoEnCaja: number): number {
  return m(Math.max(0, n(disponibleDueno) - puedesSacarAhora(disponibleDueno, efectivoEnCaja)));
}

/**
 * Mensaje al intentar sacar más de lo que se puede: el máximo que se
 * anuncia es siempre el efectivo real (o lo tuyo, si es menos), nunca
 * el patrimonio con mercancía y fiados dentro.
 */
export function mensajeMaximoSacar(disponibleDueno: number, efectivoEnCaja: number): string {
  const maximo = puedesSacarAhora(disponibleDueno, efectivoEnCaja);
  const resto = noEstaEnEfectivo(disponibleDueno, efectivoEnCaja);
  if (resto > 0) {
    return (
      'Solo puedes sacar ahora ' +
      fmt(maximo) +
      ': es el efectivo que hay en caja. Tienes ' +
      fmt(resto) +
      ' más en la tienda, pero no está en efectivo en el cajón (está en mercancía o por cobrar) ' +
      'y no se puede sacar hasta que entre a caja.'
    );
  }
  return (
    'Solo puedes sacar ahora ' +
    fmt(maximo) +
    ': es lo que queda tuyo para sacar (ganancia y dinero metido). En caja hay ' +
    fmt(Math.max(0, n(efectivoEnCaja))) +
    ' en efectivo.'
  );
}
