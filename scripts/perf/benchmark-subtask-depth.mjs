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
const MAIN_BASE_URL = getArg('--main-base-url', null)?.replace(/\/+$/, '') || null;
const MAIN_OUT_PATH = getArg('--main-out', null);
const MAIN_REPO_DIR = getArg('--main-repo-dir', null);
const MAIN_COMPOSE_PROJECT = getArg('--main-compose-project', null);
const BRANCH_REPO_DIR = getArg('--branch-repo-dir', null);
const BRANCH_COMPOSE_PROJECT = getArg('--branch-compose-project', null);
const EMAIL = getArg('--email', 'perf-bench@example.com');
const PASSWORD = getArg('--password', 'PerfBenchPass123!');
const ITERATIONS = Number(getArg('--iterations', '50'));
const LEVEL_ITERATIONS = Number(getArg('--level-iterations', '20'));
const WARMUP = Number(getArg('--warmup', '5'));
const LEVEL_WARMUP = Number(getArg('--level-warmup', '3'));
const DELAY_MS = Number(getArg('--delay-ms', '15'));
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

function runSeedSql(projectId, userId, opts = {}) {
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
  const env = opts.composeProject
    ? { ...process.env, COMPOSE_PROJECT_NAME: opts.composeProject }
    : process.env;
  execFileSync('docker', composeArgs, {
    input: sqlContent,
    stdio: ['pipe', 'inherit', 'inherit'],
    cwd: opts.cwd || process.cwd(),
    env,
  });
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

async function measureInterleavedEndpoint(
  mainClient,
  mainPath,
  branchClient,
  branchPath,
  validate,
  iterations = ITERATIONS,
  warmup = WARMUP
) {
  for (let i = 0; i < warmup; i += 1) {
    const mRes = await mainClient.request(mainPath);
    if (validate) validate(mRes.json);
    const bRes = await branchClient.request(branchPath);
    if (validate) validate(bRes.json);
    if (DELAY_MS > 0) await sleep(DELAY_MS);
  }
  const mainDurations = [];
  const branchDurations = [];
  for (let i = 0; i < iterations; i += 1) {
    if (i % 2 === 0) {
      const mRes = await mainClient.request(mainPath);
      if (validate) validate(mRes.json);
      mainDurations.push(mRes.durationMs);
      const bRes = await branchClient.request(branchPath);
      if (validate) validate(bRes.json);
      branchDurations.push(bRes.durationMs);
    } else {
      const bRes = await branchClient.request(branchPath);
      if (validate) validate(bRes.json);
      branchDurations.push(bRes.durationMs);
      const mRes = await mainClient.request(mainPath);
      if (validate) validate(mRes.json);
      mainDurations.push(mRes.durationMs);
    }
    if (DELAY_MS > 0) await sleep(DELAY_MS);
  }
  return {
    main: summarize(mainDurations),
    branch: summarize(branchDurations),
  };
}

async function measureDrawerOpenOnce(client, projectId, drawerRootId) {
  const start = performance.now();
  const [infoRes, subRes] = await Promise.all([
    client.request(`/api/v1/tasks/info?task_id=${drawerRootId}&project_id=${projectId}`),
    client.request(`/api/v1/sub-tasks/${drawerRootId}`),
  ]);
  const elapsed = performance.now() - start;
  if (!infoRes.json?.done || !subRes.json?.done || !Array.isArray(subRes.json?.body)) {
    throw new Error('Unexpected drawer open response');
  }
  return elapsed;
}

async function measureInterleavedDrawerOpen(
  mainClient,
  mainProjectId,
  branchClient,
  branchProjectId,
  drawerRootId
) {
  for (let i = 0; i < WARMUP; i += 1) {
    await measureDrawerOpenOnce(mainClient, mainProjectId, drawerRootId);
    await measureDrawerOpenOnce(branchClient, branchProjectId, drawerRootId);
    if (DELAY_MS > 0) await sleep(DELAY_MS);
  }
  const mainDurations = [];
  const branchDurations = [];
  for (let i = 0; i < ITERATIONS; i += 1) {
    if (i % 2 === 0) {
      mainDurations.push(await measureDrawerOpenOnce(mainClient, mainProjectId, drawerRootId));
      branchDurations.push(await measureDrawerOpenOnce(branchClient, branchProjectId, drawerRootId));
    } else {
      branchDurations.push(await measureDrawerOpenOnce(branchClient, branchProjectId, drawerRootId));
      mainDurations.push(await measureDrawerOpenOnce(mainClient, mainProjectId, drawerRootId));
    }
    if (DELAY_MS > 0) await sleep(DELAY_MS);
  }
  return {
    main: summarize(mainDurations),
    branch: summarize(branchDurations),
  };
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

async function runInterleavedMainAndBranch() {
  const mainClient = new SessionClient(MAIN_BASE_URL);
  const branchClient = new SessionClient(BASE_URL);

  const mainUser = await mainClient.authenticate();
  const branchUser = await branchClient.authenticate();
  const mainUserId = mainUser.id || mainUser.user_id;
  const branchUserId = branchUser.id || branchUser.user_id;
  if (!mainUserId || !branchUserId) {
    throw new Error('Could not resolve user id on main or branch');
  }

  const mainProjectId = await ensureBenchmarkProject(mainClient);
  const branchProjectId = await ensureBenchmarkProject(branchClient);

  console.log(`Seeding main project=${mainProjectId} user=${mainUserId}...`);
  runSeedSql(mainProjectId, mainUserId, {
    cwd: MAIN_REPO_DIR || process.cwd(),
    composeProject: MAIN_COMPOSE_PROJECT,
  });

  console.log(`Seeding branch project=${branchProjectId} user=${branchUserId}...`);
  runSeedSql(branchProjectId, branchUserId, {
    cwd: BRANCH_REPO_DIR || process.cwd(),
    composeProject: BRANCH_COMPOSE_PROJECT,
  });

  const chain1Ids = [
    md5Uuid('perf-chain-1-L1'),
    ...Array.from({ length: 8 }, (_, idx) => md5Uuid(`perf-chain-1-L${idx + 2}-C1`)),
  ];
  const archivedChainIds = Array.from({ length: 9 }, (_, idx) =>
    md5Uuid(`perf-archived-L${idx + 1}`)
  );
  const emptyLeafTaskId = md5Uuid('perf-chain-1-L2-C2');

  if (VERIFY_ARCHIVED) {
    console.log('Verifying archived 9-level chain on branch...');
    const archivedRes = await branchClient.request(
      `/api/v1/tasks/list/v3/${branchProjectId}?archived=true&group=status`
    );
    verifyArchivedNineLevels(archivedRes.json);
    console.log('Archived 9-level chain verified.');
  }

  console.log(`Measuring interleaved list open (${ITERATIONS} paired iterations, ${WARMUP} warmup)...`);
  const listOpen = await measureInterleavedEndpoint(
    mainClient,
    `/api/v1/tasks/list/v3/${mainProjectId}?archived=false&group=status`,
    branchClient,
    `/api/v1/tasks/list/v3/${branchProjectId}?archived=false&group=status`,
    json => {
      if (!json?.done || !Array.isArray(json?.body?.allTasks) || json.body.allTasks.length < 300) {
        throw new Error(`Unexpected list open response: count=${json?.body?.allTasks?.length}`);
      }
    }
  );

  const mainExpandByLevel = {};
  const branchExpandByLevel = {};
  for (let level = 1; level <= 8; level += 1) {
    const parentId = chain1Ids[level - 1];
    console.log(`Measuring interleaved expand L${level} -> L${level + 1} (${LEVEL_ITERATIONS} pairs)...`);
    const pair = await measureInterleavedEndpoint(
      mainClient,
      `/api/v1/tasks/list/v3/${mainProjectId}?archived=false&group=status&parent_task=${parentId}`,
      branchClient,
      `/api/v1/tasks/list/v3/${branchProjectId}?archived=false&group=status&parent_task=${parentId}`,
      json => {
        if (!json?.done || !Array.isArray(json?.body?.allTasks) || json.body.allTasks.length !== 3) {
          throw new Error(`Expected 3 subtasks for level ${level} (${parentId})`);
        }
      },
      LEVEL_ITERATIONS,
      LEVEL_WARMUP
    );
    mainExpandByLevel[`L${level}_to_L${level + 1}`] = pair.main;
    branchExpandByLevel[`L${level}_to_L${level + 1}`] = pair.branch;
  }

  console.log(`Measuring interleaved Home -> My tasks (${ITERATIONS} pairs)...`);
  const homeTasks = await measureInterleavedEndpoint(
    mainClient,
    '/api/v1/home/tasks?current_tab=all',
    branchClient,
    '/api/v1/home/tasks?current_tab=all',
    json => {
      if (!json?.done) throw new Error('Unexpected home/tasks response');
    }
  );

  const drawerRootId = chain1Ids[0];
  console.log(`Measuring interleaved task drawer open (${ITERATIONS} pairs)...`);
  const drawerOpen = await measureInterleavedDrawerOpen(
    mainClient,
    mainProjectId,
    branchClient,
    branchProjectId,
    drawerRootId
  );

  const mainDrawerExpand = {};
  const branchDrawerExpand = {};
  for (let level = 1; level <= 8; level += 1) {
    const parentId = chain1Ids[level - 1];
    console.log(`Measuring interleaved drawer expand L${level} -> L${level + 1} (${LEVEL_ITERATIONS} pairs)...`);
    const pair = await measureInterleavedEndpoint(
      mainClient,
      `/api/v1/sub-tasks/${parentId}`,
      branchClient,
      `/api/v1/sub-tasks/${parentId}`,
      json => {
        if (!json?.done || !Array.isArray(json?.body) || json.body.length !== 3) {
          throw new Error(`Expected 3 drawer subtasks for L${level} (${parentId})`);
        }
      },
      LEVEL_ITERATIONS,
      LEVEL_WARMUP
    );
    mainDrawerExpand[`L${level}_to_L${level + 1}`] = pair.main;
    branchDrawerExpand[`L${level}_to_L${level + 1}`] = pair.branch;
  }

  const now = new Date().toISOString();
  const mainResult = {
    timestamp: now,
    baseUrl: MAIN_BASE_URL,
    projectId: mainProjectId,
    userId: mainUserId,
    chain1Ids,
    archivedChainIds,
    emptyLeafTaskId,
    iterations: ITERATIONS,
    warmup: WARMUP,
    interleaved: true,
    metrics: {
      listOpen: listOpen.main,
      homeTasks: homeTasks.main,
      drawerOpen: drawerOpen.main,
      expandByLevel: mainExpandByLevel,
      drawerExpandByLevel: mainDrawerExpand,
    },
  };
  const branchResult = {
    timestamp: now,
    baseUrl: BASE_URL,
    projectId: branchProjectId,
    userId: branchUserId,
    chain1Ids,
    archivedChainIds,
    emptyLeafTaskId,
    iterations: ITERATIONS,
    warmup: WARMUP,
    interleaved: true,
    metrics: {
      listOpen: listOpen.branch,
      homeTasks: homeTasks.branch,
      drawerOpen: drawerOpen.branch,
      expandByLevel: branchExpandByLevel,
      drawerExpandByLevel: branchDrawerExpand,
    },
  };

  writeFileSync(MAIN_OUT_PATH, `${JSON.stringify(mainResult, null, 2)}\n`, 'utf8');
  writeFileSync(OUT_PATH, `${JSON.stringify(branchResult, null, 2)}\n`, 'utf8');
  console.log(`Wrote interleaved benchmark results to ${MAIN_OUT_PATH} and ${OUT_PATH}`);
  console.log(
    JSON.stringify(
      {
        listOpen: { mainP50: listOpen.main.p50Ms, branchP50: listOpen.branch.p50Ms },
        drawerOpen: { mainP50: drawerOpen.main.p50Ms, branchP50: drawerOpen.branch.p50Ms },
        homeTasks: { mainP50: homeTasks.main.p50Ms, branchP50: homeTasks.branch.p50Ms },
      },
      null,
      2
    )
  );
}

async function main() {
  if (MAIN_BASE_URL && MAIN_OUT_PATH) {
    await runInterleavedMainAndBranch();
    return;
  }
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
  const emptyLeafTaskId = md5Uuid('perf-chain-1-L2-C2');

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
    emptyLeafTaskId,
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
