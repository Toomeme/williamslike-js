/**
 * Parsers for the data-wl-* attribute mini-languages.
 */
/**
 * Value coercion layer for custom element-level attribute overrides.
 */
export const coerceVal = (type, raw) => {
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

export const TUNE_PROPS = {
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
export const FOLLOW_PROPS = { delay: { k: 'delay', t: 'ms' }, decay: { k: 'decay', t: 'num' } };

export const REACT_PROPS  = {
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

export const STAGGER_PROPS = {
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
export function staggerOrder(n, from = 'start') {
  const idx = Array.from({ length: n }, (_, i) => i);
  switch (from) {
    case 'end':    return idx.map((i) => n - 1 - i);
    case 'center': { const mid = (n - 1) / 2; return idx.map((i) => Math.abs(i - mid)); }
    case 'random': return idx.map(() => Math.random() * Math.max(1, n - 1));
    default:       return idx;
  }
}
