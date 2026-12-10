import { describe, it, expect } from 'vitest';
import { simulate } from '../../src/index.js';
import { maxOf, minOf, contacts, engine } from './helpers.js';

// The settings of the dropped column in the demo's secondary-action rig.
const toon = { weight: 0.35, overshoot: 0.28, anticipate: 0.16, ...engine(0.28) };

describe('simulate() with a floor', () => {
  it('never passes through the floor', () => {
    for (const floor of ['on', 0.5, 0]) {
      expect(maxOf(simulate({ ...toon, floor }).points)).toBeLessThanOrEqual(1);
    }
  });

  it('lands exactly on the floor at each contact', () => {
    const { points } = simulate({ ...toon, floor: 'on' });
    expect(contacts(points).length).toBeGreaterThanOrEqual(2);
  });

  it("rebounds once with settle: 'single', then lands and stays down", () => {
    const { points } = simulate({ ...toon, floor: 'on', settle: 'single' });
    const c = contacts(points);
    expect(c).toHaveLength(2);
    // after the second landing it rests on the floor
    for (const [t, v] of points) if (t >= c[1]) expect(v).toBe(1);
  });

  it("keeps bouncing with settle: 'spring'", () => {
    expect(contacts(simulate({ ...toon, floor: 'on', settle: 'spring' }).points).length).toBeGreaterThan(2);
  });

  it('lands dead with restitution 0', () => {
    expect(contacts(simulate({ ...toon, floor: 0 }).points)).toHaveLength(1);
  });

  it('rebounds lower with lower restitution', () => {
    const apex = (floor) => {
      const { points } = simulate({ ...toon, floor });
      const [first] = contacts(points);
      return 1 - minOf(points.filter(([t]) => t > first));
    };
    expect(apex(0.5)).toBeLessThan(apex(1));
  });

  // Regression: the rebound used to creep toward the floor and then snap onto it,
  // because critical damping after the first peak made the approach asymptotic.
  // Arriving at speed, the last quarter of the fall takes a small share of its time;
  // creeping, it takes most of it.
  it('comes back down into the floor at speed, not creeping', () => {
    const { points } = simulate({ ...toon, floor: 'on' });
    const [first, second] = contacts(points);
    const air = points.filter(([t]) => t > first && t <= second);
    const [apexT, apexV] = air.reduce((a, b) => (b[1] < a[1] ? b : a));
    const quarterLeft = apexV + 0.75 * (1 - apexV);
    const tQuarter = air.find(([t, v]) => t > apexT && v >= quarterLeft)[0];
    expect((second - tQuarter) / (second - apexT)).toBeLessThan(0.3);
  });

  it('squashes at each contact, hardest on the first', () => {
    const s = 0.28;
    const { points, deformPoints } = simulate({ ...toon, floor: 'on' });
    const [first, second] = contacts(points);
    const near = (tc) => minOf(deformPoints.filter(([t]) => Math.abs(t - tc) < 0.03));
    // the first hit rates as the hardest: about 1 - 0.8·s
    expect(near(first)).toBeCloseTo(1 - 0.8 * s, 2);
    expect(near(second)).toBeLessThan(1);
    expect(near(second)).toBeGreaterThan(near(first));
  });

  it('has recovered from the last squash by the end', () => {
    const { deformPoints } = simulate({ ...toon, floor: 'on' });
    expect(deformPoints[deformPoints.length - 1]).toEqual([1, 1]);
    expect(deformPoints[deformPoints.length - 2][1]).toBeCloseTo(1, 2);
  });

  it('eases onto the floor without contact when there is no overshoot', () => {
    const { points } = simulate({ weight: 0.4, overshoot: 0, floor: 'on' });
    expect(maxOf(points)).toBeLessThanOrEqual(1);
    expect(points[points.length - 1]).toEqual([1, 1]);
  });

  it('accepts off / false / null as no floor', () => {
    const plain = simulate({ ...toon });
    for (const floor of ['off', false, null, 'none']) expect(simulate({ ...toon, floor })).toEqual(plain);
  });
});
