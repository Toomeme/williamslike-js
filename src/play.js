/**
 * play() and its companions: stop, reset, reverse, sequence.
 */
import { dispatchChoreography } from './choreography.js';
import { CONFIG } from './config.js';
import { parsePath, parseProps } from './declarations.js';
import { curve } from './engine/curve.js';
import { floorOf } from './engine/simulate.js';
import { lifecycle } from './events.js';
import { EDGE_ORIGIN, motions, pathEdge } from './motions.js';
import { resolveOptions } from './options.js';
import { calmDown, prefersReduced } from './reduced.js';
import { compile, translateTo } from './render/compile.js';
import { bakedFrames, pathFrames, richFrames } from './render/frames.js';
import { kill, owner, schedule } from './render/loop.js';
import { adopt, animateFrames, claim, commit, owned } from './render/ownership.js';
import { TIER } from './render/tiers.js';
import { lastPlayed, managed, stopGen } from './state.js';
import { camelToKebab, fadeDir, kebabToCamel, wait } from './util.js';

/**
 * Reduced-motion 'off': jump straight to the rest state the animation would end on.
 */
export function settleInstantly(el, o, motion, path, c) {
  const fdir = fadeDir(o.fade);
  const channels = new Set(['transform', 'opacity']);
  if (o.props) for (const k of Object.keys(o.props)) channels.add(kebabToCamel(k));
  claim(el, channels);
  const prev = owner.get(el);
  if (prev) { kill(prev); owner.delete(el); }

  el.style.opacity = fdir === 'out' ? '0' : '1';
  let to = null;
  if (path) to = translateTo(path[path.length - 1]);
  else if (o.from != null && o.to != null) to = o.to;
  else { const s = motion.shape(o.distance, o.scale); if (s) to = s[1]; }
  if (to) el.style.transform = to;
  if (o.props) for (const [k, pair] of Object.entries(o.props)) el.style.setProperty(camelToKebab(k), String(pair[1]));

  const detail = { motion: o.motion, duration: 0, delay: 0 };
  const finished = lifecycle(el, detail, 0, Promise.resolve(true));
  return { duration: 0, delay: 0, curve: c, finished };
}

/**
 * Initializes and dispatches an animation sequence against a target node.
 * Evaluates the required cascade priority and determines execution via the underlying WAAPI tiers
 * or internal simulation queue.
 *
 * @param {Element} el - Output DOM element
 * @param {Object} override - Imperative JS config values applied above data-attribute declarations
 * @returns {{duration:number, delay:number, curve:Object, finished:Promise<boolean>}|null}
 */
