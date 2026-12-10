/**
 * Cloaking: hides elements waiting for their entrance so they never flash.
 */
import { managed } from './state.js';
import { hasDOM } from './util.js';

/** Paste into <head> to hide data-wl-cloak elements before the module runs. */
export const CLOAK_HEAD =
`<script>
  document.documentElement.classList.add('wl-js');
  setTimeout(function () {
    var h = document.documentElement;
    if (!h.classList.contains('wl-ready')) h.classList.add('wl-late');
  }, 3000);
</script>
<style>.wl-js:not(.wl-late) [data-wl-cloak]:not([data-wl-cloak="off"]) { opacity: 0 }</style>`;

export const CLOAK_CSS = 'html:not(.wl-late) [data-wl-cloak]:not([data-wl-cloak="off"]){opacity:0}';

export function installCloak() {
  if (!hasDOM || document.getElementById('wl-cloak-style')) return;
  const s = document.createElement('style');
  s.id = 'wl-cloak-style';
  s.textContent = CLOAK_CSS;
  (document.head || document.documentElement).appendChild(s);
}

// Safety net: a data-wl-cloak in the markup that no register() call took charge of
// would otherwise stay invisible forever.
export function sweepCloaks() {
  const orphans = [...document.querySelectorAll('[data-wl-cloak]:not([data-wl-cloak="off"])')]
    .filter((el) => !managed.has(el));
  if (!orphans.length) return;
  orphans.forEach((el) => el.removeAttribute('data-wl-cloak'));
  console.warn(`williamslike: lifted data-wl-cloak from ${orphans.length} element(s) no register() call covers.`, orphans);
}

let initialized = false;

/**
 * Marks the page as having the library (which stops CLOAK_HEAD's 3s give-up), injects
 * the cloak rule, and schedules the orphan sweep for after page load. Idempotent.
 * Currently called by index.js on import, so behaviour matches the single-file build.
 */
export function initCloak() {
  if (!hasDOM || initialized) return;
  initialized = true;
  document.documentElement.classList.add('wl-ready');
  installCloak();
  const later = () => setTimeout(sweepCloaks, 0);
  if (document.readyState === 'complete') later();
  else if (typeof window !== 'undefined') window.addEventListener('load', later, { once: true });
}

