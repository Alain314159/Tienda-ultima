/**
 * Textos de superficie para corregir un arqueo (salida a errores
 * §3.3): contexto del diálogo, resumen en una frase simple y línea de
 * rastro en el historial. Sin jerga: se dice «caja», «contado» y
 * «lo que el sistema esperaba»; nada de compensatorio ni asiento.
 * Funciones puras para poder probar las frases sin montar la vista.
 */
import type { Arqueo } from '../../types';
import { clasificarArqueo, inalcanzable } from '../../types';
import type { CorreccionArqueo } from '../../types/correcciones';
import { n, m } from '../../utils/numero';
import { fmt, fmtFecha, fmtFH } from '../../utils/formato';
import { fechaEnPeriodoCerrado } from '../../utils/periodo';

/**
 * Contado vigente de un arqueo. En filas viejas/importadas sin
 * `cajaFisica` se deriva de lo esperado + la diferencia guardada,
 * igual que hace el store al corregir: precargar 0 en el diálogo
 * haría creer que no había efectivo.
 */
export function fisicaArqueo(a: Arqueo): number {
  return a.cajaFisica !== undefined && a.cajaFisica !== null && isFinite(Number(a.cajaFisica))
    ? m(a.cajaFisica)
    : m(n(a.cajaSistema) + n(a.faltanteSobrante));
}

/** Línea de contexto del diálogo: cuándo, esperado y contado. */
export function contextoCorregirArqueo(a: Arqueo): string {
  const cuando = fmtFH(a.fecha);
  let texto =
    'Arqueo' +
    (cuando ? ' del ' + cuando : '') +
    ' · el sistema esperaba ' +
    fmt(a.cajaSistema) +
    ' · contaste ' +
    fmt(fisicaArqueo(a));
  if (a.nota) texto += ' · ' + a.nota;
  const clasificado = clasificarArqueo(a);
  switch (clasificado.clase) {
    case 'anulado':
      texto += ' · anulado';
      break;
    case 'cuadrado':
    case 'sobrante':
    case 'faltante':
    case 'sin-datos':
      break;
    default:
      inalcanzable(clasificado);
  }
  return texto;
}

/** Aviso si el arqueo se contó por billetes (ese conteo se quita). */
export function avisoBilletesArqueo(a: Arqueo): string {
  if (!a.billetes || Object.keys(a.billetes).length === 0) return '';
  return 'Este arqueo se contó por billetes; al corregir el total, ese conteo se quita y queda guardado en el historial del arqueo.';
}

/**
 * Resumen vivo en una frase simple: cuánto se mueve la caja y en
 * cuánto queda. Si quedaría negativa lo avisa en la misma frase (se
 * permite guardar: ese dinero ya se usó y bloquear dejaría el error
 * sin salida). Si el arqueo es de un período ya cerrado, añade que
 * la corrección se registra hoy, sin bloquear.
 *
 * `anulando` es el botón «Anular» del diálogo; teclear a mano lo que
 * el sistema esperaba llega con `anulando: false` y se trata igual:
 * manda el valor.
 */
export function resumenCorregirArqueo(
  a: Arqueo,
  valor: number,
  anulando: boolean,
  saldoCaja: number,
  periodoInicio: string
): string {
  const delta = m(n(valor) - fisicaArqueo(a));
  const queda = m(n(saldoCaja) + delta);
  const esAnulacion = anulando || m(n(valor)) === m(n(a.cajaSistema));
  const mueve = delta > 0 ? 'subirá ' + fmt(delta) : delta < 0 ? 'bajará ' + fmt(Math.abs(delta)) : 'quedará igual';
  let frase: string;
  if (esAnulacion && delta !== 0) {
    frase = 'El arqueo quedará anulado: la caja ' + mueve + ', como si la diferencia no hubiera existido';
  } else if (delta === 0) {
    frase = 'La caja quedará igual';
  } else {
    frase = 'La caja ' + mueve;
  }
  if (queda < 0) {
    frase += '. Ojo: la caja quedará en ' + fmt(queda) + ' porque ese dinero ya se usó';
  } else {
    frase += ' y quedará en ' + fmt(queda);
  }
  frase += '.';
  if (fechaEnPeriodoCerrado(a.fecha, periodoInicio)) {
    frase += ' Ese arqueo es de un período ya cerrado: la corrección se registra hoy.';
  }
  return frase;
}

/** Línea de rastro bajo el arqueo en el historial. */
export function textoRastroArqueo(c: CorreccionArqueo): string {
  const cuando = fmtFecha(c.fecha);
  let texto =
    'Corregido' +
    (cuando ? ' el ' + cuando : '') +
    ': era ' +
    fmt(c.antesFisica) +
    ', quedó ' +
    fmt(c.despuesFisica) +
    ' · ' +
    c.motivo;
  if (c.billetesAntes && Object.keys(c.billetesAntes).length > 0) {
    texto += ' · el conteo por billetes de antes queda guardado aquí';
  }
  return texto;
}
