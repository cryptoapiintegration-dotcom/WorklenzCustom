// Prints the heap size for `vite build`, read from the same env files as vite.config.ts.
import { parseArgs } from 'node:util';
import { loadEnv } from 'vite';
import { buildHeapMb } from './build-env.mjs';

const { values } = parseArgs({ strict: false, options: { mode: { type: 'string', short: 'm' } } });
process.stdout.write(buildHeapMb(loadEnv(values.mode ?? 'production', process.cwd(), '')));
