import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config.js';

const chromium = { browserName: 'chromium', launchOptions: base.use.launchOptions };
const desktop = (name, width, height, browserName = 'chromium') => ({
  name, use: { ...(browserName === 'chromium' ? chromium : { browserName }), viewport: { width, height } },
});
const touch = (name, device, browserName) => ({
  name, use: { ...devices[device], browserName, ...(browserName === 'chromium' ? chromium : {}) },
});

export default defineConfig({
  ...base,
  testMatch: '**/devices.spec.js',
  testIgnore: [],
  timeout: 90000,
  outputDir: 'test-results/devices',
  reporter: [['list'], ['html', { outputFolder: 'playwright-report/devices', open: 'never' }]],
  use: { ...base.use, launchOptions: {} },
  projects: [
    { name: 'fold-cover-280', use: { ...chromium, viewport: { width: 280, height: 653 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
    touch('android-small-320', 'Galaxy S9+', 'chromium'),
    touch('iphone-se', 'iPhone SE', 'webkit'),
    touch('iphone-13-mini', 'iPhone 13 Mini', 'webkit'),
    touch('iphone-14-pro', 'iPhone 14 Pro', 'webkit'),
    touch('iphone-landscape', 'iPhone 14 Pro landscape', 'webkit'),
    touch('pixel-7', 'Pixel 7', 'chromium'),
    touch('android-landscape', 'Pixel 7 landscape', 'chromium'),
    touch('ipad-mini', 'iPad Mini', 'webkit'),
    touch('ipad-landscape', 'iPad Mini landscape', 'webkit'),
    touch('ipad-pro', 'iPad Pro 11', 'webkit'),
    desktop('tablet-split-view', 600, 800),
    ...[520, 521, 800, 801, 1100, 1101].map((width) => desktop(`breakpoint-${width}`, width, 900)),
    desktop('laptop-1366', 1366, 768),
    desktop('desktop-1920', 1920, 1080),
    desktop('ultrawide-2560', 2560, 1440),
    desktop('small-desktop-320', 320, 640),
    desktop('tablet-desktop-1024', 1024, 768),
    desktop('desktop-compact-1280', 1280, 720),
    desktop('safari-desktop', 1440, 900, 'webkit'),
    ...(process.env.TEST_FIREFOX === 'true' ? [
      desktop('firefox-small', 320, 640, 'firefox'),
      desktop('firefox-tablet', 1024, 768, 'firefox'),
      desktop('firefox-desktop', 1920, 1080, 'firefox'),
    ] : []),
  ],
});
