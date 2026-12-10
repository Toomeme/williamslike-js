/**
 * Bakes curves into WAAPI keyframe lists (rendering Tier 2, and Tier 1 whenever
 * several tracks must stay in lockstep).
 */
import { sampleAt } from '../engine/curve.js';
import { compile, deformScale, pathAt, pathDescriptor, translateTo } from './compile.js';
import { clamp, kebabToCamel, round } from '../util.js';

/**
 * Keyframe offsets for a baked curve: a uniform grid, plus every vertex of the position
 * track (and of the deform track when squash rides along). A uniform grid alone cuts the
 * corner at a floor contact, so the element turns round short of the surface, and it can
 * step straight over a squash pulse that is only a few percent of the run wide.
 */
export function bakeOffsets(c, withDeform, grid) {
  const s = new Set();
  for (let i = 0; i < grid; i++) s.add(round(i / (grid - 1), 5));
  for (const [t] of c.points) s.add(round(clamp(t, 0, 1), 5));
  if (withDeform) for (const [t] of c.deformPoints) s.add(round(clamp(t, 0, 1), 5));
  return [...s].sort((a, b) => a - b);
}

/**
 * Bakes keyframes that walk an element along a polyline of translate waypoints
 * (arc-length parameterized). Optional squash orients on the given axis.
 */
export function pathFrames(path, c, axis, keepVolume) {
  const pd = pathDescriptor(path);
  const frames = [];
  for (const p of bakeOffsets(c, !!axis, 40)) {
    let s2 = translateTo(pathAt(pd, sampleAt(c.points, p) * pd.total));
    if (axis) s2 += ` scale(${deformScale(axis, sampleAt(c.deformPoints, p), keepVolume)})`;
    frames.push({ offset: p, transform: s2 });
  }
  return frames;
}

/**
 * Bakes a composite keyframe list from one curve LUT: the transform pair (with an
 * optional squash deform) plus any number of extra CSS properties. Every track reads
 * the same physical timing, so colour / border-radius / transform stay locked together.
 */
export function richFrames(from, to, props, c, axis, keepVolume) {
  const t = (from != null && to != null) ? compile(from, to) : null;
  const propComp = props
    ? Object.entries(props).map(([name, [a, b]]) => ({ key: kebabToCamel(name), ...compile(String(a), String(b)) }))
    : [];
  const frames = [];

  for (const p of bakeOffsets(c, !!(t && axis), 30)) {
    const v = sampleAt(c.points, p);
    const frame = { offset: p };

    if (t) {
      let s = t.lits[0];
      for (let j = 0; j < t.from.length; j++) s += round(t.from[j] + t.delta[j] * v, 3) + t.lits[j + 1];
      if (axis) s += ` scale(${deformScale(axis, sampleAt(c.deformPoints, p), keepVolume)})`;
      frame.transform = s;
    }
    for (const pc of propComp) {
      let s = pc.lits[0];
      for (let j = 0; j < pc.from.length; j++) s += round(Math.max(pc.floor[j], pc.from[j] + pc.delta[j] * v), 3) + pc.lits[j + 1];
      frame[pc.key] = s;
    }
    frames.push(frame);
  }
  return frames;
}

export const bakedFrames = (t, keep) =>
  keep.map(([time, v]) => {
    let s = t.lits[0];
    for (let j = 0; j < t.from.length; j++) s += round(t.from[j] + t.delta[j] * v, 3) + t.lits[j + 1];
    return { offset: clamp(time, 0, 1), transform: s };
  });
