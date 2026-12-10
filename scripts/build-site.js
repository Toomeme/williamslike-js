// Assembles the GitHub Pages site in _site/: the demo page, its stylesheet, and the
// built single-file library. The demo imports ../src/index.js while developing; the
// published page imports the bundle instead, so visitors load one file.
// Run `npm run build` first (CI does).
import { cp, mkdir, readFile, rm, writeFile, access } from 'node:fs/promises';

const out = '_site';
await access('dist/williamslike.js').catch(() => {
  console.error('dist/williamslike.js is missing: run `npm run build` first.');
  process.exit(1);
});

await rm(out, { recursive: true, force: true });
await mkdir(out);

const from = "from '../src/index.js'";
const html = await readFile('demo/index.html', 'utf8');
if (!html.includes(from)) {
  console.error(`demo/index.html no longer contains ${from}; update scripts/build-site.js.`);
  process.exit(1);
}
await writeFile(`${out}/index.html`, html.replace(from, "from './williamslike.js'"));
await cp('demo/demo.css', `${out}/demo.css`);
await cp('dist/williamslike.js', `${out}/williamslike.js`);
console.log(`built ${out}/ (index.html, demo.css, williamslike.js)`);
