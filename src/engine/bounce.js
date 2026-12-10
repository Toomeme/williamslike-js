/**
 * Ballistic bouncing-ball curve (kind: 'bounce'). Pure: no DOM.
 */
import { simplify } from './simplify.js';
import { STRETCH_K, SQUASH_K } from './simulate.js';
import { clamp, round } from '../util.js';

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
