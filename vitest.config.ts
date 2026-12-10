// Status: generated, not run
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['node_modules', 'static/**', '.claude/**'],
  },
});
