/**
 * Exporting curves to CSS: custom properties, pure-CSS squash, squigglevision.
 */
import { curve } from './engine/curve.js';
import { simulate } from './engine/simulate.js';
import { hasDOM, round } from './util.js';

/**
 * Resolves a target node from varying input types.
 *
 * @param {string|Element|null} target - A CSS selector, an Element, or null.
 * @returns {Element|null} The resolved DOM element.
 */
export function resolveTarget(target) {
  if (target == null)
    return hasDOM ? document.documentElement : null;
  if (typeof target === 'string')
    return hasDOM ? document.querySelector(target) : null;
  return target;
}

export const toLinear = (pts) =>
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

