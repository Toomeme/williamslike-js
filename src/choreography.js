/**
 * Overlapping action (followers ride their lead) and secondary action
 * (bystanders react to a source they name).
 */
import { CONFIG } from './config.js';
import { FOLLOW_PROPS, REACT_PROPS, parseDecl } from './declarations.js';
import { curveOf, lutAt, timeAt } from './engine/curve.js';
import { lifecycle } from './events.js';
import { EDGE_ORIGIN, OPPOSITE, motions } from './motions.js';
import { resolveOptions } from './options.js';
import { prefersReduced } from './reduced.js';
import { compile, deformScale, pathAt, pathDescriptor } from './render/compile.js';
import { kill, owner, schedule } from './render/loop.js';
import { animateFrames, claim } from './render/ownership.js';
import { TIER } from './render/tiers.js';
import { lastPlayed } from './state.js';
import { clamp, hasDOM, round } from './util.js';

export const siblingGap = (a, b) => {
  if (a.parentNode && a.parentNode === b.parentNode) {
    const ch = [...a.parentNode.children];
    return Math.abs(ch.indexOf(a) - ch.indexOf(b));
  }
  return 1;
};

export let affectedBuilt = false;

export const affectedList = [];   // { el, sel } — bystander and the selector naming its source

export const AFFECTED_SEL = '[data-wl-affected-by], [data-effected-by]';

/**
 * (Re)indexes secondary-action bystanders (data-wl-affected-by; data-effected-by is
 * accepted as the roadmap's spelling) within `root`. Entries from other roots are
 * kept, so calling register() on several sections doesn't lose earlier ones.
 */
export function refreshChoreography(root = (hasDOM ? document : null)) {
  affectedBuilt = true;
  if (!root || !root.querySelectorAll) return;
  const whole = hasDOM && (root === document || root === document.documentElement);
  for (let i = affectedList.length - 1; i >= 0; i--) {
    const { el } = affectedList[i];
    if (whole || !el.isConnected || root === el || (root.contains && root.contains(el))) affectedList.splice(i, 1);
  }
  const found = [...root.querySelectorAll(AFFECTED_SEL)];
  if (root.matches && root.matches(AFFECTED_SEL)) found.unshift(root);
  for (const el of found) {
    const sel = el.getAttribute('data-wl-affected-by') || el.getAttribute('data-effected-by');
    if (sel) affectedList.push({ el, sel });
  }
}

export const affectedFor = (sourceEl) => {
  if (!affectedBuilt) refreshChoreography();
  const out = [];
  for (const { el, sel } of affectedList) {
    try { if (sourceEl.matches && sourceEl.matches(sel)) out.push(el); } catch { /* bad selector */ }
  }
  return out;
};

/* ---- Overlapping action as a rig ------------------------------------------------
   A follower is a DESCENDANT of its lead, so it already rides the lead's transform.
   Replaying the lead's motion on it would double the travel. Instead each follower
   plays only its lag: local(t) = world_self(t - d_self) ⊖ world_parent(t - d_parent),
   where world() is the lead's motion on the lead's curve and ⊖ subtracts translate /
   rotate components and divides scale components. A follower nested inside another
   follower lags behind that one, so chains (tails, ropes, ears) work too.
   ---------------------------------------------------------------------------------- */

