import { describe, it, expect } from 'vitest';
import { simulate } from '../../src/index.js';
import { valueAt, maxOf, minOf, engine } from './helpers.js';

describe('simulate()', () => {
  it('starts at 0 and ends exactly at 1', () => {
    const { points } = simulate();
    expect(points[0]).toEqual([0, 0]);
    expect(points[points.length - 1]).toEqual([1, 1]);
  });

  it('is deterministic', () => {
    expect(simulate({ weight: 0.5, overshoot: 0.3 })).toEqual(simulate({ weight: 0.5, overshoot: 0.3 }));
  });

  it('keeps time strictly increasing', () => {
    const { points, deformPoints } = simulate({ overshoot: 0.4, anticipate: 0.2 });
    for (const pts of [points, deformPoints]) {
      for (let i = 1; i < pts.length; i++) expect(pts[i][0]).toBeGreaterThan(pts[i - 1][0]);
    }
  });

  it('does not overshoot when overshoot is 0', () => {
    expect(maxOf(simulate({ overshoot: 0 }).points)).toBeLessThanOrEqual(1.001);
  });

  it('overshoots more as overshoot rises', () => {
    const small = maxOf(simulate({ overshoot: 0.1 }).points);
    const large = maxOf(simulate({ overshoot: 0.5 }).points);
    expect(small).toBeGreaterThan(1);
    expect(large).toBeGreaterThan(small);
  });

  it('winds back below 0 with anticipation', () => {
    expect(minOf(simulate({ anticipate: 0 }).points)).toBeGreaterThanOrEqual(0);
    expect(minOf(simulate({ anticipate: 0.3 }).points)).toBeLessThan(-0.1);
  });

  it("crosses the target once with settle: 'single' but rings with 'spring'", () => {
    const crossings = (pts) => {
      let n = 0;
      for (let i = 1; i < pts.length; i++) if ((pts[i - 1][1] - 1) * (pts[i][1] - 1) < 0) n++;
      return n;
    };
    const opts = { overshoot: 0.5, weight: 0.2 };
    expect(crossings(simulate({ ...opts, settle: 'single' }).points)).toBe(1);
    expect(crossings(simulate({ ...opts, settle: 'spring' }).points)).toBeGreaterThan(2);
  });

  it('has a flat deform track when squash and stretch are 0', () => {
    const { deformPoints } = simulate({ stretch: 0, squash: 0 });
    for (const [, d] of deformPoints) expect(d).toBeCloseTo(1, 6);
  });

  it('squashes when it passes the target and stretches with speed', () => {
    const { deformPoints } = simulate({ overshoot: 0.3, ...engine(0.3) });
    expect(minOf(deformPoints)).toBeLessThan(0.95);
    expect(maxOf(deformPoints)).toBeGreaterThan(1.01);
  });

  it('keeps a deform value inside the safe 0.5..1.8 range at extreme settings', () => {
    const { deformPoints } = simulate({ overshoot: 1, weight: 0, stretch: 2, squash: 20 });
    expect(minOf(deformPoints)).toBeGreaterThanOrEqual(0.5);
    expect(maxOf(deformPoints)).toBeLessThanOrEqual(1.8);
  });

  it('reports a positive duration in seconds', () => {
    expect(simulate().seconds).toBeGreaterThan(0.1);
    expect(simulate().seconds).toBeLessThan(6);
  });

  it('samples the curve the same way valueAt reads it', () => {
    const { points } = simulate();
    expect(valueAt(points, 0)).toBe(0);
    expect(valueAt(points, 1)).toBe(1);
  });
});
