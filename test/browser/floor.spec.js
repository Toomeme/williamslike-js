import { test } from '@playwright/test';
import { open, mount, scrub, sampleFrames, minScale, expect } from './helpers.js';

const COLUMN = `<div class="row"><div class="box" id="col" data-wl="drop" data-wl-feel="toon"
  data-wl-tune="distance: 60px; squash: 0.28; floor: on"></div></div>`;

/** Lowest deform value the curve itself reaches: what the rendering must reproduce. */
const curveMinDeform = (page) => page.evaluate(() => {
  const el = document.getElementById('col');
  const res = window.wl.play(el);
  return Math.min(...res.curve.deformPoints.map((p) => p[1]));
});

for (const tier of [1, 2]) {
  test(`tier ${tier}: the floor squash reaches the curve's full depth`, async ({ page }) => {
    await open(page);
    await mount(page, COLUMN);
    await page.evaluate((t) => window.wl.forceTier(t), tier);
    const expected = await curveMinDeform(page);
    const [samples] = await scrub(page, ['#col'], { until: 800, step: 1 });

    // Regression: baking only 30 evenly spaced keyframes stepped over most of the
    // contact squash (0.908 rendered against 0.853 in the curve).
    expect(minScale(samples)).toBeCloseTo(expected, 2);
  });

  test(`tier ${tier}: the column never sinks below the floor and ends at rest`, async ({ page }) => {
    await open(page);
    await mount(page, COLUMN);
    await page.evaluate((t) => { window.wl.forceTier(t); window.wl.play(document.getElementById('col')); }, tier);
    const [samples] = await scrub(page, ['#col'], { until: 800 });
    for (const [, y] of samples) expect(y).toBeLessThanOrEqual(0.01);
    const [, endY, endScale] = samples[samples.length - 1];
    expect(endY).toBeCloseTo(0, 2);
    expect(endScale).toBeCloseTo(1, 3);
  });
}

test('tier 3: the rAF loop renders the floor squash too', async ({ page }) => {
  await open(page);
  await mount(page, COLUMN);
  await page.evaluate(() => window.wl.forceTier(3));
  const expected = await curveMinDeform(page);
  const [samples] = await sampleFrames(page, ['#col'], 900);
  // Frame timing decides how close a frame lands to the peak, so allow some slack.
  expect(minScale(samples)).toBeLessThan(expected + 0.06);
  expect(samples[samples.length - 1][2]).toBeCloseTo(1, 3);
});
