/**
 * Small shared helpers with no dependencies.
 */
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export const round = (v, p) => +v.toFixed(p);

export const hasDOM = typeof document !== 'undefined';

export const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Normalizes the fade option into a direction. Truthy / 'in' fades up on entrance;
 * 'out' fades down for exits; everything falsy (including 'off') disables the fade.
 */
export const fadeDir = (f) => {
  if (f === false || f == null) return null;
  if (f === true) return 'in';
  const s = String(f).toLowerCase();
  if (s === 'out') return 'out';
  if (s === 'off' || s === 'none' || s === 'false' || s === 'no' || s === '0') return null;
  return 'in';
};

// WAAPI keyframe objects want camelCase property names; custom properties (--x) and
// 'transform' pass straight through.
export const kebabToCamel = (s) => (s.startsWith('--') ? s : s.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase()));

export const camelToKebab = (s) => (s.startsWith('--') ? s : s.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase()));

export const wait = (ms) => new Promise((res) => setTimeout(res, Math.max(0, ms | 0)));
