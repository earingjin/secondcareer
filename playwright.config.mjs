import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.mjs',
  timeout: 120000,
  workers: 1,
  use: { actionTimeout: 10000 },
  reporter: 'list',
  outputDir: 'test-results',
});
