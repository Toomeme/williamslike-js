[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
# williamslike.js

**Character animation for the web, from one physical curve.**

williamslike.js is a dependency-free JavaScript motion library built around the principles of classical character animation: anticipation, overshoot, follow-through, squash and stretch, overlapping and secondary action. Instead of a different easing for every effect, everything comes from one spring simulation, precomputed once and reused for position, deformation, colour and timing. That keeps every part of an animation in sync.

```html
<div data-wl="rise" data-wl-feel="toon">Hello</div>

<script type="module">
  import { register } from './williamslike.js';
  register();
</script>
```

The name comes from the animator Richard Williams. The bouncing-ball exercise, squash that keeps volume, and the rule that a moving shape should read as having weight are all taken from his teaching.

---

## Highlights

- **One curve, many tracks.** A spring–damper simulation produces a position curve and a matching squash-and-stretch curve. Transforms, CSS properties, waypoint paths and followers all read from the same lookup table, so they stay in step.
- **Compositor-first rendering.** On modern browsers a whole physical curve ships as a single CSS `linear()` easing string on two keyframes. The library falls back through three rendering tiers when the browser lacks a feature, without any change to the author's code.
- **Declarative by default.** Most uses need only `data-wl-*` attributes and one `register()` call. A small JavaScript API covers choreography that attributes can't express.
- **Reduced motion is a degradation, not a kill switch.** With `prefers-reduced-motion`, travel is cut to a few pixels, momentum and squash are removed, and stagger and intent are kept. That applies to authored paths and endpoints as well as built-in motions.
- **No flash before an entrance.** Elements waiting for their entrance are hidden ("cloaked") until they play. A snippet for the page head covers the time before the module loads, and gives up safely after 3 seconds if the script fails.
- **Shared timing with CSS.** `exportFeels()` writes curves to CSS custom properties, so a CSS `:hover` transition and a JavaScript entrance can use the same spring.

---

## Getting started

williamslike.js has no runtime dependencies and needs no build step: the source is plain ES modules that browsers load directly.

**As a single file.** `npm run build` writes `dist/williamslike.js` (and a minified copy, about 15 KB gzipped). Drop it into your site:

```js
import { register, play } from './williamslike.js';
```

**From the source.** Import `src/index.js` from a copy of the repository; the browser loads the modules it needs.

### Running the demo

Browsers don't load ES modules from `file://`, so the demo needs a local server:

```sh
npm install
npm run demo       # serves on http://127.0.0.1:5173/
```

---

## Declarative usage

### Motions

`data-wl` names the motion. Each one describes where the element comes from; it always ends at its normal position.

| Motion | Movement |
|---|---|
| `rise` | Up from below |
| `fall` | Down from above |
| `slide-left` / `slide-right` | In from the side |
| `drop` | Down from above, starting slightly enlarged |
| `pop` | Scales up from smaller |
| `swing` | Rotates into place |
| `bounce` | Falls onto a surface (pair with `kind: bounce`) |
| `fade` | Opacity only; combine with `data-wl-props` for anything else |

### Feels

A feel is a named set of physics settings. Four are built in, and `defineFeel()` adds your own.

| Feel | Character |
|---|---|
| `snap` | Light and quick, a small overshoot |
| `toon` | Cartoon: winds up, overshoots, squashes |
| `jelly` | Heavy, wobbles before settling |
| `sober` | No overshoot; a calm, professional ease |

```html
<div data-wl="pop" data-wl-feel="jelly">…</div>
```

### Tuning

`data-wl-tune` overrides individual settings in a CSS-like syntax. Settings resolve in this order, last one winning: global defaults → feel → `data-wl-tune` → options passed to `play()`.

```html
<div data-wl="drop" data-wl-feel="toon"
     data-wl-tune="distance: 60px; squash: 0.28; floor: on">…</div>
```

| Key | Meaning |
|---|---|
| `weight` | 0–1. Heavier starts and stops slower and moves faster mid-way |
| `overshoot` | How far it sails past the target before settling |
| `anticipation` | How far it winds back the other way before setting off |
| `squash` | Squash-and-stretch intensity (about 0–0.4) |
| `settle` | `single` (cross the target once, then ease home) or `spring` (oscillate and decay) |
| `floor` | Treat the target as a surface: `on`, or a rebound amount from 0 to 1 |
| `distance` | Travel in px |
| `start-scale` | Starting scale for `pop` and `drop` |
| `duration`, `delay` | `ms` or `s` |
| `fade` | `in`, `out` or `off` |
| `kind` | `spring` (default) or `bounce` for ballistic arcs |
| `bounces`, `bounciness` | Settings for `kind: bounce` |
| `axis` | Squash axis override (`x` / `y`) |
| `preserve-volume` | Keep area constant while squashing (default on) |
| `reduced` | Reduced-motion strategy for this element (see below) |

### Triggers

| Attribute | Purpose |
|---|---|
| `data-wl-on` | `enter` (default), `load`, `click`, `hover` or `manual` (only when `trigger()` is called) |
| `data-wl-trigger` | The element that is watched or listened to: `self`, `parent`, `closest:.card` or any selector |
| `data-wl-threshold` | Fraction visible before `enter` fires (default 0.15) |
| `data-wl-margin` | Observer root margin for this element |
| `data-wl-repeat` | Replay every time the element comes back into view |
| `data-wl-cloak` | Hide before the module runs; `off` opts an element out of cloaking |

`data-wl-trigger` covers cases where the animated element can't be its own trigger. An element clipped to zero size never counts as "in view", so it can be watched through its section instead. An icon can animate when its whole card is hovered:

```html
<a class="card">
  Read more <span data-wl="slide-right" data-wl-on="hover" data-wl-trigger="closest:.card">→</span>
</a>
```

`hover` triggers also fire on keyboard focus.

### Choreography

**Stagger:** a container plays its children in turn. `from` sets where the wave starts (`start`, `end`, `center` or `random`).

```html
<ul data-wl-stagger="each: 60ms; from: center">
  <li data-wl="rise">…</li>
  …
</ul>
```

**Overlapping action:** followers are children of a lead element. They already move with the lead, so each one plays only its lag behind it, and the motion travels down the chain. A follower nested inside another follower lags behind that one, so tails and ropes also work.

```html
<div data-wl="slide-left" data-wl-feel="toon">
  <span data-wl-follow="delay: 70ms"></span>
  <span data-wl-follow="delay: 70ms"></span>
</div>
```

**Secondary action:** a bystander reacts to another element it names. The reaction starts when the source makes contact (for a drop, when it lands), and ripples outward one `delay` per sibling of distance. It shrinks by `falloff` with each step. The reaction is a hop from rest and back to rest, and never goes below the element's resting position.

```html
<div data-wl="rise" data-wl-affected-by="#hammer" data-wl-react="falloff: 0.5"></div>
<div id="hammer" data-wl="drop" data-wl-tune="floor: on"></div>
```

With squash, a bystander squashes when it lands, pivoting on the edge it stands on. The amount comes from the bystander's own `squash`, or the source's if it has none, and shrinks with distance like the hop does. Stretch during the hop is off by default; turn it on with `stretch: on`, or a fraction from 0 to 1.

```html
<div data-wl="rise" data-wl-affected-by="#hammer" data-wl-react="falloff: 0.5; stretch: 0.5"></div>
```

`data-wl-react` also accepts `delay`, `gain`, `motion`, `squash`, `stretch` and `at` (`contact`, `start` or `end`).

### Paths and property tweens

```html
<!-- travel through waypoints, timed along the path's length -->
<div data-wl-path="0,0; 120,-80; 240,0">…</div>

<!-- any interpolable CSS property, on the same physical timing -->
<div data-wl="fade" data-wl-props="border-radius: 50% > 0%; background-color: rgb(43,38,216) > rgb(232,72,47)">…</div>
```

Property tweens are also used for SVG stroke drawing (`stroke-dashoffset: 1 > 0`). Values that start and end at 0 or above never overshoot below 0, so a springy border-radius can't produce invalid CSS.

---

## JavaScript API

```js
import {
  register, trigger, play, sequence, reverse, stop, reset, timeAt,
  defineFeel, exportFeels, configure, curve,
} from './williamslike.js';
```

### `register(root?, options?)`

Finds every trigger declaration under `root` and wires it up. Returns `{ disconnect() }`.

| Option | Default | |
|---|---|---|
| `threshold` | `0.15` | Fraction visible before `enter` fires |
| `rootMargin` | `'0px'` | IntersectionObserver margin |
| `scrollRoot` | viewport | Scroll container to observe against |
| `cloak` | `true` | Hide elements waiting for `enter` or `manual` |
| `repeat` | `false` | Replay entrances on every re-entry |

### `play(el, options?)`

Plays one element. Options override the element's attributes. Explicit `from` / `to` values must have the same structure, and the units come from `from`, so write `0px` rather than `0`. Returns:

```js
{ duration, delay, curve, finished }   // finished: Promise<boolean>
```

`finished` resolves `true` when the animation completes and `false` if it was interrupted.

```js
play(el, { motion: 'pop', feel: 'jelly' });
play(el, { from: 'translate3d(0px,40px,0px)', to: 'translate3d(0px,0px,0px)', feel: 'snap' });
play(el, { motion: 'fade', props: { 'clip-path': ['inset(0 50%)', 'inset(0 0%)'] } });
```

### `sequence(el, steps, base?, { signal }?)`

Plays several steps in a row on one element. `{ hold: ms }` pauses, and `after` overlaps a step with the next. Inside a sequence, `fade` defaults to off, so an element that's already visible doesn't blink. The sequence stops early on `stop(el)`, when the `AbortSignal` fires, or if another `play()` interrupts it.

```js
await sequence(arrow, [
  { from: 'translate3d(0px,0px,0px)', to: 'translate3d(26px,0px,0px)', duration: 180, fade: 'out' },
  { motion: 'slide-right', distance: 22, feel: 'toon', fade: 'in' },
]);
```

### `timeAt(result, v = 1)`

Milliseconds until a curve first reaches progress `v`. `v = 1` is contact, the moment an element first arrives, before any overshoot. Use it to time one element against another's impact:

```js
const hit = play(hammer, { motion: 'drop', feel: 'toon', floor: 'on' });
setTimeout(shake, timeAt(hit));
```

### Other functions

| | |
|---|---|
| `trigger(el)` | Fire an element's declared animation now (stagger containers included) |
| `reverse(el)` | Replay the element's last motion backwards, as an exit |
| `stop(el, { commit })` | Stop everything on the element; freezes in place by default |
| `reset(el)` | Return to the not-yet-played state (re-cloaked if `register()` cloaked it) |
| `defineFeel(name, config)` | Register a feel |
| `exportFeels(names?)` | Write feels to CSS custom properties `--wl-<name>-ease`, `-duration` and `-deform` |
| `configure(patch)` | Global defaults: `timeScale`, `durationRange`, `reducedMotion`, `observe`, `cloak` |
| `curve(config)` | The raw precomputed curve: `linear()` string, points and lookup tables |
| `generateSquashAndStretchCSS()` | Pure-CSS squash and stretch with `@property`, no runtime JavaScript |
| `generateSquiggleCSS()` | "Squigglevision" line boil: SVG turbulence filters plus CSS steps |
| `forceTier(n)` | Force a rendering tier (for testing) |

### Events

All events bubble.

| Event | When |
|---|---|
| `wl:trigger` | A trigger fires (also for elements with `data-wl-on` but no `data-wl`, which only send events) |
| `wl:start` | The animation starts, after its delay |
| `wl:end` | It completes |
| `wl:cancel` | It was interrupted |
| `wl:reset` | A `repeat` element was re-armed after leaving the viewport |

Elements that only send events let custom choreography use the library's own observer:

```html
<h1 data-wl-on="enter" data-wl-repeat>…</h1>
```
```js
title.addEventListener('wl:trigger', playIntro);
title.addEventListener('wl:reset', resetIntro);
```

### Sharing a spring with CSS

```js
exportFeels(['snap', 'toon']);
```
```css
.button .icon {
  transition: transform var(--wl-toon-duration) var(--wl-toon-ease);
}
```

---

## Accessibility

When the operating system requests reduced motion, each motion is simplified rather than skipped. The strategy is set per motion, per element (`reduced`), or globally (`configure({ reducedMotion })`):

| Strategy | Effect |
|---|---|
| `nudge` | Travel shrinks to at most 4px; no overshoot, anticipation or squash |
| `settle` | Scale changes shrink to about 9% of the original |
| `fade` | Opacity only; the element still ends in its authored position |
| `keep` | Play as authored |
| `off` | Jump straight to the end state |

Waypoint paths become a short nudge into their last point, ballistic arcs become a plain ease, and secondary-action reactions don't play. Followers simply move with their calmed lead.

### Cloaking before the script loads

To hide entrance elements before the module has run, add `data-wl-cloak` in the markup and the `CLOAK_HEAD` snippet to `<head>`:

```html
<script>
  document.documentElement.classList.add('wl-js');
  setTimeout(function () {
    var h = document.documentElement;
    if (!h.classList.contains('wl-ready')) h.classList.add('wl-late');
  }, 3000);
</script>
<style>.wl-js:not(.wl-late) [data-wl-cloak]:not([data-wl-cloak="off"]) { opacity: 0 }</style>
```

If JavaScript is off or the module fails to load, the content is visible. After page load, any `data-wl-cloak` that no `register()` call covers is removed, with a console warning.

---

## How it works

### Simulation

`simulate()` integrates a mass–spring–damper at 600 Hz toward a target that ramps in from an anticipation wind-up. Weight increases mass and makes the ramp sharper. Overshoot sets the damping ratio through the standard overshoot-to-damping formula. `settle: 'single'` switches to critical damping after the first peak, so the element crosses the target once and eases home, the way an animator would time it, instead of ringing like a physical spring.

The same loop records velocity. That gives the deformation track: stretch grows with speed, and squash applies at impact. Squash and stretch keep area constant, so stretching along one axis narrows the other.

### Surfaces and contact

With `floor`, the target is treated as a surface. Overshoot past it is reflected back as a rebound, scaled by restitution. Each crossing is recorded as a contact with its impact speed, and squash is applied as a short pulse at each contact rather than for as long as the curve is past the target. Squash pivots on the edge that makes contact, so it stays on the surface. `kind: 'bounce'` works the same way with real parabolic arcs, where each rebound keeps a fixed fraction of the previous height.

### Simplification and caching

The raw simulation produces hundreds of samples. Ramer–Douglas–Peucker simplification reduces them to about 15–30 stops for the `linear()` string, and they are also resampled into a 256-entry `Float32Array` for constant-time lookups. Curves are cached in a bounded least-recently-used cache, so live tuning in the demo can't grow memory without limit.

### Rendering tiers

| Tier | When | How |
|---|---|---|
| 1 | WAAPI and CSS `linear()` supported | Two keyframes; the whole curve is in the easing string. Runs on the compositor |
| 2 | WAAPI without `linear()`, or several tracks together | The curve is baked into keyframe offsets with linear easing. Also on the compositor |
| 3 | No WAAPI | One shared `requestAnimationFrame` loop for the page, with table lookups and precompiled string templates |

Transform strings are compiled once into constant text and changing numbers. Numbers that belong to a name (the 3 in `translate3d`) are left alone, and per-frame work is plain arithmetic and string joining.

### Cleaning up

Every animation the library starts is tracked, along with the CSS properties it drives. When one finishes, its end state is written to the element's style (falling back to manual writes if the element isn't rendered) and the animation is removed. A new `play()` stops only the earlier animations that drive the same properties. Elements that replay constantly, such as hover icons, never pile up animations.

