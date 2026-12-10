/**
 * Animation ownership. Every WAAPI animation the library starts is recorded per
 * element with the CSS properties it drives. When it finishes it is committed and
 * cancelled (fades included), so nothing piles up on elements that replay often.
 * A new play() freezes and cancels only the previous animations that touch the same
 * properties.
 */

export const owned = new WeakMap();   // el -> [{ anim, channels:Set<camelProp> }]

export const finalFrame = (frames) => {
  const last = { ...frames[frames.length - 1] };
  delete last.offset; delete last.easing; delete last.composite;
  return last;
};

export function writeStyles(el, frame) {
  for (const [k, v] of Object.entries(frame)) {
    if (k.startsWith('--')) el.style.setProperty(k, v);
    else el.style[k] = v;
  }
}

// commitStyles() throws if the element isn't rendered (display:none, detached):
// fall back to writing the known end state by hand.
export function commit(el, a, frame) {
  try { a.commitStyles(); } catch { if (frame) try { writeStyles(el, frame); } catch { /* ignore */ } }
}

export function adopt(el, a, frames) {
  const end = finalFrame(frames);
  const rec = { anim: a, channels: new Set(Object.keys(end)), end };
  let list = owned.get(el);
  if (!list) owned.set(el, (list = []));
  list.push(rec);
  const drop = () => {
    const l = owned.get(el);
    if (!l) return;
    const i = l.indexOf(rec);
    if (i >= 0) l.splice(i, 1);
  };
  a.finished.then(() => { commit(el, a, end); a.cancel(); drop(); }, drop);
  return a;
}

/** Freeze + cancel this element's library animations that drive any of `channels`. */
export function claim(el, channels) {
  const list = owned.get(el);
  if (!list || !list.length) return;
  for (const rec of [...list]) {
    const st = rec.anim.playState;
    if (st === 'idle' || st === 'finished') continue;
    let hit = false;
    for (const c of rec.channels) if (channels.has(c)) { hit = true; break; }
    if (!hit) continue;
    commit(el, rec.anim, null);
    rec.anim.cancel();
  }
}

export function animateFrames(el, frames, duration, delay) {
  const a = el.animate(frames, { duration, delay, fill: 'both', easing: 'linear' });
  return adopt(el, a, frames);
}
