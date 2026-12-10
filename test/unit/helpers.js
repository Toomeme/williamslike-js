// Small helpers for reading [t, v] curves in tests.

/** Piecewise-linear value of a [t, v] curve at time t. */
export function valueAt(pts, t) {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [t0, v0] = pts[i - 1], [t1, v1] = pts[i];
    if (t <= t1) return t1 > t0 ? v0 + (v1 - v0) * ((t - t0) / (t1 - t0)) : v1;
  }
  return pts[pts.length - 1][1];
}

export const maxOf = (pts) => Math.max(...pts.map((p) => p[1]));
export const minOf = (pts) => Math.min(...pts.map((p) => p[1]));

/** Times at which the curve touches v = 1 coming from below (floor contacts). */
export function contacts(pts) {
  const out = [];
  for (let i = 1; i < pts.length; i++) if (pts[i][1] === 1 && pts[i - 1][1] < 1) out.push(pts[i][0]);
  return out;
}

/** Author squash intensity -> engine stretch/squash, the same mapping play() uses. */
export const engine = (s) => ({ stretch: 0.111 * s, squash: 5 * s });
