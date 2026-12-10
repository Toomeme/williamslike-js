/**
 * Built-in motions (rise, drop, pop …) and the edges they land on.
 */
import { clamp } from './util.js';

export const CALM_DISTANCE = 4;

// `contact`: the edge that meets a surface at the end of the move (the direction of
// travel). With a floor, squash pivots on that edge so it stays planted.
export const motions = {
  rise:          { calm: 'nudge',  axis: 'y', contact: 'top', shape: (d) => [`translate3d(0px,${d}px,0px)`, 'translate3d(0px,0px,0px)'] },
  fall:          { calm: 'nudge',  axis: 'y', contact: 'bottom', shape: (d) => [`translate3d(0px,${-d}px,0px)`, 'translate3d(0px,0px,0px)'] },
  'slide-left':  { calm: 'nudge',  axis: 'x', contact: 'left', shape: (d) => [`translate3d(${d}px,0px,0px)`, 'translate3d(0px,0px,0px)'] },
  'slide-right': { calm: 'nudge',  axis: 'x', contact: 'right', shape: (d) => [`translate3d(${-d}px,0px,0px)`, 'translate3d(0px,0px,0px)'] },
  pop:           { calm: 'settle', axis: null, shape: (d, s) => [`scale(${clamp(s ?? 0.78, 0.05, 0.99)})`, 'scale(1)'] },
  drop:          { calm: 'nudge',  axis: 'y', contact: 'bottom', shape: (d, s) => [`translate3d(0px,${-d}px,0px) scale(${s ?? 1.08})`, 'translate3d(0px,0px,0px) scale(1)'] },
  swing:         { calm: 'fade',   axis: null, shape: (d) => [`rotate(${d * 0.5}deg)`, 'rotate(0deg)'] },
  fade:          { calm: 'fade',   axis: null, shape: () => null },
  // Falls from above and comes to rest on the baseline. Pair with kind: 'bounce' for
  // the decaying arcs; the y-axis lets impact squash orient with gravity.
  bounce:        { calm: 'nudge',  axis: 'y', contact: 'bottom', shape: (d) => [`translate3d(0px,${-d}px,0px)`, 'translate3d(0px,0px,0px)'] },
};

export const EDGE_ORIGIN = { top: '50% 0%', bottom: '50% 100%', left: '0% 50%', right: '100% 50%' };

/** Edge leading the last leg of a waypoint path (the one that arrives first). */
export function pathEdge(path) {
  const [x0, y0] = path[path.length - 2], [x1, y1] = path[path.length - 1];
  const dx = x1 - x0, dy = y1 - y0;
  if (!dx && !dy) return null;
  return Math.abs(dy) >= Math.abs(dx) ? (dy > 0 ? 'bottom' : 'top') : (dx > 0 ? 'right' : 'left');
}

/**
 * A bystander's reaction is an impulse, not an entrance: it starts at rest, is knocked
 * along its motion's direction and comes back to rest. The displacement is the curve
 * run through bump(v) = 4·v·(1 − v): 0 at the start, a peak half way, 0 on arrival.
 * The rest pose is the surface the element sits on, so bump is clamped at 0: outside
 * 0..1 the parabola goes negative 4x faster than the curve itself, which would sink
 * the element through its floor. Anticipation and overshoot therefore shape only the
 * timing of the hop. Because the first frame is the rest pose, the reaction can wait
 * out a long delay without visibly moving.
 */
// The surface a reaction rests on is behind its push, opposite the motion's leading edge.
export const OPPOSITE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
