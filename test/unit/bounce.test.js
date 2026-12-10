import { describe, it, expect } from 'vitest';
import { bounce } from '../../src/index.js';
import { contacts, minOf, engine } from './helpers.js';

describe('bounce()', () => {
  it('drops from 0 and rests at 1', () => {
    const { points } = bounce();
    expect(points[0]).toEqual([0, 0]);
    expect(points[points.length - 1]).toEqual([1, 1]);
  });

  it('touches the ground once per bounce plus the first drop', () => {
    for (const bounces of [0, 1, 3, 5]) {
      expect(contacts(bounce({ bounces }).points)).toHaveLength(bounces + 1);
    }
  });

  it('loses height on every bounce by the bounciness ratio', () => {
    const r = 0.5;
    const { points } = bounce({ bounces: 3, bounciness: r });
    const c = contacts(points);
    const peak = (a, b) => 1 - minOf(points.filter(([t]) => t > a && t < b));
    const h1 = peak(c[0], c[1]), h2 = peak(c[1], c[2]);
    expect(h1).toBeCloseTo(r, 1);
    expect(h2 / h1).toBeCloseTo(r, 1);
  });

  it('squashes at the first impact more than at later ones', () => {
    const { points, deformPoints } = bounce({ bounces: 3, ...engine(0.3) });
    const c = contacts(points);
    const near = (tc) => minOf(deformPoints.filter(([t]) => Math.abs(t - tc) < 0.02));
    expect(near(c[0])).toBeLessThan(near(c[2]));
  });
});
