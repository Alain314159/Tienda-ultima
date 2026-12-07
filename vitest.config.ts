import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'happy-dom',
    globals: true,
    include: ['tests/**/*.test.js'],
    setupFiles: ['./tests/setup.js'],
    // mathjs/MiniSearch y happy-dom son lentos en runners CI fríos o FS lento:
    // 15s evita falsos positivos por timeout sin enmascarar cuelgos reales.
    testTimeout: 15000,
    hookTimeout: 15000,
    // C-P9 (lote r16, 2026-12-07): NO usar `isolate: false` aunque el log
    // de Vitest lo sugiera. Medido en r16 con los mismos 30 archivos:
    // con aislamiento 387/387 en 530 s; sin él 380/387 en 100 s — 7 tests
    // fallan por fuga de estado entre archivos (mocks de
    // LocalNotifications/Capacitor y singletons compartidos en el worker).
    // La velocidad no compensa romper la suite; si algún día se adopta,
    // primero hay que aislar ese estado (mocks por archivo, sin singletons).
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: './coverage',
      include: ['src/**'],
      exclude: ['src/main.ts', 'src/env.d.ts', 'src/shims/**'],
      // Umbrales anti-regresion (trinquete): subir al mejorar la suite,
      // nunca bajar. Actual (2026-10-16, 633 tests — campaña de cobertura
      // profunda por áreas): lineas 83.1 / funciones 76.7 / statements 81.1 /
      // branches 65.6. Margen de ~1 punto para no cazarnos con flakes.
      thresholds: {
        lines: 82,
        functions: 75,
        statements: 80,
        branches: 64,
      },
    },
  },
});
