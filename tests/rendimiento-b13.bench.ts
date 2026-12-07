/**
 * Rendimiento del lote B13 (A-M2/A-M4).
 *
 * Los cambios de accesibilidad no deben costar nada en caliente: el
 * comportamiento de scroll se decide con un `matchMedia` por llamada
 * y el anuncio assertivo de errores es una escritura en el DOM (una
 * `getElementById` + `textContent`), sin re-render de Vue ni
 * observadores. Se mide con el fixture `bench` de Vitest 5 (Tinybench,
 * ver skill vitest → references/features-benchmarking.md).
 *
 * Se corre aparte de la suite: `npx vitest bench tests/rendimiento-b13.bench.ts`
 * (los *.bench.ts no entran en `npm test`). Los umbrales son laxos a
 * propósito (1.000 ops/s) para no cazar flakes del runner: lo que se
 * registra es el orden de magnitud real (decenas de miles de ops/s).
 */
import { expect, test, vi } from 'vitest';
import { toast } from 'vue-sonner';
import { comportamientoScroll } from '../src/utils/navegacion';
import { anunciarErrorCritico, toastMsg } from '../src/utils/toast';
import { TOAST } from '../src/constants';

test('rendimiento B13: scroll reducido y anuncio assertivo son baratos', async ({ bench }) => {
  document.body.innerHTML = '<div id="anuncios-errores" role="alert" aria-live="assertive"></div>';
  // vue-sonner devuelve string | number: el mock debe devolverlo.
  vi.spyOn(toast, 'error').mockImplementation(() => '');
  vi.spyOn(toast, 'success').mockImplementation(() => '');

  const scroll = await bench('comportamientoScroll', () => {
    comportamientoScroll();
  }).run();

  const anuncio = await bench('anunciarErrorCritico', () => {
    anunciarErrorCritico('Error de prueba');
  }).run();

  const toastError = await bench('toastMsg error (con anuncio assertivo)', () => {
    toastMsg('Error de prueba', TOAST.BAD);
  }).run();

  // Registro legible en la salida del bench (números reales de la pasada).
  console.log(
    'B13 perf (ops/s): scroll=%s anuncio=%s toast-error=%s',
    Math.round(scroll.throughput.mean),
    Math.round(anuncio.throughput.mean),
    Math.round(toastError.throughput.mean)
  );

  // Umbrales laxos anti-flake: cada pieza debe superar 1.000 ops/s
  // (en la práctica son 2-3 órdenes de magnitud más).
  expect(scroll.throughput.mean).toBeGreaterThan(1000);
  expect(anuncio.throughput.mean).toBeGreaterThan(1000);
  expect(toastError.throughput.mean).toBeGreaterThan(1000);
});