---

## Field testing

The library was tested on a production site, a university's interactive admissions viewbook, before this release. That surfaced the gaps the current version closes:

- elements flashing before their entrance
- a fixed observer margin that meant the bottom of the page could never trigger
- elements that couldn't be their own trigger (zero-size clipped bars, icons hovered through their card)
- authored endpoints that ignored reduced motion
- `sequence()` fading every step back in from 0
- fade animations that were never cleaned up
- no lifecycle events

---

## Demo

`demo/index.html` is a workbench for the library (`npm run demo`):

1. **Declarative:** attributes plus one `register()` call, with the markup shown next to each example.
2. **Physics bench:** adjust weight, overshoot, anticipation and squash live, see the curve plotted, and copy the resulting `data-wl-tune`.
3. **Reduced motion:** full motion and its calm version side by side, with a toggle that simulates the OS setting.
4. **Rendering tiers:** up to 1,500 elements with frame-rate and JavaScript-cost meters, switchable between tiers.
5. **Paths:** waypoint travel, including fly-ins from off-screen.
6. **Overlapping and secondary action:** a follower chain, and a dropped column that knocks its neighbours.
7. **Multi-property and Squigglevision:** border-radius and colour on one spring, plus a hand-drawn boil effect.

---

## Browser support

Any browser with ES2020 modules. Rendering features are detected at load, and the library picks the best tier available:

