import { test, expect } from '@playwright/test';

// Installed apps run edge to edge, so the screen edges hold notches, camera cutouts and system bars.
const phones = [
  { name: 'iPhone portrait with Dynamic Island and home indicator', viewport: { width: 393, height: 852 }, insets: { top: 59, right: 0, bottom: 34, left: 0 } },
  { name: 'iPhone landscape with notch and home indicator', viewport: { width: 852, height: 393 }, insets: { top: 0, right: 59, bottom: 21, left: 59 } },
  { name: 'Android portrait with gesture bar', viewport: { width: 412, height: 915 }, insets: { top: 0, right: 0, bottom: 24, left: 0 } },
  { name: 'Android landscape with camera cutout', viewport: { width: 915, height: 412 }, insets: { top: 0, right: 0, bottom: 24, left: 48 } },
];
const readable = 'button, a, input, select, textarea, summary, h1, h2, h3, p, img, label, [role=status]';

// Every visible control and text block must sit inside the safe area of the scrolled page.
async function clearOfInsets(page, insets) {
  const outside = await page.evaluate(({ readable, insets }) => {
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.scrollHeight;
    return [...document.querySelectorAll(readable)].filter((el) => el.checkVisibility() && !el.closest('dialog:not([open])')).flatMap((el) => {
      const box = el.getBoundingClientRect();
      // Rows scrolled out of view inside a person's capped task list aren't on screen.
      const list = el.closest('.person-group.capped > .task-list');
      if (list) { const frame = list.getBoundingClientRect(); if (box.bottom > frame.bottom + 0.5 || box.top < frame.top - 0.5) return []; }
      const top = box.top + scrollY, bottom = box.bottom + scrollY;
      const sides = [box.left < insets.left - 0.5 && 'left', box.right > width - insets.right + 0.5 && 'right',
        top < insets.top - 0.5 && 'top', bottom > height - insets.bottom + 0.5 && 'bottom'].filter(Boolean);
      return sides.length ? [`${el.tagName.toLowerCase()}.${el.className} "${(el.textContent || el.alt || '').trim().slice(0, 30)}" crosses ${sides.join(', ')}`] : [];
    });
  }, { readable, insets });
  expect(outside).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
}

for (const phone of phones) test(`${phone.name} keeps content clear of the screen edges`, async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'Safe-area insets are emulated through the Chrome DevTools Protocol.');
  const context = await browser.newContext({ viewport: phone.viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  const page = await context.newPage();
  await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: phone.insets });
  try {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Sign In', exact: true })).toBeVisible();
    await clearOfInsets(page, phone.insets);
    // Backgrounds still reach the screen edges behind the system bars.
    expect(await page.locator('.login-story').evaluate((el) => el.getBoundingClientRect().left)).toBe(0);
    await page.getByRole('radio', { name: 'fabrIQ' }).check(); await page.getByLabel('Work email').fill('qa@example.com');
    await page.getByLabel('Password', { exact: true }).fill('QA admin password 2026!');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(page.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();
    await clearOfInsets(page, phone.insets);
    await page.getByRole('button', { name: 'Add Task', exact: true }).click();
    const title = `Safe area task ${phone.viewport.width}x${phone.viewport.height}`;
    await page.getByRole('dialog').getByLabel('Task', { exact: true }).fill(title);
    await page.getByRole('dialog').getByLabel('Project').fill('Installed app');
    await page.getByRole('dialog').getByRole('button', { name: 'Save task' }).click();
    const toast = page.getByRole('status').filter({ hasText: 'Task added.' });
    await expect(toast).toBeVisible();
    expect(await toast.evaluate((el) => innerHeight - el.getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(phone.insets.bottom);
    await page.getByRole('button', { name: 'Dismiss notification' }).click();
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await clearOfInsets(page, phone.insets);
  } finally {
    await context.close();
  }
});
