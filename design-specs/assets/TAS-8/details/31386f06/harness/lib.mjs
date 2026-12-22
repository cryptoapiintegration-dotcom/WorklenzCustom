import { createRequire } from 'node:module';
const require = createRequire('/workspace/tools/package.json');
const puppeteer = require('puppeteer-core');

export const BASE = 'http://127.0.0.1:5173/qa-harness.html';
const PID = 'proj-1';
export const members = [
  { id: 'tm1', team_member_id: 'tm1', name: 'Alice Archer', email: 'a@x.io', avatar_url: null, color_code: '#1677ff', job_title: null },
  { id: 'tm2', team_member_id: 'tm2', name: 'Bob Baker', email: 'b@x.io', avatar_url: null, color_code: '#52c41a', job_title: null },
  { id: 'tm3', team_member_id: 'tm3', name: 'Cleo Chen', email: 'c@x.io', avatar_url: null, color_code: '#fa8c16', job_title: null },
];
export const priorities = [
  { id: 'p-low', name: 'Low', value: 0, color_code: '#75c997', color_code_dark: '#4b9a6a' },
  { id: 'p-med', name: 'Medium', value: 1, color_code: '#fbc84c', color_code_dark: '#c79a2c' },
  { id: 'p-high', name: 'High', value: 2, color_code: '#f37070', color_code_dark: '#c94a4a' },
];
export const allLabels = [
  { id: 'l1', name: 'Backend', color_code: '#1677ff' },
  { id: 'l2', name: 'Customer-facing release blocker', color_code: '#f5222d' },
  { id: 'l3', name: 'Design', color_code: '#722ed1' },
];
export const phases = [
  { id: 'ph1', name: 'Planning', color_code: '#1677ff' },
  { id: 'ph2', name: 'Implementation phase two', color_code: '#52c41a' },
];
export const statuses = [
  { id: 's1', name: 'To Do', category_id: 'c1', color_code: '#d8d7d8', category_name: 'todo' },
  { id: 's2', name: 'Doing', category_id: 'c2', color_code: '#c0d5f6', category_name: 'doing' },
];

export function baseTask(over = {}) {
  return {
    id: 't1', name: 'Verify details chip bar', description: '<p>Sample description for the task.</p>',
    status_id: 's1', priority_id: 'p-med', project_id: PID, team_id: 'team-1', task_key: 'TAS-27',
    start_date: null, end_date: null, due_time: null, total_hours: 0, total_minutes: 0,
    billable: false, phase_id: null, parent_task_id: null, is_sub_task: false, sub_tasks_count: 0,
    labels: [], assignees: [], names: [], assignee_names: [], schedule_id: null, recurring: false,
    manual_progress: false, progress_value: null, weight: null, created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-02T10:00:00Z', reporter: 'Alice Archer', status_color: '#d8d7d8',
    ...over,
  };
}
export const SCENARIOS = {
  allset: baseTask({
    priority_id: 'p-high', assignees: ['tm1', 'tm2'],
    names: [{ name: 'Alice Archer', team_member_id: 'tm1', color_code: '#1677ff' }, { name: 'Bob Baker', team_member_id: 'tm2', color_code: '#52c41a' }],
    assignee_names: [{ name: 'Alice Archer', team_member_id: 'tm1', color_code: '#1677ff' }, { name: 'Bob Baker', team_member_id: 'tm2', color_code: '#52c41a' }],
    labels: [allLabels[0], allLabels[1]], phase_id: 'ph2', end_date: '2026-12-30T00:00:00Z', due_time: '14:30:00',
    total_hours: 2, total_minutes: 30, billable: true, schedule_id: 'sched-1', recurring: true,
  }),
  empty: baseTask({}),
  withSubs: baseTask({ priority_id: 'p-high', assignees: ['tm1'], names: [{ name: 'Alice Archer', team_member_id: 'tm1', color_code: '#1677ff' }], assignee_names: [{ name: 'Alice Archer', team_member_id: 'tm1', color_code: '#1677ff' }], sub_tasks_count: 3, end_date: '2026-12-30T00:00:00Z' }),
  medium_only_est: baseTask({ total_hours: 1, total_minutes: 5 }),
};