- **Tier 1** where CSS `linear()` easing is supported (current Chrome, Edge, Firefox and Safari)
- **Tier 2** where the Web Animations API is available without `linear()`
- **Tier 3** everywhere else

## Project structure

```
src/
  index.js              public API (the package entry point)
  engine/               pure curve maths, no DOM: simulate, bounce, simplify, curve cache
  render/               turning curves into motion: keyframe baking, tiers, rAF loop, cleanup
  play.js               play, stop, reset, reverse, sequence
  choreography.js       overlapping action (followers) and secondary action (bystanders)
  triggers.js           register() and trigger()
  …                     options cascade, attribute parsers, motions, reduced motion, cloak, CSS export
demo/                   interactive workbench
test/unit/              engine tests (Vitest, Node)
test/browser/           rendering tests (Playwright, Chromium)
scripts/                build, dev server, bundle check
```

---

## Development

Requires Node 22.13 or newer (the test and lint tools need it; `.nvmrc` pins Node 22 for `nvm use`).

```sh
npm install
npx playwright install chromium   # once, for the browser tests

npm run lint           # ESLint
npm run test:unit      # Vitest: simulation, floor contact, parsing, curve cache …
npm run test:browser   # Playwright: rendering in all three tiers, reactions, triggers …
npm test               # both
npm run build          # dist/williamslike.js + .min.js
```

The tests are split by what they need. The engine is pure functions, so it is tested in Node, fast. Anything that depends on real rendering (baked keyframes, squash as the browser draws it, IntersectionObserver triggers, reduced-motion emulation) runs in Chromium. Browser tests pause the animations and step through them on one timeline, so results don't depend on frame timing.

Bugs get a regression test before the fix: the floor tests, for example, fail on the version where rebounds crept into the floor and contact squash was lost in baking.

CI (`.github/workflows/ci.yml`) runs lint, both test suites and the build on every push and pull request.
