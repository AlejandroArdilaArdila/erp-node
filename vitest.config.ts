import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    // Misma zona horaria que producción (TZ de env.schema.ts): las fechas locales se prueban en hora de Colombia.
    env: { TZ: 'America/Bogota' },
    root: './',
    include: ['apps/**/*.spec.ts', 'libs/**/*.spec.ts'],
    exclude: ['**/node_modules/**', 'dist/**', '**/*.e2e-spec.ts', 'apps/web/**'],
  },
});
