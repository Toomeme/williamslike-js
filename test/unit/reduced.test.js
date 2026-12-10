import { describe, it, expect } from 'vitest';
import { calmDuration, CALM_DISTANCE, motions } from '../../src/index.js';

describe('reduced motion helpers', () => {
  it('keeps calm durations between 120 and 500 ms', () => {
    expect(calmDuration(10)).toBe(120);
    expect(calmDuration(100000)).toBe(500);
    expect(calmDuration(600)).toBeGreaterThan(120);
  });

  it('caps nudged travel at a few pixels', () => {
    expect(CALM_DISTANCE).toBeLessThanOrEqual(4);
  });

  it('gives every motion a reduced-motion strategy', () => {
    for (const [name, m] of Object.entries(motions)) {
      expect(['nudge', 'settle', 'fade'], name).toContain(m.calm);
    }
  });

  it('ends every motion at its rest pose', () => {
    for (const [name, m] of Object.entries(motions)) {
      const shape = m.shape(24);
      if (!shape) continue;
      expect(shape[1], name).toMatch(/^(translate3d\(0px,0px,0px\)( scale\(1\))?|scale\(1\)|rotate\(0deg\))$/);
    }
  });
});
