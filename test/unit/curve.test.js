import { describe, it, expect } from 'vitest';
import { curve, timeAt, configure, generateSquashAndStretchCSS } from '../../src/index.js';

describe('curve()', () => {
  it('returns the same cached object for the same settings', () => {
    expect(curve({ weight: 0.3 })).toBe(curve({ weight: 0.3 }));
  });

  it('builds a CSS linear() easing that starts at 0 and ends at 1', () => {
    const { easing } = curve({ overshoot: 0.3 });
    expect(easing).toMatch(/^linear\(0 0%, .*, 1 100%\)$/);
  });

  it('keeps the stop count small enough for a compact easing string', () => {
    const c = curve({ overshoot: 0.3, anticipate: 0.1 });
    expect(c.stops).toBeGreaterThan(4);
    expect(c.stops).toBeLessThan(60);
  });

  it('builds 256-entry lookup tables ending at rest', () => {
    const c = curve({});
    expect(c.lut).toBeInstanceOf(Float32Array);
    expect(c.lut).toHaveLength(256);
    expect(c.lut[255]).toBe(1);
    expect(c.deformLut[255]).toBe(1);
  });

  it('clamps spring durations to the configured range', () => {
    const before = configure({});
    try {
      configure({ durationRange: [300, 400] });
      const d = curve({ weight: 1, overshoot: 0.6, settle: 'spring' }).duration;
      expect(d).toBeGreaterThanOrEqual(300);
      expect(d).toBeLessThanOrEqual(400);
    } finally {
      configure({ durationRange: before.durationRange });
    }
  });

  it("allows longer runs for kind: 'bounce'", () => {
    expect(curve({ kind: 'bounce', bounces: 6 }).duration).toBeGreaterThan(1200);
  });
});

describe('timeAt()', () => {
  it('finds the moment of first contact before any overshoot', () => {
    const c = curve({ overshoot: 0.3 });
    const ms = timeAt(c, 1, 1000);
    const firstAtOne = c.points.find(([, v]) => v >= 1)[0] * 1000;
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThanOrEqual(firstAtOne + 1e-6);
  });

  it('reads duration from a play() result', () => {
    const c = curve({});
    expect(timeAt({ curve: c, duration: 500 }, 1)).toBeCloseTo(timeAt(c, 1, 500));
  });

  it('returns 0 without a usable duration', () => {
    expect(timeAt(curve({}), 1)).toBe(0);
  });
});

describe('generateSquashAndStretchCSS()', () => {
  it('emits @property rules and two animations on the same duration', () => {
    const out = generateSquashAndStretchCSS({ overshoot: 0.3, stretch: 0.03, squash: 1.2 });
    expect(out.css).toContain('@property --kx');
    expect(out.css).toContain('@property --kd');
    expect(out.css.match(new RegExp(out.duration, 'g')).length).toBeGreaterThanOrEqual(2);
  });
});
