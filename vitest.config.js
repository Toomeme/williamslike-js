import { defineConfig } from 'vitest/config';

// Unit tests cover the pure engine (simulation, parsing, compiling, keyframe baking)
// and run in Node. Anything that needs real layout or the Web Animations API lives
// in test/browser and runs in Chromium through Playwright.
export default defineConfig({
  test: {
    include: ['test/unit/**/*.test.js'],
    environment: 'node',
  },
});
