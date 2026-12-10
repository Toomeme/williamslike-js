/**
 * prefers-reduced-motion: detection and the calmer versions of each motion.
 */
import { CONFIG } from './config.js';
import { CALM_DISTANCE } from './motions.js';
import { compile, translateTo } from './render/compile.js';
import { clamp, round } from './util.js';

export const mq = typeof matchMedia !== 'undefined'
  ? matchMedia('(prefers-reduced-motion: reduce)')
  : { matches: false, addEventListener() {} };

export const prefersReduced = () => mq.matches;

export const calmDuration = (d) => clamp(Math.round(5.2 * Math.pow(d, 0.63)), 120, 500);

/**
 * Shrinks an authored from/to pair toward its rest state. Every numeric component is
 * pulled in by the same factor, chosen so the largest px travel is at most
 * CALM_DISTANCE ('nudge'), or to 9% of the original ('settle'). 'fade' holds the rest
 * state outright, so the element still ends where the author put it.
 */
export function calmPair(from, to, mode) {
  if (mode === 'fade') return [to, to];
  const t = compile(String(from), String(to));
  let maxPx = 0;
  for (let j = 0; j < t.delta.length; j++) {
    if (/^px/.test(t.lits[j + 1])) maxPx = Math.max(maxPx, Math.abs(t.delta[j]));
  }
  const k = mode === 'settle' ? 0.09
    : maxPx > 0 ? Math.min(0.15, CALM_DISTANCE / maxPx) : 0.09;
  let s = t.lits[0];
  for (let j = 0; j < t.from.length; j++) s += round(t.from[j] + t.delta[j] * (1 - k), 3) + t.lits[j + 1];
  return [s, to];
}

/** A waypoint path becomes a short straight nudge into its final point. */
export function calmPath(path, mode) {
  const start = path[0], end = path[path.length - 1];
  const to = translateTo(end);
  if (mode === 'fade') return [to, to];
  const dx = start[0] - end[0], dy = start[1] - end[1], mag = Math.hypot(dx, dy);
  const k = mag > 0 ? (mode === 'settle' ? 0.09 : Math.min(0.15, CALM_DISTANCE / mag)) : 0;
  return [translateTo([end[0] + dx * k, end[1] + dy * k]), to];
}

export const calmMode = (o, motion) => o.reduced || motion.calm || CONFIG.reducedMotion;

/**
 * Calculates modified configuration values representing degraded functionality under
 * strict reduced-motion constraint scenarios. Explicit from/to pairs and waypoint
 * paths are calmed too, not just the built-in motion shapes.
 */
export function calmDown(o, motion, authored, path) {
  const mode = calmMode(o, motion);
  if (mode === 'keep') return o;
  if (mode === 'off') return null;

  const base = {
    ...o,
    overshoot: 0,
    anticipate: 0,
    weight: Math.min(o.weight, 0.25),
    squash: 0,
    // Ballistic arcs and long positional paths are exactly the vestibular triggers
    // this branch exists to remove: fall back to the plain spring and drop the path.
    kind: 'spring',
    path: null,
    duration: calmDuration(authored),
  };

  if (path) {
    const [from, to] = calmPath(path, mode);
    return { ...base, from, to };
  }
  if (o.from != null && o.to != null) {
    const [from, to] = calmPair(o.from, o.to, mode);
    return { ...base, from, to };
  }

  if (mode === 'nudge') {
    const mag = Math.min(Math.abs(o.distance) * 0.15, CALM_DISTANCE);
    return { ...base, distance: Math.sign(o.distance || 1) * mag, scale: 1 };
  }
  if (mode === 'settle') return { ...base, distance: 0, scale: 1 - (1 - (o.scale ?? 0.78)) * 0.09 };
  return { ...base, fadeOnly: true };
}

/* Rendering tier detection and implementation */
