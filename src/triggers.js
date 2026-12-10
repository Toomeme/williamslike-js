/**
 * register() and trigger(): wires data-wl-on triggers (enter, load, click, hover).
 */
import { refreshChoreography } from './choreography.js';
import { CONFIG } from './config.js';
import { STAGGER_PROPS, coerceVal, parseDecl, staggerOrder } from './declarations.js';
import { emit } from './events.js';
import { play, reset } from './play.js';
import { managed } from './state.js';
import { clamp, hasDOM, now } from './util.js';

/**
 * Fires an element's declared animation immediately, honoring its own
 * data-wl-stagger if present. Attaches no observers or listeners, so it is the
 * imperative "go now" for a declaratively-configured element. Dispatches wl:trigger
 * first; an element with no data-wl only gets the event.
 *
 * @param {Element} el - The declaratively-configured element (or stagger container) to fire
 * @returns {{total:number, results:Array}|null} total = ms until the last child settles
 */
export function trigger(el) {
  if (!el || !el.getAttribute) return null;
  if (el.hasAttribute('data-wl-cloak')) el.removeAttribute('data-wl-cloak');
  emit(el, 'wl:trigger');

  let results = [];
  const stag = parseDecl(el.getAttribute('data-wl-stagger'), STAGGER_PROPS);
  if (stag.each != null) {
    const kids = [...el.children];
    const order = staggerOrder(kids.length, stag.from);
    results = kids.map((kid, i) => play(kid, { delay: order[i] * stag.each }));
  } else if (el.hasAttribute('data-wl')) {
    results = [play(el)];
  }
  results = results.filter(Boolean);
  const total = results.reduce((m, r) => Math.max(m, r.delay + r.duration), 0);
  return { total, results };
}

export const fire = trigger;

/**
 * Resolves the element a trigger listens to / watches.
 *   self (default) · parent · closest:SELECTOR · any SELECTOR (document-wide)
 */
export function resolveHost(el, spec) {
  if (!spec || spec === 'self') return el;
  if (spec === 'parent') return el.parentElement || el;
  try {
    const m = /^closest:\s*(.+)$/.exec(spec);
    const host = m ? el.closest(m[1].trim()) : document.querySelector(spec);
    if (host) return host;
  } catch { /* invalid selector */ }
  console.warn(`williamslike: data-wl-trigger="${spec}" matched nothing; watching the element itself.`, el);
  return el;
}

export const observers = new Map();   // scroll root (or null) -> Map<"margin|threshold", { io, hosts }>

export function observerFor(root, rootMargin, threshold) {
  let byRoot = observers.get(root);
  if (!byRoot) observers.set(root, (byRoot = new Map()));
  const key = `${rootMargin}|${threshold}`;
  let rec = byRoot.get(key);
  if (rec) return rec;

  const hosts = new Map();   // host -> Set<binding>
  // Extra low thresholds give callbacks while scrolling through elements taller than
  // the viewport, whose intersection ratio may never reach `threshold` itself.
  const steps = [...new Set([0, 0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 1, clamp(threshold, 0, 1)])].sort((a, b) => a - b);
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const set = hosts.get(e.target);
      if (!set) continue;
      const rootH = e.rootBounds ? e.rootBounds.height : (typeof innerHeight !== 'undefined' ? innerHeight : 0);
      const visible = e.isIntersecting &&
        (e.intersectionRatio >= threshold - 1e-3 || (rootH > 0 && e.intersectionRect.height >= rootH * threshold));
      for (const b of [...set]) onEntry(b, e.isIntersecting, visible);
    }
  }, { root, rootMargin, threshold: steps });
  rec = { io, hosts };
  byRoot.set(key, rec);
  return rec;
}

export function watch(b) {
  const { io, hosts } = b.obs;
  let set = hosts.get(b.host);
  if (!set) { hosts.set(b.host, (set = new Set())); io.observe(b.host); }
  set.add(b);
}

export function unwatch(b) {
  const { io, hosts } = b.obs;
  const set = hosts.get(b.host);
  if (!set) return;
  set.delete(b);
  if (!set.size) { hosts.delete(b.host); io.unobserve(b.host); }
}

export function onEntry(b, intersecting, visible) {
  b.inView = intersecting;
  if (visible && b.armed) {
    b.armed = false;
    clearTimeout(b.timer);
    const r = fire(b.el);
    b.busyUntil = now() + (r ? r.total : 0);
    if (!b.repeat) unwatch(b);
  } else if (!intersecting && !b.armed && b.repeat) {
    rearm(b);
  }
}

// Re-arm once the host has fully left. Exits reported while the entrance is still
// running are deferred: an element whose from-state is off-screen briefly "leaves"
// as soon as it starts, and must not be reset (or it would loop forever).
export function rearm(b) {
  clearTimeout(b.timer);
  const left = b.busyUntil - now();
  if (left > 0) {
    b.timer = setTimeout(() => { if (!b.inView && !b.armed) rearm(b); }, left + 32);
    return;
  }
  b.armed = true;
  b.targets.forEach(reset);
  emit(b.el, 'wl:reset');
}

