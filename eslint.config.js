import js from '@eslint/js';
import esbuild from 'esbuild';
import * as espree from 'espree';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

/**
 * Lightweight TypeScript/TSX ESLint parser backed by esbuild + espree,
 * ensuring full compatibility with TypeScript 7.x while enforcing strict
 * security, React Hooks, and code-quality ESLint rules.
 */
const tsEsbuildParser = {
  meta: {
    name: 'esbuild-ts-parser',
    version: '1.0.0',
  },
  parseForESLint(code, options = {}) {
    const filePath = typeof options.filePath === 'string' ? options.filePath : 'file.ts';
    const loader = filePath.endsWith('.tsx') ? 'tsx' : 'ts';
    const transformed = esbuild.transformSync(code, {
      loader,
      jsx: 'automatic',
      target: 'es2022',
      format: 'esm',
    });

    const ast = espree.parse(transformed.code, {
      ecmaVersion: 2022,
      sourceType: 'module',
      loc: true,
      range: true,
      comment: true,
      tokens: true,
    });

    return { ast };
  },
};

export default [
  { ignores: ['dist', 'node_modules'] },
  js.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsEsbuildParser,
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.browser,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-undef': 'off',
      'no-console': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-var': 'error',
      'prefer-const': 'error',
      eqeqeq: ['error', 'always'],
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
];
