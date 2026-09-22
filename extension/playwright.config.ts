import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  use: {
    launchOptions: { args: ['--disable-extensions-except=dist', '--load-extension=dist'] },
    channel: 'chromium',
  },
});