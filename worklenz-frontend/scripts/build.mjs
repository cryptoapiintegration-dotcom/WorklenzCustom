// Runs `vite build` with memory settings that fit the requested output.
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const printHeap = fileURLToPath(new URL('./print-build-heap.mjs', import.meta.url));
// A short-lived process, so that Vite does not stay in memory next to the build.
const heapMb = execFileSync(process.execPath, [printHeap, ...args], { encoding: 'utf8' });

// GOGC limits esbuild's Go heap. V8 rejects --optimize-for-size in NODE_OPTIONS.
const result = spawnSync(
  process.execPath,
  [
    `--max-old-space-size=${heapMb}`,
    '--optimize-for-size',
    'node_modules/vite/bin/vite.js',
    'build',
    ...args,
  ],
  { stdio: 'inherit', env: { ...process.env, GOGC: '30' } }
);
if (result.error) throw result.error;
if (result.signal) console.error(`vite build was killed by ${result.signal}`);
process.exit(result.status ?? 1);
