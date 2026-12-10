/**
 * Douglas–Peucker simplification of [t, v] curves. Pure: no DOM.
 */
/**
 * Douglas-Peucker line simplification.
 * Reduces the coordinate count for smaller CSS payload generation.
 *
 * @param {Array} p - Array of coordinate pairs [x, y]
 * @param {number} eps - Perpendicular distance threshold
 * @returns {Array} Simplified array of coordinate pairs
 */
export function simplify(p, eps) {
  if (p.length < 3) return p;
  const [ax, ay] = p[0], [bx, by] = p[p.length - 1];
  const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
  let idx = 0, max = 0;

  for (let i = 1; i < p.length - 1; i++) {
    const [px, py] = p[i];
    const d = Math.abs(dy * px - dx * py + bx * ay - by * ax) / len;
    if (d > max) { max = d; idx = i; }
  }

  if (max > eps) {
    return simplify(p.slice(0, idx + 1), eps).slice(0, -1).concat(simplify(p.slice(idx), eps));
  }
  return [p[0], p[p.length - 1]];
}
