/**
 * curve(): turns simulation output into a linear() easing, lookup tables and a
 * duration, cached in a small LRU. Also the curve readers (lutAt, sampleAt, timeAt).
 */
import { CONFIG, onInvalidate } from '../config.js';
import { bounce } from './bounce.js';
import { simplify } from './simplify.js';
import { floorOf, simulate } from './simulate.js';
import { clamp, round } from '../util.js';

export const LUT_N = 256;

/**
 * Resamples an arbitrary curve into a uniform Float32Array length of 256.
 * Provides O(1) runtime progression lookups with linear interpolation.
 *
 * @param {Array} points - Source coordinate pairs
 * @returns {Float32Array} Uniformly sampled curve values
 */
export function buildLUT(points) {
  const out = new Float32Array(LUT_N);
  let j = 0;
  for (let i = 0; i < LUT_N; i++) {
    const t = i / (LUT_N - 1);
    while (j < points.length - 2 && points[j + 1][0] < t) j++;
    const [t0, v0] = points[j], [t1, v1] = points[j + 1];
    out[i] = v0 + (v1 - v0) * (t1 > t0 ? (t - t0) / (t1 - t0) : 0);
  }
  out[LUT_N - 1] = points[points.length - 1][1];
  return out;
}

// Bounded LRU: a live tuning UI generates a new key on every slider tick.
export const CACHE_MAX = 256;

export const cache = new Map();
onInvalidate(() => cache.clear());

/**
 * High-level curve generation and caching layer.
 *
 * @param {Object} o - Animation parameters
 * @returns {Object} Computed curve structure containing strings, duration, arrays, and LUTs
 */
export function curve(o = {}) {
  const kind = o.kind || 'spring';
  const settle = o.settle ?? CONFIG.defaults.settle;
  const key = kind === 'bounce'
    ? `b|${o.bounces}|${o.bounciness}|${o.stretch}|${o.squash}`
    : `${o.weight}|${o.overshoot}|${o.anticipate}|${o.stretch}|${o.squash}|${settle}|${floorOf(o.floor)}`;
  let hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);  // refresh recency
    return hit;
  }

  const { points, deformPoints, seconds } =
    kind === 'bounce' ? bounce(o) : simulate({ ...o, settle });
  const keep = simplify(points, 0.0025);
  const deformKeep = simplify(deformPoints, 0.0025);
  // Ballistic runs settle over a longer wall-clock than a single spring, so they get
  // a wider ceiling than the spring duration policy.
  const [dMin, dMax] = kind === 'bounce' ? [200, 3000] : CONFIG.durationRange;

  hit = {
    easing: 'linear(' + keep.map(([t, v]) => `${round(v, 4)} ${round(t * 100, 2)}%`).join(', ') + ')',
    duration: clamp(Math.round(seconds * 1000), dMin, dMax),
    points, keep, stops: keep.length,
    deformPoints, deformKeep,
    lut: buildLUT(points),
    deformLut: buildLUT(deformPoints),
  };

  cache.set(key, hit);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return hit;
}

/** Piecewise-linear read of a [t, v] curve at normalized time t (exact at vertices). */
export function sampleAt(pts, t) {
  const n = pts.length;
  if (t <= pts[0][0]) return pts[0][1];
  if (t >= pts[n - 1][0]) return pts[n - 1][1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid][0] <= t) lo = mid; else hi = mid; }
  const [t0, v0] = pts[lo], [t1, v1] = pts[hi];
  return t1 > t0 ? v0 + (v1 - v0) * ((t - t0) / (t1 - t0)) : v1;
}

export const lutAt = (lut, p) => {
  if (p <= 0) return lut[0];
  if (p >= 1) return lut[LUT_N - 1];
  const li = p * (LUT_N - 1);
  let i0 = li | 0; if (i0 > LUT_N - 2) i0 = LUT_N - 2;
  return lut[i0] + (lut[i0 + 1] - lut[i0]) * (li - i0);
};

export const curveOf = (o) => curve({
  kind: o.kind, bounces: o.bounces, bounciness: o.bounciness,
  weight: o.weight, overshoot: o.overshoot, anticipate: o.anticipate,
  stretch: 0.111 * (o.squash || 0), squash: 5 * (o.squash || 0), settle: o.settle,
  floor: o.floor,
});

/**
 * Time (ms, from the end of the delay) at which a curve first reaches progress `v`.
 * v = 1 is contact: the moment a drop lands or a slide first arrives, before any
 * overshoot and settle. Accepts play()'s result or a curve() plus a duration.
 *
 * @param {Object} res - play() result ({ curve, duration }) or a curve object
 * @param {number} v - Progress to find (default 1, contact)
 * @param {number} duration - Required when passing a bare curve
 * @returns {number}
 */
export function timeAt(res, v = 1, duration) {
  const c = res && res.curve ? res.curve : res;
  const ms = res && res.curve ? res.duration : duration;
  if (!c || !c.points || !(ms > 0)) return 0;
  const pts = c.points;
  for (let i = 1; i < pts.length; i++) {
    const [t0, v0] = pts[i - 1], [t1, v1] = pts[i];
    if (v1 >= v - 1e-4) {
      const f = v1 > v0 ? clamp((v - v0) / (v1 - v0), 0, 1) : 1;
      return (t0 + (t1 - t0) * f) * ms;
    }
  }
  return ms;
}
