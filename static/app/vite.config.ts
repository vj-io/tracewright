// Status: generated, not run
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const shared = here('../../src/shared');
// The mock backend reads the demo fixture and the canonical names from the repository root.
const fixtures = here('../../test/fixtures');
const names = here('../../names.json');

export default defineConfig(({ mode }) => ({
  // Relative asset paths: Forge serves the build from an iframe under its own path.
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': shared,
      // Mock and test runs swap the Forge bridge for an in-memory fake. The production
      // build never sees this alias, so the mock is not bundled.
      ...(mode === 'mock' || mode === 'test'
        ? { '@forge/bridge': here('./src/mock/bridge.ts') }
        : {}),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    fs: { allow: [here('.'), shared, fixtures, names] },
  },
  build: { outDir: 'build', emptyOutDir: true, chunkSizeWarningLimit: 4000 },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
  },
}));
