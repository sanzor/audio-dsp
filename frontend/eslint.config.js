import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { globalIgnores } from 'eslint/config'

function boundary(files, banned) {
  return {
    files: [files],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: banned.map(([dir, message]) => ({
          group: [`@/${dir}`, `@/${dir}/**`, `**/${dir}/**`],
          message,
        })),
      }],
    },
  }
}

export default tseslint.config([
  globalIgnores(['dist', 'e2e/**']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs['recommended-latest'],
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },
  // Surface boundaries (see agents/architecture.md): editor, creator and app
  // never reach into each other; shared/ depends on none of them.
  boundary('src/editor/**/*.{ts,tsx}', [
    ['creator', 'The editor must not import from the creator surface.'],
    ['app', 'Surfaces must not import from the app shell.'],
  ]),
  boundary('src/creator/**/*.{ts,tsx}', [
    ['editor', 'The creator must not import from the editor surface.'],
    ['app', 'Surfaces must not import from the app shell.'],
  ]),
  boundary('src/shared/**/*.{ts,tsx}', [
    ['editor', 'shared/ must stay surface-agnostic.'],
    ['creator', 'shared/ must stay surface-agnostic.'],
    ['app', 'shared/ must stay surface-agnostic.'],
  ]),
])
