/**
 * The spring–damper simulation, its floor (surface contact) mode, and the
 * squash-pulse helper shared with bounce(). Pure: no DOM.
 */
import { simplify } from './simplify.js';
import { clamp, round } from '../util.js';

// Constant stiffness for the underlying physics model
export const K = 600;

/**
 * Generalized smoothstep function.
 * @param {number} u - Normalized input [0, 1]
 * @param {number} n - Steepness factor. n=1 is linear. n>1 concentrates change near the midpoint.
 * @returns {number} Interpolated value
 */
export function rampN(u, n) {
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
export function floorOf(f) {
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
export const STRETCH_K = 4.5, SQUASH_K = 0.16;

/**
 * Smooth 0..1 contact pulse for each landing, centred on its time. Its half-width
 * follows the neighbouring airborne segments, so quick late rebounds get quick squashes.
 * Returns [pulse, impact] for a normalized time.
 */
export function contactPulse(contacts) {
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
export function floored(pts, hits, settleT, stretch, squash) {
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
