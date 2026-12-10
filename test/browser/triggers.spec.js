import { test } from '@playwright/test';
import { open, mount, expect } from './helpers.js';

test('register() cloaks an entrance below the fold and plays it on scroll', async ({ page }) => {
  await open(page);
  await mount(page, '<div class="spacer"></div><div class="box" id="late" data-wl="rise"></div><div class="spacer"></div>');
  await page.evaluate(() => {
    window.started = false;
    document.getElementById('late').addEventListener('wl:start', () => { window.started = true; });
    window.wl.register(document.getElementById('root'));
  });
  const late = page.locator('#late');
  await expect(late).toHaveAttribute('data-wl-cloak', '');
  await expect(late).toHaveCSS('opacity', '0');

  await late.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => window.started);
  await expect(late).not.toHaveAttribute('data-wl-cloak');
  await expect(late).toHaveCSS('opacity', '1');
});

test('click triggers play on each click', async ({ page }) => {
  await open(page);
  await mount(page, '<div class="box" id="btn" data-wl="pop" data-wl-on="click"></div>');
  const count = await page.evaluate(() => {
    window.n = 0;
    const el = document.getElementById('btn');
    el.addEventListener('wl:trigger', () => window.n++);
    window.wl.register(document.getElementById('root'));
    return el.hasAttribute('data-wl-cloak');
  });
  expect(count).toBe(false);   // click targets are never cloaked
  await page.click('#btn');
  await page.click('#btn');
  expect(await page.evaluate(() => window.n)).toBe(2);
});

test('a stagger container plays its children in order', async ({ page }) => {
  await open(page);
  await mount(page, `<div id="list" data-wl-stagger="each: 50ms">
    <div class="box" data-wl="rise"></div><div class="box" data-wl="rise"></div><div class="box" data-wl="rise"></div></div>`);
  const delays = await page.evaluate(() => window.wl.trigger(document.getElementById('list')).results.map((r) => r.delay));
  expect(delays).toEqual([0, 50, 100]);
});

test('disconnect() lifts the cloak from anything still waiting', async ({ page }) => {
  await open(page);
  await mount(page, '<div class="spacer"></div><div class="box" id="late" data-wl="rise"></div>');
  await page.evaluate(() => { window.reg = window.wl.register(document.getElementById('root')); });
  await expect(page.locator('#late')).toHaveAttribute('data-wl-cloak', '');
  await page.evaluate(() => window.reg.disconnect());
  await expect(page.locator('#late')).not.toHaveAttribute('data-wl-cloak');
});
