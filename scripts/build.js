// Bundles src/ into one ES module (plus a minified copy) for people who want to drop
// a single file into a page. The demo and tests use src/ directly; no build needed.
import { build } from 'esbuild';

const common = { entryPoints: ['src/index.js'], bundle: true, format: 'esm', target: 'es2020' };
await build({ ...common, outfile: 'dist/williamslike.js' });
await build({ ...common, outfile: 'dist/williamslike.min.js', minify: true, sourcemap: true });
console.log('built dist/williamslike.js and dist/williamslike.min.js');
