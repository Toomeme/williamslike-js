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

// Public API. Internal modules export more than this; only what is listed here is
// part of the package interface.
export { simulate } from './engine/simulate.js';
export { bounce } from './engine/bounce.js';
export { curve, timeAt } from './engine/curve.js';
export { play, stop, reset, reverse, sequence } from './play.js';
export { trigger, register } from './triggers.js';
export { refreshChoreography } from './choreography.js';
export { defineFeel, getFeel, feelNames, exportFeels } from './feels.js';
export { configure } from './config.js';
export { parseDecl, parsePath, parseProps } from './declarations.js';
export { resolve } from './options.js';
export { CALM_DISTANCE, motions } from './motions.js';
export { prefersReduced, calmDuration } from './reduced.js';
export { defineCSSCurve, defineCSSCurves, generateSquashAndStretchCSS, generateSquiggleCSS } from './css.js';
export { CLOAK_HEAD } from './cloak.js';
export { TIER, forceTier } from './render/tiers.js';
export { tracks } from './render/loop.js';

import { curve, timeAt } from './engine/curve.js';
import { simulate } from './engine/simulate.js';
import { bounce } from './engine/bounce.js';
import { play, stop, reset, reverse, sequence } from './play.js';
import { register, trigger } from './triggers.js';
import { refreshChoreography } from './choreography.js';
import { motions, CALM_DISTANCE } from './motions.js';
import { prefersReduced, calmDuration, mq } from './reduced.js';
import { CLOAK_HEAD, initCloak } from './cloak.js';
import { generateSquashAndStretchCSS, generateSquiggleCSS, defineCSSCurve, defineCSSCurves } from './css.js';
import { configure } from './config.js';
import { defineFeel, getFeel, feelNames, exportFeels } from './feels.js';
import { parseDecl, parsePath, parseProps } from './declarations.js';
import { resolve } from './options.js';
import { TIER, forceTier } from './render/tiers.js';
import { cache } from './engine/curve.js';

// Side effects on import, kept exactly as in the single-file version. They are the
// only ones in the package; moving them behind register() is a planned change.
initCloak();
mq.addEventListener?.('change', () => cache.clear());


export default {
  curve, simulate, bounce, play, timeAt, stop, reset, register, trigger, motions,
  reverse, sequence, refreshChoreography,
  prefersReduced, calmDuration, CALM_DISTANCE, CLOAK_HEAD, generateSquashAndStretchCSS, generateSquiggleCSS,
  defineCSSCurve, defineCSSCurves,
  configure, defineFeel, getFeel, feelNames, exportFeels, parseDecl, parsePath, parseProps, resolve,
  get TIER() { return TIER; }, forceTier,
};
