// Bundles the main process, preload, search worker and renderer into dist/.
import { build } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';

const dev = process.argv.includes('--dev');
const common = { bundle: true, minify: !dev, sourcemap: dev ? 'inline' : false, legalComments: 'none', logLevel: 'warning' };
const node = { ...common, platform: 'node', format: 'cjs', target: 'node22', external: ['electron', 'node-pty'] };

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await Promise.all([
  build({ ...node, entryPoints: ['src/main/index.ts'], outfile: 'dist/main.js' }),
  build({ ...node, entryPoints: ['src/preload/index.ts'], outfile: 'dist/preload.js' }),
  build({ ...node, entryPoints: ['src/main/sessions/search-worker.ts'], outfile: 'dist/search-worker.js' }),
  build({ ...common, platform: 'browser', format: 'iife', target: 'chrome130', entryPoints: ['src/renderer/main.ts'], outfile: 'dist/renderer.js' }),
  cp('src/renderer/index.html', 'dist/index.html'),
  cp('build/icon.png', 'dist/icon.png'),
]);
