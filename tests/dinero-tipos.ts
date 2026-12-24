/**
 * Aserciones de tipos del núcleo de dinero (tanda 2): no es un test de
 * vitest, lo verifica `npm run typecheck` (tsconfig incluye tests/).
 * Si una marca deja de proteger, el @ts-expect-error sobra y vue-tsc
 * rompe: la protección queda probada, no solo afirmada.
 */
import {
  pesosGuardados,
  liquidarCentavos,
  costoUnitarioDesdeGuardado,
  cantidadDesde,
  importeGuardado,
  sumarCentavos,
  type Centavos,
  type Cantidad,
} from '../src/utils/dinero';
import { clasificarFiado, inalcanzable } from '../src/types/estados';
import type { Fiado } from '../src/types';

const centavos: Centavos = liquidarCentavos(pesosGuardados(12.34));
const cantidad: Cantidad = cantidadDesde(2);
const costo = costoUnitarioDesdeGuardado(5.5);

// El camino bueno compila: costo × cantidad = importe; centavos + centavos.
export const importeOk = importeGuardado(costo, cantidad);
export const sumaOk = sumarCentavos(centavos, centavos);

// @ts-expect-error una cantidad no es dinero: no se suma a centavos
export const sumaMala = sumarCentavos(centavos, cantidad);
// @ts-expect-error un costo unitario no es una cantidad
export const importeMalo = importeGuardado(costo, costo);
// @ts-expect-error un number pelado no es Centavos sin pasar por el borde
export const centavosPelados: Centavos = 1234;
// @ts-expect-error liquidar exige PesosGuardados, no un number cualquiera
export const liquidadoMalo = liquidarCentavos(12.34);

// Exhaustividad: el switch sobre la unión discriminada cierra con never.
export function saldoSegunClase(f: Fiado): number {
  const c = clasificarFiado(f);
  switch (c.clase) {
    case 'saldado':
      // saldo es el literal 0: asignarlo a 0 compila, a otro número no.
      return c.saldo;
    case 'pendiente':
      return c.saldo;
    case 'inconsistente':
      return 0;
    default:
      return inalcanzable(c);
  }
}
