import { configDefaults, defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

/**
 * Suite solo-empleados dormida (ADR-0015, dormir de verdad
 * 2026-12-22): estos archivos prueban únicamente el sistema de
 * cuentas/empleados/turnos con la llave encendida (mock de
 * `src/features`). No corren en la suite por defecto ni en CI; se
 * corren aparte con `npm run test:empleados` (y hay que correrlos al
 * tocar el código dormido y antes de reactivar la llave, ver
 * ADR-0015).
 *
 * NO están aquí los archivos que mockean la llave a encendida pero
 * protegen caminos vivos (sync de fondo 45 s, tiempo real, canal
 * WiFi, validación del servidor, precio congelado del carrito,
 * conflictos, correo/Google…): esos siguen en la suite por defecto.
 * Tampoco `cuentas-desactivadas.test.js`, que afirma el estado
 * oculto con la llave real apagada.
 */
const TESTS_EMPLEADOS_DORMIDOS = [
  'tests/avisos-bloqueo.test.js',
  'tests/cierre-dia.test.js',
  'tests/credencial-renovacion.test.js',
  'tests/emparejamiento-empleado.test.js',
  'tests/empleado-usuario-clave.test.js',
  'tests/empleados-rendimiento.test.js',
  'tests/empleados-servicio.test.js',
  'tests/equipo.test.js',
  'tests/modo-empleado.test.js',
  'tests/modo-empleado-v2.test.js',
  'tests/revocacion.test.js',
  'tests/sesion-empleado.test.js',
  'tests/sync-turnos.test.js',
  'tests/tienda-ahora.test.js',
  'tests/turnos-empleados.test.js',
  'tests/turnos.test.js',
  'tests/ventas-por-empleado.test.js',
  'tests/vinculacion-resube.test.js',
];

/**
 * Código dormido fuera del denominador de cobertura de la suite por
 * defecto: con la llave apagada no se ejecuta (ni se precachea), así
 * que medirlo aquí solo castigaba la cobertura del código vivo o la
 * inflaba con tests dormidos. Los umbrales NO bajan: la cobertura que
 * se exige es la del código vivo. Al correr `test:empleados` la
 * cobertura no se mide (sin --coverage).
 *
 * Ojo: `src/services/cierreDia.ts` y `src/components/cuentaNube/**`
 * NO están en la lista aunque suenan a dormidos: cierreDia lo usa el
 * cierre vivo de Caja (useCierresStore) y el composable de cuenta
 * nube se instancia en el panel vivo; excluirlos escondía código
 * vivo del denominador (revisión P3, 2026-12-22).
 */
const SRC_EMPLEADOS_DORMIDO = [
  'src/stores/useEmpleadoStore.ts',
  'src/stores/useEquipoStore.ts',
  'src/stores/useTurnosStore.ts',
  'src/stores/useAvisosStore.ts',
  'src/services/sesionEmpleado.ts',
  'src/services/empleados.ts',
  'src/services/revocacion.ts',
  'src/services/tiendaAhora.ts',
  'src/services/avisos.ts',
  'src/components/PanelTurno.vue',
  'src/views/EquipoView.vue',
  'src/views/TiendaAhoraView.vue',
  'src/views/TurnosEmpleadosView.vue',
];

const soloEmpleados = process.env.TIENDA_TEST_EMPLEADOS === '1';

export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'happy-dom',
    globals: true,
    include: soloEmpleados ? TESTS_EMPLEADOS_DORMIDOS : ['tests/**/*.test.js'],
    exclude: soloEmpleados ? [...configDefaults.exclude] : [...configDefaults.exclude, ...TESTS_EMPLEADOS_DORMIDOS],
    setupFiles: ['./tests/setup.js'],
    // mathjs/MiniSearch y happy-dom son lentos en runners CI fríos o FS lento:
    // 15s evita falsos positivos por timeout sin enmascarar cuelgos reales.
    // La suite dormida de empleados tiene más margen: el primer
    // import() dinámico del grafo dormido (guard del router) paga la
    // transformación de esos módulos dentro del test que lo dispara.
    testTimeout: soloEmpleados ? 60000 : 15000,
    hookTimeout: soloEmpleados ? 60000 : 15000,
    // C-P9 (lote r16, 2026-12-07): NO usar `isolate: false` aunque el log
    // de Vitest lo sugiera. Medido en r16 con los mismos 30 archivos:
    // con aislamiento 387/387 en 530 s; sin él 380/387 en 100 s — 7 tests
    // fallan por fuga de estado entre archivos (mocks de
    // LocalNotifications/Capacitor y singletons compartidos en el worker).
    // La velocidad no compensa romper la suite; si algún día se adopta,
    // primero hay que aislar ese estado (mocks por archivo, sin singletons).
    coverage: {
      provider: 'v8',
      // Informe aunque algún test falle: sin esto, un flake de timeout
      // en la suite completa deja la cobertura sin medir.
      reportOnFailure: true,
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: './coverage',
      include: ['src/**'],
      exclude: ['src/main.ts', 'src/env.d.ts', 'src/shims/**', ...SRC_EMPLEADOS_DORMIDO],
      // Umbrales anti-regresion (trinquete): subir al mejorar la suite,
      // nunca bajar. Medido en CI el 2026-12-15 (oleada 2, run
      // 49669756834): lineas 84.8 / funciones 80.53 / statements 82.46 /
      // branches 74.91. Oleada 3: branches 64 -> 72 y functions 75 -> 78
      // (margen ~2.5-3 puntos para no cazarnos con flakes); lineas y
      // statements se quedan. Dormir de verdad (2026-12-22): el
      // denominador es solo código vivo (SRC_EMPLEADOS_DORMIDO fuera)
      // y los umbrales se quedan igual.
      thresholds: {
        lines: 82,
        functions: 78,
        statements: 80,
        branches: 72,
      },
    },
  },
});
