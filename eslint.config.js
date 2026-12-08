import pluginVue from 'eslint-plugin-vue';
import vuePrettier from '@vue/eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default [
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'android/**',
      'public/**',
      '**/*.bak',
      '**/*.bak-*',
      'scripts-migrar-ts.py',
    ],
  },
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/recommended'],
  {
    files: ['**/*.{ts,mts,cts,tsx,vue}'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        ecmaVersion: 'latest',
        sourceType: 'module',
        extraFileExtensions: ['.vue'],
      },
    },
    rules: {
      // TypeScript se valida con vue-tsc; en ESLint solo reglas de bugs.
      // R4 P8: no-explicit-any en warn (hoy hay 0 `any` en src/): el
      // `any` nuevo se ve en el lint en vez de colarse en silencio.
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-empty-object-type': 'off',
    },
  },
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
        Capacitor: 'readonly',
      },
    },
    rules: {
      // Reglas que cazan bugs reales
      'vue/no-undef-properties': 'error',
      'vue/no-dupe-keys': 'error',
      'vue/no-duplicate-attributes': 'error',
      'vue/no-mutating-props': 'error',
      'vue/no-ref-as-operand': 'error',
      'vue/no-side-effects-in-computed-properties': 'off',
      'vue/no-reserved-keys': 'off',
      'vue/no-unused-refs': 'warn',
      'vue/no-use-v-if-with-v-for': 'warn',
      'vue/require-v-for-key': 'error',
      'vue/valid-v-for': 'error',
      'vue/valid-v-if': 'error',
      'vue/valid-v-model': 'error',

      // JS: bugs reales
      'no-use-before-define': ['error', { functions: false, classes: true, variables: true }],
      'no-shadow': 'warn',
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-undef': 'error',
      'no-dupe-args': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',

      // Estilo relajado (Prettier lo maneja)
      'vue/multi-word-component-names': 'off',
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/html-self-closing': 'off',
      'vue/attributes-order': 'off',
      'vue/html-indent': 'off',
      'vue/html-closing-bracket-newline': 'off',
    },
  },
  {
    // En TS/Vue las reglas base duplican a @typescript-eslint (falsos positivos
    // en posiciones de tipo); se delega a la versión consciente de tipos.
    // no-undef: los nombres de tipos DOM (RequestInit, etc.) no son globals
    // de runtime; vue-tsc ya valida referencias no definidas en TS/Vue.
    files: ['**/*.{ts,mts,cts,tsx,vue}'],
    rules: {
      'no-unused-vars': 'off',
      'no-shadow': 'off',
      'no-undef': 'off',
      '@typescript-eslint/no-shadow': 'warn',
    },
  },
  {
    // En JS plano manda la regla base; evitar duplicado con la de TS
    // (también para .mjs: si no, la regla TS dispara en error por los
    // `_` que la base permite con argsIgnorePattern).
    files: ['**/*.{js,mjs}'],
    rules: {
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-shadow': 'off',
    },
  },
  vuePrettier,
];