export function play(el, override = {}) {
  if (!el || !el.style) return null;
  let o = resolveOptions(el, override);
  const motion = motions[o.motion] || motions.rise;
  let path = o.path ? parsePath(o.path) : null;

  // The element is about to be driven, so it no longer needs hiding: from here on
  // either a fade or the from-state (fill: both) covers it.
  if (el.hasAttribute && el.hasAttribute('data-wl-cloak')) el.removeAttribute('data-wl-cloak');

  const curveCfg = () => ({
    kind: o.kind, bounces: o.bounces, bounciness: o.bounciness,
    weight: o.weight, overshoot: o.overshoot, anticipate: o.anticipate,
    stretch: 0.111 * (o.squash || 0), squash: 5 * (o.squash || 0), settle: o.settle,
    floor: o.floor,
  });

  if (prefersReduced()) {
    const authored = o.duration ?? curve(curveCfg()).duration;
    const calm = calmDown(o, motion, authored, path);
    if (!calm) return settleInstantly(el, o, motion, path, curve(curveCfg()));
    o = calm;
    path = o.path ? parsePath(o.path) : null;
  }

  // Positional pair: explicit authored endpoints (from/to) beat the motion's built-in
  // shape, which in turn is skipped entirely when a waypoint path is supplied.
  const pair = path ? null
    : o.fadeOnly ? null
    : (o.from != null && o.to != null) ? [String(o.from), String(o.to)]
    : motion.shape(o.distance, o.scale);

  const ssI = o.squash || 0;
  const ssAxis = (ssI > 0 && motion.axis && (pair || path)) ? (o.axis || motion.axis) : null;

  // Against a floor, squash pivots on the contact edge so it stays planted on the
  // surface instead of lifting off it (scaling about the centre would).
  if (ssAxis && (floorOf(o.floor) != null || o.kind === 'bounce')) {
    const edge = path ? pathEdge(path) : motion.contact;
    if (edge) el.style.transformOrigin = EDGE_ORIGIN[edge];
  }
  const keepVolume = o.preserveVolume !== false;
  const fdir = fadeDir(o.fade);
  const props = o.props ? parseProps(o.props) : null;

  const c = curve(curveCfg());
  const duration = Math.max(0, Math.round((o.duration ?? c.duration) * CONFIG.timeScale));
  const delay = Math.max(0, +o.delay || 0);

  // Record the resolved intent so reverse() can mirror this exact play.
  lastPlayed.set(el, { from: pair ? pair[0] : null, to: pair ? pair[1] : null, path, props, o, fdir });

  const channels = new Set();
  if (pair || path) channels.add('transform');
  if (props) for (const k of Object.keys(props)) channels.add(kebabToCamel(k));
  if (fdir) channels.add('opacity');
  claim(el, channels);

  let finished;
  if (TIER === 3) {
    finished = schedule(el, { pair, path, props, c, duration, delay, fdir, axis: ssAxis, keepVolume });
  } else {
    const prev = owner.get(el);
    if (prev) { kill(prev); owner.delete(el); }

    const anims = [];
    if (path) {
      anims.push(animateFrames(el, pathFrames(path, c, ssAxis, keepVolume), duration, delay));
    } else if (props || (pair && ssAxis)) {
      // Anything that composes multiple tracks (property tweens, or squash that must ride
      // baked offsets) goes through one baked keyframe list so the tracks stay in lockstep.
      anims.push(animateFrames(el, richFrames(pair ? pair[0] : null, pair ? pair[1] : null, props, c, ssAxis, keepVolume), duration, delay));
    } else if (pair) {
      const [from, to] = pair;
      const timing = { duration, delay, fill: 'both' };
      const frames = TIER === 1 ? [{ transform: from }, { transform: to }] : bakedFrames(compile(from, to), c.keep);
      const a = el.animate(frames, { ...timing, easing: TIER === 1 ? c.easing : 'linear' });
      anims.push(adopt(el, a, frames));
    }

    if (fdir) {
      const kf = fdir === 'out' ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1 }];
      // Entrances fade quickly up front; exits fade across the whole move as it leaves.
      const a = el.animate(kf, {
        duration: fdir === 'out' ? duration : Math.min(duration, 380),
        delay, fill: 'both', easing: 'cubic-bezier(.2,0,.2,1)',
      });
      anims.push(adopt(el, a, kf));
    }

    finished = anims.length
      ? Promise.all(anims.map((a) => a.finished)).then(() => true, () => false)
      : wait(delay + duration).then(() => true);
  }

  const done = lifecycle(el, { motion: o.motion, duration, delay }, delay, finished);

  // Overlapping action (followers) and secondary action (bystanders) ripple out from
  // this play unless we're already inside such a ripple (guarded to one level).
  if (!o.__cascade) dispatchChoreography(el, o, duration);

  return { duration, delay, curve: c, finished: done };
}

/**
 * Stops whatever the library is running on `el`. By default the current frame is
 * committed (the element freezes where it is); pass { commit: false } to drop back to
 * the underlying styles. Any sequence() running on `el` stops at its next step.
 */
