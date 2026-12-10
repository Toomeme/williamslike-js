/**
 * Feature detection that picks the rendering tier.
 */
import { hasDOM } from '../util.js';

export const probe = hasDOM ? document.createElement('div') : null;

export const hasWAAPI = !!probe && typeof probe.animate === 'function';

export let hasLinear = false;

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
