/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * The ASP.NET API's development HTTP port. The SPA is served from the API's
 * origin in production, so there is no CORS to configure there; in development
 * Vite proxies the API paths to it instead.
 */
const API_ORIGIN = process.env['MEDICORE_API_ORIGIN'] ?? 'http://localhost:5080';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // Root-relative, so the config needs no Node path APIs: Vite resolves `/src/…`
    // against the project root in dev, build and Vitest alike.
    alias: { '@': '/src' },
    // The ported grid and export packages are consumed as source from the
    // workspace; one React instance, or their hooks break with "invalid hook call".
    dedupe: ['react', 'react-dom'],
  },
  server: {
    port: 5173,
    // Fail rather than drift to the next free port: a silently moved port means
    // the browser talks to whatever else is running there.
    strictPort: true,
    proxy: {
      // changeOrigin stays false: the API sees the browser's Host, which keeps the
      // refresh cookie (SameSite=Strict, Path=/api/auth) on the SPA's origin.
      '/api': { target: API_ORIGIN, changeOrigin: false },
      '/health': { target: API_ORIGIN, changeOrigin: false },
      // The clinic's logo and the letter pads' pictures. Patients' files never come this way.
      '/media': { target: API_ORIGIN, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    // Maps for debugging a build, never referenced from it — and left out of a release (MediCore.Api.csproj).
    sourcemap: 'hidden',
    // dist/.vite/manifest.json: what each screen downloads, for the bundle budgets (scripts/check-bundle-budgets.mjs).
    manifest: true,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // Long forms are typed key by key; five seconds is too few on a busy machine.
    testTimeout: 20_000,
    include: ['src/**/*.test.{ts,tsx}'],
    restoreMocks: true,
    css: false,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/test/**',
        'src/main.tsx',
        'src/**/types.ts',
        'src/types/**',
      ],
      reporter: ['text-summary', 'cobertura', 'html'],
      reportsDirectory: 'coverage',
    },
  },
});
