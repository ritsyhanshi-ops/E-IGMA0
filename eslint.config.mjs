import js from '@eslint/js';
import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'public/**/*', 'node_modules/**/*', 'src/**/*.ts', 'firestore.rules.test.ts']
  },
  js.configs.recommended,
  {
    files: ['server.js'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        URL: 'readonly'
      }
    }
  },
  firebaseRulesPlugin.configs['flat/recommended']
];
