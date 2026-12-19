import prettierSkipFormatting from '@vue/eslint-config-prettier/skip-formatting'
import { defineConfigWithVueTs, vueTsConfigs } from '@vue/eslint-config-typescript'
import pluginVue from 'eslint-plugin-vue'

/**
 * Modules the plan CLI loads under Node. Guarding each file's own imports
 * guards what they pull in too, since everything they may import is on the list.
 */
const HEADLESS_SOURCES = [
  'src/engine/**/*.ts',
  'src/schema/**/*.ts',
  'src/types/**/*.ts',
  'src/utils/**/*.ts',
  'src/devices/**/*.ts',
  'src/export/svgExport.ts',
  'src/export/svgPrimitives.ts',
  'src/export/legend.ts',
  'src/export/exportLocale.ts',
  'src/export/exportTheme.ts',
  'src/export/jsonExport.ts',
]

const BROWSER_GLOBALS = [
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'FileReader',
]

const HEADLESS_MESSAGE =
  'Headless modules run in the plan CLI under Node: no Vue, Pinia, persistence or UI code.'

export default defineConfigWithVueTs(
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**'],
  },
  pluginVue.configs['flat/recommended'],
  vueTsConfigs.strict,
  prettierSkipFormatting,
  {
    rules: {
      'vue/multi-word-component-names': ['error', { ignores: ['App'] }],
    },
  },
  {
    files: HEADLESS_SOURCES,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'vue',
                'pinia',
                'vue-router',
                '@/api/*',
                '@/persistence/*',
                '@/stores/*',
                '@/composables/*',
                '@/components/*',
                '@/pages/*',
              ],
              message: HEADLESS_MESSAGE,
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...BROWSER_GLOBALS.map((name) => ({ name, message: HEADLESS_MESSAGE })),
      ],
    },
  },
  {
    files: ['cli/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'vue',
                'pinia',
                'vue-router',
                '@/persistence/plans',
                '@/persistence/assets',
                '@/persistence/browser/*',
                '@/stores/*',
                '@/composables/*',
                '@/components/*',
                '@/pages/*',
              ],
              message:
                'The plan CLI runs under Node: use the headless modules and the REST adapter directly.',
            },
          ],
        },
      ],
    },
  },
)