export async function launch() {
  return puppeteer.launch({
    executablePath: '/usr/bin/chromium', headless: 'new',
    args: ['--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  });
}

export async function openScenario(browser, { scenario, width, height = 900, theme = 'light', task, log = [], dpr = 1 }) {
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: dpr });
  const t = task || SCENARIOS[scenario];
  await page.evaluateOnNewDocument((theme) => {
    localStorage.setItem('theme', theme);
    localStorage.setItem('i18nextLng', 'en');
    const sess = { id: 'u1', name: 'QA', email: 'qa@x.io', team_id: 'team-1', team_member_id: 'tm1', owner: true, is_admin: true, subscription_type: 'business', business_features_enabled: true, subscription_status: 'active', setup_completed: true };
    localStorage.setItem('qa-session', btoa(unescape(encodeURIComponent(JSON.stringify(sess)))));
  }, theme);
  await page.setRequestInterception(true);
  const ok = (body) => ({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': 'http://127.0.0.1:5173', 'access-control-allow-credentials': 'true' }, body: JSON.stringify({ done: true, body, message: null }) });
  page.on('request', (req) => {
    const u = new URL(req.url());
    if (u.port !== '3000') return req.continue();
    if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: { 'access-control-allow-origin': 'http://127.0.0.1:5173', 'access-control-allow-credentials': 'true', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const p = u.pathname;
    log.push(req.method() + ' ' + p + u.search);
    let body = [];
    if (p.endsWith('/tasks/info')) body = { task: t, priorities, statuses, phases, team_members: members, projects: [], custom_columns: [] };
    else if (/\/sub-tasks\//.test(p)) body = [1,2,3].map(i => ({ id: 'st' + i, name: ['Write the migration script', 'Review the rollout checklist with the whole team and confirm owners', 'Ship'][i-1], status_id: i === 3 ? 's2' : 's1', status_name: i === 3 ? 'Doing' : 'To Do', status_color: i === 3 ? '#c0d5f6' : '#d8d7d8', status_color_dark: '#555555', priority_id: 'p-med', end_date: i === 1 ? '2026-12-28T00:00:00Z' : null, names: i === 2 ? [{ name: 'Alice Archer', team_member_id: 'tm1', color_code: '#1677ff' }] : [], assignees: [], task_key: 'TAS-' + (30 + i), sub_tasks_count: 0, parent_task_id: 't1' }));
    else if (/task-priorities/.test(p)) body = priorities;
    else if (/\/labels/.test(p) && req.method() === 'GET') body = allLabels;
    else if (/team-members/.test(p)) body = { data: members, total: members.length };
    else if (/task-phases/.test(p)) body = phases;
    else if (/\/projects\/proj-1$/.test(p) || /projects\/.*\/(?!.*\/)/.test(p) && false) body = { id: PID, name: 'QA Project', project_type: 'standard', team_id: 'team-1', phase_label: 'Phase', color_code: '#1677ff' };
    else if (/\/projects\/proj-1/.test(p)) body = { id: PID, name: 'QA Project', project_type: 'standard', team_id: 'team-1', phase_label: 'Phase', color_code: '#1677ff' };
    req.respond(ok(body));
  });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
  await page.goto(BASE, { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => window.__qa);
  await page.evaluate((PID, t) => {
    const q = window.__qa;
    q.store.dispatch(q.setProjectId(PID));
    q.store.dispatch(q.setProject({ id: PID, name: 'QA Project', project_type: 'standard', team_id: 'team-1', phase_label: 'Phase' }));
    q.store.dispatch(q.setSelectedTaskId(t.id));
    q.store.dispatch(q.setShowTaskDrawer(true));
  }, PID, t);
  page.__errors = errors;
  return page;
}