export function stop(el, { commit: keep = true } = {}) {
  if (!el) return;
  stopGen.set(el, (stopGen.get(el) || 0) + 1);
  const list = owned.get(el);
  if (list) {
    for (const rec of [...list]) {
      if (keep) commit(el, rec.anim, null);
      rec.anim.cancel();
    }
    owned.delete(el);
  }
  const tr = owner.get(el);
  if (tr) { kill(tr); owner.delete(el); }
}

/**
 * Returns an element to its "not yet played" state: stops it, clears the inline
 * styles the library wrote, and re-cloaks it if register() cloaked it.
 */
export function reset(el) {
  if (!el || !el.style) return;
  stop(el, { commit: false });
  for (const p of ['transform', 'opacity', 'will-change', 'transform-origin']) el.style.removeProperty(p);
  const last = lastPlayed.get(el);
  if (last && last.props) for (const k of Object.keys(last.props)) el.style.removeProperty(camelToKebab(k));
  if (managed.has(el)) el.setAttribute('data-wl-cloak', '');
}

/**
 * Replays an element's last motion with its endpoints swapped: the exit animation for
 * a previously-played entrance. Reuses the cached transform pair / path / property
 * tweens and flips them, and flips the fade so an element that faded in fades out.
 * A JS override still layers on top (e.g. reverse(el, { duration: 220 })).
 *
 * @param {Element} el - A node that has been play()ed at least once
 * @param {Object} override - Options merged over the mirrored spec
 */
export function reverse(el, override = {}) {
  const last = lastPlayed.get(el);
  if (!last) return null;
  const base = { ...last.o };
  delete base.__cascade; delete base.fadeOnly;

  const flip = {
    __cascade: true,
    fade: last.fdir ? (last.fdir === 'in' ? 'out' : 'in') : false,
  };
  if (last.props) flip.props = Object.fromEntries(
    Object.entries(last.props).map(([k, [a, b]]) => [k, [b, a]]));

  if (last.path) return play(el, { ...base, path: [...last.path].reverse(), ...flip, ...override });
  if (last.from != null && last.to != null) return play(el, { ...base, from: last.to, to: last.from, ...flip, ...override });

  const m = motions[base.motion] || motions.rise;
  const p = m.shape(base.distance, base.scale);
  if (p) return play(el, { ...base, from: p[1], to: p[0], ...flip, ...override });
  return play(el, { ...base, ...flip, ...override });
}

/**
 * Plays a list of steps on one element, each starting when the previous finishes.
 * Steps are ordinary play() option objects; `{ hold: ms }` inserts a pause and
 * `after` overrides how long to wait before the next step (overlaps are done by
 * setting `after` shorter than the step's duration).
 *
 * Inside a sequence `fade` defaults to false: an element that is already on screen
 * shouldn't blink back to opacity 0 on every step. Pass fade: 'in' / 'out' explicitly.
 *
 * The sequence stops early if stop(el) is called, if `signal` aborts, or if another
 * play() on the element interrupts the current step.
 *
 * @param {Element} el - Target node
 * @param {Object[]} steps - Ordered play() option objects (or { hold } pauses)
 * @param {Object} base - Options merged under every step
 * @param {{signal?: AbortSignal}} control
 * @returns {Promise<Element>} Resolves with el when the sequence completes or stops
 */
export async function sequence(el, steps = [], base = {}, { signal } = {}) {
  if (!el) return el;
  const gen = stopGen.get(el) || 0;
  if (signal) {
    if (signal.aborted) return el;
    signal.addEventListener('abort', () => stop(el), { once: true });
  }
  const alive = () => (stopGen.get(el) || 0) === gen && !(signal && signal.aborted);

  for (const step of steps) {
    if (!alive()) return el;
    if (step && step.hold != null) { await wait(step.hold); continue; }
    const opt = { __cascade: true, fade: false, ...base, ...step };
    delete opt.after;
    const res = play(el, opt);
    if (!res) continue;
    let interrupted = false;
    res.finished.then((ok) => { if (!ok) interrupted = true; });
    await wait(step.after != null ? step.after : res.duration + res.delay);
    if (interrupted) return el;
  }
  return el;
}

