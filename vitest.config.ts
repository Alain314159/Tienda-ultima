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
      // nunca bajar. Medido en CI el 2026-12-15 (oleada 2, run
      // 49669756834): lineas 84.8 / funciones 80.53 / statements 82.46 /
      // branches 74.91. Oleada 3: branches 64 -> 72 y functions 75 -> 78
      // (margen ~2.5-3 puntos para no cazarnos con flakes); lineas y
      // statements se quedan.
      thresholds: {
        lines: 82,
        functions: 78,
        statements: 80,
        branches: 72,
      },
    },
  },
});
