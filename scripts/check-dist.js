// Fails if the built bundle's public API differs from src/index.js, e.g. because an
// export was added to src but the bundle is stale or the build dropped something.
import { pathToFileURL } from 'node:url';

const load = (p) => import(pathToFileURL(p).href);
const [dist, src] = await Promise.all([load('dist/williamslike.js'), load('src/index.js')]);
const names = (m) => Object.keys(m).sort().join(',');

if (names(dist) !== names(src)) {
  console.error('dist exports:', names(dist));
  console.error('src exports: ', names(src));
  process.exit(1);
}
console.log(`dist OK: ${Object.keys(src).length} exports`);
