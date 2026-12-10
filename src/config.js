/**
 * Global configuration (configure()) and cache invalidation when it changes.
 */
/**
 * Global configuration.
 * Acts as the root of the settings cascade. Resolution follows a low-to-high order:
 * CONFIG.defaults -> data-wl-feel preset -> data-wl-tune inline -> play() override.
 *
 * `defaults` represent shaping parameters that seed the curve calculation.
 * The remaining properties are engine-wide policies applied universally.
 */
export const CONFIG = {
  defaults: { settle: 'single', preserveVolume: true },
  timeScale: 1,               // Master multiplier applied to all calculated durations
  durationRange: [200, 1200], // Minimum and maximum allowed engine duration (in milliseconds)
  reducedMotion: 'nudge',     // Strategy to apply when prefers-reduced-motion is enabled
  // register()'s IntersectionObserver. No negative bottom margin by default: that
  // made anything in the last stretch of the page impossible to trigger.
  observe: { rootMargin: '0px', threshold: 0.15 },
  cloak: true,                // register() pre-hides elements waiting for `enter`
};

/**
 * Updates the global configuration root.
 * Modifying `defaults` or `durationRange` invalidates the calculation cache.
 *
 * @param {Object} patch - Partial configuration object
 * @returns {Object} A copy of the updated global configuration
 */
const invalidate = new Set();

/**
 * Registers a callback for when settings that shape curves change, so caches built
 * from them can be dropped. Keeps this module free of imports from the engine.
 */
export function onInvalidate(fn) {
  invalidate.add(fn);
  return () => invalidate.delete(fn);
}

export function configure(patch = {}) {
  if (patch.defaults) Object.assign(CONFIG.defaults, patch.defaults);
  if (patch.timeScale != null) CONFIG.timeScale = patch.timeScale;
  if (patch.durationRange) CONFIG.durationRange = patch.durationRange;
  if (patch.reducedMotion) CONFIG.reducedMotion = patch.reducedMotion;
  if (patch.observe) Object.assign(CONFIG.observe, patch.observe);
  if (patch.cloak != null) CONFIG.cloak = !!patch.cloak;

  if (patch.defaults || patch.durationRange) invalidate.forEach((fn) => fn());
  return { ...CONFIG, defaults: { ...CONFIG.defaults }, observe: { ...CONFIG.observe } };
}
