#!/usr/bin/env node
/**
 * Reproducible API benchmark & archived-hierarchy verifier for 9-level subtasks.
 *
 * Usage:
 *   NODE_TLS_REJECT_UNAUTHORIZED=0 node scripts/perf/benchmark-subtask-depth.mjs \
 *     --base-url https://localhost \
 *     --out /tmp/perf-results.json \
 *     [--verify-archived]
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SEED_SQL_PATH = resolve(__dirname, 'seed-9-levels.sql');

const args = process.argv.slice(2);
const getArg = (flag, fallback = null) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : fallback;
};
const hasFlag = flag => args.includes(flag);

const BASE_URL = (getArg('--base-url', 'https://localhost') || '').replace(/\/+$/, '');
const OUT_PATH = getArg('--out', '/tmp/perf-results.json');
const EMAIL = getArg('--email', 'perf-bench@example.com');
const PASSWORD = getArg('--password', 'PerfBenchPass123!');
const ITERATIONS = Number(getArg('--iterations', '20'));
const WARMUP = Number(getArg('--warmup', '3'));
const DELAY_MS = Number(getArg('--delay-ms', '30'));
const VERIFY_ARCHIVED = hasFlag('--verify-archived');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const DB_SERVICE = getArg('--db-service', 'db');
const DB_USER = getArg('--db-user', process.env.DB_USER || 'postgres');
const DB_NAME = getArg('--db-name', process.env.DB_NAME || 'worklenz_db');

const md5Uuid = input => {
  const h = createHash('md5').update(input).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
};

const summarize = values => ({
  count: values.length,
  minMs: Number(Math.min(...values).toFixed(2)),
  p50Ms: percentile(values, 50),
  p95Ms: percentile(values, 95),
  maxMs: Number(Math.max(...values).toFixed(2)),
  samplesMs: values.map(v => Number(v.toFixed(2))),
});

class SessionClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
    this.csrfToken = null;
  }

  captureCookies(response) {
    const setCookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const [pair] = raw.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) {
        this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    }
  }

  cookieHeader() {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  async request(path, { method = 'GET', body = null, useCsrf = false } = {}) {
    const start = performance.now();
    let currentUrl = `${this.baseUrl}${path}`;
    let currentMethod = method;
    let currentBody = body !== null ? JSON.stringify(body) : undefined;
    let res = null;

    for (let hop = 0; hop < 8; hop += 1) {
      const headers = { Accept: 'application/json' };
      const cookie = this.cookieHeader();
      if (cookie) headers.Cookie = cookie;
      if (currentBody !== undefined) headers['Content-Type'] = 'application/json';
      if (useCsrf && this.csrfToken) headers['X-CSRF-Token'] = this.csrfToken;

      res = await fetch(currentUrl, {
        method: currentMethod,
        headers,
        body: currentBody,
        redirect: 'manual',
      });
      this.captureCookies(res);

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        currentUrl = new URL(location, currentUrl).toString();
        if (res.status === 301 || res.status === 302 || res.status === 303) {
          currentMethod = 'GET';
          currentBody = undefined;
        }
        continue;
      }
      break;
    }

    const text = await res.text();
    const durationMs = performance.now() - start;

    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text.slice(0, 500) };
    }

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} on ${method} ${path}: ${text.slice(0, 400)}`);
    }
    return { status: res.status, json, durationMs };
  }

  async authenticate() {
    // Try login first; if account doesn't exist yet, sign up.
    try {
      const login = await this.request('/secure/login', {
        method: 'POST',
        body: { email: EMAIL, password: PASSWORD },
      });
      if (login.json?.authenticated) {
        await this.refreshCsrf();
        return login.json.user;
      }
    } catch {
      // Fall through to signup
    }

    const signup = await this.request('/secure/signup', {
      method: 'POST',
      body: { name: 'Perf Benchmark User', email: EMAIL, password: PASSWORD },
    });
    if (!signup.json?.authenticated) {
      throw new Error(`Signup failed: ${JSON.stringify(signup.json)}`);
    }
    await this.refreshCsrf();
    return signup.json.user;
  }

  async refreshCsrf() {
    const res = await this.request('/csrf-token');
    this.csrfToken = res.json?.token || res.json?.body?.token || null;
    if (!this.csrfToken) {
      throw new Error(`Failed to obtain CSRF token: ${JSON.stringify(res.json)}`);
    }
  }
}

async function ensureBenchmarkProject(client) {
  const existing = await client.request('/api/v1/projects');
  const projects = existing.json?.body?.data || existing.json?.body || [];
  const found = Array.isArray(projects)
    ? projects.find(p => p.name === 'Perf 9-Level Benchmark')
    : null;
  if (found?.id) return found.id;

  const statusesRes = await client.request('/api/v1/project-statuses');
  const statuses = statusesRes.json?.body || [];
  const statusId = Array.isArray(statuses) && statuses[0]?.id ? statuses[0].id : null;
  if (!statusId) {
    throw new Error(`Unable to resolve project status_id: ${JSON.stringify(statusesRes.json)}`);
  }

  const created = await client.request('/api/v1/projects', {
    method: 'POST',
    useCsrf: true,
    body: {
      name: 'Perf 9-Level Benchmark',
      color_code: '#1890ff',
      status_id: statusId,
    },
  });

  const projectId = created.json?.body?.id || created.json?.body?.project?.id;
  if (!projectId) {
    throw new Error(`Failed to create benchmark project: ${JSON.stringify(created.json)}`);
  }
  return projectId;
}

function runSeedSql(projectId, userId) {
  const composeArgs = [
    'compose',
    '-f',
    'docker-compose.yml',
    '-f',
    'docker-compose.local.yml',
    'exec',
    '-T',
    DB_SERVICE,
    'psql',
    '-v',
    'ON_ERROR_STOP=1',
    '-v',
    `project_id=${projectId}`,
    '-v',
    `user_id=${userId}`,
    '-U',
    DB_USER,
    '-d',
    DB_NAME,
  ];
  const sqlContent = execFileSync('cat', [SEED_SQL_PATH], { encoding: 'utf8' });
  execFileSync('docker', composeArgs, { input: sqlContent, stdio: ['pipe', 'inherit', 'inherit'] });
}

async function measureEndpoint(client, path, validate) {
  for (let i = 0; i < WARMUP; i += 1) {
    const res = await client.request(path);
    if (validate) validate(res.json);
    if (DELAY_MS > 0) await sleep(DELAY_MS);
  }
  const durations = [];
  for (let i = 0; i < ITERATIONS; i += 1) {
    const res = await client.request(path);
    if (validate) validate(res.json);
    durations.push(res.durationMs);
    if (DELAY_MS > 0) await sleep(DELAY_MS);
  }
  return summarize(durations);
}

function verifyArchivedNineLevels(payload) {
  const allTasks = payload?.body?.allTasks || [];
  const rootId = md5Uuid('perf-archived-L1');
  let node = allTasks.find(t => t.id === rootId);
  if (!node) {
    throw new Error(`Archived chain root ${rootId} not found in response (top-level count=${allTasks.length})`);
  }
  for (let level = 1; level <= 9; level += 1) {
    const expectedId = md5Uuid(`perf-archived-L${level}`);
    if (!node || node.id !== expectedId) {
      throw new Error(`Archived chain broken at level ${level}: expected ${expectedId}, got ${node?.id}`);
    }
    if (level < 9) {
      node = (node.sub_tasks || [])[0];
    }
  }
}

async function main() {
  const client = new SessionClient(BASE_URL);
  const user = await client.authenticate();
  const userId = user?.id;
  if (!userId) {
    throw new Error(`Authenticated user has no id: ${JSON.stringify(user)}`);
  }

  const projectId = await ensureBenchmarkProject(client);
  console.log(`Seeding project=${projectId} user=${userId} ...`);
  runSeedSql(projectId, userId);

  const chain1Ids = [
    md5Uuid('perf-chain-1-L1'),
    ...Array.from({ length: 8 }, (_, idx) => md5Uuid(`perf-chain-1-L${idx + 2}-C1`)),
  ];
  const archivedChainIds = Array.from({ length: 9 }, (_, idx) =>
    md5Uuid(`perf-archived-L${idx + 1}`)
  );

  if (VERIFY_ARCHIVED) {
    console.log('Verifying archived 9-level chain...');
    const archivedRes = await client.request(
      `/api/v1/tasks/list/v3/${projectId}?archived=true&group=status`
    );
    verifyArchivedNineLevels(archivedRes.json);
    console.log('Archived 9-level chain verified.');
  }

  console.log(`Measuring list open (${ITERATIONS} iterations, ${WARMUP} warmup)...`);
  const listOpen = await measureEndpoint(
    client,
    `/api/v1/tasks/list/v3/${projectId}?archived=false&group=status`,
    json => {
      if (!json?.done || !Array.isArray(json?.body?.allTasks)) {
        throw new Error(`Unexpected list open response: ${JSON.stringify(json).slice(0, 300)}`);
      }
      if (json.body.allTasks.length < 300) {
        throw new Error(`Expected >= 300 top-level tasks, got ${json.body.allTasks.length}`);
      }
    }
  );

  const expandByLevel = {};
  for (let level = 1; level <= 8; level += 1) {
    const parentId = chain1Ids[level - 1];
    console.log(`Measuring expand level ${level} -> ${level + 1} (parent=${parentId})...`);
    expandByLevel[`L${level}_to_L${level + 1}`] = await measureEndpoint(
      client,
      `/api/v1/tasks/list/v3/${projectId}?archived=false&group=status&parent_task=${parentId}`,
      json => {
        if (!json?.done || !Array.isArray(json?.body?.allTasks) || json.body.allTasks.length !== 3) {
          throw new Error(
            `Expected 3 subtasks for level ${level} (${parentId}), got ${json?.body?.allTasks?.length}`
          );
        }
      }
    );
  }

  console.log(`Measuring dashboard Home -> My tasks (${ITERATIONS} iterations, ${WARMUP} warmup)...`);
  const homeTasks = await measureEndpoint(
    client,
    '/api/v1/home/tasks?current_tab=all',
    json => {
      if (!json?.done) {
        throw new Error(`Unexpected home/tasks response: ${JSON.stringify(json).slice(0, 300)}`);
      }
    }
  );

  // Measure task drawer open (form view model + direct subtasks) for a task with a 9-level chain
  const drawerRootId = chain1Ids[0];
  console.log(`Measuring task drawer open for ${drawerRootId} (${ITERATIONS} iterations)...`);
  const drawerOpenDurations = [];
  for (let i = 0; i < WARMUP + ITERATIONS; i += 1) {
    const start = performance.now();
    const [infoRes, subRes] = await Promise.all([
      client.request(`/api/v1/tasks/info?task_id=${drawerRootId}&project_id=${projectId}`),
      client.request(`/api/v1/sub-tasks/${drawerRootId}`),
    ]);
    const elapsed = performance.now() - start;
    if (!infoRes.json?.done || !subRes.json?.done || !Array.isArray(subRes.json?.body)) {
      throw new Error(`Unexpected drawer open response`);
    }
    if (i >= WARMUP) {
      drawerOpenDurations.push(elapsed);
    }
    if (DELAY_MS > 0) await sleep(DELAY_MS);
  }
  const drawerOpen = summarize(drawerOpenDurations);

  // Measure lazy drawer expansion per level (GET /api/v1/sub-tasks/:parentId)
  const drawerExpandByLevel = {};
  for (let level = 1; level <= 8; level += 1) {
    const parentId = chain1Ids[level - 1];
    console.log(`Measuring drawer expand L${level} -> L${level + 1} (sub-tasks/${parentId})...`);
    drawerExpandByLevel[`L${level}_to_L${level + 1}`] = await measureEndpoint(
      client,
      `/api/v1/sub-tasks/${parentId}`,
      json => {
        if (!json?.done || !Array.isArray(json?.body) || json.body.length !== 3) {
          throw new Error(
            `Expected 3 drawer subtasks for L${level} (${parentId}), got ${json?.body?.length}`
          );
        }
      }
    );
  }

  const result = {
    timestamp: new Date().toISOString(),
    baseUrl: BASE_URL,
    projectId,
    userId,
    chain1Ids,
    archivedChainIds,
    iterations: ITERATIONS,
    warmup: WARMUP,
    metrics: {
      listOpen,
      homeTasks,
      drawerOpen,
      expandByLevel,
      drawerExpandByLevel,
    },
  };

  writeFileSync(OUT_PATH, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  console.log(`Wrote benchmark results to ${OUT_PATH}`);
  console.log(
    JSON.stringify(
      {
        listOpen: { p50: listOpen.p50Ms, p95: listOpen.p95Ms },
        homeTasks: { p50: homeTasks.p50Ms, p95: homeTasks.p95Ms },
        drawerOpen: { p50: drawerOpen.p50Ms, p95: drawerOpen.p95Ms },
      },
      null,
      2
    )
  );
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
