/**
 * williamslike.js
 *
 * Physical motion from one precomputed curve engine: momentum, overshoot,
 * squash & stretch, reduced-motion degradation and rendering-tier fallback.
 *
 * ---------------------------------------------------------------------------
 * Declarative quick start
 * ---------------------------------------------------------------------------
 *   <div data-wl="rise" data-wl-feel="toon">…</div>
 *   import { register } from './williamslike.js';
 *   register();
 *
 * Trigger attributes (read by register()):
 *   data-wl-on="enter|load|click|hover|manual"   default: enter
 *   data-wl-trigger="self|parent|closest:SEL|SEL" element that is watched / listened to
 *   data-wl-threshold="0.15"                      per-element visibility threshold
 *   data-wl-margin="0px 0px -5% 0px"              per-element root margin
 *   data-wl-repeat                                replay every time it re-enters
 *   data-wl-cloak="off"                           opt one element out of cloaking
 *
 * An element with data-wl-on but no data-wl is "event only": register()
 * watches it and dispatches wl:trigger / wl:reset, and your code does the rest.
 *
 * Surfaces: data-wl-tune="floor: on" (or a 0..1 restitution) makes the target a
 * surface: overshoot rebounds off it instead of passing through, squash lands on
 * each contact, and squash pivots on the contact edge.
 *
 * Lifecycle events (bubble): wl:trigger, wl:start, wl:end, wl:cancel, wl:reset.
 * play() also returns { duration, delay, curve, finished } where `finished`
 * resolves true on completion and false if the run was interrupted.
 *
 * ---------------------------------------------------------------------------
 * Cloaking (no flash before an entrance)
 * ---------------------------------------------------------------------------
 * register() marks every element that waits for `enter` / `manual` with
 * data-wl-cloak, and the library injects a rule that keeps those at opacity 0
 * until play() lifts it. To cover the time before the module has run, put
 * data-wl-cloak in the markup and paste CLOAK_HEAD (exported below) into <head>.
 * It hides cloaked elements only while JS is on, and gives up after 3s if the
 * library never loads. Any data-wl-cloak that no register() call claims is
 * lifted automatically after page load, with a console warning.
 */

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const round = (v, p) => +v.toFixed(p);
const hasDOM = typeof document !== 'undefined';
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Global configuration.
 * Acts as the root of the settings cascade. Resolution follows a low-to-high order:
 * CONFIG.defaults -> data-wl-feel preset -> data-wl-tune inline -> play() override.
 *
 * `defaults` represent shaping parameters that seed the curve calculation.
 * The remaining properties are engine-wide policies applied universally.
 */
const CONFIG = {
  defaults: { settle: 'single', preserveVolume: true },
  timeScale: 1,               // Master multiplier applied to all calculated durations
  durationRange: [200, 1200], // Minimum and maximum allowed engine duration (in milliseconds)
  reducedMotion: 'nudge',     // Strategy to apply when prefers-reduced-motion is enabled
  // register()'s IntersectionObserver. No negative bottom margin by default: that
  // made anything in the last stretch of the page impossible to trigger.
  observe: { rootMargin: '0px', threshold: 0.15 },
  cloak: true,                // register() pre-hides elements waiting for `enter`
};

// Constant stiffness for the underlying physics model
const K = 600;

/**
 * Generalized smoothstep function.
 * @param {number} u - Normalized input [0, 1]
 * @param {number} n - Steepness factor. n=1 is linear. n>1 concentrates change near the midpoint.
 * @returns {number} Interpolated value
 */
function rampN(u, n) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const a = Math.pow(u, n), b = Math.pow(1 - u, n);
  return a / (a + b);
}

/**
 * Simulates a spring-damper system to generate position and deformation curves.
 *
 * @param {Object} config - Physics parameters
 * @param {number} config.weight - Inertia factor. Higher weight starts/stops slower but moves faster mid-arc.
 * @param {number} config.overshoot - Damping ratio control. Higher values cause larger bounds past the target.
 * @param {number} config.anticipate - Wind-back amount before the primary motion begins.
 * @param {number} config.stretch - Stretch multiplier scaling with normalized speed.
 * @param {number} config.squash - Deformation amount applied when the position exceeds the target.
 * @param {string|number} config.settle - Oscillation limit. 'spring' allows infinite oscillation, 'single' locks after one crest.
 * @param {boolean|number} config.floor - Treat the target as a surface. Arriving at it is a
 *   collision: velocity flips, scaled by restitution (true = 1, 0..1 = that fraction), and
 *   squash fires at each contact. `settle` then counts rebounds ('single' = one, 'spring' =
 *   until the bounce dies out) before the element lands and stays down.
 * @returns {Object} Precalculated points, deformation points, and total duration in seconds.
 */
