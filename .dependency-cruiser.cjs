/**
 * Fronteras de arquitectura (robustez 2026-12-23, tanda 0/3).
 *
 * dependency-cruiser corre en CI (quality.yml) con baseline:
 * `.dependency-cruiser-known-violations.json` guarda las violaciones
 * que ya existían al activarlo; una violación NUEVA pone CI en rojo.
 * Al corregir violaciones viejas, encoger el baseline con
 * `npm run cruiser:baseline` (modo shrink-only: nunca añade nuevas).
 *
 * Las reglas son pocas y con motivo, no el catálogo entero:
 * - sin ciclos: un ciclo entre módulos hace el orden de carga y el
 *   tree-shaking impredecibles y suele esconder un dueño borroso.
 * - utils/types son hojas: si una utilidad importa un store, deja de
 *   ser reutilizable y arrastra Pinia/Dexie a quien la toque.
 * - services no importa pantallas: el servicio no debe saber qué
 *   vista lo llama.
 * - nada de devDependencies ni módulos irresolubles desde src: eso
 *   en producción es un import roto o peso que no viaja.
 */
module.exports = {
  forbidden: [
    {
      name: 'sin-ciclos',
      severity: 'error',
      comment:
        'Ciclo de dependencias entre módulos. Rompe el ciclo extrayendo lo compartido a un módulo hoja (utils/types) o invirtiendo una de las flechas con inyección.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'utils-es-hoja',
      severity: 'error',
      comment:
        'src/utils no importa stores, services, sync ni pantallas: es la capa hoja. Si necesita estado, recibe el dato por parámetro desde el store que la llama.',
      from: { path: '^src/utils/' },
      to: { path: '^src/(stores|services|sync|views|components|composables|router)/' },
    },
    {
      name: 'types-es-hoja',
      severity: 'error',
      comment:
        'src/types solo importa de src/types y de src/utils (la hoja inferior: numero/dinero no importan types; los clasificadores de estados y precioConDescuento son runtime que vive en types y necesita ese parseo). Nada de stores/services/sync/pantallas: un ciclo real types<->utils lo caza sin-ciclos.',
      from: { path: '^src/types/' },
      to: { path: '^src/', pathNot: '^src/(types|utils)/' },
    },
    {
      name: 'services-sin-pantallas',
      severity: 'error',
      comment:
        'src/services no importa vistas ni componentes: el servicio no sabe qué pantalla lo llama. La pantalla llama al servicio o al store, nunca al revés.',
      from: { path: '^src/services/' },
      to: { path: '^src/(views|components)/' },
    },
    {
      name: 'sin-dev-dependencies',
      severity: 'error',
      comment:
        'src no importa devDependencies: en el build de producción ese paquete no viaja o viaja por accidente. Mueve la dependencia a dependencies si la app la necesita de verdad.',
      from: { path: '^src/' },
      to: { dependencyTypes: ['npm-dev'] },
    },
    {
      name: 'sin-irresolubles',
      severity: 'error',
      comment:
        'Import que no resuelve a ningún módulo: typo, archivo movido o dependencia sin instalar. Corrige la ruta o instala el paquete.',
      from: { path: '^src/' },
      to: { couldNotResolve: true, pathNot: '^virtual:' }, // virtual:pwa-register lo genera vite-plugin-pwa
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '\\.(css|scss)$' },
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
      extensions: ['.ts', '.vue', '.js', '.mjs', '.json'],
    },
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
};
