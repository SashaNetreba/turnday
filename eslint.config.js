// @ts-check
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      'reports/**',
      // Test output, at any depth (Playwright writes into tests/e2e/).
      '**/playwright-report/**',
      '**/test-results/**',
      '**/allure-results/**',
      // Only at the root: tools/allure-report is code.
      'allure-report/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            '*.js',
            '*.cjs',
            'packages/*/vitest.config.ts',
            'apps/*/vitest.config.ts',
            'apps/web/vite.config.ts',
            'tools/*/vitest.config.ts',
          ],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    files: ['**/*.js', '**/*.cjs'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    files: ['**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { module: 'writable', require: 'readonly' },
    },
  },
  {
    // CLAUDE.md: time is passed in, never read from the system in the domain (Clock port planned, comes with the API/adapters).
    files: ['packages/domain/{src,test}/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          message:
            'Do not read the system clock in the domain — pass the time in (Clock port planned, comes with the API/adapters).',
        },
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message:
            'Do not read the system clock in the domain — pass the time in (Clock port planned, comes with the API/adapters).',
        },
      ],
    },
  },
  prettier,
);
