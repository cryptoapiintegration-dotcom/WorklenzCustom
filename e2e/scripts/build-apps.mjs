#!/usr/bin/env node
// Builds the backend (tsc, `build:dev`) and the frontend (production `vite build`) that the E2E
// suite runs against. Both builds run in parallel. Set E2E_SKIP_INSTALL=1 to skip `npm ci`.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const skipInstall = process.env.E2E_SKIP_INSTALL === '1';
const apiPort = process.env.E2E_BACKEND_PORT ?? '3000';

function run(name, cwd, commands, env = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const script = commands.join(' && ');
    const child = spawn('bash', ['-c', script], { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const prefix = `[${name}] `;
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk) => {
        for (const line of chunk.toString().split('\n')) if (line.trim()) console.log(prefix + line);
      });
    }
    child.on('exit', (code) => {
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      if (code === 0) {
        console.log(`${prefix}done in ${seconds}s`);
        resolve();
      } else reject(new Error(`${name} build failed with exit code ${code}`));
    });
  });
}

const install = skipInstall ? [] : ['npm ci --no-audit --no-fund'];

await Promise.all([
  run('backend', path.join(repoRoot, 'worklenz-backend'), [...install, 'npm run build:dev']),
  run('frontend', path.join(repoRoot, 'worklenz-frontend'), [...install, 'npm run build'], {
    VITE_API_URL: `http://localhost:${apiPort}`,
    VITE_SOCKET_URL: `ws://localhost:${apiPort}`,
    VITE_ENABLE_RECAPTCHA: 'false',
    VITE_ENABLE_GOOGLE_LOGIN: 'false',
    VITE_ENABLE_SW: 'false',
  }),
]);
