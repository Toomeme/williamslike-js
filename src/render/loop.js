/**
 * Tier 3: one shared requestAnimationFrame loop for browsers without WAAPI.
 */
import { LUT_N } from '../engine/curve.js';
import { compile, pathAt, pathDescriptor, translateTo } from './compile.js';
import { kebabToCamel, now } from '../util.js';

export const tracks = [];

export const owner = new Map();

export let raf = 0;

export function kill(tr) {
  tr.dead = true;
  tr.resolve(false);
}

/**
 * Master execution loop servicing the Tier 3 animation path.
 * Minimizes overhead by processing uniform interpolation checks across active tracked objects.
 */
export function tick(time) {
  raf = 0;
  let live = 0;

  for (let i = 0; i < tracks.length; i++) {
    const tr = tracks[i];
    if (tr.dead) { tr.resolve(false); continue; }

    const e = time - tr.start;
    if (e < 0) { tracks[live++] = tr; continue; }

    let p = tr.dur > 0 ? e / tr.dur : 1;
    let done = false;
    if (p >= 1) { p = 1; done = true; }

    const f = p * (LUT_N - 1);
    let i0 = f | 0;
    if (i0 > LUT_N - 2) i0 = LUT_N - 2;
    const frac = f - i0;
    const lut = tr.lut;
    const v = lut[i0] + (lut[i0 + 1] - lut[i0]) * frac;

    // Transform track: a sampler (rig followers), a compiled pair template (fast
    // path) or a waypoint path.
    if (tr.fn) {
      tr.el.style.transform = tr.fn(p);
    } else if (tr.from) {
      const lits = tr.lits, from = tr.from, delta = tr.delta;
      let s = lits[0];
      for (let j = 0; j < from.length; j++) {
        s += Math.round((from[j] + delta[j] * v) * 100) / 100 + lits[j + 1];
      }
      if (tr.deformLut) {
        const dl = tr.deformLut;
        const d = dl[i0] + (dl[i0 + 1] - dl[i0]) * frac;
        const cross = tr.keepVolume ? Math.round((1 / d) * 1000) / 1000 : 1;
        const dd = Math.round(d * 1000) / 1000;
        s += tr.axis === 'x' ? ` scale(${dd},${cross})` : ` scale(${cross},${dd})`;
      }
      tr.el.style.transform = s;
    } else if (tr.pathDesc) {
      const [x, y] = pathAt(tr.pathDesc, v * tr.pathDesc.total);
      let s = `translate3d(${Math.round(x * 100) / 100}px,${Math.round(y * 100) / 100}px,0px)`;
      if (tr.deformLut) {
        const dl = tr.deformLut;
        const d = dl[i0] + (dl[i0 + 1] - dl[i0]) * frac;
        const cross = tr.keepVolume ? Math.round((1 / d) * 1000) / 1000 : 1;
        const dd = Math.round(d * 1000) / 1000;
        s += tr.axis === 'x' ? ` scale(${dd},${cross})` : ` scale(${cross},${dd})`;
      }
      tr.el.style.transform = s;
    }

    // Extra property tweens (colour, border-radius, custom props, ...), same clock.
    if (tr.props) {
      for (let k = 0; k < tr.props.length; k++) {
        const pc = tr.props[k];
        let s = pc.lits[0];
        for (let j = 0; j < pc.from.length; j++) {
          s += Math.round(Math.max(pc.floor[j], pc.from[j] + pc.delta[j] * v) * 1000) / 1000 + pc.lits[j + 1];
        }
        if (pc.custom) tr.el.style.setProperty(pc.key, s);
        else tr.el.style[pc.key] = s;
      }
    }

    if (tr.fadeDir === 'in') {
      if (p >= tr.fadeAt) tr.el.style.opacity = '1';
      else { const q = 1 - p / tr.fadeAt; tr.el.style.opacity = String(Math.round((1 - q * q * q) * 1000) / 1000); }
    } else if (tr.fadeDir === 'out') {
      tr.el.style.opacity = String(Math.round((1 - p) * 1000) / 1000);
    }

    if (done) {
      tr.el.style.willChange = '';
      if (owner.get(tr.el) === tr) owner.delete(tr.el);
      tr.resolve(true);
    } else {
      tracks[live++] = tr;
    }
  }

  tracks.length = live;
  if (live) raf = requestAnimationFrame(tick);
}

/**
 * Enqueues a new item onto the Tier 3 interpolation loop. Returns a promise that
 * resolves true when the track completes, false if it is superseded or stopped.
 */
export function schedule(el, { pair, path, props, fn, c, duration, delay = 0, fdir = null, axis = null, keepVolume = true }) {
  const prev = owner.get(el);
  if (prev) kill(prev);

  let resolveP;
  const done = new Promise((r) => { resolveP = r; });
  const tr = {
    el, lut: c.lut, deformLut: axis ? c.deformLut : null, axis, keepVolume,
    start: now() + delay,
    dur: duration, fadeDir: fdir,
    fadeAt: duration > 0 ? Math.min(1, 380 / duration) : 1,
    dead: false, settled: false,
  };
  tr.resolve = (v) => { if (!tr.settled) { tr.settled = true; resolveP(v); } };

  let initialTransform = '';
  if (fn) {
    tr.fn = fn;
    initialTransform = fn(0);
  } else if (path) {
    tr.pathDesc = pathDescriptor(path);
    initialTransform = translateTo(pathAt(tr.pathDesc, 0));
  } else if (pair) {
    const t = compile(pair[0], pair[1]);
    tr.lits = t.lits; tr.from = t.from; tr.delta = t.delta;
    initialTransform = pair[0];
  }

  if (props) {
    tr.props = Object.entries(props).map(([name, [a, b]]) => {
      const key = kebabToCamel(name), custom = key.startsWith('--');
      const t = compile(String(a), String(b));
      if (custom) el.style.setProperty(key, String(a)); else el.style[key] = String(a);
      return { key, custom, lits: t.lits, from: t.from, delta: t.delta, floor: t.floor };
    });
  }

  el.style.willChange = 'transform, opacity';
  if (initialTransform) el.style.transform = initialTransform;
  if (fdir === 'in') el.style.opacity = '0';

  owner.set(el, tr);
  tracks.push(tr);
  if (!raf) raf = requestAnimationFrame(tick);
  return done;
}