export function simulate({
  weight = 0.35, overshoot = 0.2, anticipate = 0,
  stretch = 0.02, squash = 0.9, settle = 'single', floor = null,
} = {}) {
  const w = clamp(weight, 0, 1), ov = clamp(overshoot, 0, 1), an = clamp(anticipate, 0, 0.6);

  // Calculate standard damping ratio (zeta) based on overshoot and anticipation limits.
  const rel = ov / (1 + an);
  let zeta;
  if (rel < 0.002) {
    zeta = 1;
  } else {
    const L = Math.log(rel);
    zeta = -L / Math.sqrt(Math.PI * Math.PI + L * L);
  }
  zeta = clamp(zeta, 0.12, 1.2);

  const m = 1.0 + 0.6 * w;
  const c = 2 * zeta * Math.sqrt(K * m);
  const cCrit = 2 * Math.sqrt(K * m);
  const n = 1 + 4.5 * w;
  const Tr = 0.15 + 0.24 * w;
  const tAnt = an > 0 ? 0.10 + 0.12 * an : 0;
  const antDepth = an;

  // Determine lock-after threshold for asymmetric damping.
  // Physical springs oscillate natively ('spring'). Animator transitions typically cross
  // the target once and settle critically damped ('single').
  const lockAfter =
    settle === 'spring' ? Infinity :
    (settle === 'single' || settle == null) ? 1 :
    Math.max(1, Math.round(+settle) || 1);

  const dt = 1 / 600;
  let x = 0, v = 0, t = 0, settleT = -1;
  let cEff = c, passedTarget = false, extrema = 0, locked = false;
  const pts = [[0, 0, 0]];

  // Floor: the surface is a real collision inside the integrator, not a mirror applied
  // afterwards. On contact the velocity flips and is scaled by restitution, so every
  // return trip is the spring pulling the element back into the floor at speed.
  // `settle` counts rebounds here: 'single' = one rebound, then the next contact lands
  // dead; 'spring' = keep bouncing until the rebound is negligible.
  const e = floorOf(floor);
  const rebounds = settle === 'spring' ? Infinity : lockAfter;
  const hits = [];
  let maxV = 0, landed = false, lastContact = 0;

  while (t < 6) {
    let r;
    if (t < tAnt) {
      r = -antDepth * rampN(t / tAnt, 2);
    } else {
      const u = clamp((t - tAnt) / Tr, 0, 1);
      r = -antDepth + (1 + antDepth) * rampN(u, n);
    }
    const prevV = v;
    const a = (K * (r - x) - cEff * v) / m;
    v += a * dt;
    x += v * dt;
    t += dt;
    if (Math.abs(v) > maxV) maxV = Math.abs(v);

    if (e != null) {
      if (landed) {
        // Resting on the floor: hold so the last squash has time to recover.
        pts.push([Math.min(t, settleT), 1, 0]);
        if (t >= settleT) break;
        continue;
      }
      if (x >= 1 && v > 0) {
        // Exact contact time inside this step, inserted as its own vertex so the
        // touchdown survives simplification and timeAt(…, 1) finds it.
        const x0 = x - v * dt;
        const tc = t - dt + dt * clamp((1 - x0) / (x - x0), 0, 1);
        pts.push([tc, 1, v]);
        hits.push({ t: tc, v });
        const air = tc - lastContact;
        lastContact = tc;
        const vOut = v * e;
        if (hits.length > rebounds || vOut < 0.04 * maxV) {
          landed = true;
          x = 1; v = 0;
          settleT = tc + clamp(0.6 * air, 0.06, 0.14);
          continue;
        }
        x = 1 - (x - 1) * e;
        v = -vOut;
      }
      pts.push([t, x, v]);
      // No overshoot means no contact: it eases onto the floor like a plain spring.
      if (!hits.length && t > tAnt + Tr * 0.5 && Math.abs(x - 1) < 0.006 && Math.abs(v) < 0.15) {
        settleT = t;
        break;
      }
      continue;
    }

    pts.push([t, x, v]);

    if (!passedTarget && x >= 1) passedTarget = true;

    // Switch to critical damping upon reaching the specified extrema count.
    if (!locked && passedTarget && (prevV > 0) !== (v > 0)) {
      if (++extrema >= lockAfter) {
        locked = true;
        cEff = cCrit;
      }
    }

    // Check rest condition: minimal distance from target and near-zero velocity.
    if (t > tAnt + Tr * 0.5 && Math.abs(x - 1) < 0.006 && Math.abs(v) < 0.15) {
      settleT = t;
      break;
    }
  }
  if (settleT < 0) settleT = t;

  if (e != null) return floored(pts, hits, settleT, stretch, squash);

  const posPts = pts.map(([tt, xx]) => [tt / settleT, xx]);
  posPts[posPts.length - 1] = [1, 1];

  // Calculate deformation track. Stretch scales with speed. Squash applies past target boundary.
  const deformPts = pts.map(([tt, xx, vv]) => {
    const vn = Math.abs(vv * settleT);
    let d = 1 + vn * stretch;
    if (xx > 1) d -= (xx - 1) * squash;
    return [tt / settleT, clamp(d, 0.5, 1.8)];
  });
  deformPts[deformPts.length - 1] = [1, 1];

  return {
    points: simplify(posPts, 0.002),
    deformPoints: simplify(deformPts, 0.002),
    seconds: round(settleT, 3),
  };
}

/**
 * Normalizes a floor option: null = no floor, otherwise the restitution (0..1).
 * true / 'on' = 1 (the whole overshoot comes back as rebound), 0 = it lands dead.
 */
function floorOf(f) {
  if (f == null || f === false) return null;
  if (f === true) return 1;
  const str = String(f).trim().toLowerCase();
  if (/^(off|none|false|no)$/.test(str)) return null;
  if (/^(on|true|yes|)$/.test(str)) return 1;
  const n = parseFloat(str);
  return Number.isFinite(n) ? clamp(n, 0, 1) : 1;
}

// Squash / stretch scale shared by the floored spring and the ballistic bounce, in terms
// of the engine values (stretch = 0.111·s, squash = 5·s for an author intensity s):
// peak in-flight stretch ≈ 1 + 0.5·s, hardest-impact squash ≈ 1 − 0.8·s.
const STRETCH_K = 4.5, SQUASH_K = 0.16;

/**
 * Smooth 0..1 contact pulse for each landing, centred on its time. Its half-width
 * follows the neighbouring airborne segments, so quick late rebounds get quick squashes.
 * Returns [pulse, impact] for a normalized time.
 */
function contactPulse(contacts) {
  return (t) => {
    let best = 0, k = 0;
    for (const c of contacts) {
      const x = Math.abs(t - c.t) / c.w;
      if (x < 1) { const b = 1 - x * x * (3 - 2 * x); if (b > best) { best = b; k = c.k; } }
    }
    return [best, k];
  };
}

/**
 * Spring output against a floor. simulate() has already resolved the collisions, so
 * the positions are used as they are; this builds the deform track. Stretch follows
 * speed in flight, and each contact gets a squash pulse scaled by its impact speed.
 */
function floored(pts, hits, settleT, stretch, squash) {
  const N = pts.length;
  const maxV = Math.max(...pts.map((p) => Math.abs(p[2])), 1e-6);

  const pos = pts.map(([tt, xx]) => [tt / settleT, xx]);
  pos[N - 1] = [1, 1];

  // Normalized times: start, each contact, end. A pulse's half-width follows the
  // neighbouring airborne segments, so quick late rebounds get quick squashes.
  const cross = [0, ...hits.map((h) => h.t / settleT), 1];
  // Impacts are rated against the hardest hit (the first), not the top flight speed:
  // damping has the element slowing slightly before it lands, which would otherwise
  // undersize every squash.
  const maxHit = Math.max(...hits.map((h) => Math.abs(h.v)), 1e-6);
  const contacts = hits.map((h, j) => {
    const t = cross[j + 1];
    return {
      t,
      w: clamp(0.35 * Math.min(t - cross[j], cross[j + 2] - t), 0.012, 0.06),
      k: Math.abs(h.v) / maxHit,
    };
  });
  const pulse = contactPulse(contacts);

  const deform = pts.map(([tt, , vv]) => {
    const t = tt / settleT;
    const speedN = Math.abs(vv) / maxV;
    const [cb, k] = pulse(t);
    const d = 1
      + (stretch * STRETCH_K) * speedN * (1 - cb)   // stretch in flight, yielding at contact
      - (squash * SQUASH_K) * k * cb;               // squash at each contact, scaled by impact
    return [t, clamp(d, 0.5, 1.8)];
  });
  deform[0] = [0, 1];
  deform[N - 1] = [1, 1];

  return {
    points: simplify(pos, 0.002),
    deformPoints: simplify(deform, 0.002),
    seconds: round(settleT, 3),
  };
}

