import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

/**
 * Vitest acotado para Stryker (robustez 2026-12-23, tanda 3).
 *
 * Solo los tests que ejercitan el núcleo de dinero mutado en
 * stryker.config.mjs. Con la suite completa (o con `related`, que
 * desde utils/numero arrastra casi todo el repo) la corrida inicial
 * de Stryker tardaba minutos y un test de pantalla ajeno al dinero
 * la tumbó en local por contención de CPU: ruido, no señal. Aquí
 * cada mutante lo juzgan los tests del núcleo, que es lo que se
 * quiere medir.
 *
 * Replica lo mínimo de vitest.config.ts (entorno, setup, timeout).
 * Si allí cambia el entorno de los tests, replicarlo aquí. Al añadir
 * un archivo mutado a stryker.config.mjs, añadir aquí sus tests.
 */
export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'happy-dom',
    globals: true,
    include: [
      'tests/numero-coma.test.js',
      // Cubre src/utils/dinero.ts y src/types/estados.ts (mutados).
      'tests/dinero-nucleo.test.js',
      'tests/billetes.test.js',
      'tests/fifo.test.js',
      'tests/fifo-mensajes-claros.test.js',
      'tests/libroDiario.test.js',
      'tests/libro-correcciones.test.js',
      'tests/auditoria-dinero.test.js',
      'tests/property.test.js',
      'tests/utils.test.js',
    ],
    setupFiles: ['./tests/setup.js'],
    // TZ fija de La Habana: hay tests del núcleo que fijan
    // process.env.TZ en caliente y en el worker reutilizado de
    // Stryker Node ya cacheó la zona UTC, así que fallaban solo
    // dentro de Stryker. Con la TZ del proceso en America/Havana
    // (la del teléfono real) pasan igual que en la suite normal.
    env: { TZ: 'America/Havana' },
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});
