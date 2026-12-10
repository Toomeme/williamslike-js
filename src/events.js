/**
 * Lifecycle events (wl:start, wl:end, wl:cancel …) dispatched on animated elements.
 */
export const emit = (el, type, detail = {}) => {
  if (!el || !el.dispatchEvent || typeof CustomEvent === 'undefined') return;
  try { el.dispatchEvent(new CustomEvent(type, { bubbles: true, detail })); } catch { /* detached */ }
};

/**
 * Turns a run's completion promise into wl:start / wl:end / wl:cancel events.
 */
export function lifecycle(el, detail, delay, finished) {
  let started = false;
  const start = () => { if (!started) { started = true; emit(el, 'wl:start', detail); } };
  const timer = setTimeout(start, delay);
  return finished.then((ok) => {
    clearTimeout(timer);
    if (ok) { start(); emit(el, 'wl:end', detail); }
    else emit(el, 'wl:cancel', detail);
    return ok;
  });
}
