import { test } from '@playwright/test';
import { open, mount, expect } from './helpers.js';

const BOX = '<div class="box" id="box" data-wl="rise" data-wl-tune="distance: 40px; duration: 300"></div>';

for (const tier of [1, 2, 3]) {
  test(`tier ${tier}: play() resolves true and leaves the element at rest`, async ({ page }) => {
    await open(page);
    await mount(page, BOX);
    const end = await page.evaluate(async (t) => {
      window.wl.forceTier(t);
      const el = document.getElementById('box');
      const ok = await window.wl.play(el).finished;
      await new Promise((r) => setTimeout(r, 50));
      const m = new DOMMatrix(getComputedStyle(el).transform);
      return { ok, y: m.f, opacity: getComputedStyle(el).opacity };
    }, tier);
    expect(end.ok).toBe(true);
    expect(end.y).toBeCloseTo(0, 6);   // the browser's easing maths can leave ~1e-15 px
    expect(end.opacity).toBe('1');
  });

  test(`tier ${tier}: an interrupted play() resolves false`, async ({ page }) => {
    await open(page);
    await mount(page, BOX);
    const first = await page.evaluate(async (t) => {
      window.wl.forceTier(t);
      const el = document.getElementById('box');
      const run = window.wl.play(el);
      await new Promise((r) => setTimeout(r, 60));
      window.wl.play(el);
      return run.finished;
    }, tier);
    expect(first).toBe(false);
  });
}

test('replaying many times does not pile up animations', async ({ page }) => {
  await open(page);
  await mount(page, BOX);
  const left = await page.evaluate(async () => {
    const el = document.getElementById('box');
    for (let i = 0; i < 20; i++) { window.wl.play(el); await new Promise((r) => setTimeout(r, 15)); }
    await window.wl.play(el).finished;
    await new Promise((r) => setTimeout(r, 50));
    return el.getAnimations().length;
  });
  expect(left).toBe(0);
});

test('lifecycle events fire in order', async ({ page }) => {
  await open(page);
  await mount(page, BOX);
  const events = await page.evaluate(async () => {
    const el = document.getElementById('box'), seen = [];
    for (const t of ['wl:start', 'wl:end', 'wl:cancel']) el.addEventListener(t, () => seen.push(t));
    await window.wl.play(el, { delay: 30 }).finished;
    await new Promise((r) => setTimeout(r, 20));
    return seen;
  });
  expect(events).toEqual(['wl:start', 'wl:end']);
});

test('reverse() plays the last motion back out', async ({ page }) => {
  await open(page);
  await mount(page, BOX);
  const end = await page.evaluate(async () => {
    const el = document.getElementById('box');
    await window.wl.play(el).finished;
    await window.wl.reverse(el).finished;
    await new Promise((r) => setTimeout(r, 50));
    const m = new DOMMatrix(getComputedStyle(el).transform);
    return { y: m.f, opacity: getComputedStyle(el).opacity };
  });
  expect(end.y).toBeCloseTo(40, 6);
  expect(end.opacity).toBe('0');
});

test('reduced motion shrinks travel to a few pixels', async ({ page }) => {
  await open(page, { reducedMotion: 'reduce' });
  await mount(page, '<div class="box" id="box" data-wl="rise" data-wl-tune="distance: 80px"></div>');
  const maxTravel = await page.evaluate(() => {
    const el = document.getElementById('box');
    window.wl.play(el);
    const anims = el.getAnimations();
    anims.forEach((a) => a.pause());
    let max = 0;
    for (let t = 0; t <= 600; t += 5) {
      anims.forEach((a) => { a.currentTime = t; });
      max = Math.max(max, Math.abs(new DOMMatrix(getComputedStyle(el).transform).f));
    }
    return max;
  });
  expect(maxTravel).toBeGreaterThan(0);
  expect(maxTravel).toBeLessThanOrEqual(4.01);
});
