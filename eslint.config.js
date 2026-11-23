import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      '**/node_modules/**',
      'apps/api/drizzle/**',
      'apps/web/dev-dist/**',
      '.claude/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  // M16 (ARCHITECTURE §21.1.2, #174): the AI gateway is domain-free and never touches the DB, the
  // file system, the network stack directly or any app code. test/boundary.test.ts reads files.
  {
    files: ['packages/ai-gateway/**/*.ts'],
    ignores: ['packages/ai-gateway/test/boundary.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            'node:fs',
            'fs',
            'node:fs/promises',
            'node:child_process',
            'node:net',
            'node:http',
            'node:https',
            'dexie',
            'react',
          ].map((name) => ({ name, message: 'The AI gateway must stay domain-free (§21.1.2).' })),
          patterns: [
            '@diyaf/*',
            'drizzle-orm',
            'drizzle-orm/*',
            'pg',
            'pg-*',
            'fastify',
            'fastify-*',
            '@fastify/*',
            '**/apps/**',
            '../../apps/**',
          ].map((group) => ({
            group: [group],
            message: 'The AI gateway must stay domain-free (§21.1.2).',
          })),
        },
      ],
    },
  },
  // Only apps/api/src/ai (the host side) talks to the gateway; routes call that folder.
  {
    files: ['apps/**/*.{ts,tsx}'],
    ignores: ['apps/api/src/ai/**', 'apps/api/test/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@diyaf/ai-gateway', '@diyaf/ai-gateway/*'],
              message: 'Import the AI gateway only from apps/api/src/ai (§21.1.2).',
            },
          ],
        },
      ],
    },
  },
);