/**
 * Generates a ballistic bouncing curve: a run of decaying parabolic arcs, the way
 * a dropped ball actually reads on screen (Williams' "bouncing ball"). This is NOT
 * the spring model — gravity is constant, every arc is a true parabola, and each
 * peak is a fixed fraction of the one before. Speed (and therefore squash) peaks at
 * each ground contact; stretch peaks mid-flight.
 *
 * The position value is normalized DOWNWARD progress: 0 at the release height, 1 at
 * the ground. It touches 1 once per contact and rests at 1, so it drops straight into
 * the same from(top) -> to(ground) pipeline every other curve uses.
 *
 * @param {Object} config
 * @param {number} config.bounces    - Number of rebounds after the initial drop.
 * @param {number} config.bounciness - Height kept per bounce (0..1). ~0.6 reads as a rubber ball.
 * @param {number} config.stretch    - Stretch-with-speed intensity for the deform track.
 * @param {number} config.squash     - Impact-squash intensity for the deform track.
 * @returns {Object} Precalculated points, deformation points, and total duration in seconds.
 */
export function bounce({ bounces = 3, bounciness = 0.6, stretch = 0.02, squash = 0.9 } = {}) {
  const n = clamp(Math.round(bounces), 0, 12);
  const r = clamp(bounciness, 0.05, 0.95);

  // A drop is one falling half-arc from height 1; every bounce adds a rising then a
  // falling half at that bounce's (lower) peak. Half-arc duration scales with the
  // square root of its height, exactly as free fall does — so the arcs visibly shorten.
  const halves = [{ H: 1, rising: false }];
  let h = 1;
  for (let k = 0; k < n; k++) { h *= r; halves.push({ H: h, rising: true }, { H: h, rising: false }); }

  const durs = halves.map((s) => Math.sqrt(s.H));
  const total = durs.reduce((a, b) => a + b, 0) || 1;

  const SPH = 14;
  const pos = [], vel = [];               // vel: d(progress)/dt — sign is direction, |vel| is speed
  let tAcc = 0;
  for (let i = 0; i < halves.length; i++) {
    const { H, rising } = halves[i], Tf = durs[i];
    for (let s = 0; s <= SPH; s++) {
      if (i > 0 && s === 0) continue;                   // shared seam, keep it once
      const u = s / SPH;
      const height = rising ? H * (1 - (1 - u) * (1 - u)) : H * (1 - u * u);
      // analytic derivative of downward progress (1 - height) wrt normalized time
      const dprog = (rising ? -2 * H * (1 - u) : 2 * H * u) / Tf;
      pos.push([(tAcc + u * Tf) / total, clamp(1 - height, 0, 1)]);
      vel.push(dprog);
    }
    tAcc += Tf;
  }
  pos[0] = [0, 0];
  pos[pos.length - 1] = [1, 1];

  // Every falling half ends on the floor — that seam is a ground contact. Give each a
  // squash-pulse half-width that shrinks with its neighbouring arcs, so the small late
  // bounces get correspondingly quick little squashes instead of one fixed-width thud.
  const contacts = [];
  {
    let tA = 0;
    for (let i = 0; i < halves.length; i++) {
      const dn = durs[i];
      if (!halves[i].rising) {
        const near = Math.min(dn, durs[i + 1] ?? dn);
        contacts.push({ t: (tA + dn) / total, w: Math.max(0.5 * near, 1e-3) / total });
      }
      tA += dn;
    }
  }

  // Deform track, entirely a function of the curve's velocity:
  //   • stretch grows with speed → round at every apex, longest where it moves fastest;
  //   • at a contact the stretch hands off to a squash, and the squash scales with
  //     impact speed so the first big hit flattens most and later taps flatten less.
  const maxSpeed = Math.max(...vel.map(Math.abs), 1e-6);
  const deform = pos.map(([t], i) => {
    const speedN = Math.abs(vel[i]) / maxSpeed;         // 0 at an apex → 1 at the hardest impact

    let contact = 0;                                    // smooth 0..1 bump, 1 centred on each landing
    for (const c of contacts) {
      const x = Math.abs(t - c.t) / c.w;
      if (x < 1) { const k = 1 - x * x * (3 - 2 * x); if (k > contact) contact = k; }
    }

    const d = 1
      + (stretch * STRETCH_K) * speedN * (1 - contact)  // stretch, but yield under a landing
      - (squash * SQUASH_K) * speedN * contact;         // squash, only at a landing, scaled by impact
    return [t, clamp(d, 0.5, 1.8)];
  });
  deform[0] = [0, 1];
  deform[deform.length - 1] = [1, 1];

  return {
    points: simplify(pos, 0.002),
    deformPoints: simplify(deform, 0.004),
    seconds: round(total * 0.42, 3),
  };
}

/**
 * Douglas-Peucker line simplification.
 * Reduces the coordinate count for smaller CSS payload generation.
 *
 * @param {Array} p - Array of coordinate pairs [x, y]
 * @param {number} eps - Perpendicular distance threshold
 * @returns {Array} Simplified array of coordinate pairs
 */
function simplify(p, eps) {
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

const LUT_N = 256;

/**
 * Resamples an arbitrary curve into a uniform Float32Array length of 256.
 * Provides O(1) runtime progression lookups with linear interpolation.
 *
 * @param {Array} points - Source coordinate pairs
 * @returns {Float32Array} Uniformly sampled curve values
 */
function buildLUT(points) {
  const out = new Float32Array(LUT_N);
  let j = 0;
  for (let i = 0; i < LUT_N; i++) {
    const t = i / (LUT_N - 1);
    while (j < points.length - 2 && points[j + 1][0] < t) j++;
    const [t0, v0] = points[j], [t1, v1] = points[j + 1];
    out[i] = v0 + (v1 - v0) * (t1 > t0 ? (t - t0) / (t1 - t0) : 0);
  }
  out[LUT_N - 1] = points[points.length - 1][1];
  return out;
}

// Bounded LRU: a live tuning UI generates a new key on every slider tick.
const CACHE_MAX = 256;
const cache = new Map();

/**
 * High-level curve generation and caching layer.
 *
 * @param {Object} o - Animation parameters
 * @returns {Object} Computed curve structure containing strings, duration, arrays, and LUTs
 */
export function curve(o = {}) {
  const kind = o.kind || 'spring';
  const settle = o.settle ?? CONFIG.defaults.settle;
  const key = kind === 'bounce'
    ? `b|${o.bounces}|${o.bounciness}|${o.stretch}|${o.squash}`
    : `${o.weight}|${o.overshoot}|${o.anticipate}|${o.stretch}|${o.squash}|${settle}|${floorOf(o.floor)}`;
  let hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);  // refresh recency
    return hit;
  }

  const { points, deformPoints, seconds } =
    kind === 'bounce' ? bounce(o) : simulate({ ...o, settle });
  const keep = simplify(points, 0.0025);
  const deformKeep = simplify(deformPoints, 0.0025);
  // Ballistic runs settle over a longer wall-clock than a single spring, so they get
  // a wider ceiling than the spring duration policy.
  const [dMin, dMax] = kind === 'bounce' ? [200, 3000] : CONFIG.durationRange;

  hit = {
    easing: 'linear(' + keep.map(([t, v]) => `${round(v, 4)} ${round(t * 100, 2)}%`).join(', ') + ')',
    duration: clamp(Math.round(seconds * 1000), dMin, dMax),
    points, keep, stops: keep.length,
    deformPoints, deformKeep,
    lut: buildLUT(points),
    deformLut: buildLUT(deformPoints),
  };

  cache.set(key, hit);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return hit;
}

