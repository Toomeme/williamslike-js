/**
 * Compiles transform / CSS value pairs into numeric templates, and walks
 * waypoint paths by arc length.
 */
import { CACHE_MAX } from '../engine/curve.js';
import { clamp, round } from '../util.js';

// Numbers glued to a name (the 3 in translate3d / rotate3d / matrix3d) or a hex colour
// are part of the identifier, not animatable slots.
export const NUM = /(?<![A-Za-z_#])-?\d*\.?\d+/g;

export const tmplCache = new Map();

/**
 * Pre-compiles start/end transform states into string literals and numerical delta components.
 * Bypasses string evaluation limits during high-frequency loop executions.
 *
 * @param {string} from - Initial transform string
 * @param {string} to - Final transform string
 * @returns {Object} Template components optimized for tight loop concatenation
 */
export function compile(from, to) {
  const key = from + '\u0000' + to;
  let hit = tmplCache.get(key);
  if (hit) return hit;

  const toNums = (to.match(NUM) || []).map(Number);
  const lits = [], f = [], d = [];
  let last = 0, i = 0;

  from.replace(NUM, (m, off) => {
    lits.push(from.slice(last, off));
    const a = parseFloat(m), b = toNums[i] ?? a;
    f.push(a);
    d.push(b - a);
    last = off + m.length;
    i++;
    return m;
  });
  lits.push(from.slice(last));

  // Slots that start and end non-negative must stay so: an overshooting curve would
  // otherwise produce invalid CSS (border-radius: -6%, width: -2px) and the browser
  // drops the whole keyframe.
  const floor = f.map((a, j) => (a >= 0 && a + d[j] >= 0 ? 0 : -Infinity));
  hit = { lits, from: Float32Array.from(f), delta: Float32Array.from(d), floor };
  if (tmplCache.size > CACHE_MAX) tmplCache.delete(tmplCache.keys().next().value);
  tmplCache.set(key, hit);
  return hit;
}

/**
 * Computes deformation coordinate components, accommodating volume preservation configuration.
 */
export function deformScale(axis, d, keepVolume = true) {
  const cross = keepVolume ? round(1 / d, 4) : 1;
  if (axis === 'x') return `${round(d, 4)},${cross}`;
  return `${cross},${round(d, 4)}`;
}

/**
 * Precomputes per-segment lengths for a waypoint polyline so a point can be found by
 * arc length in one pass. Shared by the baked keyframe generator and the Tier 3 loop.
 */
export function pathDescriptor(path) {
  const N = path.length, seg = [];
  let total = 0;
  for (let i = 1; i < N; i++) {
    seg.push(Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    total += seg[i - 1];
  }
  return { path, seg, total, N };
}

/** Returns the [x, y] point at a given arc-length distance along a path descriptor. */
export function pathAt(pd, dist) {
  const { path, seg, total, N } = pd;
  if (total === 0) return path[0];
  let d = clamp(dist, 0, total), i = 0;
  while (i < seg.length && d > seg[i]) { d -= seg[i]; i++; }
  if (i >= seg.length) return path[N - 1];
  const f = seg[i] ? d / seg[i] : 0;
  return [path[i][0] + (path[i + 1][0] - path[i][0]) * f,
          path[i][1] + (path[i + 1][1] - path[i][1]) * f];
}

export const translateTo = ([x, y]) => `translate3d(${round(x, 2)}px,${round(y, 2)}px,0px)`;
