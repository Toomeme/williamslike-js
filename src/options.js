/**
 * Resolves the settings cascade: defaults → feel → data-wl-tune → play() options.
 */
import { CONFIG } from './config.js';
import { parseDecl, parsePath, parseProps } from './declarations.js';
import { getFeel } from './feels.js';

/**
 * Merges configuration parameters across the application cascade.
 * Execution order applies values recursively: defaults -> preset -> inline tuning -> explicit js override.
 *
 * @param {Element} el - Target DOM node
 * @param {Object} override - Imperative JS config provided at execution time
 * @returns {Object} Fully resolved configuration object
 */
export function resolveOptions(el, override = {}) {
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