/**
 * Resolves a target node from varying input types.
 *
 * @param {string|Element|null} target - A CSS selector, an Element, or null.
 * @returns {Element|null} The resolved DOM element.
 */
function resolveTarget(target) {
  if (target == null)
    return hasDOM ? document.documentElement : null;
  if (typeof target === 'string')
    return hasDOM ? document.querySelector(target) : null;
  return target;
}

const toLinear = (pts) =>
  'linear(' + pts.map(([t, v]) => `${round(v, 4)} ${round(t * 100, 2)}%`).join(', ') + ')';

/**
 * Computes a curve and applies it to CSS custom properties on a specified target.
 * Enables compositor-driven motion via standard stylesheet definitions.
 *
 * @param {Object} config - Physics settings
 * @param {Object} options - CSS generation settings (name, target, prefix, explicit duration)
 * @returns {Object} Handle containing the easing string, duration, generated variables, and a revert method
 */
export function defineCSSCurve(config = {}, {
  name = '',
  target = null,
  prefix = 'wl',
  duration,
} = {}) {
  const ssI = config.squash || 0;
  const c = curve({
    weight: config.weight, overshoot: config.overshoot,
    anticipate: config.anticipate ?? config.anticipation,
    stretch: 0.111 * ssI, squash: 5 * ssI,
    settle: config.settle,
  });

  const ms = duration != null ? Math.round(duration) : c.duration;
  const slug = name ? `${prefix}-${name}` : prefix;

  const vars = {
    [`--${slug}-ease`]: c.easing,
    [`--${slug}-duration`]: `${ms}ms`,
  };

  const deform = ssI > 0 ? toLinear(c.deformKeep) : null;
  if (deform) vars[`--${slug}-deform`] = deform;

  const el = resolveTarget(target);
  if (!el) throw new Error(`williamslike: defineCSSCurve target not found (${String(target)})`);
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);

  return {
    ease: c.easing,
    duration: ms,
    deform,
    vars,
    revert() { for (const k of Object.keys(vars)) el.style.removeProperty(k); },
  };
}

/**
 * Applies a collection of named curves to an element in a single batch operation.
 *
 * @param {Object} curves - Map of curve names to configuration objects
 * @param {Object} options - Options containing target element and prefix
 * @returns {Object} Handle containing child curves, merged variables, and a batch revert method
 */
export function defineCSSCurves(curves = {}, { target = null, prefix = 'wl' } = {}) {
  const el = resolveTarget(target);
  if (!el) throw new Error(`williamslike: defineCSSCurves target not found (${String(target)})`);

  const out = {}, vars = {};
  for (const [name, def] of Object.entries(curves)) {
    const { duration, ...config } = def || {};
    const handle = defineCSSCurve(config, { name, target: el, prefix, duration });
    out[name] = handle;
    Object.assign(vars, handle.vars);
  }

  return {
    curves: out,
    vars,
    revert() { for (const h of Object.values(out)) h.revert(); },
  };
}

/**
 * Updates the global configuration root.
 * Modifying `defaults` or `durationRange` invalidates the calculation cache.
 *
 * @param {Object} patch - Partial configuration object
 * @returns {Object} A copy of the updated global configuration
 */
export function configure(patch = {}) {
  if (patch.defaults) Object.assign(CONFIG.defaults, patch.defaults);
  if (patch.timeScale != null) CONFIG.timeScale = patch.timeScale;
  if (patch.durationRange) CONFIG.durationRange = patch.durationRange;
  if (patch.reducedMotion) CONFIG.reducedMotion = patch.reducedMotion;
  if (patch.observe) Object.assign(CONFIG.observe, patch.observe);
  if (patch.cloak != null) CONFIG.cloak = !!patch.cloak;

  if (patch.defaults || patch.durationRange) cache.clear();
  return { ...CONFIG, defaults: { ...CONFIG.defaults }, observe: { ...CONFIG.observe } };
}

// Maps author-facing configuration aliases to internal engine keys.
const ALIAS = {
  anticipation: 'anticipate',
  'start-scale': 'scale',
  'preserve-volume': 'preserveVolume',
};
const aliasKeys = (obj) => {
  const o = {};
  for (const k in obj) o[ALIAS[k] || k] = obj[k];
  return o;
};

const feels = new Map();

/**
 * Registers a named configuration preset (a "feel").
 *
 * @param {string} name - Identifier for the preset
 * @param {Object} config - Physics configuration
 * @returns {Object} Normalized preset mapping
 */
export function defineFeel(name, config = {}) {
  const norm = aliasKeys(config);
  feels.set(name, norm);
  return norm;
}
export const getFeel = (name) => (name ? feels.get(name) || null : null);
export const feelNames = () => [...feels.keys()];

// Standard built-in presets
defineFeel('snap',  { weight: 0.08, overshoot: 0.14, anticipation: 0,    squash: 0    });
defineFeel('toon',  { weight: 0.35, overshoot: 0.28, anticipation: 0.16, squash: 0.18 });
defineFeel('jelly', { weight: 0.92, overshoot: 0.22, anticipation: 0.04, squash: 0.30, settle: 'spring' });
defineFeel('sober', { weight: 0.40, overshoot: 0,    anticipation: 0,    squash: 0    });

/**
 * Batch exports the provided predefined feels to CSS custom properties.
 *
 * @param {string[]} names - Array of feel identifiers to export. Defaults to all if omitted.
 * @param {Object} opts - Additional options passed to defineCSSCurves
 * @returns {Object} Batch definition handle
 */
export function exportFeels(names, opts = {}) {
  const list = names && names.length ? names : feelNames();
  const map = {};
  for (const n of list) if (feels.has(n)) map[n] = feels.get(n);
  return defineCSSCurves(map, opts);
}

/**
 * Value coercion layer for custom element-level attribute overrides.
 */
const coerceVal = (type, raw) => {
  switch (type) {
    case 'px':   return parseFloat(raw);
    case 'ms':   return /(?:^|\d)s$/.test(raw) && !/ms$/.test(raw)
                        ? parseFloat(raw) * 1000
                        : parseFloat(raw);
    case 'num':  return parseFloat(raw);
    case 'bool': return !/^(off|no|false|0)$/i.test(raw);
    case 'flag': return !/^(off|none|false|0)$/i.test(raw);
    default:     return raw;
  }
};

