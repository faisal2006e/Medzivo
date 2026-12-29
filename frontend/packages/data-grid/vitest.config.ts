import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Component tests render the grid; pure-module tests do not care.
    environment: 'jsdom',
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
    restoreMocks: true,
    // The grid debounces its fetches by 500 ms, so component tests wait on
    // real timers; give them room.
    testTimeout: 15_000,
  },
});
