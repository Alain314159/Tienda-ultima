/**
 * Mutación semanal del núcleo de dinero (robustez 2026-12-23, tanda 3).
 *
 * Stryker cambia operadores y constantes del código mutado y exige
 * que algún test lo note: un mutante que sobrevive es un hueco de la
 * suite justo donde una cifra puede mentir en silencio. Solo núcleo
 * de dinero puro o casi puro, nada de pantallas: mutar todo el repo
 * tardaría horas y el ruido taparía la señal.
 *
 * Trampa verificada en el informe de librerías: con el runner de
 * Vitest por debajo de 10.1.1 y Vitest 5, todo mutante «sobrevive»
 * en falso. Por eso el workflow corre antes
 * scripts/verificar-stryker.mjs (versiones instaladas reales) y
 * después comprueba que hubo mutantes muertos: si sobrevive el
 * 100 %, el runner está roto y el workflow se pone rojo en vez de
 * publicar un informe tranquilizador y falso.
 *
 * Corre semanal y manual (.github/workflows/stryker.yml), nunca en
 * PR: es una señal de calidad de la suite, no un gate de entrega.
 * Umbrales sin `break` hasta calibrar con las primeras corridas
 * reales; subir a `break` cuando el score sea estable.
 *
 * @type {import('@stryker-mutator/api/core').PartialStrykerOptions}
 */
export default {
  packageManager: 'npm',
  testRunner: 'vitest',
  vitest: {
    // Config acotada a los tests del núcleo de dinero: con la suite
    // completa (o `related` desde utils/numero, que arrastra casi
    // todo el repo) la corrida inicial tarda minutos y cualquier
    // test de pantalla ajeno la tumba por contención. Ver
    // vitest.stryker.config.ts.
    configFile: 'vitest.stryker.config.ts',
    related: false,
  },
  coverageAnalysis: 'perTest',
  mutate: [
    'src/utils/numero.ts',
    'src/utils/dinero.ts',
    'src/types/estados.ts',
    'src/utils/billetes.ts',
    'src/services/libroDiarioGeneracion.ts',
    'src/services/fifo.ts',
    'src/services/ganancias.ts',
  ],
  reporters: ['clear-text', 'progress', 'html', 'json'],
  htmlReporter: { fileName: 'reports/mutation/index.html' },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  thresholds: { high: 80, low: 60, break: null },
  concurrency: 2,
  timeoutMS: 60000,
  dryRunTimeoutMinutes: 15,
  ignorePatterns: ['dist', 'android', 'coverage', 'test-results'],
  tempDirName: '.stryker-tmp',
  cleanTempDir: true,
};
