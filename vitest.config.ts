import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'packages/platinum/**/*.test.ts',
      'apps/**/*.test.ts',
      'tests/**/*.test.ts',
    ],
  },
});
