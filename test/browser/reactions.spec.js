import { test } from '@playwright/test';
import { open, mount, scrub, minScale, maxScale, expect } from './helpers.js';

// The demo's secondary-action rig: a dropped source and four bystanders.
const rig = (extra = '') => `<div class="row">
  <div class="box" id="b0" data-wl="rise" data-wl-affected-by="#src" data-wl-react="falloff: 0.5"></div>
  <div class="box" id="b1" data-wl="rise" data-wl-affected-by="#src" data-wl-react="falloff: 0.5${extra}"></div>
  <div class="box" id="src" data-wl="drop" data-wl-feel="toon" data-wl-tune="distance: 60px; squash: 0.28; floor: on"></div>
  <div class="box" id="b3" data-wl="rise" data-wl-affected-by="#src" data-wl-react="falloff: 0.5"></div>
  <div class="box" id="b4" data-wl="rise" data-wl-affected-by="#src" data-wl-react="falloff: 0.5"></div>
</div>`;

async function dropSource(page, html) {
  await open(page);
  await mount(page, html);
  await page.evaluate(() => {
    window.wl.refreshChoreography();
    window.wl.play(document.getElementById('src'));
  });
  return scrub(page, ['#b0', '#b1', '#src', '#b3', '#b4']);
}

const airborne = (s) => s.filter(([, y]) => y < -0.05);
const touchdown = (s) => {
  const lifted = s.findIndex(([, y]) => y < -0.05);
  return s.slice(lifted).find(([, y]) => y >= -0.05)[0];
};

test('bystanders hop and squash on landing', async ({ page }) => {
  const [b0, b1, src, b3, b4] = await dropSource(page, rig());
  for (const s of [b0, b1, b3, b4]) {
    expect(airborne(s).length).toBeGreaterThan(0);
    expect(minScale(s)).toBeLessThan(0.97);
  }
  // nearer bystanders hop higher and squash harder; the source squashes hardest
  const hop = (s) => -Math.min(...s.map(([, y]) => y));
  expect(hop(b1)).toBeGreaterThan(hop(b0));
  expect(minScale(b1)).toBeLessThan(minScale(b0));
  expect(minScale(src)).toBeLessThan(minScale(b1));
  // symmetric rig, symmetric reaction
  expect(minScale(b3)).toBeCloseTo(minScale(b1), 3);
});

test('bystanders do not deform before touching down (no shock squash, no stretch by default)', async ({ page }) => {
  const [b0, b1] = await dropSource(page, rig());
  for (const s of [b0, b1]) {
    const firstMove = s.find(([, y, d]) => y < -0.05 || Math.abs(d - 1) > 1e-3);
    expect(firstMove[1]).toBeLessThan(-0.05);                 // it lifts before anything else
    for (const [, , d] of airborne(s)) expect(d).toBeCloseTo(1, 3);
    const land = touchdown(s);
    for (const [t, , d] of s) if (t < land) expect(d).toBeCloseTo(1, 3);
  }
});

test('stretch in the air is opt-in through data-wl-react', async ({ page }) => {
  const [, b1, , b3] = await dropSource(page, rig('; stretch: on'));
  expect(maxScale(airborne(b1))).toBeGreaterThan(1.05);
  expect(maxScale(airborne(b3))).toBeCloseTo(1, 3);
});

test('bystanders end exactly at rest', async ({ page }) => {
  const samples = await dropSource(page, rig());
  for (const s of samples) {
    const [, y, d] = s[s.length - 1];
    expect(y).toBeCloseTo(0, 2);
    expect(d).toBeCloseTo(1, 3);
  }
});

test('bystanders stay put under reduced motion', async ({ page }) => {
  await open(page, { reducedMotion: 'reduce' });
  await mount(page, rig());
  const counts = await page.evaluate(() => {
    window.wl.refreshChoreography();
    window.wl.play(document.getElementById('src'));
    return ['b0', 'b1', 'b3', 'b4'].map((id) => document.getElementById(id).getAnimations().length);
  });
  expect(counts).toEqual([0, 0, 0, 0]);
});
