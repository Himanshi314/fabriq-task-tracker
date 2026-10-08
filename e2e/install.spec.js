import { test, expect, chromium } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import config from '../playwright.config.js';

const origin = 'https://127.0.0.1:3003';

test('Chrome can install the tracker as an app and shows an offline page without a connection', async () => {
  // Chrome never installs apps from incognito profiles, which ordinary test contexts are, so use a real profile.
  const profile = await mkdtemp(path.join(tmpdir(), 'fabriq-install-profile-'));
  // Chrome also refuses service workers on certificate errors unless the browser itself ignores them.
  const context = await chromium.launchPersistentContext(profile, { ...config.use.launchOptions, args: ['--ignore-certificate-errors'],
    baseURL: origin, ignoreHTTPSErrors: true, serviceWorkers: 'allow' });
  try {
    const page = context.pages()[0] || await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error' && /content security|refused to|service ?worker|manifest/i.test(message.text())) errors.push(message.text()); });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).active.scriptURL)).toBe(`${origin}/sw.js`);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    // The same checks Chrome on Android runs before it offers "Install app".
    const cdp = await context.newCDPSession(page);
    const manifest = await cdp.send('Page.getAppManifest');
    expect(manifest.errors).toEqual([]);
    expect(manifest.url).toBe(`${origin}/manifest.webmanifest`);
    expect((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors).toEqual([]);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'You’re offline.' })).toBeVisible();
    await context.setOffline(false);
    await page.getByRole('link', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
});
