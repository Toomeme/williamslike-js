/**
 * Named presets ("feels") and their CSS export.
 */
import { defineCSSCurves } from './css.js';

// Maps author-facing configuration aliases to internal engine keys.
export const ALIAS = {
  anticipation: 'anticipate',
  'start-scale': 'scale',
  'preserve-volume': 'preserveVolume',
};

export const aliasKeys = (obj) => {
  const o = {};
  for (const k in obj) o[ALIAS[k] || k] = obj[k];
  return o;
};

export const feels = new Map();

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
