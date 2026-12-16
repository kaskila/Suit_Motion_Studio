import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.turbo/**',
      '**/.next/**',
      '**/next-env.d.ts',
      '**/migrations/**',
      'docs/reference/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      // Only packages/config may read process.env (see docs/decisions/0018).
      'no-restricted-properties': [
        'error',
        { object: 'process', property: 'env', message: 'Read settings through @sms/config instead.' },
      ],
    },
  },
  {
    files: ['packages/config/src/**', '**/*.config.ts', '**/test/**'],
    rules: { 'no-restricted-properties': 'off' },
  },
);