const TUNE_PROPS = {
  weight:            { k: 'weight',         t: 'num'  },
  overshoot:         { k: 'overshoot',      t: 'num'  },
  anticipation:      { k: 'anticipate',     t: 'num'  },
  squash:            { k: 'squash',         t: 'num'  },
  distance:          { k: 'distance',       t: 'px'   },
  'start-scale':     { k: 'scale',          t: 'num'  },
  duration:          { k: 'duration',       t: 'ms'   },
  delay:             { k: 'delay',          t: 'ms'   },
  fade:              { k: 'fade',           t: 'word' },
  reduced:           { k: 'reduced',        t: 'word' },
  settle:            { k: 'settle',         t: 'word' },
  'preserve-volume': { k: 'preserveVolume', t: 'bool' },
  kind:              { k: 'kind',           t: 'word' },
  bounces:           { k: 'bounces',        t: 'num'  },
  bounciness:        { k: 'bounciness',     t: 'num'  },
  axis:              { k: 'axis',           t: 'word' },
  floor:             { k: 'floor',          t: 'word' },
};

// Overlapping action (a follower trails its lead) and secondary action (a bystander
// reacts to a neighbour) each get their own tiny declaration grammar.
const FOLLOW_PROPS = { delay: { k: 'delay', t: 'ms' }, decay: { k: 'decay', t: 'num' } };
const REACT_PROPS  = {
  falloff: { k: 'falloff', t: 'num'  },
  delay:   { k: 'delay',   t: 'ms'   },
  gain:    { k: 'gain',    t: 'num'  },
  motion:  { k: 'motion',  t: 'word' },
  at:      { k: 'at',      t: 'word' },   // contact (default) | start | end
  squash:  { k: 'squash',  t: 'num'  },   // landing squash; default: own squash, else the source's
  stretch: { k: 'stretch', t: 'word' },   // stretch in the air: off (default) | on | 0..1
};

/**
 * Parses a CSS-like string syntax into a structured configuration object.
 * Unknown property definitions are ignored for forward compatibility.
 *
 * @param {string} str - Declaration string (e.g., "weight: 0.5; distance: 40px")
 * @param {Object} schema - Validation rules identifying expected keys and variable types
 * @returns {Object} Parsed configuration dictionary
 */
export function parseDecl(str, schema = TUNE_PROPS) {
  const out = {};
  if (!str) return out;
  for (const part of String(str).split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    const raw = part.slice(i + 1).trim();
    const spec = schema[name];
    if (!spec || !raw) continue;
    out[spec.k] = coerceVal(spec.t, raw);
  }
  return out;
}

/**
 * Parses a waypoint list into an array of [x, y] pixel pairs. Accepts either an
 * already-structured array (passed through) or the attribute string form
 * "0,0; 40,-60; 120,0". Needs at least two points to describe a path.
 *
 * @param {string|Array} str - Waypoint declaration
 * @returns {Array|null} Array of [x, y] pairs, or null if fewer than two valid points
 */
export function parsePath(str) {
  if (Array.isArray(str)) return str.length >= 2 ? str : null;
  if (!str) return null;
  const pts = String(str).split(';')
    .map((s) => s.trim()).filter(Boolean)
    .map((s) => s.split(',').map((n) => parseFloat(n)))
    .filter((p) => p.length >= 2 && p.every(Number.isFinite));
  return pts.length >= 2 ? pts : null;
}

/**
 * Parses a multi-property tween declaration into a { property: [from, to] } map.
 * Uses ">" between the two states so values containing commas (rgb(), multi-stop
 * radii) stay intact: "border-radius: 50% > 0%; background-color: rgb(43,38,216) > rgb(232,72,47)".
 *
 * @param {string|Object} str - Property declaration
 * @returns {Object|null} Map of CSS property to [from, to] string pair
 */
export function parseProps(str) {
  if (str && typeof str === 'object') return str;
  if (!str) return null;
  const out = {};
  for (const part of String(str).split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    const [a, b] = part.slice(i + 1).split('>').map((s) => s.trim());
    if (name && a && b) out[name] = [a, b];
  }
  return Object.keys(out).length ? out : null;
}

const STAGGER_PROPS = {
  each: { k: 'each', t: 'ms'   },
  from: { k: 'from', t: 'word' },
};

/**
 * Computes multiplier indices for child element staggering.
 *
 * @param {number} n - Total number of elements
 * @param {string} from - Stagger origin algorithm (start, end, center, random)
 * @returns {number[]} Array of computed iteration indices
 */
function staggerOrder(n, from = 'start') {
  const idx = Array.from({ length: n }, (_, i) => i);
  switch (from) {
    case 'end':    return idx.map((i) => n - 1 - i);
    case 'center': { const mid = (n - 1) / 2; return idx.map((i) => Math.abs(i - mid)); }
    case 'random': return idx.map(() => Math.random() * Math.max(1, n - 1));
    default:       return idx;
  }
}

/**
 * Merges configuration parameters across the application cascade.
 * Execution order applies values recursively: defaults -> preset -> inline tuning -> explicit js override.
 *
 * @param {Element} el - Target DOM node
 * @param {Object} override - Imperative JS config provided at execution time
 * @returns {Object} Fully resolved configuration object
 */
function resolveOptions(el, override = {}) {
  const attr = (name) => (el && el.getAttribute ? el.getAttribute(name) : null);
  const motion = override.motion || attr('data-wl') || 'rise';
  const feel = getFeel(override.feel || attr('data-wl-feel'));
  const tune = parseDecl(attr('data-wl-tune'));

  const base = {
    weight: 0.35, overshoot: 0.2, anticipate: 0,
    distance: 24, scale: undefined, squash: 0,
    duration: null, delay: 0, fade: true, reduced: null,
    settle: CONFIG.defaults.settle,
    preserveVolume: CONFIG.defaults.preserveVolume,
    kind: 'spring', bounces: 3, bounciness: 0.6, axis: null,
    from: null, to: null, path: null, props: null,
  };

  // Declarative positional/property inputs. Attributes seed the option; a JS override
  // still wins over all of them, keeping the documented cascade intact.
  const decl = {};
  const pathAttr = attr('data-wl-path');
  if (pathAttr) decl.path = parsePath(pathAttr);
  const propsAttr = attr('data-wl-props');
  if (propsAttr) decl.props = parseProps(propsAttr);

  return { motion, ...base, ...(feel || {}), ...tune, ...decl, ...override };
}

export const resolve = (el, override = {}) => resolveOptions(el, override);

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

