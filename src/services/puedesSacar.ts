/**
 * Retiro máximo (oleada 1, pruebas web #3/#28): lo que el dueño
 * puede retirar hoy nunca supera el efectivo real en caja.
 *
 * `disponibleDueno` (ganancia + capital que quedan) es patrimonio: parte
 * puede estar en mercancía o en fiados por cobrar, y eso no se puede
 * retirar hasta que se convierta en efectivo. Antes Inicio mostraba ese
 * patrimonio como retirable ($1,500 con la caja a $0) y al retirar el error
 * decía «Máximo 1170» con $450 en caja: la cifra mentía. Aquí vive la
 * única cuenta que usan Inicio, Caja y el error al retirar, para que las
 * tres digan lo mismo.
 */
import { n, m } from '../utils/numero';
import { fmt } from '../utils/formato';

/** Retiro máximo: el menor entre el saldo disponible y el efectivo. */
export function puedesSacarAhora(disponibleDueno: number, efectivoEnCaja: number): number {
  return m(Math.max(0, Math.min(n(disponibleDueno), n(efectivoEnCaja))));
}

/**
 * Saldo que no está en efectivo en caja (está en mercancía o cuentas
 * por cobrar): se nombra aparte, nunca como importe retirable.
 */
export function noEstaEnEfectivo(disponibleDueno: number, efectivoEnCaja: number): number {
  return m(Math.max(0, n(disponibleDueno) - puedesSacarAhora(disponibleDueno, efectivoEnCaja)));
}

/**
 * Mensaje al intentar retirar más de lo posible: el máximo que se
 * anuncia es siempre el efectivo real (o lo tuyo, si es menos), nunca
 * el patrimonio con mercancía y fiados dentro.
 */
export function mensajeMaximoSacar(disponibleDueno: number, efectivoEnCaja: number): string {
  const maximo = puedesSacarAhora(disponibleDueno, efectivoEnCaja);
  const resto = noEstaEnEfectivo(disponibleDueno, efectivoEnCaja);
  if (resto > 0) {
    return (
      'El retiro máximo es ' +
      fmt(maximo) +
      ', equivalente al efectivo en caja. Hay ' +
      fmt(resto) +
      ' adicionales en la tienda en mercancía o cuentas por cobrar; podrán retirarse cuando se conviertan en efectivo.'
    );
  }
  return (
    'El retiro máximo es ' +
    fmt(maximo) +
    ': es el saldo disponible para retirar (ganancia disponible e inversión). El efectivo en caja es ' +
    fmt(Math.max(0, n(efectivoEnCaja))) +
    '.'
  );
}
