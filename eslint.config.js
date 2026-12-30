import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['**/dist/', 'test-results/', 'playwright-report/', 'apps/*/public/sw.js'] },
  js.configs.recommended,
  { files: ['scripts/**'], languageOptions: { globals: { console: 'readonly', Buffer: 'readonly', process: 'readonly', URL: 'readonly', fetch: 'readonly' } } },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommended, reactHooks.configs.flat.recommended],
    languageOptions: { parserOptions: { projectService: true } },
    // Una Promise dimenticata qui può voler dire una camera non spenta o un consenso non salvato.
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      // Segnala anche il caricamento iniziale dei dati, che qui è voluto.
      'react-hooks/set-state-in-effect': 'off',
    },
  },
  // Nei test le risposte delle funzioni SQL non sono tipizzate.
  { files: ['tests/**'], rules: { '@typescript-eslint/no-explicit-any': 'off' } },
)