// Numbers glued to a name (the 3 in translate3d / rotate3d / matrix3d) or a hex colour
// are part of the identifier, not animatable slots.
const NUM = /(?<![A-Za-z_#])-?\d*\.?\d+/g;
const tmplCache = new Map();

/**
 * Pre-compiles start/end transform states into string literals and numerical delta components.
 * Bypasses string evaluation limits during high-frequency loop executions.
 *
 * @param {string} from - Initial transform string
 * @param {string} to - Final transform string
 * @returns {Object} Template components optimized for tight loop concatenation
 */
function compile(from, to) {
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
function deformScale(axis, d, keepVolume = true) {
  const cross = keepVolume ? round(1 / d, 4) : 1;
  if (axis === 'x') return `${round(d, 4)},${cross}`;
  return `${cross},${round(d, 4)}`;
}

/**
 * Alternative export structure enabling standalone CSS definition with zero runtime JS execution.
 * Outputs generic keyframes relying solely on standard browser composition pipelines.
 * `squash` / `stretch` here are raw engine values (as for simulate()).
 */
export function generateSquashAndStretchCSS(options = {}) {
  const { points, deformPoints, seconds } = simulate(options);
  const axis = options.axis === 'x' ? 'x' : 'y';
  const lin = (pts) => `linear(${pts.map(([t, v]) => `${round(v, 3)} ${round(t * 100, 1)}%`).join(', ')})`;
  const travel = options.distance ?? 300;
  const along = axis === 'x' ? 'X' : 'Y', cross = axis === 'x' ? 'Y' : 'X';

  // --kd runs 0 -> 1 so the linear() output IS the deform value. (A 1 -> 1 keyframe
  // would interpolate to 1 regardless of the easing, i.e. never deform.)
  return {
    duration: `${seconds}s`,
    positionEasing: lin(points),
    deformEasing: lin(deformPoints),
    css:
`@property --kx { syntax:"<number>"; inherits:false; initial-value:0; }
@property --kd { syntax:"<number>"; inherits:false; initial-value:1; }
@keyframes k-move { from { --kx:0 } to { --kx:1 } }
@keyframes k-deform { from { --kd:0 } to { --kd:1 } }
.k-squash {
  transform: translate${along}(calc(var(--kx) * ${travel}px))
             scale${along}(var(--kd)) scale${cross}(calc(1 / var(--kd)));
  animation: k-move ${seconds}s ${lin(points)} both,
             k-deform ${seconds}s ${lin(deformPoints)} both;
}`,
  };
}

/**
 * Normalizes the fade option into a direction. Truthy / 'in' fades up on entrance;
 * 'out' fades down for exits; everything falsy (including 'off') disables the fade.
 */
const fadeDir = (f) => {
  if (f === false || f == null) return null;
  if (f === true) return 'in';
  const s = String(f).toLowerCase();
  if (s === 'out') return 'out';
  if (s === 'off' || s === 'none' || s === 'false' || s === 'no' || s === '0') return null;
  return 'in';
};

// WAAPI keyframe objects want camelCase property names; custom properties (--x) and
// 'transform' pass straight through.
const kebabToCamel = (s) => (s.startsWith('--') ? s : s.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase()));
const camelToKebab = (s) => (s.startsWith('--') ? s : s.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase()));

const wait = (ms) => new Promise((res) => setTimeout(res, Math.max(0, ms | 0)));

const emit = (el, type, detail = {}) => {
  if (!el || !el.dispatchEvent || typeof CustomEvent === 'undefined') return;
  try { el.dispatchEvent(new CustomEvent(type, { bubbles: true, detail })); } catch { /* detached */ }
};

/* ---- Animation ownership ------------------------------------------------------
   Every WAAPI animation the library starts is recorded per element with the CSS
   properties it drives. When it finishes it is committed and cancelled (fades
   included), so nothing piles up on elements that replay often. A new play()
   freezes and cancels only the previous animations that touch the same properties.
   -------------------------------------------------------------------------------- */

const owned = new WeakMap();   // el -> [{ anim, channels:Set<camelProp> }]

const finalFrame = (frames) => {
  const last = { ...frames[frames.length - 1] };
  delete last.offset; delete last.easing; delete last.composite;
  return last;
};

function writeStyles(el, frame) {
  for (const [k, v] of Object.entries(frame)) {
    if (k.startsWith('--')) el.style.setProperty(k, v);
    else el.style[k] = v;
  }
}

// commitStyles() throws if the element isn't rendered (display:none, detached):
// fall back to writing the known end state by hand.
function commit(el, a, frame) {
  try { a.commitStyles(); } catch { if (frame) try { writeStyles(el, frame); } catch { /* ignore */ } }
}

function adopt(el, a, frames) {
  const end = finalFrame(frames);
  const rec = { anim: a, channels: new Set(Object.keys(end)), end };
  let list = owned.get(el);
  if (!list) owned.set(el, (list = []));
  list.push(rec);
  const drop = () => {
    const l = owned.get(el);
    if (!l) return;
    const i = l.indexOf(rec);
    if (i >= 0) l.splice(i, 1);
  };
  a.finished.then(() => { commit(el, a, end); a.cancel(); drop(); }, drop);
  return a;
}

/** Freeze + cancel this element's library animations that drive any of `channels`. */
function claim(el, channels) {
  const list = owned.get(el);
  if (!list || !list.length) return;
  for (const rec of [...list]) {
    const st = rec.anim.playState;
    if (st === 'idle' || st === 'finished') continue;
    let hit = false;
    for (const c of rec.channels) if (channels.has(c)) { hit = true; break; }
    if (!hit) continue;
    commit(el, rec.anim, null);
    rec.anim.cancel();
  }
}

function animateFrames(el, frames, duration, delay) {
  const a = el.animate(frames, { duration, delay, fill: 'both', easing: 'linear' });
  return adopt(el, a, frames);
}

/**
 * Precomputes per-segment lengths for a waypoint polyline so a point can be found by
 * arc length in one pass. Shared by the baked keyframe generator and the Tier 3 loop.
 */
function pathDescriptor(path) {
  const N = path.length, seg = [];
  let total = 0;
  for (let i = 1; i < N; i++) {
    seg.push(Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    total += seg[i - 1];
  }
  return { path, seg, total, N };
}

/** Returns the [x, y] point at a given arc-length distance along a path descriptor. */
function pathAt(pd, dist) {
  const { path, seg, total, N } = pd;
  if (total === 0) return path[0];
  let d = clamp(dist, 0, total), i = 0;
  while (i < seg.length && d > seg[i]) { d -= seg[i]; i++; }
  if (i >= seg.length) return path[N - 1];
  const f = seg[i] ? d / seg[i] : 0;
  return [path[i][0] + (path[i + 1][0] - path[i][0]) * f,
          path[i][1] + (path[i + 1][1] - path[i][1]) * f];
}

const translateTo = ([x, y]) => `translate3d(${round(x, 2)}px,${round(y, 2)}px,0px)`;

/** Piecewise-linear read of a [t, v] curve at normalized time t (exact at vertices). */
function sampleAt(pts, t) {
  const n = pts.length;
  if (t <= pts[0][0]) return pts[0][1];
  if (t >= pts[n - 1][0]) return pts[n - 1][1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid][0] <= t) lo = mid; else hi = mid; }
  const [t0, v0] = pts[lo], [t1, v1] = pts[hi];
  return t1 > t0 ? v0 + (v1 - v0) * ((t - t0) / (t1 - t0)) : v1;
}

