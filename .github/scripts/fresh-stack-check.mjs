// TEMPORARY acceptance evidence for TAS-120: not meant to be merged to main.
// Usage: node fresh-stack-check.mjs phase1|phase2
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const phase = process.argv[2];
const BASE = "http://localhost:3000";
const PASSWORD = "Password123!";
const LIMIT_MS = 1000;
const GENERIC = "Unknown error has occurred.";
let failed = false;

function fail(msg) {
  failed = true;
  console.log(`FAIL: ${msg}`);
}

class Session {
  constructor() { this.cookies = new Map(); }
  absorb(res) {
    for (const line of res.headers.getSetCookie?.() ?? []) {
      const [pair] = line.split(";");
      const idx = pair.indexOf("=");
      this.cookies.set(pair.slice(0, idx).trim(), pair.slice(idx + 1));
    }
  }
  header() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "); }
  async fetch(method, path, body) {
    const headers = { cookie: this.header() };
    if (method !== "GET") {
      const t = await fetch(`${BASE}/csrf-token`, { headers: { cookie: this.header() } });
      this.absorb(t);
      headers["x-csrf-token"] = (await t.json()).token;
    }
    if (body !== undefined) headers["content-type"] = "application/json";
    const start = performance.now();
    const res = await fetch(`${BASE}${path}`, {
      method, headers, redirect: "manual", body: body === undefined ? undefined : JSON.stringify(body),
    });
    const ms = performance.now() - start;
    this.absorb(res);
    let json = null;
    try { json = await res.json(); } catch { /* not JSON */ }
    return { status: res.status, json, ms };
  }
  async must(method, path, body) {
    const r = await this.fetch(method, path, body);
    if (r.status >= 400 || (r.json && r.json.done === false)) {
      throw new Error(`${method} ${path} failed: HTTP ${r.status} ${JSON.stringify(r.json)}`);
    }
    return r.json?.body;
  }
  async me() {
    const r = await (await fetch(`${BASE}/secure/verify?strategy=login`, { headers: { cookie: this.header() } })).json();
    return r.user;
  }
}

async function auth(path, name, email) {
  const s = new Session();
  const res = await fetch(`${BASE}${path}`, {
    method: "POST", redirect: "manual",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, email, password: PASSWORD }),
  });
  s.absorb(res);
  if (res.status >= 400) throw new Error(`${path} failed: HTTP ${res.status} ${await res.text()}`);
  return s;
}

function sql(query, capture = false) {
  const env = Object.fromEntries(readFileSync(".env", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const out = execFileSync("docker", ["exec", "worklenz_db", "psql", "-U", env.DB_USER || "postgres", "-d", env.DB_NAME || "worklenz_db", "-v", "ON_ERROR_STOP=1", "-At", "-c", query], { encoding: "utf8" });
  if (!capture) console.log(out.trim());
  return out.trim();
}

const run = Date.now();
const ownerEmail = `owner.${phase}.${run}@example.test`;
const memberEmail = `member.${phase}.${run}@example.test`;

// 1. Two users in one team; the owner is assigned to the task, the member comments.
const owner = await auth("/secure/signup", "Owner", ownerEmail);
const member = await auth("/secure/signup", "Member", memberEmail);
const projectName = `Fresh stack ${phase} ${run}`;
await owner.must("POST", "/api/v1/settings/setup", { team_name: `Team ${run}`, project_name: projectName, tasks: ["Seed task"], team_members: [] });
await member.must("POST", "/api/v1/settings/setup", { team_name: `Member team ${run}`, project_name: `Member project ${run}`, tasks: ["x"], team_members: [] });
await owner.must("POST", "/api/v1/team-members", { emails: [memberEmail], is_admin: false });
const ownerMe = await owner.me();
await member.must("PUT", "/api/v1/teams/activate", { id: ownerMe.team_id });

const projects = (await owner.must("GET", "/api/v1/projects?index=1&size=100")).data;
const projectId = projects.find((p) => p.name === projectName).id;
// The member must also belong to the project, otherwise commenting is (correctly) forbidden with 403.
const memberTeamMemberId = sql(`SELECT tm.id FROM team_members tm JOIN users u ON u.id = tm.user_id WHERE u.email = '${memberEmail}' AND tm.team_id = '${ownerMe.team_id}';`, true);
if (!memberTeamMemberId) throw new Error("member is not a member of the owner's team");
await owner.must("POST", "/api/v1/project-members", { project_id: projectId, team_member_id: memberTeamMemberId });
const taskId = (await owner.must("POST", "/api/v1/tasks/quick-task", { name: "Comment target", project_id: projectId })).task_id.id;
sql(`SELECT create_bulk_task_assignees('${ownerMe.team_member_id}', '${projectId}', '${taskId}', '${ownerMe.id}');`);

// 2. Currency rates as the owner.
const rates = await owner.fetch("GET", "/api/v1/settings/currency-rates?base=USD");
console.log(`[${phase}] GET /api/v1/settings/currency-rates?base=USD -> HTTP ${rates.status} in ${rates.ms.toFixed(0)} ms; done=${rates.json?.done}; message=${JSON.stringify(rates.json?.message ?? null)}`);
if (rates.status === 200 && rates.json?.done) {
  console.log(`[${phase}] currency rates OK (${Object.keys(rates.json.body.rates).length} rates, date ${rates.json.body.date})`);
} else if (rates.status === 503 && rates.json?.message && rates.json.message !== GENERIC) {
  console.log(`[${phase}] NOTE: runner could not reach the currency API; got the clear non-generic error above`);
} else {
  fail(`currency-rates did not return 200 or a descriptive 503 (message=${rates.json?.message})`);
}

// 3. Second user's comment timing (3 samples).
const timings = [];
for (let i = 1; i <= 3; i++) {
  const r = await member.fetch("POST", "/api/v1/task-comments", { content: `comment ${i} (${phase})`, mentions: [], attachments: [], task_id: taskId });
  timings.push(r.ms);
  console.log(`[${phase}] POST /api/v1/task-comments #${i} -> HTTP ${r.status}, done=${r.json?.done}, ${r.ms.toFixed(0)} ms`);
  if (r.status !== 200 || !r.json?.done) fail(`comment #${i} not created: ${JSON.stringify(r.json)}`);
  if (r.ms >= LIMIT_MS) fail(`comment #${i} took ${r.ms.toFixed(0)} ms (limit ${LIMIT_MS} ms)`);
}
console.log(`[${phase}] comment timings ms: ${timings.map((t) => t.toFixed(0)).join(", ")}`);

if (failed) process.exit(1);
console.log(`[${phase}] PASS`);
