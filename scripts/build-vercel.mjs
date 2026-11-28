// Produces a self-contained Vercel deployment using the Build Output API v3:
//   .vercel/output/static/                 the Vite SPA (dist/)
//   .vercel/output/functions/api.func/     one Node function: the whole Express API bundled into
//                                          index.mjs + data/source/Attendee Dataset.xlsx beside it
//   .vercel/output/config.json             routes: /api/* → function, static files, SPA fallback
// Run after `npm run build` (the `build:vercel` script does both). Vercel runs it via vercel.json.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, '.vercel', 'output');
const fn = path.join(out, 'functions', 'api.func');
const dataset = path.join(root, 'data', 'source', 'Attendee Dataset.xlsx');
const dist = path.join(root, 'dist');

if (!fs.existsSync(path.join(dist, 'index.html'))) throw new Error('dist/ is missing: run `npm run build` first');
if (!fs.existsSync(dataset)) throw new Error(`Dataset missing at ${dataset}; it must be committed to the repository`);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(fn, { recursive: true });

// 1. static site
fs.cpSync(dist, path.join(out, 'static'), { recursive: true });

// 2. API function: one ESM file with every dependency inlined (no node_modules needed at runtime)
const result = await build({
  entryPoints: [path.join(root, 'server', 'vercel.ts')],
  outfile: path.join(fn, 'index.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  minify: false,
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
  // CommonJS dependencies (express, xlsx) call require(); give the ESM bundle a real one.
  banner: { js: "import { createRequire as __cfCreateRequire } from 'node:module'; const require = __cfCreateRequire(import.meta.url);" },
  metafile: true,
});
fs.mkdirSync(path.join(fn, 'data', 'source'), { recursive: true });
fs.copyFileSync(dataset, path.join(fn, 'data', 'source', 'Attendee Dataset.xlsx'));
fs.writeFileSync(
  path.join(fn, '.vc-config.json'),
  JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 60, memory: 1024 }, null, 2),
);
fs.writeFileSync(path.join(fn, 'package.json'), JSON.stringify({ type: 'module' }));

// 3. routing
fs.writeFileSync(
  path.join(out, 'config.json'),
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: '^/assets/(.*)$', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
        { src: '^/api(?:/.*)?$', dest: '/api' },
        { handle: 'filesystem' },
        { src: '^/(.*)$', dest: '/index.html' },
      ],
    },
    null,
    2,
  ),
);

const kb = (f) => (fs.statSync(f).size / 1024).toFixed(0) + ' kB';
const inputs = Object.keys(result.metafile.inputs).length;
console.log(`[vercel] static → ${path.relative(root, path.join(out, 'static'))}`);
console.log(`[vercel] function → ${path.relative(root, fn)}/index.mjs (${kb(path.join(fn, 'index.mjs'))}, ${inputs} modules) + dataset (${kb(dataset)})`);
console.log('[vercel] Build Output API v3 ready');