export const bound = new WeakSet();

export const TRIGGER_SEL = '[data-wl], [data-wl-stagger], [data-wl-on]';

export const flagAttr = (el, name, dflt) =>
  el.hasAttribute(name) ? coerceVal('flag', el.getAttribute(name) || '') : dflt;

/**
 * Locates trigger declarations within a root subtree and wires them up.
 *
 * @param {Document|Element|string} root - Search origin (included in the search itself)
 * @param {Object} options
 * @param {string}  options.rootMargin  - IntersectionObserver margin (default CONFIG.observe)
 * @param {number}  options.threshold   - Fraction visible before `enter` fires (default 0.15)
 * @param {Element} options.scrollRoot  - Scroll container to observe against (default viewport)
 * @param {boolean} options.cloak       - Pre-hide elements waiting for enter/manual (default true)
 * @param {boolean} options.repeat      - Replay `enter` every time it re-enters (default false)
 * @returns {{disconnect: Function}}
 */
export function register(root = (hasDOM ? document : null), options = {}) {
  if (typeof root === 'string') root = hasDOM ? document.querySelector(root) : null;
  if (!root || !root.querySelectorAll) return { disconnect() {} };
  const opts = { ...CONFIG.observe, cloak: CONFIG.cloak, repeat: false, scrollRoot: null, ...options };
  const late = hasDOM && document.documentElement.classList.contains('wl-late');

  // Index bystanders so a lead's play() can find who reacts to it.
  refreshChoreography(root);

  // A stagger container owns the triggering of its own children. Followers and
  // bystanders are driven by their lead, never on their own trigger.
  const found = [...root.querySelectorAll(TRIGGER_SEL)];
  if (root.matches && root.matches(TRIGGER_SEL)) found.unshift(root);
  const els = found
    .filter((el) => el.hasAttribute('data-wl-stagger') || !el.closest('[data-wl-stagger]'))
    .filter((el) => !el.hasAttribute('data-wl-follow') &&
                    !el.hasAttribute('data-wl-affected-by') && !el.hasAttribute('data-effected-by'))
    .filter((el) => !bound.has(el));

  const cleanups = [];
  const bindings = [];
  const hasIO = typeof IntersectionObserver !== 'undefined';

  for (const el of els) {
    bound.add(el);
    cleanups.push(() => bound.delete(el));
    const on = (el.getAttribute('data-wl-on') || 'enter').trim().toLowerCase();
    const host = resolveHost(el, el.getAttribute('data-wl-trigger'));

    if (on === 'load') { fire(el); continue; }

    if (on === 'click' || on === 'hover') {
      const go = () => fire(el);
      // Keyboard users get hover triggers on focus; skip it when the pointer is
      // already over the host so a click doesn't play the entrance twice.
      const focus = () => { if (!host.matches(':hover')) fire(el); };
      const evs = on === 'click' ? [['click', go]] : [['pointerenter', go], ['focusin', focus]];
      evs.forEach(([t, f]) => host.addEventListener(t, f));
      cleanups.push(() => evs.forEach(([t, f]) => host.removeEventListener(t, f)));
      continue;
    }

    // enter / manual
    const isStagger = el.hasAttribute('data-wl-stagger');
    const targets = isStagger ? [...el.children] : el.hasAttribute('data-wl') ? [el] : [];
    const cloak = opts.cloak && !late && el.getAttribute('data-wl-cloak') !== 'off';
    for (const t of targets) {
      if (t.getAttribute('data-wl-cloak') === 'off') continue;
      if (cloak) { managed.add(t); t.setAttribute('data-wl-cloak', ''); }
      else if (t.hasAttribute('data-wl-cloak')) t.removeAttribute('data-wl-cloak');
    }
    if (isStagger && el.hasAttribute('data-wl-cloak') && el.getAttribute('data-wl-cloak') !== 'off') {
      // A markup cloak on the container itself: trigger() lifts it.
      if (cloak) managed.add(el); else el.removeAttribute('data-wl-cloak');
    }

    if (on === 'manual') continue;
    if (!hasIO) { fire(el); continue; }

    const t = parseFloat(el.getAttribute('data-wl-threshold'));
    const threshold = Number.isFinite(t) ? clamp(t, 0, 1) : opts.threshold;
    const rootMargin = el.getAttribute('data-wl-margin') || opts.rootMargin;
    const b = {
      el, host, targets,
      repeat: flagAttr(el, 'data-wl-repeat', !!opts.repeat),
      armed: true, inView: false, busyUntil: 0, timer: 0,
      obs: observerFor(opts.scrollRoot || null, rootMargin, threshold),
    };
    bindings.push(b);
    watch(b);
  }

  return {
    disconnect() {
      for (const b of bindings) {
        clearTimeout(b.timer);
        unwatch(b);
        // Anything still waiting would otherwise stay cloaked.
        if (b.armed) for (const t of [b.el, ...b.targets]) { managed.delete(t); t.removeAttribute('data-wl-cloak'); }
      }
      cleanups.forEach((f) => f());
    },
  };
}
