# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[semantic versioning](https://semver.org/).

## [Unreleased]

### Changed
- Split the single-file library into ES modules under `src/`. The public API is unchanged;
  `npm run build` produces the single-file bundle in `dist/`.
- Bystander reactions (secondary action) squash on landing, scaled by distance. Stretch in
  the air is opt-in through `data-wl-react="stretch: on"` (or a 0–1 amount).
- Floor impacts are rated against the hardest hit rather than peak flight speed, so the
  first contact squashes fully.
- `floor` with `settle` now counts rebounds: `single` rebounds once and then lands;
  `spring` bounces until the rebound dies out.

### Fixed
- With `floor`, the rebound crept toward the surface and snapped onto it instead of
  landing at speed. The floor is now a real collision inside the simulation.
- Contact squash was mostly lost when baked into keyframes (Tier 2, and Tier 1 with squash
  or property tweens). Keyframes now land on every curve vertex.

### Added
- Unit tests (Vitest) and browser tests (Playwright), ESLint, a build script and CI.
  Development requires Node 22.13 or newer.
- CI publishes the demo to GitHub Pages after every passing push to `main`.
