import { expect } from '@playwright/test';

/** Opens the fixture page and waits for the library to load. */
export async function open(page, { reducedMotion = 'no-preference' } = {}) {
  await page.emulateMedia({ reducedMotion });
  await page.goto('/test/browser/fixture.html');
  await page.waitForFunction(() => window.wlReady === true);
}

/** Replaces the fixture's content with `html`. */
export async function mount(page, html) {
  await page.evaluate((h) => { document.getElementById('root').innerHTML = h; }, html);
}

/**
 * Samples the rendered transform of the given elements across a WAAPI run (Tiers 1
 * and 2): pauses every animation and scrubs them together on one timeline, so the
 * result doesn't depend on frame timing. Returns, per element, [ms, translateY, scaleY].
 */
export async function scrub(page, selectors, { until = 1600, step = 2 } = {}) {
  return page.evaluate(({ selectors, until, step }) => {
    const els = selectors.map((s) => document.querySelector(s));
    const anims = els.flatMap((el) => el.getAnimations());
    anims.forEach((a) => a.pause());
    const out = els.map(() => []);
    for (let t = 0; t <= until; t += step) {
      anims.forEach((a) => { a.currentTime = t; });
      els.forEach((el, i) => {
        const m = new DOMMatrix(getComputedStyle(el).transform);
        out[i].push([t, m.f, m.d]);
      });
    }
    anims.forEach((a) => a.play());
    return out;
  }, { selectors, until, step });
}

/** Samples transforms once per animation frame, for the Tier 3 rAF loop. */
export async function sampleFrames(page, selectors, ms) {
  return page.evaluate(async ({ selectors, ms }) => {
    const els = selectors.map((s) => document.querySelector(s));
    const out = els.map(() => []), t0 = performance.now();
    while (performance.now() - t0 < ms) {
      await new Promise((r) => requestAnimationFrame(r));
      const t = performance.now() - t0;
      els.forEach((el, i) => {
        const m = new DOMMatrix(getComputedStyle(el).transform);
        out[i].push([t, m.f, m.d]);
      });
    }
    return out;
  }, { selectors, ms });
}

export const minScale = (samples) => Math.min(...samples.map((s) => s[2]));
export const maxScale = (samples) => Math.max(...samples.map((s) => s[2]));

export { expect };