/**
 * Keyframe offsets for a baked curve: a uniform grid, plus every vertex of the position
 * track (and of the deform track when squash rides along). A uniform grid alone cuts the
 * corner at a floor contact, so the element turns round short of the surface, and it can
 * step straight over a squash pulse that is only a few percent of the run wide.
 */
function bakeOffsets(c, withDeform, grid) {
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
function pathFrames(path, c, axis, keepVolume) {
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
function richFrames(from, to, props, c, axis, keepVolume) {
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

const mq = typeof matchMedia !== 'undefined'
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
function calmPair(from, to, mode) {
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
function calmPath(path, mode) {
  const start = path[0], end = path[path.length - 1];
  const to = translateTo(end);
  if (mode === 'fade') return [to, to];
  const dx = start[0] - end[0], dy = start[1] - end[1], mag = Math.hypot(dx, dy);
  const k = mag > 0 ? (mode === 'settle' ? 0.09 : Math.min(0.15, CALM_DISTANCE / mag)) : 0;
  return [translateTo([end[0] + dx * k, end[1] + dy * k]), to];
}

const calmMode = (o, motion) => o.reduced || motion.calm || CONFIG.reducedMotion;

/**
 * Calculates modified configuration values representing degraded functionality under
 * strict reduced-motion constraint scenarios. Explicit from/to pairs and waypoint
 * paths are calmed too, not just the built-in motion shapes.
 */
function calmDown(o, motion, authored, path) {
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

const probe = hasDOM ? document.createElement('div') : null;
const hasWAAPI = !!probe && typeof probe.animate === 'function';
let hasLinear = false;
if (hasWAAPI) {
  try {
    probe.animate([{ opacity: 0 }, { opacity: 1 }],
      { duration: 1, easing: 'linear(0 0%, -0.1 20%, 1.2 60%, 1 100%)' }).cancel();
    hasLinear = true;
  } catch { hasLinear = false; }
}

/**
 * Rendering fallback architecture:
 * Tier 1: WAAPI using native CSS linear() easing strings
 * Tier 2: WAAPI fallback executing against explicit keyframe offsets
 * Tier 3: RequestAnimationFrame custom update loop implementation
 */
export let TIER = !hasWAAPI ? 3 : hasLinear ? 1 : 2;
export const forceTier = (t) => { TIER = t; };

export const tracks = [];
const owner = new Map();
let raf = 0;

function kill(tr) {
  tr.dead = true;
  tr.resolve(false);
}

/**
 * Master execution loop servicing the Tier 3 animation path.
 * Minimizes overhead by processing uniform interpolation checks across active tracked objects.
 */
function tick(time) {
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
function schedule(el, { pair, path, props, fn, c, duration, delay = 0, fdir = null, axis = null, keepVolume = true }) {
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

const bakedFrames = (t, keep) =>
  keep.map(([time, v]) => {
    let s = t.lits[0];
    for (let j = 0; j < t.from.length; j++) s += round(t.from[j] + t.delta[j] * v, 3) + t.lits[j + 1];
    return { offset: clamp(time, 0, 1), transform: s };
  });

/**
 * Turns a run's completion promise into wl:start / wl:end / wl:cancel events.
 */
function lifecycle(el, detail, delay, finished) {
  let started = false;
  const start = () => { if (!started) { started = true; emit(el, 'wl:start', detail); } };
  const timer = setTimeout(start, delay);
  return finished.then((ok) => {
    clearTimeout(timer);
    if (ok) { start(); emit(el, 'wl:end', detail); }
    else emit(el, 'wl:cancel', detail);
    return ok;
  });
}

const stopGen = new WeakMap();   // el -> generation, bumped by stop(); sequences watch it

const EDGE_ORIGIN = { top: '50% 0%', bottom: '50% 100%', left: '0% 50%', right: '100% 50%' };

/** Edge leading the last leg of a waypoint path (the one that arrives first). */
function pathEdge(path) {
  const [x0, y0] = path[path.length - 2], [x1, y1] = path[path.length - 1];
  const dx = x1 - x0, dy = y1 - y0;
  if (!dx && !dy) return null;
  return Math.abs(dy) >= Math.abs(dx) ? (dy > 0 ? 'bottom' : 'top') : (dx > 0 ? 'right' : 'left');
}

/**
 * Reduced-motion 'off': jump straight to the rest state the animation would end on.
 */
function settleInstantly(el, o, motion, path, c) {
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

const managed = new WeakSet();   // elements whose cloak register() controls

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

// The last resolved intent per element — the substrate reverse() mirrors.
const lastPlayed = new WeakMap();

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

/* ---- Choreography: overlapping action (followers) + secondary action (bystanders) ---- */

const siblingGap = (a, b) => {
  if (a.parentNode && a.parentNode === b.parentNode) {
    const ch = [...a.parentNode.children];
    return Math.abs(ch.indexOf(a) - ch.indexOf(b));
  }
  return 1;
};

let affectedBuilt = false;
const affectedList = [];   // { el, sel } — bystander and the selector naming its source
const AFFECTED_SEL = '[data-wl-affected-by], [data-effected-by]';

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

const affectedFor = (sourceEl) => {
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

const lutAt = (lut, p) => {
  if (p <= 0) return lut[0];
  if (p >= 1) return lut[LUT_N - 1];
  const li = p * (LUT_N - 1);
  let i0 = li | 0; if (i0 > LUT_N - 2) i0 = LUT_N - 2;
  return lut[i0] + (lut[i0 + 1] - lut[i0]) * (li - i0);
};

// Name of the CSS transform function each numeric slot of a template belongs to.
function slotFunctions(lits) {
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
function worldMotion(pair, path) {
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

function followerSampler(self, parent, dSelf, dParent, lut, duration, total) {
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

function runSampler(el, sample, total, delay, c, keys = []) {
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

const curveOf = (o) => curve({
  kind: o.kind, bounces: o.bounces, bounciness: o.bounciness,
  weight: o.weight, overshoot: o.overshoot, anticipate: o.anticipate,
  stretch: 0.111 * (o.squash || 0), squash: 5 * (o.squash || 0), settle: o.settle,
  floor: o.floor,
});

/**
 * Time (ms, from the end of the delay) at which a curve first reaches progress `v`.
 * v = 1 is contact: the moment a drop lands or a slide first arrives, before any
 * overshoot and settle. Accepts play()'s result or a curve() plus a duration.
 *
 * @param {Object} res - play() result ({ curve, duration }) or a curve object
 * @param {number} v - Progress to find (default 1, contact)
 * @param {number} duration - Required when passing a bare curve
 * @returns {number}
 */
export function timeAt(res, v = 1, duration) {
  const c = res && res.curve ? res.curve : res;
  const ms = res && res.curve ? res.duration : duration;
  if (!c || !c.points || !(ms > 0)) return 0;
  const pts = c.points;
  for (let i = 1; i < pts.length; i++) {
    const [t0, v0] = pts[i - 1], [t1, v1] = pts[i];
    if (v1 >= v - 1e-4) {
      const f = v1 > v0 ? clamp((v - v0) / (v1 - v0), 0, 1) : 1;
      return (t0 + (t1 - t0) * f) * ms;
    }
  }
  return ms;
}

function dispatchFollowers(lead, o, duration) {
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
const OPPOSITE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
/** data-wl-react stretch: off (default) → 0, on → 1, or a 0..1 fraction of the squash. */
function stretchAmount(v) {
  if (v == null) return 0;
  const s = String(v).trim().toLowerCase();
  if (/^(on|true|yes)$/.test(s)) return 1;
  const n = parseFloat(s);
  return Number.isFinite(n) ? clamp(n, 0, 1) : 0;
}

function react(aff, r, amp, delay, srcSquash = 0) {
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
function dispatchChoreography(sourceEl, o, duration) {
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

/* ---- Squigglevision: a CSS-side wobble via animated turbulence displacement ---- */

/**
 * Builds the SVG turbulence filters and CSS keyframes for "squigglevision" — the
 * hand-drawn boil that comes from swapping a few displacement seeds a few times a
 * second. Purely CSS/SVG once injected: no per-frame JS. Returns the markup plus a
 * class name to drop on any element (best on outlined / line-art shapes).
 *
 * @param {Object} opts - { id, amount, frequency, seeds, fps }
 * @returns {Object} { className, svg, css, install(doc) }
 */
export function generateSquiggleCSS({ id = 'wl-sq', amount = 2.2, frequency = 0.018, seeds = 3, fps = 8 } = {}) {
  const filters = Array.from({ length: seeds }, (_, i) => `
  <filter id="${id}-${i}" x="-12%" y="-12%" width="124%" height="124%">
    <feTurbulence type="fractalNoise" baseFrequency="${frequency}" numOctaves="1" seed="${i * 7 + 1}" result="n"/>
    <feDisplacementMap in="SourceGraphic" in2="n" scale="${amount}" xChannelSelector="R" yChannelSelector="G"/>
  </filter>`).join('');
  const svg = `<svg class="${id}-defs" width="0" height="0" aria-hidden="true" style="position:absolute">${filters}</svg>`;

  const pct = Array.from({ length: seeds }, (_, i) => `${round((i / seeds) * 100, 2)}% { filter: url(#${id}-${i}); }`).join('\n  ');
  const css =
`@keyframes ${id}-boil {
  ${pct}
  100% { filter: url(#${id}-0); }
}
.${id} { animation: ${id}-boil ${round(seeds / fps, 3)}s steps(1) infinite; }
@media (prefers-reduced-motion: reduce) { .${id} { animation: none; filter: url(#${id}-0); } }`;

  return {
    className: id,
    svg,
    css,
    install(doc = document) {
      if (doc.getElementById(`${id}-style`)) return;
      doc.body.insertAdjacentHTML('beforeend', svg);
      const style = doc.createElement('style');
      style.id = `${id}-style`;
      style.textContent = css;
      doc.head.appendChild(style);
    },
  };
}

/* ---- Cloak ------------------------------------------------------------------------ */

/** Paste into <head> to hide data-wl-cloak elements before the module runs. */
export const CLOAK_HEAD =
`<script>
  document.documentElement.classList.add('wl-js');
  setTimeout(function () {
    var h = document.documentElement;
    if (!h.classList.contains('wl-ready')) h.classList.add('wl-late');
  }, 3000);
</script>
<style>.wl-js:not(.wl-late) [data-wl-cloak]:not([data-wl-cloak="off"]) { opacity: 0 }</style>`;

const CLOAK_CSS = 'html:not(.wl-late) [data-wl-cloak]:not([data-wl-cloak="off"]){opacity:0}';

function installCloak() {
  if (!hasDOM || document.getElementById('wl-cloak-style')) return;
  const s = document.createElement('style');
  s.id = 'wl-cloak-style';
  s.textContent = CLOAK_CSS;
  (document.head || document.documentElement).appendChild(s);
}

// Safety net: a data-wl-cloak in the markup that no register() call took charge of
// would otherwise stay invisible forever.
function sweepCloaks() {
  const orphans = [...document.querySelectorAll('[data-wl-cloak]:not([data-wl-cloak="off"])')]
    .filter((el) => !managed.has(el));
  if (!orphans.length) return;
  orphans.forEach((el) => el.removeAttribute('data-wl-cloak'));
  console.warn(`williamslike: lifted data-wl-cloak from ${orphans.length} element(s) no register() call covers.`, orphans);
}

if (hasDOM) {
  document.documentElement.classList.add('wl-ready');
  installCloak();
  const later = () => setTimeout(sweepCloaks, 0);
  if (document.readyState === 'complete') later();
  else if (typeof window !== 'undefined') window.addEventListener('load', later, { once: true });
}

/* ---- Triggers --------------------------------------------------------------------- */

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
const fire = trigger;

/**
 * Resolves the element a trigger listens to / watches.
 *   self (default) · parent · closest:SELECTOR · any SELECTOR (document-wide)
 */
function resolveHost(el, spec) {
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

const observers = new Map();   // scroll root (or null) -> Map<"margin|threshold", { io, hosts }>

function observerFor(root, rootMargin, threshold) {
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

function watch(b) {
  const { io, hosts } = b.obs;
  let set = hosts.get(b.host);
  if (!set) { hosts.set(b.host, (set = new Set())); io.observe(b.host); }
  set.add(b);
}

function unwatch(b) {
  const { io, hosts } = b.obs;
  const set = hosts.get(b.host);
  if (!set) return;
  set.delete(b);
  if (!set.size) { hosts.delete(b.host); io.unobserve(b.host); }
}

function onEntry(b, intersecting, visible) {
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
function rearm(b) {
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

const bound = new WeakSet();
const TRIGGER_SEL = '[data-wl], [data-wl-stagger], [data-wl-on]';

const flagAttr = (el, name, dflt) =>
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

mq.addEventListener?.('change', () => cache.clear());

export default {
  curve, simulate, bounce, play, timeAt, stop, reset, register, trigger, motions,
  reverse, sequence, refreshChoreography,
  prefersReduced, calmDuration, CALM_DISTANCE, CLOAK_HEAD, generateSquashAndStretchCSS, generateSquiggleCSS,
  defineCSSCurve, defineCSSCurves,
  configure, defineFeel, getFeel, feelNames, exportFeels, parseDecl, parsePath, parseProps, resolve,
  get TIER() { return TIER; }, forceTier,
};