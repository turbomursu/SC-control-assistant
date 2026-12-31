import { defineConfig } from '@playwright/test';
import path from 'node:path';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4174',
    // Installed Microsoft Edge by default; SC_TEST_BROWSER=chromium uses Playwright's own Chromium (npx playwright install chromium).
    channel: process.env.SC_TEST_BROWSER === 'chromium' ? undefined : 'msedge',
    viewport: { width: 1500, height: 1050 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  },
  webServer: {
    command: 'node server.mjs',
    url: 'http://127.0.0.1:4174/api/health',
    env: { SC_EDITOR_PORT: '4174', SC_EDITOR_DATA: path.resolve('test-results', 'workspace'), SC_EDITOR_HID: 'off', SC_SHIP_PORT: '4191', SC_EDITOR_MAPPINGS: path.resolve('test-results', 'mappings') },
    reuseExistingServer: false
  }
});
