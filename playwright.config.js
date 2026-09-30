import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

const brave = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || (existsSync(brave) ? brave : undefined);
export default defineConfig({
  testDir: './e2e',
  testIgnore: '**/devices.spec.js',
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:3002',
    actionTimeout: 10000,
    viewport: { width: 1440, height: 1080 },
    launchOptions: { executablePath },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node scripts/e2e-server.js',
    url: 'http://127.0.0.1:3002/api/health',
    reuseExistingServer: false,
    timeout: 30000,
  },
});
