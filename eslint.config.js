import pluginVue from 'eslint-plugin-vue';
import vuePrettier from '@vue/eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Reglas anti-recaída propias (robustez 2026-12-23, tanda 0).
 *
 * Son reglas locales porque `no-restricted-syntax` mezclaría las tres
 * prohibiciones en un solo contador y el baseline no distinguiría una
 * recaída de otra. Cada mensaje dice la alternativa, no solo el veto.
 *
 * Baseline: las violaciones que ya existían al activarlas viven en
 * `eslint-suppressions.json` (supresiones masivas de ESLint, por
 * archivo y regla). Una violación NUEVA por encima del baseline pone
 * el lint en rojo; al eliminar violaciones viejas, podar el baseline
 * con `npm run lint:podar-baseline` para que el trinquete baje.
 */
const METODOS_ESCRITURA_DEXIE = new Set([
  'put',
  'add',
  'bulkPut',
  'bulkAdd',
  'update',
  'delete',
  'bulkDelete',
  'clear',
  'modify',
]);

/** Nombre de la propiedad de un MemberExpression no calculado, o null. */
function nombrePropiedad(nodo) {
  if (!nodo || nodo.type !== 'MemberExpression' || nodo.computed) return null;
  return nodo.property.type === 'Identifier' ? nodo.property.name : null;
}

/** ¿La cadena `db.tabla.where(...).modify()` / `db.table('x').put()` nace en `db`? */
function naceEnDb(nodo) {
  let actual = nodo;
  while (actual) {
    if (actual.type === 'Identifier') return actual.name === 'db';
    if (actual.type === 'MemberExpression') actual = actual.object;
    else if (actual.type === 'CallExpression') actual = actual.callee;
    else return false;
  }
  return false;
}

const pluginTienda = {
  rules: {
    'no-parse-float': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Prohíbe parseFloat fuera de los parsers sancionados de dinero/número.',
        },
        schema: [],
        messages: {
          prohibido:
            'parseFloat trunca en la coma decimal (parseFloat("1,50") es 1) y acepta basura tras el número. ' +
            'Para dinero usa nDinero() y para cantidades n(), ambos de src/utils/numero.ts.',
        },
      },
      create(context) {
        return {
          CallExpression(node) {
            const callee = node.callee;
            const esGlobal = callee.type === 'Identifier' && callee.name === 'parseFloat';
            const esMetodo = nombrePropiedad(callee) === 'parseFloat';
            if (esGlobal || esMetodo) context.report({ node, messageId: 'prohibido' });
          },
        };
      },
    },
    'no-as-unknown-as': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Prohíbe casts nuevos `as unknown as` por encima del baseline.',
        },
        schema: [],
        messages: {
          prohibido:
            'Cast `as unknown as` nuevo: apaga el chequeo de tipos justo donde un dato puede venir mal. ' +
            'Valida en la frontera (esquema/guard de tipo) o corrige el tipo de origen; si es inevitable, ' +
            'justifícalo y actualiza el baseline en el mismo cambio.',
        },
      },
      create(context) {
        return {
          TSAsExpression(node) {
            const interior = node.expression;
            if (interior.type !== 'TSAsExpression') return;
            const tipo = interior.typeAnnotation;
            const esUnknown =
              tipo.type === 'TSUnknownKeyword' ||
              (tipo.type === 'TSTypeReference' &&
                tipo.typeName.type === 'Identifier' &&
                tipo.typeName.name === 'unknown');
            if (esUnknown) context.report({ node, messageId: 'prohibido' });
          },
        };
      },
    },
    'no-escritura-dexie-directa': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Prohíbe escrituras Dexie directas desde vistas y componentes.',
        },
        schema: [],
        messages: {
          prohibido:
            'Escritura Dexie directa desde la pantalla: se salta el store dueño de la tabla (invariantes, ' +
            'espejos de caja/libro y seguimiento de sync viven ahí). Añade o usa la acción del store ' +
            'correspondiente en src/stores/ y llámala desde aquí. Las lecturas directas sí están permitidas.',
        },
      },
      create(context) {
        return {
          CallExpression(node) {
            const callee = node.callee;
            // db.tabla.put/add/... y db.tabla.where(...).modify/delete
            const metodo = nombrePropiedad(callee);
            if (metodo && METODOS_ESCRITURA_DEXIE.has(metodo) && naceEnDb(callee.object)) {
              context.report({ node, messageId: 'prohibido' });
              return;
            }
            // P(db.tabla, fila): el helper de persistencia escribiendo la tabla.
            const primerArg = node.arguments[0];
            if (
              callee.type === 'Identifier' &&
              callee.name === 'P' &&
              primerArg &&
              primerArg.type === 'MemberExpression' &&
              naceEnDb(primerArg)
            ) {
              context.report({ node, messageId: 'prohibido' });
            }
          },
        };
      },
    },
  },
};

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
  {
    // Anti-recaída en todo el código de la app. Los únicos parseFloat
    // legítimos son los parsers sancionados (numero.ts) y el formateo
    // de solo lectura (formato.ts); el resto pasa por n()/nDinero().
    files: ['src/**/*.{ts,vue}'],
    plugins: { tienda: pluginTienda },
    rules: {
      'tienda/no-parse-float': 'error',
      'tienda/no-as-unknown-as': 'error',
    },
  },
  {
    files: ['src/utils/numero.ts', 'src/utils/formato.ts'],
    rules: {
      'tienda/no-parse-float': 'off',
    },
  },
  {
    // Las pantallas leen de Dexie si lo necesitan, pero escriben a
    // través del store dueño. Baseline 2026-12-23: 20 escrituras en
    // ComprasView, InventarioView y GastoForm (eslint-suppressions.json).
    files: ['src/views/**/*.{ts,vue}', 'src/components/**/*.{ts,vue}'],
    plugins: { tienda: pluginTienda },
    rules: {
      'tienda/no-escritura-dexie-directa': 'error',
    },
  },
];
