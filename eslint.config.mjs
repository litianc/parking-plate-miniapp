import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['node_modules/**', 'dist/**', 'build/**', '.wrangler/**', 'eslint.config.mjs'],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      eqeqeq: ['error', 'always'],
      'no-eval': 'error',
      'no-new-func': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['src/**/*.ts'],
    rules: {
      // Tier-1 Privacy Guardrail: owner's real phone number must never exist in runtime code/types
      'id-denylist': ['error', 'ownerPhone', 'ownerMobile', 'realPhone', 'emergencyPhone'],
      // Cloudflare Workers & Security Guardrails
      'no-restricted-globals': [
        'error',
        {
          name: 'process',
          message:
            'Cloudflare Workers 代码禁止读取全局 process，请通过 handler 的 env: Env 参数读取绑定与密钥。',
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message:
            '安全红线：禁止使用 Math.random()，请使用 WebCrypto crypto.getRandomValues() 生成密码学安全随机数。',
        },
        {
          property: 'passThroughOnException',
          message:
            'Cloudflare Workers 规范：禁止使用 passThroughOnException()，请使用显式 try/catch 返回结构化错误。',
        },
      ],
    },
  },
  {
    files: ['tests/**/*.ts'],
    rules: {
      // Allow unbound method mocks and async mock handlers in Vitest tests
      '@typescript-eslint/unbound-method': 'off',
      '@typescript-eslint/require-await': 'off',
    },
  },
);
