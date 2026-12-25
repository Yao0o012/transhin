import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  use: { locale: 'en-US' },
  workers: 2,
});