// Name of the CSS transform function each numeric slot of a template belongs to.
export function slotFunctions(lits) {
  const out = [];
  let text = '', fn = '';
  for (let j = 0; j < lits.length - 1; j++) {
    text += lits[j];
    const m = [...text.matchAll(/([a-zA-Z0-9]+)\(/g)];
    if (m.length) fn = m[m.length - 1][1];
    out.push(fn);
    text = '';
  }
  return out;
}

/** World-space motion of one rig member as a numeric template sampled by curve value. */
export function worldMotion(pair, path) {
  if (path) {
    const pd = pathDescriptor(path);
    return {
      lits: ['translate3d(', 'px,', 'px,0px)'],
      fns: ['translate3d', 'translate3d'],
      at: (v) => pathAt(pd, v * pd.total),
    };
  }
  if (!pair) return null;
  const t = compile(String(pair[0]), String(pair[1]));
  return {
    lits: t.lits,
    fns: slotFunctions(t.lits),
    at: (v) => Array.from(t.from, (f, j) => f + t.delta[j] * v),
  };
}

export function followerSampler(self, parent, dSelf, dParent, lut, duration, total) {
  const same = parent && parent.lits.length === self.lits.length;
  return (p) => {
    const tau = p * total;
    const a = self.at(lutAt(lut, (tau - dSelf) / duration));
    const b = same ? parent.at(lutAt(lut, (tau - dParent) / duration)) : null;
    let s = self.lits[0];
    for (let j = 0; j < a.length; j++) {
      let n = a[j];
      if (b) n = /^scale/i.test(self.fns[j]) ? (b[j] ? a[j] / b[j] : a[j]) : a[j] - b[j];
      s += round(n, 3) + self.lits[j + 1];
    }
    return s;
  };
}

export function runSampler(el, sample, total, delay, c, keys = []) {
  claim(el, new Set(['transform']));
  let finished;
  if (TIER === 3) {
    finished = schedule(el, { fn: sample, c, duration: total, delay });
  } else {
    const prev = owner.get(el);
    if (prev) { kill(prev); owner.delete(el); }
    // Uniform frames plus any `keys` (contact times), so short squash pulses aren't stepped over.
    const S = clamp(Math.round(total / 16), 24, 120), offs = new Set();
    for (let i = 0; i < S; i++) offs.add(round(i / (S - 1), 5));
    for (const k of keys) if (k > 0 && k < 1) offs.add(round(k, 5));
    const frames = [...offs].sort((a, b) => a - b).map((p) => ({ offset: p, transform: sample(p) }));
    finished = animateFrames(el, frames, total, delay).finished.then(() => true, () => false);
  }
  return lifecycle(el, { motion: 'follow', duration: total, delay }, delay, finished);
}

export function dispatchFollowers(lead, o, duration) {
  const kids = [...lead.querySelectorAll('[data-wl-follow]')];
  if (!kids.length || duration <= 0) return;
  // Under reduced motion the followers simply ride their (calmed) parent.
  if (prefersReduced()) return;

  const last = lastPlayed.get(lead);
  if (!last) return;
  const motion = motions[o.motion] || motions.rise;
  const explicit = o.from != null && o.to != null;
  const c = curveOf(o);

  const rig = new Map([[lead, { world: worldMotion(last.path ? null : [last.from, last.to], last.path), delay: 0 }]]);
  if (!rig.get(lead).world) return;
  const base = o.delay || 0;

  kids.forEach((kid, i) => {
    const f = parseDecl(kid.getAttribute('data-wl-follow'), FOLLOW_PROPS);
    const step = f.delay != null ? f.delay : 90;
    const decay = f.decay != null ? f.decay : 1;
    const lag = step * (i + 1);

    // Nearest animated ancestor: the lead, or a follower already placed in the rig.
    let up = kid.parentElement;
    while (up && !rig.has(up)) up = up.parentElement;
    const parent = rig.get(up || lead);

    let world;
    if (last.path) world = worldMotion(null, last.path.map(([x, y]) => [x * decay, y * decay]));
    else if (explicit || decay === 1) world = worldMotion([last.from, last.to], null);
    else world = worldMotion(motion.shape((o.distance || 0) * decay, o.scale), null);
    if (!world) return;
    rig.set(kid, { world, delay: lag });

    const total = duration + lag;
    runSampler(kid, followerSampler(world, parent.world, lag, parent.delay, c.lut, duration, total), total, base, c);
  });
}

/** data-wl-react stretch: off (default) → 0, on → 1, or a 0..1 fraction of the squash. */
export function stretchAmount(v) {
  if (v == null) return 0;
  const s = String(v).trim().toLowerCase();
  if (/^(on|true|yes)$/.test(s)) return 1;
  const n = parseFloat(s);
  return Number.isFinite(n) ? clamp(n, 0, 1) : 0;
}

export function react(aff, r, amp, delay, srcSquash = 0) {
  // Purely decorative motion: under reduced motion, bystanders stay put.
  if (prefersReduced()) return;
  const decl = resolveOptions(aff);
  const motion = motions[r.motion || (decl.motion && decl.motion !== 'fade' ? decl.motion : 'rise')] || motions.rise;
  const pair = motion.shape((decl.distance || 24) * amp, decl.scale);
  if (!pair) return;
  const t = compile(pair[0], pair[1]);
  const c = curveOf({ ...decl, kind: 'spring', squash: 0 });
  const duration = Math.max(1, Math.round((decl.duration ?? c.duration) * CONFIG.timeScale));
  // Height of the hop at time ms (from the hop leaving the ground).
  const hop = (ms) => { const v = lutAt(c.lut, ms / duration); return Math.max(0, 4 * v * (1 - v)); };

  // Squash: the reaction's own setting, else the bystander's own squash, else the source's.
  // A weaker knock (further away) squashes less, the same way it hops lower.
  const ss = (r.squash != null ? r.squash : (decl.squash || srcSquash)) * Math.min(1, amp);
  const axis = ss > 0 && motion.axis ? (decl.axis || motion.axis) : null;

  if (!axis) {
    const sample = (p) => {
      const bump = hop(p * duration);
      let s = t.lits[0];
      // rest value (the motion's `to`) pushed along the motion's direction (to - from)
      for (let j = 0; j < t.from.length; j++) s += round(t.from[j] + t.delta[j] * (1 + bump), 3) + t.lits[j + 1];
      return s;
    };
    runSampler(aff, sample, duration, Math.max(0, delay), c);
    return;
  }

  // With squash the hop runs as usual, then holds on the ground long enough for the
  // landing squash to play out. It lands when its curve first reaches the target.
  const landMs = timeAt(c, 1, duration);
  const total = Math.max(duration, Math.round(landMs + 140));
  const pLand = landMs / total;
  // Landing squash starts on contact, never in the air: a quick attack to its peak, then
  // a smooth recovery. Secondary action stays a step below the source's own impact (0.6).
  const W = clamp(0.7 * Math.min(pLand, 1 - pLand), 0.04, 0.14);
  const pulse = (p) => {
    const u = (p - pLand) / W;
    if (u <= 0 || u >= 1) return [0, 0];
    const x = u < 0.2 ? u / 0.2 : (1 - u) / 0.8;
    return [x * x * (3 - 2 * x), 0.6];
  };

  // Stretch in the air is opt-in: at reaction speeds it tends to read as wobble.
  const st = ss * stretchAmount(r.stretch);
  const N = 200, speed = new Float32Array(N + 1);
  let maxS = 1e-6;
  if (st > 0) {
    for (let i = 0; i <= N; i++) {
      const ms = (i / N) * total;
      speed[i] = Math.abs(hop(ms + 1) - hop(ms - 1));
      if (speed[i] > maxS) maxS = speed[i];
    }
  }
  const keepVolume = decl.preserveVolume !== false;
  const sample = (p) => {
    const bump = hop(p * total);
    let s = t.lits[0];
    for (let j = 0; j < t.from.length; j++) s += round(t.from[j] + t.delta[j] * (1 + bump), 3) + t.lits[j + 1];
    const [cb, k] = pulse(p);
    let sp = 0;
    if (st > 0) { const f = p * N, i0 = Math.min(N - 1, f | 0); sp = (speed[i0] + (speed[i0 + 1] - speed[i0]) * (f - i0)) / maxS; }
    // same scale as the engine: peak stretch ≈ 1 + 0.5·s, hardest squash ≈ 1 − 0.8·s
    const d = p >= 1 ? 1 : clamp(1 + 0.5 * st * sp * (1 - cb) - 0.8 * ss * k * cb, 0.5, 1.8);
    return s + ` scale(${deformScale(axis, d, keepVolume)})`;
  };

  // Squash pivots on the edge the bystander stands on, so it stays planted.
  const edge = OPPOSITE[motion.contact];
  if (edge) aff.style.transformOrigin = EDGE_ORIGIN[edge];
  runSampler(aff, sample, total, Math.max(0, delay), c, [pLand]);
}

/**
 * After a lead element plays, ripple its motion to related nodes:
 *  - Overlapping action: descendants marked data-wl-follow inherit the lead's curve
 *    on a delay (and optional amplitude decay), so they trail it like a whip.
 *  - Secondary action: bystanders that named this element react with their own motion,
 *    scaled down and delayed by how many siblings away they sit.
 * Both are played with __cascade so they can't recursively re-trigger the choreography.
 */
export function dispatchChoreography(sourceEl, o, duration) {
  if (sourceEl.querySelectorAll) dispatchFollowers(sourceEl, o, duration);

  // Secondary action answers the source's impact, not its start: by default the
  // reaction begins when the source's curve first reaches its target (the drop lands,
  // the slide arrives), then ripples outward one `delay` per sibling of distance.
  const bystanders = affectedFor(sourceEl).filter((aff) => aff !== sourceEl);
  const c = bystanders.length ? curveOf(o) : null;
  const start = o.delay || 0;
  const cue = {
    start,
    contact: start + (c ? timeAt(c, 1, duration) : 0),
    end: start + duration,
  };

  for (const aff of bystanders) {
    const r = parseDecl(aff.getAttribute('data-wl-react') || '', REACT_PROPS);
    const gap = Math.max(1, siblingGap(aff, sourceEl));
    const amp = Math.pow(r.falloff != null ? r.falloff : 0.55, gap - 1) * (r.gain != null ? r.gain : 1);
    react(aff, r, amp, (cue[r.at] ?? cue.contact) + (r.delay != null ? r.delay : 45) * (gap - 1), o.squash || 0);
  }
}

